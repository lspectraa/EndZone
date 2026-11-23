//! Stream content classification (SPEC §2.5, §3.8): live gameplay, a highlight or replay,
//! non-content (a commercial or studio), or unknown.
//!
//! Inputs per tile: the break detector's state (a commercial, halftime or final is non-content),
//! whether the tile has frame access at all, the scorebug read, and the network-watermark read.
//! The watermark read is a stub today (see [`super::config::WatermarkSource`]). A short history
//! smooths flicker: a new class must hold for `ContentConfig::smoothing_ms` before it replaces the
//! old one, except that a commercial applies at once.

use super::config::{ContentConfig, WatermarkSource};
use super::Candidate;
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

/// Classify one sample of a tile.
pub fn classify(c: &Candidate, cfg: &ContentConfig) -> ContentType {
    if c.break_state.game_off() {
        return ContentType::Other;
    }
    if c.detection != DetectionMode::DataAndScorebug {
        // A provider window or an embed: no frames to look at.
        return ContentType::Unknown;
    }
    if c.bug_on_screen {
        return ContentType::LiveGameplay;
    }
    let watermark = match cfg.watermark {
        WatermarkSource::Unavailable => None,
        WatermarkSource::Candidate => c.watermark_on_screen,
    };
    match watermark {
        Some(true) => ContentType::HighlightOrReplay,
        Some(false) => ContentType::Other,
        None => ContentType::Unknown,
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
    /// Fold in a raw sample at `now` and return the smoothed class.
    pub fn update(
        &mut self,
        tile: u8,
        raw: ContentType,
        now: Millis,
        smoothing_ms: u64,
    ) -> ContentType {
        let t = self.tiles.entry(tile).or_insert(Track {
            current: raw,
            pending: None,
        });
        if raw == t.current {
            t.pending = None;
        } else if raw == ContentType::Other || t.current == ContentType::Other {
            // A commercial (or its end) comes from the break detector, which already debounces it:
            // never feature one while waiting, and never keep a tile that is back off the board.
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
    use crate::model::BreakState;

    fn cand(detection: DetectionMode, bug: bool, wm: Option<bool>) -> Candidate {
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
            watermark_on_screen: wm,
        }
    }

    #[test]
    fn scorebug_watermark_and_commercial_classes() {
        let wired = ContentConfig {
            watermark: WatermarkSource::Candidate,
            ..Default::default()
        };
        let dec = DetectionMode::DataAndScorebug;
        assert_eq!(
            classify(&cand(dec, true, None), &wired),
            ContentType::LiveGameplay
        );
        assert_eq!(
            classify(&cand(dec, false, Some(true)), &wired),
            ContentType::HighlightOrReplay
        );
        assert_eq!(
            classify(&cand(dec, false, Some(false)), &wired),
            ContentType::Other
        );
        assert_eq!(
            classify(&cand(dec, false, None), &wired),
            ContentType::Unknown
        );
        assert_eq!(
            classify(&cand(DetectionMode::DataOnly, false, Some(true)), &wired),
            ContentType::Unknown
        );
        let mut brk = cand(dec, true, None);
        brk.break_state = BreakState::Break;
        assert_eq!(classify(&brk, &wired), ContentType::Other);
    }

    #[test]
    fn the_watermark_stub_never_reports_a_highlight() {
        let stub = ContentConfig::default();
        assert_eq!(stub.watermark, WatermarkSource::Unavailable);
        let c = cand(DetectionMode::DataAndScorebug, false, Some(true));
        assert_eq!(classify(&c, &stub), ContentType::Unknown);
    }

    #[test]
    fn smoothing_needs_a_sustained_signal_but_a_commercial_is_immediate() {
        let mut t = ContentTracker::default();
        let live = ContentType::LiveGameplay;
        let hl = ContentType::HighlightOrReplay;
        assert_eq!(t.update(0, live, 0, 1_500), live);
        // A one-sample flicker does not change the class.
        assert_eq!(t.update(0, hl, 1_000, 1_500), live);
        assert_eq!(t.update(0, live, 1_500, 1_500), live);
        // A sustained change does.
        assert_eq!(t.update(0, hl, 2_000, 1_500), live);
        assert_eq!(t.update(0, hl, 3_000, 1_500), live);
        assert_eq!(t.update(0, hl, 3_500, 1_500), hl);
        assert_eq!(
            t.update(0, ContentType::Other, 3_600, 1_500),
            ContentType::Other
        );
        // Back from the break: at once.
        assert_eq!(t.update(0, live, 3_700, 1_500), live);
    }

    #[test]
    fn multipliers_and_tie_break_rank() {
        let cfg = ContentConfig::default();
        assert_eq!(ContentType::HighlightOrReplay.multiplier(&cfg), 0.55);
        assert!(ContentType::LiveGameplay.rank() < ContentType::HighlightOrReplay.rank());
    }
}
