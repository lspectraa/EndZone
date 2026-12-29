//! On-screen watermark reading for a decoded tile (SPEC v1.1 §2.3, §2.5, §3.8, §7).
//!
//! Two cues, both read from the frames the tile already samples for the break detector:
//!
//! 1. **Tags.** A REPLAY, HIGHLIGHT(S) or LIVE word in the top or bottom band, on a plate that
//!    held still since the previous frame (a tag is an overlay; text on a moving picture is
//!    not one). The system text engine's words are used when the shell supplied them;
//!    otherwise the built-in bitmap reader reads the two bands.
//! 2. **The network mark.** A compact corner graphic that holds still while the scorebug is up
//!    is learned as the broadcaster's watermark. The scorebug's own box is left out, so the
//!    mark is never the scorebug. Every later frame scores it by masked normalized correlation.
//!    Broadcasts drop the scorebug for a replay or a highlight and keep this mark; a commercial
//!    drops both. A learned mark that goes missing while the scorebug is still up was part of
//!    the picture, not a watermark, and is forgotten. A mark the picture shows through never
//!    holds still; [`see_through`] finds and reads that one by its outline.
//!
//! [`WatermarkTracker`] turns the per-frame reads into a state with a confidence: a running
//! average per cue, enter / exit thresholds, and a hold time before a new state is reported,
//! so one odd frame never flips it. A tile with no recent frame reads Unknown with confidence 0.
//!
//! No templates of real marks ship with the app: the network mark is learned from the stream
//! itself, and the tag words are plain English.

use super::picture::{
    box_stable, rects_overlap, stable_plate, word_px, Glyph, Mark, PxBox, ScreenWord,
};
use super::scorebug::GrayFrame;
use super::text;
use crate::director::config::WatermarkConfig;
use crate::model::Millis;
use see_through::SeeThroughMarks;
use serde::{Deserialize, Serialize};

mod see_through;

/// An on-screen tag word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tag {
    Live,
    Replay,
    Highlight,
}

impl Tag {
    const ALL: [Tag; 3] = [Tag::Live, Tag::Replay, Tag::Highlight];

    fn idx(self) -> usize {
        match self {
            Tag::Live => 0,
            Tag::Replay => 1,
            Tag::Highlight => 2,
        }
    }
}

/// The words a tag may read as. Plurals and the common "instant replay" split are covered by
/// matching each word on its own.
const TAG_WORDS: [(&str, Tag); 5] = [
    ("REPLAY", Tag::Replay),
    ("REPLAYS", Tag::Replay),
    ("HIGHLIGHT", Tag::Highlight),
    ("HIGHLIGHTS", Tag::Highlight),
    ("LIVE", Tag::Live),
];

/// One frame's evidence. `Default` is "nothing read".
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkRead {
    /// A tag word on a still plate, with how well it matched (0–1).
    #[serde(default)]
    pub tag: Option<(Tag, f32)>,
    /// How clearly the learned network mark is on screen (0 gone – 1 there). `None` while no
    /// mark has been learned, or the frame can't be scored.
    #[serde(default)]
    pub network: Option<f32>,
}

/// What the watermark reader reports for a tile.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Watermark {
    /// No usable reading: no recent frame, nothing learned yet, or the cues disagree.
    #[default]
    Unknown,
    /// A LIVE tag.
    Live,
    /// A REPLAY tag.
    Replay,
    /// A HIGHLIGHT(S) tag.
    Highlight,
    /// The learned network mark is on screen and no tag is.
    Network,
    /// The learned network mark is gone and no tag is on screen.
    Clear,
}

/// A state plus how sure the reader is of it (0–1). Unknown carries 0.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkSignal {
    pub state: Watermark,
    pub confidence: f32,
}

/// Per-tile smoothing of [`MarkRead`]s into a [`WatermarkSignal`].
#[derive(Debug, Clone, Default)]
pub struct WatermarkTracker {
    /// Running confidence per tag (index [`Tag::idx`]).
    tag_conf: [f32; 3],
    /// Running presence of the network mark, once one has been learned.
    net_conf: Option<f32>,
    tag: Option<Tag>,
    net: Option<bool>,
    tag_pending: Option<(Option<Tag>, Millis)>,
    net_pending: Option<(Option<bool>, Millis)>,
    last: Option<Millis>,
    /// Commercial samples with the learned mark gone, and with it still up.
    break_gone: u16,
    break_up: u16,
}

