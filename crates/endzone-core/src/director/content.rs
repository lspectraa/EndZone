//! Stream content classification (SPEC §2.5, §3.8): live gameplay, a highlight or replay,
//! non-content (a commercial or studio), or unknown.
//!
//! Inputs per tile: the break detector's state (a commercial, halftime or final is non-content),
//! whether the tile has frame access at all, the scorebug read, and the watermark reader's
//! state ([`crate::breaks::watermark`]: a REPLAY / HIGHLIGHT / LIVE tag, or the learned network
//! mark, with confidence and hysteresis already applied). For a fight the engine sends the scorebug
//! as up ([`crate::model::Sport::scorebug_stays_up`]). A short history smooths flicker: a
//! new class must hold for `ContentConfig::smoothing_ms` before it replaces the old one, except
//! that a commercial from the break detector applies at once.

use super::config::ContentConfig;
use super::Candidate;
use crate::breaks::watermark::Watermark;
use crate::model::{DetectionMode, Millis};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContentType {
    LiveGameplay,
    HighlightOrReplay,
    Unknown,
    /// A commercial, studio shot or other non-content.
    Other,
}

impl ContentType {
    pub fn multiplier(self, cfg: &ContentConfig) -> f32 {
        match self {
            ContentType::LiveGameplay => cfg.live_gameplay,
            ContentType::HighlightOrReplay => cfg.highlight_or_replay,
            ContentType::Unknown => cfg.unknown,
            ContentType::Other => cfg.other,
        }
    }

    /// Word used in reason strings ("Live — …", "Highlight — …").
    pub fn label(self) -> &'static str {
        match self {
            ContentType::LiveGameplay => "Live",
            ContentType::HighlightOrReplay => "Highlight",
            ContentType::Unknown => "Live feed",
            ContentType::Other => "Off air",
        }
    }

    /// Tie-break order: live gameplay before a highlight on a pure tie (SPEC §4.3).
    pub fn rank(self) -> u8 {
        match self {
            ContentType::LiveGameplay => 0,
            ContentType::Unknown => 1,
            ContentType::HighlightOrReplay => 2,
            ContentType::Other => 3,
        }
    }
}

/// Classify one sample of a tile (SPEC §2.5, §3.8, §7):
///
/// - a commercial, halftime or final from the break detector is Other;
/// - no frames (a provider window or an embed) is Unknown;
/// - a REPLAY or HIGHLIGHT tag is a highlight even with the scorebug up (many broadcasts keep
///   the bug over a replay and add the tag);
/// - a LIVE tag, or the scorebug, is live gameplay;
/// - no scorebug with the network mark still up is a highlight or replay;
/// - no scorebug and the learned network mark gone is Other (a commercial or a studio shot);
/// - nothing the reader can stand behind is Unknown.
pub fn classify(c: &Candidate) -> ContentType {
    if c.break_state.game_off() {
        return ContentType::Other;
    }
    if c.detection != DetectionMode::DataAndScorebug {
        // A provider window or an embed: no frames to look at.
        return ContentType::Unknown;
    }
    match c.watermark.state {
        Watermark::Replay | Watermark::Highlight => return ContentType::HighlightOrReplay,
        Watermark::Live => return ContentType::LiveGameplay,
        _ => {}
    }
    if c.bug_on_screen {
        return ContentType::LiveGameplay;
    }
    match c.watermark.state {
        Watermark::Network => ContentType::HighlightOrReplay,
        Watermark::Clear => ContentType::Other,
        _ => ContentType::Unknown,
    }
}

#[derive(Debug, Clone, Copy)]
struct Track {
    current: ContentType,
    pending: Option<(ContentType, Millis)>,
}

/// Per-tile smoothed classification.
#[derive(Debug, Clone, Default)]
pub struct ContentTracker {
    tiles: HashMap<u8, Track>,
}

impl ContentTracker {
    /// Fold in a raw sample at `now` and return the smoothed class. `from_breaks`: the break
    /// detector put the tile off the board (its own debounce already ran).
    pub fn update(
        &mut self,
        tile: u8,
        raw: ContentType,
        now: Millis,
        smoothing_ms: u64,
        from_breaks: bool,
    ) -> ContentType {
        let t = self.tiles.entry(tile).or_insert(Track {
            current: raw,
            pending: None,
        });
        if raw == t.current {
            t.pending = None;
        } else if (raw == ContentType::Other && from_breaks) || t.current == ContentType::Other {
            // A commercial (or its end) from the break detector, which already debounces it:
            // never feature one while waiting, and never keep a tile that is back off the board.
            // Other from the watermark reader waits like any other class.
            t.current = raw;
            t.pending = None;
        } else {
            match t.pending {
                Some((p, since)) if p == raw => {
                    if now.saturating_sub(since) >= smoothing_ms {
                        t.current = raw;
                        t.pending = None;
                    }
                }
                _ => t.pending = Some((raw, now)),
            }
        }
        t.current
    }

