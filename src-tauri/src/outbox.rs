//! What the page has, and what to send it next (ez-039).
//!
//! The page asks for the whole snapshot once (`get_snapshot`). After that every `snapshot` event
//! holds the difference from the one before, numbered so the page can tell when it missed one or
//! got two in the wrong order. It then asks for the whole one again.

use endzone_core::engine::UiSnapshot;
use endzone_core::patch::Patch;
use serde::Serialize;
use std::sync::Arc;

/// The payload of a `snapshot` event.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Update {
    /// The first one, when the page has not asked yet.
    Whole(Whole),
    /// Turns the snapshot numbered `base` into the one numbered `seq`.
    Change { seq: u64, base: u64, patch: Patch },
}

/// The answer of `get_snapshot`.
#[derive(Debug, Serialize)]
pub struct Whole {
    seq: u64,
    snapshot: Arc<UiSnapshot>,
}

#[derive(Default)]
pub struct Outbox {
    seq: u64,
    sent: Option<Arc<UiSnapshot>>,
}

impl Outbox {
    pub fn next(&mut self, snap: Arc<UiSnapshot>) -> Update {
        let Some(sent) = self.sent.replace(Arc::clone(&snap)) else {
            self.seq += 1;
            return Update::Whole(Whole {
                seq: self.seq,
                snapshot: snap,
            });
        };
        let base = self.seq;
        self.seq += 1;
        Update::Change {
            seq: self.seq,
            base,
            patch: Patch::between(&sent, &snap),
        }
    }

    /// The next [`Update::Change`] starts from this one. Asking again for the same snapshot keeps
    /// its number, so two readers do not send each other back here.
    pub fn whole(&mut self, snap: Arc<UiSnapshot>) -> Whole {
        if !self.sent.as_ref().is_some_and(|s| Arc::ptr_eq(s, &snap)) {
            self.seq += 1;
            self.sent = Some(Arc::clone(&snap));
        }
        Whole {
            seq: self.seq,
            snapshot: snap,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use endzone_core::demo;

    fn frames() -> Vec<Arc<UiSnapshot>> {
        let all = demo::export_timeline(7, 4, 1_000);
        all.into_iter().map(Arc::new).collect()
    }

    fn json(update: &impl Serialize) -> serde_json::Value {
        serde_json::from_str(&serde_json::to_string(update).unwrap()).unwrap()
    }

    #[test]
    fn a_page_that_asked_first_only_gets_changes() {
        let f = frames();
        let mut out = Outbox::default();
        let start = json(&out.whole(Arc::clone(&f[0])));
        assert_eq!(start["seq"], 1);
        assert_eq!(start["snapshot"], json(&f[0]));
        for (at, frame) in f.iter().enumerate().skip(1) {
            let update = json(&out.next(Arc::clone(frame)));
            assert_eq!(update["base"], at, "each one starts from the one before");
            assert_eq!(update["seq"], at + 1);
            assert_eq!(update["patch"]["set"]["now"], json(&frame.now));
            assert!(update.get("snapshot").is_none());
        }
    }

    #[test]
    fn a_page_that_has_not_asked_gets_a_whole_one_first() {
        let f = frames();
        let mut out = Outbox::default();
        let first = json(&out.next(Arc::clone(&f[0])));
        assert_eq!(
            (&first["seq"], &first["snapshot"]),
            (&1.into(), &json(&f[0]))
        );
        assert_eq!(json(&out.next(Arc::clone(&f[1])))["base"], 1);
    }

    #[test]
    fn a_whole_one_is_where_the_next_change_starts() {
        let f = frames();
        let mut out = Outbox::default();
        out.next(Arc::clone(&f[0]));
        // A picture sample ticked since, and nothing was sent for it.
        assert_eq!(json(&out.whole(Arc::clone(&f[2])))["seq"], 2);
        // A second reader of the same one does not move the number.
        assert_eq!(json(&out.whole(Arc::clone(&f[2])))["seq"], 2);
        let next = json(&out.next(Arc::clone(&f[3])));
        assert_eq!((&next["base"], &next["seq"]), (&2.into(), &3.into()));
        let want = Patch::between(&f[2], &f[3]);
        assert_eq!(next["patch"], json(&want));
    }
}