/// Commercial samples without the mark before it is trusted to leave for commercials.
const MARK_LEAVES_MIN: u16 = 3;

impl WatermarkTracker {
    /// Fold in one frame's read at `now` and return the state.
    pub fn update(
        &mut self,
        read: &MarkRead,
        now: Millis,
        cfg: &WatermarkConfig,
    ) -> WatermarkSignal {
        let a = cfg.smoothing.clamp(0.05, 1.0);
        let (enter, exit) = cfg.thresholds();
        for t in Tag::ALL {
            let e = match read.tag {
                Some((tag, s)) if tag == t => s.clamp(0.0, 1.0),
                _ => 0.0,
            };
            let c = &mut self.tag_conf[t.idx()];
            *c += a * (e - *c);
        }
        if let Some(p) = read.network {
            // Start from "can't tell", so a fresh mark needs a few frames like everything else.
            let c = self.net_conf.unwrap_or(0.5);
            self.net_conf = Some(c + a * (p.clamp(0.0, 1.0) - c));
        }

        // Tags: keep the current one while it is above `exit` and no other tag is clearly
        // stronger; otherwise the strongest tag above `enter`, else none.
        let best = Tag::ALL
            .into_iter()
            .max_by(|x, y| self.tag_conf[x.idx()].total_cmp(&self.tag_conf[y.idx()]))
            .unwrap_or(Tag::Live);
        let best_conf = self.tag_conf[best.idx()];
        let want_tag = match self.tag {
            Some(t)
                if self.tag_conf[t.idx()] >= exit
                    && !(best != t && best_conf >= enter && best_conf > self.tag_conf[t.idx()]) =>
            {
                Some(t)
            }
            _ => (best_conf >= enter).then_some(best),
        };
        self.tag = settle(self.tag, want_tag, &mut self.tag_pending, now, cfg.hold_ms);

        let want_net = match (self.net, self.net_conf) {
            (_, None) => None,
            (Some(true), Some(c)) if c >= exit => Some(true),
            (Some(false), Some(c)) if c <= 1.0 - exit => Some(false),
            (_, Some(c)) if c >= enter => Some(true),
            (_, Some(c)) if c <= 1.0 - enter => Some(false),
            _ => None,
        };
        self.net = settle(self.net, want_net, &mut self.net_pending, now, cfg.hold_ms);
        self.last = Some(now);
        self.signal(now, u64::MAX)
    }

    /// The first frame after the samples stopped for a while (ez-006): the smoothing starts
    /// over, so a tag or a mark seen before the gap does not carry into the frames after it.
    /// Whether this stream's mark leaves for commercials is a fact about the stream and stays.
    pub fn restart(&mut self) {
        *self = Self {
            break_gone: self.break_gone,
            break_up: self.break_up,
            ..Self::default()
        };
    }

    /// One sample taken during a commercial: whether the learned network mark was on screen
    /// (`None`: no mark learned, or the frame can't tell).
    pub fn note_break_sample(&mut self, mark_up: Option<bool>) {
        match mark_up {
            Some(true) => self.break_up = self.break_up.saturating_add(1),
            Some(false) => self.break_gone = self.break_gone.saturating_add(1),
            None => {}
        }
    }

    /// The mark leaves for commercials on this stream: it was gone on at least
    /// [`MARK_LEAVES_MIN`] commercial samples, and on at least as many as it stayed up. Only
    /// then does the mark alone, with no scorebug, mean a highlight. A restreamer's watermark,
    /// a channel that keeps its bug on ads, or an edge graphic learned as the mark stays up
    /// through commercials and never qualifies (SPEC §2.3).
    pub fn mark_leaves_for_breaks(&self) -> bool {
        self.break_gone >= MARK_LEAVES_MIN && self.break_gone >= self.break_up
    }