    /// Forget tiles that are gone.
    pub fn retain(&mut self, keep: impl Fn(u8) -> bool) {
        self.tiles.retain(|t, _| keep(*t));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::breaks::watermark::WatermarkSignal;
    use crate::model::BreakState;

    fn cand(detection: DetectionMode, bug: bool, wm: Watermark) -> Candidate {
        Candidate {
            tile: 0,
            game_id: "g".into(),
            break_state: BreakState::Live,
            break_since: 0,
            delay_ms: 0,
            cause: None,
            bug_on_screen: bug,
            clock_ready: true,
            detection,
            watermark: WatermarkSignal {
                state: wm,
                confidence: if wm == Watermark::Unknown { 0.0 } else { 0.9 },
            },
            return_confirmed: true,
            clock_stopped_ms: None,
        }
    }

    #[test]
    fn scorebug_watermark_and_commercial_classes() {
        let dec = DetectionMode::DataAndScorebug;
        let class = |bug, wm| classify(&cand(dec, bug, wm));
        assert_eq!(class(true, Watermark::Unknown), ContentType::LiveGameplay);
        assert_eq!(class(true, Watermark::Network), ContentType::LiveGameplay);
        // SPEC §3.8: no scorebug, network mark still up.
        assert_eq!(
            class(false, Watermark::Network),
            ContentType::HighlightOrReplay
        );
        // SPEC §2.5: no scorebug and no watermark.
        assert_eq!(class(false, Watermark::Clear), ContentType::Other);
        assert_eq!(class(false, Watermark::Unknown), ContentType::Unknown);
        // A tag wins over the scorebug: a replay with the bug kept up is still a replay.
        assert_eq!(
            class(true, Watermark::Replay),
            ContentType::HighlightOrReplay
        );
        assert_eq!(
            class(false, Watermark::Highlight),
            ContentType::HighlightOrReplay
        );
        assert_eq!(class(false, Watermark::Live), ContentType::LiveGameplay);
        // No frames: the reader's state is never used.
        assert_eq!(
            classify(&cand(DetectionMode::DataOnly, false, Watermark::Replay)),
            ContentType::Unknown
        );
        let mut brk = cand(dec, true, Watermark::Live);
        brk.break_state = BreakState::Break;
        assert_eq!(classify(&brk), ContentType::Other);
    }

    #[test]
    fn unknown_comes_only_from_no_reading() {
        // The old stub classified every decoded tile without its scorebug as Unknown whatever
        // the picture showed. Now Unknown means the reader has nothing to stand behind.
        let dec = DetectionMode::DataAndScorebug;
        for wm in [
            Watermark::Live,
            Watermark::Replay,
            Watermark::Highlight,
            Watermark::Network,
            Watermark::Clear,
        ] {
            assert_ne!(
                classify(&cand(dec, false, wm)),
                ContentType::Unknown,
                "{wm:?}"
            );
        }
        assert_eq!(
            classify(&cand(dec, false, Watermark::Unknown)),
            ContentType::Unknown
        );
    }

    #[test]
    fn smoothing_needs_a_sustained_signal_but_a_commercial_is_immediate() {
        let mut t = ContentTracker::default();
        let live = ContentType::LiveGameplay;
        let hl = ContentType::HighlightOrReplay;
        assert_eq!(t.update(0, live, 0, 1_500, false), live);
        // A one-sample flicker does not change the class.
        assert_eq!(t.update(0, hl, 1_000, 1_500, false), live);
        assert_eq!(t.update(0, live, 1_500, 1_500, false), live);
        // A sustained change does.
        assert_eq!(t.update(0, hl, 2_000, 1_500, false), live);
        assert_eq!(t.update(0, hl, 3_000, 1_500, false), live);
        assert_eq!(t.update(0, hl, 3_500, 1_500, false), hl);
        assert_eq!(
            t.update(0, ContentType::Other, 3_600, 1_500, true),
            ContentType::Other
        );
        // Back from the break: at once.
        assert_eq!(t.update(0, live, 3_700, 1_500, false), live);
        // Other from the watermark reader (mark gone, no scorebug) waits like any other class.
        assert_eq!(t.update(0, ContentType::Other, 4_000, 1_500, false), live);
        assert_eq!(
            t.update(0, ContentType::Other, 5_600, 1_500, false),
            ContentType::Other
        );
    }

    #[test]
    fn multipliers_and_tie_break_rank() {
        let cfg = ContentConfig::default();
        assert_eq!(ContentType::HighlightOrReplay.multiplier(&cfg), 0.55);
        assert!(ContentType::LiveGameplay.rank() < ContentType::HighlightOrReplay.rank());
    }
}