    /// The reported state at `now`. No frame for `stale_ms`: Unknown.
    pub fn signal(&self, now: Millis, stale_ms: u64) -> WatermarkSignal {
        if self.last.is_none_or(|t| now.saturating_sub(t) > stale_ms) {
            return WatermarkSignal::default();
        }
        if let Some(t) = self.tag {
            return WatermarkSignal {
                state: match t {
                    Tag::Live => Watermark::Live,
                    Tag::Replay => Watermark::Replay,
                    Tag::Highlight => Watermark::Highlight,
                },
                confidence: self.tag_conf[t.idx()],
            };
        }
        match (self.net, self.net_conf) {
            (Some(true), Some(c)) => WatermarkSignal {
                state: Watermark::Network,
                confidence: c,
            },
            (Some(false), Some(c)) => WatermarkSignal {
                state: Watermark::Clear,
                confidence: 1.0 - c,
            },
            _ => WatermarkSignal::default(),
        }
    }
}

/// Hysteresis in time: a wanted change is reported once it has been wanted for `hold_ms`.
fn settle<T: PartialEq + Copy>(
    cur: T,
    want: T,
    pending: &mut Option<(T, Millis)>,
    now: Millis,
    hold_ms: u64,
) -> T {
    if want == cur {
        *pending = None;
        return cur;
    }
    match *pending {
        Some((p, since)) if p == want => {
            if now.saturating_sub(since) >= hold_ms {
                *pending = None;
                want
            } else {
                cur
            }
        }
        _ => {
            if hold_ms == 0 {
                *pending = None;
                want
            } else {
                *pending = Some((want, now));
                cur
            }
        }
    }
}

/// How well `word` reads as a tag: 1 for an exact match, less for a near miss the bitmap
/// reader or the system engine may make (one wrong letter in REPLAY, two in HIGHLIGHTS).
/// LIVE must be exact: four letters are too easy to hit by chance.
pub fn match_tag(word: &str) -> Option<(Tag, f32)> {
    let w: Vec<u8> = word
        .bytes()
        .filter(u8::is_ascii_alphabetic)
        .map(|b| b.to_ascii_uppercase())
        .collect();
    if !(4..=12).contains(&w.len()) {
        return None;
    }
    let mut best: Option<(Tag, f32)> = None;
    for (target, tag) in TAG_WORDS {
        let allowed = match target.len() {
            0..=4 => 0,
            5..=7 => 1,
            _ => 2,
        };
        let d = edit_distance(&w, target.as_bytes());
        if d > allowed {
            continue;
        }
        let s = 1.0 - d as f32 / target.len() as f32;
        if best.is_none_or(|(_, b)| s > b) {
            best = Some((tag, s));
        }
    }
    best
}

fn edit_distance(a: &[u8], b: &[u8]) -> usize {
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut row = vec![0; b.len() + 1];
    for (i, ca) in a.iter().enumerate() {
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let sub = prev[j] + usize::from(ca != cb);
            row[j + 1] = sub.min(prev[j + 1] + 1).min(row[j] + 1);
        }
        std::mem::swap(&mut prev, &mut row);
    }
    prev[b.len()]
}

/// The bands the shell's text engine reads (src/players/hlsPlayer.ts `TOP_FRAC` /
/// `BOTTOM_FRAC`). Tags and network marks sit inside them.
const TOP_BAND: f32 = 0.35;
const BOTTOM_BAND: f32 = 0.30;

fn in_bands(b: PxBox, h: usize) -> bool {
    let mid = (b.y + b.h / 2) as f32;
    let h = h as f32;
    mid < h * TOP_BAND || mid >= h * (1.0 - BOTTOM_BAND)
}

/// The best tag among the system text engine's words. Only a word on a plate that held still
/// since `prev` counts.
pub(crate) fn tag_in_words(
    words: &[ScreenWord],
    prev: Option<&GrayFrame>,
    frame: &GrayFrame,
) -> Option<(Tag, f32)> {
    let prev = prev?;
    let mut best: Option<(Tag, f32)> = None;
    for word in words.iter().take(48) {
        let Some(at) = word_px(word, frame.width, frame.height) else {
            continue;
        };
        if !in_bands(at, frame.height) {
            continue;
        }
        let Some((tag, s)) = match_tag(&word.text) else {
            continue;
        };
        if !box_stable(prev, frame, stable_plate(at, frame.width, frame.height)) {
            continue;
        }
        if best.is_none_or(|(_, b)| s > b) {
            best = Some((tag, s));
        }
    }
    best
}

/// The best tag the built-in reader finds in the top and bottom bands.
pub(crate) fn tag_in_frame(
    prev: Option<&GrayFrame>,
    frame: &GrayFrame,
    learned: &[Option<Glyph>; 10],
) -> Option<(Tag, f32)> {
    let prev = prev?;
    let (w, h) = (frame.width, frame.height);
    if w < 16 || h < 12 || prev.width != w || prev.height != h {
        return None;
    }
    let top_h = ((h as f32 * TOP_BAND) as usize).max(1);
    let bot_y = ((h as f32 * (1.0 - BOTTOM_BAND)) as usize).min(h - 1);
    let mut best: Option<(Tag, f32)> = None;
    for (y0, bh) in [(0usize, top_h), (bot_y, h - bot_y)] {
        let crop = frame.crop_px(0, y0, w, bh);
        for (word, at) in words_of(&text::tokens(&crop, learned)) {
            let Some((tag, s)) = match_tag(&word) else {
                continue;
            };
            let at = PxBox {
                x: at.x,
                y: at.y + y0,
                w: at.w,
                h: at.h,
            };
            if !box_stable(prev, frame, stable_plate(at, w, h)) {
                continue;
            }
            if best.is_none_or(|(_, b)| s > b) {
                best = Some((tag, s));
            }
        }
    }
    best
}

/// Group characters into words: same line, similar height, small gaps.
fn words_of(tokens: &[text::Token]) -> Vec<(String, PxBox)> {
    let mut lines: Vec<Vec<text::Token>> = Vec::new();
    for t in tokens {
        let line = lines.iter_mut().find(|l| {
            let f = l[0];
            let mid = |k: &text::Token| k.y * 2 + k.h;
            mid(&f).abs_diff(mid(t)) <= f.h.max(t.h) && t.h * 10 >= f.h * 7 && f.h * 10 >= t.h * 7
        });
        match line {
            Some(l) => l.push(*t),
            None => lines.push(vec![*t]),
        }
    }
    let mut out = Vec::new();
    for mut line in lines {
        line.sort_by_key(|t| t.x);
        let mut word = String::new();
        let mut at: Option<PxBox> = None;
        let mut last_end = 0usize;
        for t in line {
            let gap_ok = at.is_some_and(|_| t.x <= last_end + t.w.max(t.h / 2).max(2));
            if !gap_ok && !word.is_empty() {
                out.push((std::mem::take(&mut word), at.take().unwrap_or(PxBox::ZERO)));
            }
            word.push(t.ch);
            at = Some(match at {
                None => PxBox {
                    x: t.x,
                    y: t.y,
                    w: t.w,
                    h: t.h,
                },
                Some(b) => {
                    let x1 = (b.x + b.w).max(t.x + t.w);
                    let y0 = b.y.min(t.y);
                    let y1 = (b.y + b.h).max(t.y + t.h);
                    PxBox {
                        x: b.x,
                        y: y0,
                        w: x1 - b.x,
                        h: y1 - y0,
                    }
                }
            });
            last_end = t.x + t.w;
        }
        if !word.is_empty() {
            out.push((word, at.unwrap_or(PxBox::ZERO)));
        }
    }
    out
}

/// Frames in a row a corner graphic must hold still, with the scorebug up, before it is taken
/// as the network mark.
const NET_LEARN_FRAMES: u8 = 5;
/// Correlation that counts as the same graphic while learning (`score_marks` "strong" is 0.72).
const NET_SAME: f32 = 0.8;
/// At or below this correlation the mark is gone; at or above `NET_HERE` it is there.
const NET_GONE: f32 = 0.45;
const NET_HERE: f32 = 0.8;
/// Frames in a row with the scorebug up and the learned mark missing before it is forgotten.
const NET_DROP_MISSES: u8 = 4;
const NET_MAX: usize = 2;

/// The learned network mark(s) of one stream.
#[derive(Debug, Clone, Default)]
pub(super) struct NetworkMarks {
    learned: Vec<(Mark, u8)>,
    pending: Vec<(Mark, u8)>,
    /// Marks the picture shows through. Their pixels never hold, so they are found another way.
    see_through: SeeThroughMarks,
}

/// The correlation of `mark` on `frame`, `None` when it can't be scored. A picture that is light
/// where the mark is dark scores below 0: that is a frame without the mark, not an unread one.
fn correlation(mark: &Mark, frame: &GrayFrame) -> Option<f32> {
    let s = mark.score(frame);
    (s > -1.0).then_some(s)
}

impl NetworkMarks {
    pub(super) fn clear(&mut self) {
        self.learned.clear();
        self.pending.clear();
        self.see_through = SeeThroughMarks::default();
    }

    /// Score the learned mark on `frame` (presence 0–1) and keep learning while the scorebug is
    /// up. `exclude` is the scorebug's area.
    pub(super) fn observe(
        &mut self,
        prev: Option<&GrayFrame>,
        frame: &GrayFrame,
        bug_up: bool,
        exclude: &[PxBox],
    ) -> Option<f32> {
        for (mark, misses) in &mut self.learned {
            let score = correlation(mark, frame);
            if let Some(s) = score.filter(|_| bug_up) {
                *misses = if s <= NET_GONE {
                    misses.saturating_add(1)
                } else {
                    0
                };
            }
        }
        self.learned.retain(|(_, m)| *m < NET_DROP_MISSES);
        if !bug_up || self.see_through.found() {
            // Only a frame with the game's scorebug up may teach the mark: never a commercial.
            // Once a see-through mark is known, there is no other to look for.
            self.pending.clear();
        } else if self.learned.len() < NET_MAX {
            if let Some(prev) = prev {
                self.learn(prev, frame, exclude);
            }
        }
        let solid = self
            .learned
            .iter()
            .filter_map(|(m, _)| correlation(m, frame))
            .reduce(f32::max)
            .map(|s| ((s - NET_GONE) / (NET_HERE - NET_GONE)).clamp(0.0, 1.0));
        let see_through = self.see_through.observe(prev, frame, bug_up, exclude);
        solid.into_iter().chain(see_through).reduce(f32::max)
    }

    fn learn(&mut self, prev: &GrayFrame, frame: &GrayFrame, exclude: &[PxBox]) {
        let mut next = Vec::new();
        for cand in corner_candidates(prev, frame, exclude) {
            let known = self
                .learned
                .iter()
                .any(|(m, _)| rects_overlap(m.x, m.y, m.w, m.h, cand.px_box()));
            if known {
                continue;
            }
            let hits = self
                .pending
                .iter()
                .find(|(m, _)| {
                    rects_overlap(m.x, m.y, m.w, m.h, cand.px_box()) && m.score(frame) >= NET_SAME
                })
                .map_or(1, |(_, n)| n.saturating_add(1));
            if hits >= NET_LEARN_FRAMES && self.learned.len() < NET_MAX {
                self.learned.push((cand, 0));
            } else {
                next.push((cand, hits));
            }
        }
        self.pending = next;
    }
}

/// Compact graphics in the four corners that held still since `prev`, outside `exclude`.
/// Unlike the scorebug fallback, the bottom rows count (a network mark often sits there), but
/// a row that is mostly still ink is a bar, not a mark.
fn corner_candidates(prev: &GrayFrame, curr: &GrayFrame, exclude: &[PxBox]) -> Vec<Mark> {
    let (w, h) = (curr.width, curr.height);
    if prev.width != w || prev.height != h || w < 16 || h < 12 {
        return Vec::new();
    }
    let cw = (w / 4).max(8);
    let ch = (h / 4).max(6);
    let windows = [
        (0usize, 0usize, cw, ch),
        (w - cw, 0, cw, ch),
        (0, h - ch, cw, ch),
        (w - cw, h - ch, cw, ch),
    ];
    super::picture::corner_components(prev, curr, &windows, exclude, 4, 15.0)
        .into_iter()
        .filter(|m| {
            !exclude
                .iter()
                .any(|b| rects_overlap(m.x, m.y, m.w, m.h, *b))
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod scenes;
#[cfg(test)]
mod tests;
