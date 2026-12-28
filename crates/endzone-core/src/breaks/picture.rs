//! Picture watch for a decoded tile.
//!
//! A freeze-frame of a stream the app decodes itself (never a provider window) is used two ways:
//!
//! 1. **Delay.** The game clock is a small bright cluster that changes about once a second. The
//!    ones digit is watched until a tens rollover labels the glyphs, then the reading is lined
//!    up with the scoreboard history. That lag is the stream delay.
//! 2. **Breaks.** A scorebug is a patch along the top or the bottom edge that shows a number
//!    and held still. Letters (a team mark, a period) may be there and are not required.
//!    A number on pixels that moved is not a scorebug, and a still patch with no number is
//!    not one either. The plate around the glyphs is what has to hold still, so a ticking
//!    clock does not erase the bug. A glass scorebug is different: the panel is translucent,
//!    so the picture shows through and the plate moves, while the bright clock strokes stay
//!    in place. Those held strokes count as the scorebug too. When the shell supplies a read from the system text
//!    engine, that read is the number, the clock, and the score. Under a minute the
//!    bug often writes `:51` with no leading zero, and the text engine may drop that
//!    colon and return `51`. The colon is put back only when the picture shows one
//!    packed against those digits. A nearby number, such as the play clock, stays out
//!    unless it is packed against the colon the same way. Two times in one read
//!    (the game clock and a shot or play clock) keep the time nearer the feed. The
//!    built-in reader runs only for a frame that arrived with no read. Once the box is
//!    known it is saved on the tile, and later samples read only that area of the stream.
//!    A readable clock, a score that belongs to this game, or overtime with no clock
//!    (football: "OT", "2OT", "2nd OT", "overtime") means the graphic is still up.
//! 3. **The game clock decides** (ADR-007, 2026-12-05). The number rule above holds only until
//!    the stream is *clocked*: its game clock was seen running ([`CLOCK_TICKS`] reads that
//!    moved by 1–[`CLOCK_JUMP`] s on a still plate). Baseball never becomes clocked
//!    ([`PictureWatch::set_game_clock`]). On a clocked stream the scorebug is on only with
//!    - the game clock: running, stopped (timeouts keep it) or 0:00;
//!    - a halftime mark, or an overtime mark (football overtime has no clock);
//!    - a score pair that is not lower than the last score read beside the clock (the engine
//!      checks it against this game's totals in [`game_graphic_on`]).
//!
//!    Any other text, digits included ("SAVE 25%", a phone number), is a missing scorebug.
//!    A time is the game clock when it is within [`CLOCK_JUMP`] s of the last game clock, the
//!    period moved forward, it is within [`CLOCK_JUMP`] s of the feed clock at the stream
//!    delay, or a second read moved from it. A promo time ("SAT 7:30") never moves, so after
//!    one read it is dropped. The desktop's system read, the built-in reader and the phone's
//!    ML Kit words all take this path.
//!
//! Samples that are unreadable are skipped. A miss is reported only after a scorebug has been
//! learned and then fails these checks.

use crate::breaks::ink::{count_pairs, Mask, Shape, Shapes, Touch};
use crate::breaks::scorebug::GrayFrame;
use crate::breaks::text::{self, CropText, Page};
#[cfg(test)]
pub(crate) use crate::breaks::text::{paint_face, Face};
use crate::breaks::watermark::{self, MarkRead, NetworkMarks};
use crate::model::{BugBox, Millis};
use serde::{Deserialize, Serialize};

const BAR_FROM: f32 = 0.82;
const MATCH_DIST: u32 = 6;
/// Live samples of the same scorebug before its box is memorized.
const BUG_LOCK: u16 = 10;
/// Seconds a game clock may move between two reads and still be the same clock.
const CLOCK_JUMP: u32 = 20;
/// Reads with the game clock moving (1–[`CLOCK_JUMP`] s) before the stream counts as clocked.
const CLOCK_TICKS: u8 = 2;
/// A 192-wide grab shrinks a broadcast digit to a couple of pixels, and `0` / `8` become
/// the same glyph. 640 keeps a 1080p clock near the size the reader is tested at.
const MAX_W: usize = 640;
const MAX_H: usize = 400;

pub(crate) type Glyph = u128;

#[derive(Debug, Clone, Copy)]
pub(super) struct PxBox {
    pub(super) x: usize,
    pub(super) y: usize,
    pub(super) w: usize,
    pub(super) h: usize,
}

impl PxBox {
    pub(super) const ZERO: PxBox = PxBox {
        x: 0,
        y: 0,
        w: 0,
        h: 0,
    };
}

#[derive(Debug, Clone)]
pub(super) struct Mark {
    pub(super) x: usize,
    pub(super) y: usize,
    pub(super) w: usize,
    pub(super) h: usize,
    pix: Vec<u8>,
    use_px: Vec<bool>,
}

impl Mark {
    pub(super) fn px_box(&self) -> PxBox {
        PxBox {
            x: self.x,
            y: self.y,
            w: self.w,
            h: self.h,
        }
    }

    /// `-1` when this frame can't be scored. Otherwise normalized correlation on the
    /// unmasked pixels.
    pub(super) fn score(&self, frame: &GrayFrame) -> f32 {
        if self.x + self.w > frame.width || self.y + self.h > frame.height {
            return -1.0;
        }
        let crop = frame.crop_px(self.x, self.y, self.w, self.h);
        masked_ncc(&self.pix, &crop.pixels, &self.use_px)
    }
}

#[derive(Debug, Clone)]
pub struct PictureUpdate {
    pub bug_present: Option<bool>,
    pub clock_secs: Option<u32>,
    /// Away and home totals read from the scorebug.
    pub score: Option<(u16, u16)>,
    /// Scorebug box in normalized frame coordinates, once its position on the stream is known.
    pub bug_box: Option<BugBox>,
    /// Period read from the scorebug (`1st`, `Q3`, …).
    pub period: Option<u8>,
    /// Overtime index when the scorebug says OT (`1` for the first extra period).
    pub overtime: Option<u8>,
    /// The scorebug reads as a halftime.
    pub halftime: bool,
    /// The clock was read inside the locked scorebug box, not from another graphic.
    pub clock_in_box: bool,
    /// This stream's scorebug carries a running game clock, so only the clock, a halftime
    /// mark, overtime or this game's score mean the graphic is up (see the module docs).
    pub clock_expected: bool,
    /// Watermark evidence on this frame: a REPLAY / HIGHLIGHT / LIVE tag and the learned
    /// network mark ([`watermark`]).
    pub mark: MarkRead,
}

/// Per-tile memory of the clock font, the compact marks, and the saved scorebug box.
/// The box is also stored on the tile so the next session reads the same area.
#[derive(Debug, Clone, Default)]
pub struct PictureWatch {
    prev: Option<GrayFrame>,
    clock: Option<PxBox>,
    marks: Vec<Mark>,
    protos: [Option<Glyph>; 10],
    ones_hist: Vec<Glyph>,
    last_slots: Vec<Glyph>,
    seen: bool,
    confident: bool,
    pending_delay: Option<u64>,
    samples: u16,
    /// Frames in a row with almost no pixel change. A busy picture is not "game off".
    quiet: u16,
    /// How many reads in a row returned the same clock. A stuck clock is not a game in progress.
    same_clock: u16,
    last_clock: Option<u32>,
    /// Last compact clock along the top or bottom edge. A second look at the same box
    /// can replace a template that never matched the picture.
    edge_seen: Option<PxBox>,
    /// Live samples of this scorebug. A commercial does not add one.
    bug_hits: u16,
    /// After [`BUG_LOCK`] live samples, searches stay inside this box.
    locked: Option<PxBox>,
    /// Normalized scorebug box for this stream. Later checks read only this area.
    saved: Option<BugBox>,
    /// Last text box, so a moving graphic does not lock on the first sample.
    text_at: Option<PxBox>,
    /// A number has already been read on this stream, so a later frame with none is a miss.
    saw_number: bool,
    /// Recent stream-delay samples, oldest first. The tile uses their average.
    delay_samples: Vec<u64>,
    /// Last clock, period, overtime, and halftime read off the scorebug.
    screen_clock: Option<u32>,
    /// A reading that jumped too far to trust. A second reading near it is accepted.
    clock_hold: Option<u32>,
    screen_period: Option<u8>,
    screen_ot: Option<u8>,
    screen_half: bool,
    /// A corner watermark has to hold still for a few frames before it counts.
    pending_marks: Vec<(Mark, u8)>,
    /// `Some(true)` while the scorebug's numbers are on screen.
    /// `Some(false)` after the scorebug was learned and the numbers left, or after eight
    /// quiet frames with nothing learned. `None` while the picture is still moving and
    /// no scorebug has been learned.
    game_on: Option<bool>,
    /// The broadcaster's corner mark, learned while the scorebug is up.
    network: NetworkMarks,
    /// Reads where the game clock moved by 1–[`CLOCK_JUMP`] s on a detected scorebug.
    clock_ticks: u8,
    /// This scorebug carries a running game clock. From then on other text is not the graphic.
    clocked: bool,
    /// The sport has no game clock (baseball), so the stream never becomes clocked.
    no_game_clock: bool,
    /// Last accepted game clock. Unlike `screen_clock` it is kept through a commercial, so a
    /// stopped clock that comes back matches it and a promo time does not.
    game_clock: Option<u32>,
    /// Last overtime mark shown on the player score. Kept when a later frame cannot read
    /// the scorebug, so the clock does not jump to the feed.
    held_ot: Option<u8>,
    /// Last halftime mark shown on the player score. Kept the same way as `held_ot`.
    held_half: bool,
    /// Last score read beside the game clock.
    game_score: Option<(u16, u16)>,
}

impl PictureWatch {
    pub fn seen(&self) -> bool {
        self.seen
    }

    /// Whether this sport has a game clock. Baseball does not (a pitch clock comes and goes), so
    /// its streams keep the number-on-a-still-plate rule and never become clocked.
    pub fn set_game_clock(&mut self, has: bool) {
        self.no_game_clock = !has;
        if !has {
            self.clocked = false;
            self.clock_ticks = 0;
        }
    }

    /// The game clock has been seen running on this stream's scorebug.
    pub fn clocked(&self) -> bool {
        self.clocked
    }

    /// Whether the picture shows the game. A moving picture with no learned mark stays
    /// `None` so a top scoreboard that is not a corner clock is not treated as a break.
    pub fn game_on(&self) -> Option<bool> {
        self.game_on
    }

    /// The on-screen clock has read the same time for long enough that it is not running.
    pub fn clock_stuck(&self) -> bool {
        self.same_clock >= 20
    }

    /// The broadcast has left the game: the picture went quiet, or the clock stopped.
    pub fn broadcast_over(&self) -> bool {
        self.game_on == Some(false) || self.clock_stuck()
    }

    pub fn confident(&self) -> bool {
        self.confident
    }

    /// Use a scorebug box saved for this stream. Later samples read only that area.
    pub fn recall(&mut self, bug_box: BugBox) {
        if self.saved.is_none() && bug_box.w > 0.01 && bug_box.h > 0.01 {
            self.saved = Some(bug_box);
        }
    }

    /// This is the first sample after the samples stopped for a while: the window was hidden
    /// or minimized, the machine slept, or the player stalled (ez-006). Every count of frames
    /// "in a row" starts over, so what the next frames show is judged on its own. What was
    /// learned about the stream stays: the scorebug box, the clock font, the network mark and
    /// the delay. So does the previous frame: an older frame of the same stream still shows
    /// where the clock moved, so the first sample back can read it.
    pub fn restart_after_gap(&mut self) {
        self.quiet = 0;
        self.same_clock = 0;
        self.clock_hold = None;
        self.pending_marks.clear();
    }

    /// The user asked to follow the picture again, so the next samples may move the delay.
    pub fn follow_again(&mut self) {
        self.pending_delay = None;
        self.delay_samples.clear();
        self.confident = false;
    }

    /// Fold one delay reading into the rolling average. A sample more than 15 s from
    /// the current average is dropped. Returns the average once two readings agree.
    pub fn note_delay(&mut self, sample: u64) -> Option<u64> {
        if sample > crate::model::MAX_STREAM_DELAY_MS {
            return self.delay_average();
        }
        if let Some(avg) = self.delay_average() {
            if sample.abs_diff(avg) > 15_000 {
                return Some(avg);
            }
        }
        self.delay_samples.push(sample);
        if self.delay_samples.len() > 8 {
            self.delay_samples.remove(0);
        }
        if self.delay_samples.len() >= 2 {
            self.confident = true;
            self.delay_average()
        } else {
            None
        }
    }

    fn delay_average(&self) -> Option<u64> {
        if self.delay_samples.len() < 2 {
            return None;
        }
        let sum: u64 = self.delay_samples.iter().sum();
        Some(sum / self.delay_samples.len() as u64)
    }

    /// The scorebug still shows the game, so the stream has not reached a break.
    ///
    /// A clock that is still counting does that. Football overtime does not put a clock
    /// on the scorebug; the overtime mark means the graphic is still the game.
    pub fn stream_still_playing(&self) -> bool {
        if self.screen_half {
            return false;
        }
        if self.screen_clock.is_some_and(|s| s > 0) {
            return true;
        }
        self.screen_ot.is_some()
    }

    /// Period last read from the scorebug.
    pub fn screen_period(&self) -> Option<u8> {
        self.screen_period
    }

    /// Seconds last read from the scorebug clock.
    pub fn screen_clock_secs(&self) -> Option<u32> {
        self.screen_clock
    }

    /// Clock for the player score. The live read when this frame had one, otherwise the
    /// last clock accepted from the stream.
    pub fn display_clock_secs(&self) -> Option<u32> {
        self.screen_clock.or(self.game_clock)
    }

    /// Overtime index last read from the scorebug. `1` is the first extra period.
    pub fn screen_overtime(&self) -> Option<u8> {
        self.screen_ot
    }

    /// Overtime for the player score, including the last mark when this frame missed it.
    pub fn display_overtime(&self) -> Option<u8> {
        self.screen_ot.or(self.held_ot)
    }

    /// The scorebug read as a halftime.
    pub fn screen_halftime(&self) -> bool {
        self.screen_half
    }

    /// Halftime for the player score, including the last mark when this frame missed it.
    pub fn display_halftime(&self) -> bool {
        self.screen_half || self.held_half
    }

    /// Keep the previous clock when one sample jumps. A new period may jump, and a
    /// second sample near the new time means the clock really moved.
    fn accept_clock(&mut self, secs: u32, period_changed: bool) -> u32 {
        const JUMP: u32 = CLOCK_JUMP;
        let Some(prev) = self.screen_clock else {
            self.clock_hold = None;
            return secs;
        };
        if period_changed || secs.abs_diff(prev) <= JUMP {
            self.clock_hold = None;
            return secs;
        }
        if self
            .clock_hold
            .is_some_and(|held| secs.abs_diff(held) <= JUMP)
        {
            self.clock_hold = None;
            return secs;
        }
        self.clock_hold = Some(secs);
        prev
    }

    /// The game clock on a clocked stream. A time counts when it is within [`CLOCK_JUMP`] s of
    /// the last game clock (the clock stops for a commercial, so the return matches), the
    /// period moved on, it is within [`CLOCK_JUMP`] s of the feed clock at this stream's delay,
    /// or a second read moved from it (a running clock). Right after a frame that showed the
    /// scorebug, one read that jumped keeps the previous time, as on any stream (a misread or a
    /// gap between samples). Past that, a time that does not move (a promo's "SAT 7:30", a
    /// channel number read as a time) is held and left out of the update: `None`.
    fn accept_game_clock(
        &mut self,
        secs: u32,
        period_moved: bool,
        feed: Option<u32>,
    ) -> Option<u32> {
        let near = |a: u32, b: u32| a.abs_diff(b) <= CLOCK_JUMP;
        let moved_on = self
            .clock_hold
            .is_some_and(|held| held != secs && near(held, secs));
        let ok = self.game_clock.is_none_or(|prev| near(prev, secs))
            || period_moved
            || feed.is_some_and(|f| near(f, secs))
            || moved_on;
        if ok {
            self.clock_hold = None;
            return Some(secs);
        }
        let first_jump = self.clock_hold.is_none();
        self.clock_hold = Some(secs);
        self.screen_clock.filter(|_| first_jump)
    }

    /// A score with no game clock beside it, on a clocked stream. A scorebug's totals only go
    /// up, so a pair below the last score read beside the clock is some other graphic's
    /// numbers ("2 FOR $5"). Whether the totals are this game's is checked against the feed by
    /// [`game_graphic_on`].
    fn score_fits(&self, read: (u16, u16)) -> bool {
        self.game_score
            .is_none_or(|(away, home)| read.0 >= away && read.1 >= home)
    }

    pub fn push(&mut self, frame: &GrayFrame) -> PictureUpdate {
        self.push_read(frame, None, None)
    }

    /// One frame. `read` is the system text engine's words, normalized to the picture.
    /// When it is present, those words are the numbers and the clock, and the built-in
    /// reader does not fill in a number the engine did not find.
    ///
    /// `feed_clock` is the feed's game clock in seconds. It is used only when the
    /// picture shows more than one time, to keep the one nearer the feed.
    pub fn push_read(
        &mut self,
        frame: &GrayFrame,
        read: Option<&[ScreenWord]>,
        feed_clock: Option<u32>,
    ) -> PictureUpdate {
        self.seen = true;
        self.samples = self.samples.saturating_add(1);
        // A size change (adaptive bitrate) must drop the previous frame too. Keeping it
        // and clearing only the marks makes the next corner search index off the end.
        // The saved box is normalized, so it still names the same area of the stream.
        if self
            .prev
            .as_ref()
            .is_some_and(|p| p.width != frame.width || p.height != frame.height)
        {
            self.clear_geometry();
            self.prev = None;
        }
        self.apply_saved(frame.width, frame.height);
        // A learned clock glyph is not proof of a scorebug. Only a read number, or a
        // box saved from one, can make a later miss mean the graphic left.
        let knew_scorebug = self.saw_number || self.saved.is_some();
        let changed = self
            .prev
            .as_ref()
            .map(|p| changed_pixels(p, frame))
            .unwrap_or(0);
        if changed < 8 {
            self.quiet = self.quiet.saturating_add(1);
        } else {
            self.quiet = 0;
        }
        // Keep looking until a top or bottom mark matches. After that, check again about
        // every 30 samples so a moved scorebug is picked up. Once the box is memorized,
        // those checks stay inside it. A template that does not match is replaced only
        // once the same edge clock has been seen twice, so one cutaway does not become
        // the new game.
        let region = self.locked;
        // The same marks on the same frame have the same score, so it is only taken again when
        // the marks change.
        let mut marks_up = score_marks(&self.marks, frame);
        let marks_hold = marks_up == Some(true);
        let relocate = region.is_none() && marks_hold && self.samples.is_multiple_of(30);
        if !marks_hold || relocate {
            if let Some(prev) = &self.prev {
                if let Some(clock) = find_clock_in(prev, frame, region) {
                    let edge = is_edge(clock.y + clock.h / 2, frame.height);
                    let clock_crop = frame.crop_px(clock.x, clock.y, clock.w, clock.h);
                    let clock_has_number = text::read_crop(&clock_crop, &self.protos).digits >= 1;
                    let already = self
                        .clock
                        .is_some_and(|old| rects_overlap(old.x, old.y, old.w, old.h, clock));
                    // The broadcast font is not the built-in one. A system read of a time
                    // on this cluster (a scorebug hung in the top middle) is the number.
                    let ocr_hit = read.is_some_and(|words| ocr_marks_clock(words, frame, clock));
                    // Players and the crowd move along the edge too. A cluster with no
                    // number is not the game clock, so it cannot become the scorebug.
                    if edge && (clock_has_number || already || ocr_hit) {
                        let fresh = capture_marks(prev, frame, clock, region);
                        let moved = self
                            .clock
                            .is_some_and(|old| !rects_overlap(old.x, old.y, old.w, old.h, clock));
                        if moved {
                            self.bug_hits = 0;
                            self.locked = None;
                        }
                        let confirmed = self
                            .edge_seen
                            .is_some_and(|old| rects_overlap(old.x, old.y, old.w, old.h, clock));
                        let same_bug = self
                            .clock
                            .is_some_and(|old| rects_overlap(old.x, old.y, old.w, old.h, clock));
                        let weak = marks_up == Some(false);
                        let bottom = has_bottom_scorebug(&fresh, frame.width, frame.height);
                        if !fresh.is_empty()
                            && (self.marks.is_empty()
                                || (confirmed && weak && (same_bug || bottom)))
                        {
                            self.marks = fresh;
                            marks_up = score_marks(&self.marks, frame);
                        }
                        self.edge_seen = Some(clock);
                        self.clock = Some(clock);
                    }
                }
            }
        }
        if self.marks.is_empty() {
            let candidates = self
                .prev
                .as_ref()
                .map(|prev| capture_corners(prev, frame))
                .unwrap_or_default();
            self.admit_corner(candidates, frame);
            marks_up = score_marks(&self.marks, frame);
        } else {
            self.pending_marks.clear();
        }
        let learned_clock = self.clock.and_then(|clock| self.read_clock(frame, clock));
        let (text_hit, parsed, digits) = if let Some(words) = read {
            match read_scorebug(words, frame, self.locked, feed_clock) {
                Some(found) => {
                    let digits = found.hit.digits;
                    (Some(found.hit), found.line, digits)
                }
                None => (None, LineRead::default(), 0),
            }
        } else {
            let windows = match self.locked {
                Some(_) => Vec::new(),
                None => edge_windows(frame, &self.protos),
            };
            let text_hit =
                find_scorebug_text(frame, self.locked, &windows, &self.protos, feed_clock);
            let parsed = scorebug_line(
                frame,
                text_hit.as_ref().map(|h| h.at).or(self.locked),
                &windows,
                &self.protos,
                feed_clock,
            );
            let mut digits = text_hit.as_ref().map(|h| h.digits).unwrap_or(0);
            let clockless_ot = parsed.overtime.is_some() && parsed.clock.is_none();
            if parsed.clock.or(learned_clock).is_some() || parsed.score.is_some() || clockless_ot {
                digits = digits.max(1);
            }
            (text_hit, parsed, digits)
        };
        let raw_clock = if read.is_some() {
            parsed.clock
        } else {
            parsed.clock.or(learned_clock)
        };
        let period = parsed.period;
        let overtime = parsed.overtime;
        let halftime = parsed.halftime;
        // The system read is the score when the shell supplied one. The glyph reader
        // fills in only for a frame that arrived with no read.
        let score = if read.is_some() {
            parsed.score
        } else {
            parsed.score.or_else(|| self.read_score(frame, self.clock?))
        };
        let period_changed = period.is_some_and(|p| self.screen_period.is_some_and(|old| old != p))
            || overtime.is_some_and(|n| self.screen_ot.is_some_and(|old| old != n))
            || (overtime.is_some() && self.screen_ot.is_none() && self.screen_period.is_some());
        // Once the game clock has run on this scorebug, the clock decides (module docs).
        let clocked = self.clocked && !self.no_game_clock;
        let clock_secs = if clocked {
            // Periods only move forward. A promo's "1ST" does not license its time.
            let period_moved = period
                .is_some_and(|p| self.screen_period.is_some_and(|old| p > old))
                || overtime.is_some_and(|n| self.screen_ot.is_some_and(|old| n > old))
                || (overtime.is_some() && self.screen_ot.is_none() && self.screen_period.is_some());
            raw_clock.and_then(|secs| self.accept_game_clock(secs, period_moved, feed_clock))
        } else {
            // A score or a power-play clock can be tens of seconds off the game. One wild
            // sample keeps the previous time; a second sample near that new time is real.
            raw_clock.map(|secs| self.accept_clock(secs, period_changed))
        };
        // A read whose own time jumped shows the previous time (`accept_game_clock`).
        let kept_previous = clock_secs.is_some() && clock_secs != raw_clock;
        let score = if clocked && (clock_secs.is_none() || kept_previous) {
            score.filter(|pair| self.score_fits(*pair))
        } else {
            score
        };
        let marks_still = marks_up == Some(true);
        let text_still = text_hit.as_ref().is_some_and(|h| {
            self.prev.as_ref().is_some_and(|prev| {
                box_stable(prev, frame, stable_plate(h.at, frame.width, frame.height))
            })
        });
        // A translucent scorebug lets the picture move through the plate. The clock is still
        // a bright stroke that stays put, and that is enough to keep reading it.
        let glass_held = text_hit.as_ref().is_some_and(|h| {
            (h.digits >= 2 || clock_secs.is_some())
                && self
                    .prev
                    .as_ref()
                    .is_some_and(|prev| glyphs_held(prev, frame, h.at))
        });
        let stable = marks_still || text_still || glass_held;
        // Both checks are required. A ticking digit sits inside a plate that holds still.
        let number_on_plate = scorebug_detected(digits, stable);
        // On a clocked stream any other text, digits included, is a miss: a commercial's
        // "SAVE 25%" or phone number is not the scorebug.
        let game_text = clock_secs.is_some() || halftime || overtime.is_some() || score.is_some();
        let detected = if clocked {
            stable && game_text
        } else {
            number_on_plate
        };
        self.learn_clock(
            number_on_plate,
            clock_secs,
            score.filter(|_| !kept_previous),
        );
        // One stroke that happens to look like a "1" is not enough to decide the
        // graphic later left. A real scorebug shows at least two digits.
        if detected && digits >= 2 {
            self.saw_number = true;
        }
        let clock_in_box = region.is_some() && clock_secs.is_some();
        let bug_present = if detected {
            Some(true)
        } else if knew_scorebug {
            Some(false)
        } else {
            None
        };
        if bug_present == Some(true) {
            self.remember_scorebug(frame, text_hit.as_ref(), clock_secs);
        }
        // The scorebug is up and this is not a halftime mark, so a later miss should not
        // keep showing HALF from before the break.
        if bug_present == Some(true) && !halftime {
            self.held_half = false;
        }
        if bug_present == Some(false) {
            self.screen_clock = None;
            self.clock_hold = None;
            self.screen_half = false;
            self.screen_ot = None;
        } else if halftime {
            self.screen_half = true;
            self.screen_clock = None;
            self.clock_hold = None;
            self.held_half = true;
        } else if let Some(secs) = clock_secs {
            self.screen_clock = Some(secs);
            self.screen_half = false;
            self.held_half = false;
        }
        // A clocked stream takes the period only from a frame that shows the game, and not
        // from a read whose own time jumped (the previous time was kept for it).
        let period_read = !clocked || (game_text && !kept_previous);
        if let Some(n) = overtime.filter(|_| period_read) {
            self.screen_ot = Some(n);
            self.held_ot = Some(n);
            self.held_half = false;
        }
        if let Some(p) = period.filter(|_| period_read) {
            self.screen_period = Some(p);
            if overtime.is_none() {
                self.screen_ot = None;
                self.held_ot = None;
            }
        }
        if let Some(secs) = clock_secs {
            if self.last_clock == Some(secs) {
                self.same_clock = self.same_clock.saturating_add(1);
            } else {
                self.last_clock = Some(secs);
                self.same_clock = 1;
            }
        }
        if let Some(present) = bug_present {
            self.game_on = Some(present);
        } else if self.game_on.is_none() && self.quiet >= 8 {
            // A frozen picture never grows a clock, so a leftover final never learns a mark.
            // Eight quiet frames means the game is not on. A busy picture (players moving)
            // is not that: the clock search can miss a top-of-screen scoreboard.
            self.game_on = Some(false);
        }
        let mark = self.read_mark(frame, read, bug_present == Some(true));
        self.keep(frame);
        PictureUpdate {
            bug_present,
            clock_secs,
            score,
            bug_box: self.saved,
            period,
            overtime,
            halftime,
            clock_in_box,
            clock_expected: clocked,
            mark,
        }
    }

    /// The next frame is compared with this one. The buffer of the last one is used again.
    fn keep(&mut self, frame: &GrayFrame) {
        match &mut self.prev {
            Some(prev) => {
                (prev.width, prev.height) = (frame.width, frame.height);
                prev.pixels.clone_from(&frame.pixels);
            }
            None => self.prev = Some(frame.clone()),
        }
    }

    /// Remember the game clock and the score beside it. Before the stream is clocked, count
    /// reads where the clock moved by 1–[`CLOCK_JUMP`] s on a still plate with a number;
    /// [`CLOCK_TICKS`] of them make the stream clocked. A promo time never ticks.
    fn learn_clock(
        &mut self,
        number_on_plate: bool,
        clock_secs: Option<u32>,
        score: Option<(u16, u16)>,
    ) {
        let Some(secs) = clock_secs else {
            return;
        };
        if !self.clocked && !self.no_game_clock && number_on_plate {
            let moved = self
                .game_clock
                .is_some_and(|prev| (1..=CLOCK_JUMP).contains(&prev.abs_diff(secs)));
            if moved {
                self.clock_ticks = self.clock_ticks.saturating_add(1);
                self.clocked = self.clock_ticks >= CLOCK_TICKS;
            }
        }
        self.game_clock = Some(secs);
        if score.is_some() {
            self.game_score = score;
        }
    }

    /// The watermark cues on `frame`: a tag word (the system read when there is one, else the
    /// built-in reader) and the network mark, which keeps learning while the scorebug is up.
    fn read_mark(
        &mut self,
        frame: &GrayFrame,
        read: Option<&[ScreenWord]>,
        bug_up: bool,
    ) -> MarkRead {
        let (w, h) = (frame.width, frame.height);
        let exclude: Vec<PxBox> = [self.locked, self.clock, self.text_at]
            .into_iter()
            .flatten()
            .map(|b| stable_plate(b, w, h))
            .collect();
        let network = self
            .network
            .observe(self.prev.as_ref(), frame, bug_up, &exclude);
        let tag = match read {
            Some(words) => watermark::tag_in_words(words, self.prev.as_ref(), frame),
            None => watermark::tag_in_frame(self.prev.as_ref(), frame, &self.protos),
        };
        MarkRead { tag, network }
    }

    fn apply_saved(&mut self, w: usize, h: usize) {
        if w == 0 || h == 0 {
            return;
        }
        if let Some(b) = self.saved {
            self.locked = Some(from_norm(b, w, h));
        }
    }

    /// Lock the box after the same scorebug has been read [`BUG_LOCK`] times.
    fn remember_scorebug(
        &mut self,
        frame: &GrayFrame,
        text_hit: Option<&TextHit>,
        clock_secs: Option<u32>,
    ) {
        if self.saved.is_some() {
            return;
        }
        let candidate = text_hit.map(|h| h.at).or_else(|| {
            self.clock
                .filter(|c| clock_secs.is_some() && is_edge(c.y + c.h / 2, frame.height))
                .map(|c| scorebug_region(c, frame.width, frame.height))
        });
        let Some(candidate) = candidate else {
            return;
        };
        if !is_edge(candidate.y + candidate.h / 2, frame.height) {
            return;
        }
        let same = self
            .text_at
            .is_some_and(|old| rects_overlap(old.x, old.y, old.w, old.h, candidate));
        self.bug_hits = if same {
            self.bug_hits.saturating_add(1)
        } else {
            1
        };
        self.text_at = Some(candidate);
        if self.bug_hits >= BUG_LOCK {
            let padded = pad_text_box(candidate, frame.width, frame.height);
            self.saved = Some(to_norm(padded, frame.width, frame.height));
            self.locked = Some(padded);
        }
    }

    fn clear_geometry(&mut self) {
        self.clock = None;
        self.marks.clear();
        self.protos = [None; 10];
        self.ones_hist.clear();
        self.last_slots.clear();
        self.pending_delay = None;
        self.confident = false;
        self.same_clock = 0;
        self.last_clock = None;
        self.quiet = 0;
        self.edge_seen = None;
        self.pending_marks.clear();
        self.bug_hits = 0;
        self.locked = None;
        self.text_at = None;
        self.network.clear();
    }

    /// A corner graphic that stays through three frames is a watermark. Learned only
    /// before any template exists, so a commercial card cannot overwrite the game.
    fn admit_corner(&mut self, candidates: Vec<Mark>, curr: &GrayFrame) {
        let mut next = Vec::new();
        for cand in candidates {
            let mut hits = 1u8;
            for (mark, n) in &self.pending_marks {
                let overlaps = rects_overlap(
                    mark.x,
                    mark.y,
                    mark.w,
                    mark.h,
                    PxBox {
                        x: cand.x,
                        y: cand.y,
                        w: cand.w,
                        h: cand.h,
                    },
                );
                if overlaps && mark.score(curr) >= 0.72 {
                    hits = n.saturating_add(1);
                    break;
                }
            }
            if hits >= 3 {
                self.marks.push(cand);
                if self.marks.len() >= 3 {
                    break;
                }
            } else {
                next.push((cand, hits));
            }
        }
        self.pending_marks = next;
    }

    fn read_clock(&mut self, frame: &GrayFrame, clock: PxBox) -> Option<u32> {
        let crop = frame.crop_px(clock.x, clock.y, clock.w, clock.h);
        // A clock has a colon. Digits with none are a score, and a score beside the
        // clock is not part of the time.
        let slots = segment_clock(&crop)?;
        self.note(&slots)
    }

    /// Away score on the left of the clock's row, home score on the right.
    /// Letters that are not a learned digit are skipped.
    fn read_score(&self, frame: &GrayFrame, clock: PxBox) -> Option<(u16, u16)> {
        let known = self.protos.iter().filter(|p| p.is_some()).count();
        if known < 4 || frame.width < 12 {
            return None;
        }
        let y = clock.y.min(frame.height.saturating_sub(1));
        let h = clock.h.max(5).min(frame.height - y);
        let left_w = frame.width / 3;
        let right_x = frame.width * 2 / 3;
        let right_w = frame.width - right_x;
        if rects_overlap(0, y, left_w, h, clock) || rects_overlap(right_x, y, right_w, h, clock) {
            return None;
        }
        let away = self.read_number(frame, 0, y, left_w, h)?;
        let home = self.read_number(frame, right_x, y, right_w, h)?;
        Some((away, home))
    }

    fn read_number(
        &self,
        frame: &GrayFrame,
        x: usize,
        y: usize,
        w: usize,
        h: usize,
    ) -> Option<u16> {
        if w < 4 || h < 4 {
            return None;
        }
        let crop = frame.crop_px(x, y, w, h);
        let slots = segment(&crop);
        let mut digits = Vec::new();
        for g in slots {
            if let Some(d) = self.digit_of(g) {
                digits.push(d);
                if digits.len() == 3 {
                    break;
                }
            } else if !digits.is_empty() {
                break;
            }
        }
        if digits.is_empty() {
            return None;
        }
        let n = digits.iter().fold(0u16, |acc, d| {
            acc.saturating_mul(10).saturating_add(u16::from(*d))
        });
        (n <= 200).then_some(n)
    }

    fn note(&mut self, slots: &[Glyph]) -> Option<u32> {
        if !(2..=4).contains(&slots.len()) {
            return None;
        }
        if self.last_slots.len() == slots.len() && plausible(&self.last_slots, slots) {
            let ones_changed = !close(self.last_slots[slots.len() - 1], slots[slots.len() - 1]);
            let tens_changed = !close(self.last_slots[slots.len() - 2], slots[slots.len() - 2]);
            if ones_changed {
                let prev_ones = self.last_slots[slots.len() - 1];
                if self.ones_hist.last().is_none_or(|g| !close(*g, prev_ones)) {
                    self.ones_hist.push(prev_ones);
                }
                self.ones_hist.push(slots[slots.len() - 1]);
                if self.ones_hist.len() > 24 {
                    self.ones_hist.drain(0..8);
                }
                if tens_changed {
                    self.anchor();
                } else {
                    self.step_down();
                }
            }
        }
        self.last_slots = slots.to_vec();
        self.decode(slots)
    }

    fn anchor(&mut self) {
        let n = self.ones_hist.len();
        if n < 2 {
            return;
        }
        self.assign(self.ones_hist[n - 2], 0);
        self.assign(self.ones_hist[n - 1], 9);
        for k in 1..10 {
            if n - 2 < k {
                break;
            }
            self.assign(self.ones_hist[n - 2 - k], k as u8);
        }
    }

    fn step_down(&mut self) {
        let Some(&prev) = self.last_slots.last() else {
            return;
        };
        let Some(&new) = self.ones_hist.last() else {
            return;
        };
        let Some(d) = self.digit_of(prev) else {
            return;
        };
        if d == 0 {
            return;
        }
        self.assign(new, d - 1);
    }

    /// The countdown is the label. A new digit is stored even when it sits near another
    /// prototype — `0` and `8` share most of a small glyph — and the first label for a
    /// digit is kept. Reading picks the nearest prototype, so the exact glyph still wins.
    fn assign(&mut self, g: Glyph, digit: u8) {
        if digit > 9 {
            return;
        }
        if self.protos[digit as usize].is_none() {
            self.protos[digit as usize] = Some(g);
        }
    }

    fn digit_of(&self, g: Glyph) -> Option<u8> {
        let mut best: Option<(u8, u32)> = None;
        for (i, proto) in self.protos.iter().enumerate() {
            let Some(proto) = proto else { continue };
            let d = dist(*proto, g);
            if d <= MATCH_DIST && best.is_none_or(|(_, bd)| d < bd) {
                best = Some((i as u8, d));
            }
        }
        best.map(|(i, _)| i)
    }

    fn decode(&self, slots: &[Glyph]) -> Option<u32> {
        let mut digits = Vec::with_capacity(slots.len());
        for g in slots {
            digits.push(self.digit_of(*g)?);
        }
        let secs = match digits.as_slice() {
            [a, b] => u32::from(*a) * 10 + u32::from(*b),
            [m, a, b] => u32::from(*m) * 60 + u32::from(*a) * 10 + u32::from(*b),
            [m1, m0, a, b] => {
                (u32::from(*m1) * 10 + u32::from(*m0)) * 60 + u32::from(*a) * 10 + u32::from(*b)
            }
            _ => return None,
        };
        (secs <= 20 * 60).then_some(secs)
    }
}

/// Decode a base64 grayscale frame captured from a decoded player. Rejects anything larger
/// than a 640×400 sample so a tile can't push a full-resolution image through the command.
pub fn decode_gray(b64: &str, w: usize, h: usize) -> Option<GrayFrame> {
    if w == 0 || h == 0 || w > MAX_W || h > MAX_H || w * h > MAX_W * MAX_H || b64.len() > 360_000 {
        return None;
    }
    let bytes = decode_b64(b64)?;
    if bytes.len() != w * h {
        return None;
    }
    GrayFrame::new(w, h, bytes)
}

#[cfg(test)]
pub(crate) fn encode_gray(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut i = 0;
    while i + 3 <= bytes.len() {
        let n =
            (u32::from(bytes[i]) << 16) | (u32::from(bytes[i + 1]) << 8) | u32::from(bytes[i + 2]);
        out.push(A[((n >> 18) & 63) as usize] as char);
        out.push(A[((n >> 12) & 63) as usize] as char);
        out.push(A[((n >> 6) & 63) as usize] as char);
        out.push(A[(n & 63) as usize] as char);
        i += 3;
    }
    let rest = bytes.len() - i;
    if rest == 1 {
        let n = u32::from(bytes[i]) << 16;
        out.push(A[((n >> 18) & 63) as usize] as char);
        out.push(A[((n >> 12) & 63) as usize] as char);
        out.push('=');
        out.push('=');
    } else if rest == 2 {
        let n = (u32::from(bytes[i]) << 16) | (u32::from(bytes[i + 1]) << 8);
        out.push(A[((n >> 18) & 63) as usize] as char);
        out.push(A[((n >> 12) & 63) as usize] as char);
        out.push(A[((n >> 6) & 63) as usize] as char);
        out.push('=');
    }
    out
}

/// Sextet value of each base64 byte; 0xFF for `=` and anything else outside the alphabet.
const B64_VAL: [u8; 256] = {
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut t = [0xFF_u8; 256];
    let mut i = 0;
    while i < 64 {
        t[alphabet[i] as usize] = i as u8;
        i += 1;
    }
    t
};

/// `B64_VAL` where the value belongs in the 24 bits of four characters. The top bit is set for
/// everything outside the alphabet.
const fn b64_at(shift: u32) -> [u32; 256] {
    let mut t = [B64_ODD; 256];
    let mut i = 0;
    while i < 256 {
        if B64_VAL[i] != 0xFF {
            t[i] = (B64_VAL[i] as u32) << shift;
        }
        i += 1;
    }
    t
}
const B64_ODD: u32 = 1 << 31;
static B64_BITS: [[u32; 256]; 4] = [b64_at(18), b64_at(12), b64_at(6), b64_at(0)];

fn decode_b64(s: &str) -> Option<Vec<u8>> {
    let (chunks, rest) = s.as_bytes().as_chunks::<4>();
    if !rest.is_empty() {
        return None;
    }
    // Four characters of the alphabet are four lookups (ez-006 PERF-6, ez-039). From the first
    // other one on (the padding, as a rule) every chunk takes the per-character rules.
    let mut out = vec![0; chunks.len() * 3];
    let mut plain = 0;
    let (threes, _) = out.as_chunks_mut::<3>();
    for (three, four) in threes.iter_mut().zip(chunks) {
        let [a, b, c, d] = four.map(usize::from);
        let n = B64_BITS[0][a] | B64_BITS[1][b] | B64_BITS[2][c] | B64_BITS[3][d];
        if n & B64_ODD != 0 {
            break;
        }
        let [_, x, y, z] = n.to_be_bytes();
        *three = [x, y, z];
        plain += 1;
    }
    out.truncate(plain * 3);
    for chunk in &chunks[plain..] {
        decode_b64_chunk(chunk, &mut out)?;
    }
    Some(out)
}

/// Four characters, any of which may be padding or a byte outside the alphabet.
fn decode_b64_chunk(chunk: &[u8], out: &mut Vec<u8>) -> Option<()> {
    let pad = chunk.iter().rev().take_while(|c| **c == b'=').count();
    if pad > 2 {
        return None;
    }
    let mut n = 0u32;
    for (i, c) in chunk.iter().enumerate() {
        if *c == b'=' {
            if i < 2 {
                return None;
            }
            continue;
        }
        let v = B64_VAL[usize::from(*c)];
        if v == 0xFF {
            return None;
        }
        n = (n << 6) | u32::from(v);
    }
    n <<= 6 * pad as u32;
    out.push((n >> 16) as u8);
    if pad < 2 {
        out.push((n >> 8) as u8);
    }
    if pad == 0 {
        out.push(n as u8);
    }
    Some(())
}

fn dist(a: Glyph, b: Glyph) -> u32 {
    (a ^ b).count_ones()
}

fn close(a: Glyph, b: Glyph) -> bool {
    dist(a, b) <= MATCH_DIST
}

fn plausible(prev: &[Glyph], next: &[Glyph]) -> bool {
    prev.len() == next.len()
        && prev
            .iter()
            .zip(next)
            .filter(|(a, b)| !close(**a, **b))
            .count()
            <= 2
}

fn changed_pixels(a: &GrayFrame, b: &GrayFrame) -> usize {
    if a.width != b.width || a.height != b.height {
        return usize::MAX;
    }
    count_pairs(&a.pixels, &b.pixels, |p, q| p.abs_diff(q) > 40)
}

/// The same pixels `x0..x1` of row `y` in two pictures of one size.
fn row_pair<'a>(
    prev: &'a GrayFrame,
    curr: &'a GrayFrame,
    y: usize,
    x0: usize,
    x1: usize,
) -> (&'a [u8], &'a [u8]) {
    let row = y * curr.width;
    (
        &prev.pixels[row + x0..row + x1],
        &curr.pixels[row + x0..row + x1],
    )
}

fn in_bar(y: usize, h: usize) -> bool {
    (y as f32) >= (h as f32) * BAR_FROM
}

/// Top or bottom band, where a scorebug or a corner watermark sits. The middle of the
/// picture is the field, and a player moving through it is not a clock.
fn is_edge(y: usize, h: usize) -> bool {
    h > 0 && (y < h * 3 / 10 || y > h * 3 / 4)
}

fn has_bottom_scorebug(marks: &[Mark], frame_w: usize, frame_h: usize) -> bool {
    marks
        .iter()
        .any(|m| m.y + m.h > frame_h * 78 / 100 && m.w * 2 > frame_w)
}

/// Pixel lengths were chosen on a 192-wide sample. A sharper grab scales them and never shrinks them.
fn px(frame_w: usize, at_192: usize) -> usize {
    (at_192.saturating_mul(frame_w.max(1)) / 192).max(at_192)
}

#[cfg(test)]
fn find_clock(prev: &GrayFrame, curr: &GrayFrame) -> Option<PxBox> {
    find_clock_in(prev, curr, None)
}

struct TextHit {
    at: PxBox,
    digits: u16,
    letters: u16,
}

struct ReadFound {
    hit: TextHit,
    line: LineRead,
}

/// One word from the system text engine, in fractions of the full picture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScreenWord {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// A scorebug needs a number and a patch that held still. Either one alone does not.
fn scorebug_detected(digits: u16, stable: bool) -> bool {
    stable && digits >= 1
}

/// The plate around the glyphs. A clock digit changes every second; the plate does not,
/// and that is the unmoving-pixel check.
pub(super) fn stable_plate(b: PxBox, w: usize, h: usize) -> PxBox {
    let p = b.h.max(px(w, 4));
    let x0 = b.x.saturating_sub(p);
    let y0 = b.y.saturating_sub(p);
    let x1 = (b.x + b.w + p).min(w);
    let y1 = (b.y + b.h + p).min(h);
    PxBox {
        x: x0,
        y: y0,
        w: x1.saturating_sub(x0).max(1),
        h: y1.saturating_sub(y0).max(1),
    }
}

/// Bright clock strokes that stayed in place. The darker pixels of a glass panel may change
/// because the picture shows through. A moving bright patch fails: its strokes are not in
/// the same place on the previous frame.
fn glyphs_held(prev: &GrayFrame, curr: &GrayFrame, b: PxBox) -> bool {
    if prev.width != curr.width || prev.height != curr.height {
        return false;
    }
    let x1 = (b.x + b.w).min(curr.width).min(prev.width);
    let y1 = (b.y + b.h).min(curr.height).min(prev.height);
    if x1 <= b.x || y1 <= b.y {
        return false;
    }
    let mut bright = 0usize;
    let mut held = 0usize;
    let mut appeared = 0usize;
    let mut n = 0usize;
    let mut moved_plate = 0usize;
    for y in b.y..y1 {
        let (before, now) = row_pair(prev, curr, y, b.x, x1);
        for (&p, &c) in before.iter().zip(now) {
            n += 1;
            if c >= 180 {
                bright += 1;
                // A ticking digit changes a few strokes. Most of the clock stays.
                if p >= 160 && c.abs_diff(p) <= 40 {
                    held += 1;
                } else if p < 160 {
                    appeared += 1;
                }
            } else if p.abs_diff(c) > 18 {
                moved_plate += 1;
            }
        }
    }
    // Enough bright strokes to be a clock, and not a white card. The plate itself should
    // have moved, otherwise the ordinary still-plate check already covers a solid bug.
    // Strokes that showed up where the previous frame was dark are a graphic that moved.
    n >= 20
        && bright >= 12
        && bright * 100 / n <= 70
        && held * 100 / bright.max(1) >= 55
        && appeared * 100 / bright.max(1) <= 35
        && moved_plate > 0
}

pub(super) fn box_stable(prev: &GrayFrame, curr: &GrayFrame, b: PxBox) -> bool {
    if prev.width != curr.width || prev.height != curr.height {
        return false;
    }
    let x1 = (b.x + b.w).min(curr.width);
    let y1 = (b.y + b.h).min(curr.height);
    if x1 <= b.x || y1 <= b.y {
        return false;
    }
    let n = (x1 - b.x) * (y1 - b.y);
    let same: usize = (b.y..y1)
        .map(|y| {
            let (before, now) = row_pair(prev, curr, y, b.x, x1);
            count_pairs(before, now, held)
        })
        .sum();
    n >= 20 && same * 100 / n >= 70
}

fn to_norm(b: PxBox, w: usize, h: usize) -> BugBox {
    BugBox {
        x: b.x as f32 / w as f32,
        y: b.y as f32 / h as f32,
        w: b.w as f32 / w as f32,
        h: b.h as f32 / h as f32,
    }
}

fn from_norm(b: BugBox, w: usize, h: usize) -> PxBox {
    let x = ((b.x.clamp(0.0, 1.0) * w as f32) as usize).min(w.saturating_sub(1));
    let y = ((b.y.clamp(0.0, 1.0) * h as f32) as usize).min(h.saturating_sub(1));
    let bw = ((b.w.clamp(0.0, 1.0) * w as f32) as usize).clamp(1, w - x);
    let bh = ((b.h.clamp(0.0, 1.0) * h as f32) as usize).clamp(1, h - y);
    PxBox { x, y, w: bw, h: bh }
}

fn pad_text_box(b: PxBox, w: usize, h: usize) -> PxBox {
    let p = px(w, 2);
    let x0 = b.x.saturating_sub(p);
    let y0 = b.y.saturating_sub(p);
    let x1 = (b.x + b.w + p).min(w);
    let y1 = (b.y + b.h + p).min(h);
    PxBox {
        x: x0,
        y: y0,
        w: x1.saturating_sub(x0).max(1),
        h: y1.saturating_sub(y0).max(1),
    }
}

fn hit_from(read: &CropText, ox: usize, oy: usize, keep: Option<PxBox>) -> Option<TextHit> {
    if read.digits == 0 {
        return None;
    }
    let at = if let Some(saved) = keep {
        saved
    } else if read.found {
        PxBox {
            x: ox + read.x,
            y: oy + read.y,
            w: read.w.max(1),
            h: read.h.max(1),
        }
    } else {
        return None;
    };
    Some(TextHit {
        at,
        digits: read.digits,
        letters: read.letters,
    })
}

pub(super) fn word_px(word: &ScreenWord, fw: usize, fh: usize) -> Option<PxBox> {
    if fw == 0 || fh == 0 {
        return None;
    }
    let vals = [word.x, word.y, word.w, word.h];
    if vals.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let text = word.text.trim();
    if text.is_empty() || text.chars().count() > 32 {
        return None;
    }
    let x = ((word.x.clamp(0.0, 1.0) * fw as f32) as usize).min(fw - 1);
    let y = ((word.y.clamp(0.0, 1.0) * fh as f32) as usize).min(fh - 1);
    let bw = (word.w.clamp(0.0, 1.0) * fw as f32).round().max(1.0) as usize;
    let bh = (word.h.clamp(0.0, 1.0) * fh as f32).round().max(1.0) as usize;
    let bw = bw.min(fw - x).max(1);
    let bh = bh.min(fh - y).max(1);
    Some(PxBox { x, y, w: bw, h: bh })
}

/// The system read, kept to the saved box or the top and bottom edges.
fn read_scorebug(
    words: &[ScreenWord],
    frame: &GrayFrame,
    region: Option<PxBox>,
    feed: Option<u32>,
) -> Option<ReadFound> {
    let mut placed = Vec::new();
    for word in words.iter().take(48) {
        let Some(at) = word_px(word, frame.width, frame.height) else {
            continue;
        };
        let inside = region.is_some_and(|r| rects_overlap(at.x, at.y, at.w, at.h, r));
        let on_edge = is_edge(at.y + at.h / 2, frame.height);
        if region.is_some() {
            if inside {
                placed.push((at, word));
            }
        } else if on_edge {
            placed.push((at, word));
        }
    }
    let mut best: Option<(i32, ReadFound)> = None;
    for row in word_rows(placed) {
        let groups = cluster_words(row, frame.width);
        let mut texts_in_row = Vec::new();
        let mut row_best: Option<(i32, ReadFound)> = None;
        for group in groups {
            let texts: Vec<String> = group
                .iter()
                .map(|(at, w)| restore_subminute_clock(frame, *at, &w.text))
                .collect();
            // The feed breaks a game-clock / play-clock tie inside this group only.
            // A time from another group (a ticker, a different bug) cannot replace it.
            let line = parse_read_words(&texts, feed);
            let digits = texts
                .iter()
                .flat_map(|t| t.chars())
                .filter(|c| c.is_ascii_digit())
                .count() as u16;
            let letters = texts
                .iter()
                .flat_map(|t| t.chars())
                .filter(|c| c.is_ascii_alphabetic())
                .count() as u16;
            texts_in_row.push(texts);
            // "OT" has no digit. Football overtime is still the scorebug.
            if digits == 0 && line.overtime.is_none() && !line.halftime && line.score.is_none() {
                continue;
            }
            let score = line_rank(&line, digits, letters);
            let at = union_box(group.iter().map(|(b, _)| *b));
            let found = ReadFound {
                hit: TextHit {
                    at,
                    digits,
                    letters,
                },
                line,
            };
            let better = row_best
                .as_ref()
                .is_none_or(|(s, prev)| prefer_scorebug(&found.line, score, &prev.line, *s));
            if better {
                row_best = Some((score, found));
            }
        }
        let Some((mut score, mut found)) = row_best else {
            continue;
        };
        let had_mark =
            found.line.period.is_some() || found.line.overtime.is_some() || found.line.halftime;
        // The score outranks "2nd OT" (more digits, no clock). The mark is still on this row.
        adopt_clockless_overtime(&mut found.line, &texts_in_row);
        if !had_mark && found.line.overtime.is_some() {
            score += 30;
        }
        if found.line.overtime.is_some() && found.line.clock.is_none() {
            found.hit.digits = found.hit.digits.max(1);
        }
        let better = best
            .as_ref()
            .is_none_or(|(s, prev)| prefer_scorebug(&found.line, score, &prev.line, *s));
        if better {
            best = Some((score, found));
        }
    }
    best.map(|(_, found)| found)
}

/// A row of shift times (the on-ice line under a hockey picture) is not the scorebug.
/// The scorebug carries the period. Three or more clocks and no period is the ticker.
fn shift_ticker(line: &LineRead) -> bool {
    line.clocks >= 3 && line.period.is_none() && line.overtime.is_none() && !line.halftime
}

/// The game scorebug beats a ticker of penalty clocks even when that ticker has more digits.
fn prefer_scorebug(next: &LineRead, next_score: i32, prev: &LineRead, prev_score: i32) -> bool {
    match (shift_ticker(next), shift_ticker(prev)) {
        (true, false) => false,
        (false, true) => true,
        _ => next_score > prev_score,
    }
}

/// An OCR word sitting on a changing cluster. The broadcast font need not match the built-in digits.
fn ocr_marks_clock(words: &[ScreenWord], frame: &GrayFrame, clock: PxBox) -> bool {
    words.iter().any(|w| {
        let Some(at) = word_px(w, frame.width, frame.height) else {
            return false;
        };
        if !rects_overlap(at.x, at.y, at.w, at.h, clock) {
            return false;
        }
        let text = canonical_word(&w.text);
        is_clock_token(&text) || text.chars().any(|c| c.is_ascii_digit())
    })
}

fn line_rank(line: &LineRead, digits: u16, letters: u16) -> i32 {
    let mut score = i32::from(digits) * 10 + i32::from(letters);
    if line.clock.is_some() {
        score += 80;
    }
    if line.score.is_some() {
        score += 40;
    }
    if line.period.is_some() || line.overtime.is_some() || line.halftime {
        score += 30;
    }
    score
}

/// Pull a clockless overtime mark from the rest of the row onto the winning group.
///
/// A score cluster beats "2nd OT": the score has more digits, and football overtime
/// does not put up a clock to win the rank. The label still says which extra period
/// this is. A row that already has a clock keeps its own read, so a far "2OT" does
/// not rename a running quarter.
fn adopt_clockless_overtime(line: &mut LineRead, groups: &[Vec<String>]) {
    if line.clock.is_some() {
        return;
    }
    let Some(n) = overtime_across(groups) else {
        return;
    };
    if line.overtime.is_none_or(|cur| n > cur) {
        line.overtime = Some(n);
    }
    // "2nd" beside "OT" is the extra period, not the second quarter.
    if line.period == Some(n) {
        line.period = None;
    }
}

fn overtime_across(groups: &[Vec<String>]) -> Option<u8> {
    let mut raw = Vec::new();
    for group in groups {
        for w in group {
            for part in w.split_whitespace() {
                if !part.is_empty() {
                    raw.push(part.to_string());
                }
            }
        }
    }
    if raw.is_empty() {
        return None;
    }
    line_from_words(&raw, None).overtime
}

/// Words on one horizontal band. A top scorebug and a bottom ticker stay apart.
fn word_rows(mut items: Vec<(PxBox, &ScreenWord)>) -> Vec<Vec<(PxBox, &ScreenWord)>> {
    items.sort_by_key(|(b, _)| b.y);
    let mut rows: Vec<Vec<(PxBox, &ScreenWord)>> = Vec::new();
    for item in items {
        let same = rows.last().is_some_and(|row| {
            let (b, _) = &row[0];
            item.0.y < b.y + b.h && b.y < item.0.y + item.0.h
        });
        if same {
            rows.last_mut().expect("row").push(item);
        } else {
            rows.push(vec![item]);
        }
    }
    rows
}

fn cluster_words(
    mut items: Vec<(PxBox, &ScreenWord)>,
    frame_w: usize,
) -> Vec<Vec<(PxBox, &ScreenWord)>> {
    items.sort_by_key(|(b, _)| b.x);
    let gap_limit = (frame_w / 8).max(8);
    let mut groups: Vec<Vec<(PxBox, &ScreenWord)>> = Vec::new();
    for item in items {
        let attach = groups.last().is_some_and(|g| {
            let (last, _) = g.last().expect("group");
            item.0.x <= last.x + last.w + gap_limit
        });
        if attach {
            groups.last_mut().expect("group").push(item);
        } else {
            groups.push(vec![item]);
        }
    }
    groups
}

fn union_box(boxes: impl Iterator<Item = PxBox>) -> PxBox {
    let mut out: Option<PxBox> = None;
    for b in boxes {
        out = Some(match out {
            None => b,
            Some(a) => {
                let x0 = a.x.min(b.x);
                let y0 = a.y.min(b.y);
                let x1 = (a.x + a.w).max(b.x + b.w);
                let y1 = (a.y + a.h).max(b.y + b.h);
                PxBox {
                    x: x0,
                    y: y0,
                    w: x1.saturating_sub(x0).max(1),
                    h: y1.saturating_sub(y0).max(1),
                }
            }
        });
    }
    out.unwrap_or(PxBox {
        x: 0,
        y: 0,
        w: 1,
        h: 1,
    })
}

/// The windows along the top and bottom edges where a scorebug is looked for until its box is
/// known, each with what it shows.
fn edge_windows(frame: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Vec<(PxBox, Page)> {
    let bands = [
        (0usize, (frame.height * 3 / 10).max(8)),
        (frame.height * 3 / 4, frame.height - frame.height * 3 / 4),
    ];
    // At least 24 px, never wider than the frame (a frame narrower than 24 px is read whole).
    let win_w = (frame.width * 2 / 5).max(24).min(frame.width.max(1));
    let step = (win_w / 2).max(8);
    let mut out = Vec::new();
    for (y, h) in bands {
        if h < 5 || y >= frame.height {
            continue;
        }
        let mut x = 0usize;
        while x < frame.width {
            let w = win_w.min(frame.width - x);
            let page = Page::read(&frame.crop_px(x, y, w, h), learned);
            out.push((PxBox { x, y, w, h }, page));
            if x + w >= frame.width {
                break;
            }
            x += step;
        }
    }
    out
}

/// Numbers (and any letters) in the saved box, or in one of the `windows` along the top and
/// bottom edges.
fn find_scorebug_text(
    frame: &GrayFrame,
    region: Option<PxBox>,
    windows: &[(PxBox, Page)],
    learned: &[Option<Glyph>; 10],
    feed: Option<u32>,
) -> Option<TextHit> {
    if let Some(r) = region {
        if r.w == 0 || r.h == 0 || r.x >= frame.width || r.y >= frame.height {
            return None;
        }
        let crop = frame.crop_px(r.x, r.y, r.w, r.h);
        return hit_from(&text::read_crop(&crop, learned), r.x, r.y, Some(r));
    }
    let mut best: Option<(i32, usize, TextHit, LineRead)> = None;
    for (window, page) in windows {
        let Some(hit) = hit_from(&page.text(), window.x, window.y, None) else {
            continue;
        };
        let cy = hit.at.y + hit.at.h / 2;
        if !is_edge(cy, frame.height) {
            continue;
        }
        let line = parse_tokens(&page.tokens(), feed);
        let mut score = i32::from(hit.digits) * 10 + i32::from(hit.letters);
        // A game clock beats a lower-third full of jersey numbers.
        if line.clock.is_some() {
            score += 80;
        }
        if line.score.is_some() {
            score += 40;
        }
        if line.period.is_some() || line.overtime.is_some() || line.halftime {
            score += 30;
        }
        let area = hit.at.w.saturating_mul(hit.at.h);
        let better = match &best {
            None => true,
            Some((s, a, _, prev)) => match (shift_ticker(&line), shift_ticker(prev)) {
                (true, false) => false,
                (false, true) => true,
                _ => score > *s || (score == *s && area < *a),
            },
        };
        if better {
            best = Some((score, area, hit, line));
        }
    }
    best.map(|(_, _, hit, _)| hit)
}

/// The scorebug around a clock: the clock, plus a pad so the scores beside it are inside.
fn scorebug_region(clock: PxBox, w: usize, h: usize) -> PxBox {
    let pad_x = (w / 5).max(8);
    let pad_y = (h / 12).max(clock.h);
    let x0 = clock.x.saturating_sub(pad_x);
    let y0 = clock.y.saturating_sub(pad_y);
    let x1 = (clock.x + clock.w + pad_x).min(w);
    let y1 = (clock.y + clock.h + pad_y).min(h);
    PxBox {
        x: x0,
        y: y0,
        w: x1.saturating_sub(x0).max(1),
        h: y1.saturating_sub(y0).max(1),
    }
}

fn find_clock_in(prev: &GrayFrame, curr: &GrayFrame, region: Option<PxBox>) -> Option<PxBox> {
    if prev.width != curr.width || prev.height != curr.height || curr.width == 0 {
        return None;
    }
    let (w, h) = (curr.width, curr.height);
    let (x_from, y_from, x_to, y_to) = match region {
        Some(r) => (
            r.x.min(w),
            r.y.min(h),
            (r.x + r.w).min(w),
            (r.y + r.h).min(h),
        ),
        None => (0, 0, w, h),
    };
    let mut moved = Mask::new(w, h);
    let mut flags = vec![0u8; w];
    if x_from < x_to {
        for y in y_from..y_to {
            let (before, now) = row_pair(prev, curr, y, x_from, x_to);
            for (flag, (p, q)) in flags[x_from..x_to].iter_mut().zip(before.iter().zip(now)) {
                *flag = u8::from(p.abs_diff(*q) > 40);
            }
            moved.set_row(y, &flags);
        }
    }
    let mut best: Option<(i32, PxBox)> = None;
    for shape in Shapes::of(&moved, Touch::Sides).all {
        let n = shape.cells;
        let PxBox {
            x: minx,
            y: miny,
            w: bw,
            h: bh,
        } = shape.at;
        // A full-width strip along the edge stays up through a commercial. A compact
        // cluster, including one sitting in that strip, can be the game clock.
        if n < 8 || bw * 5 / 2 > w || bh * 3 > h || bw * bh > n.saturating_mul(12) {
            continue;
        }
        let grown = expand_clock(curr, minx, miny, bw, bh).filter(|b| b.w * 2 <= w);
        let Some(clock) = grown.or_else(|| {
            (bw >= 8 && bh >= 5 && bw * 2 <= w).then_some(PxBox {
                x: minx,
                y: miny,
                w: bw,
                h: bh,
            })
        }) else {
            continue;
        };
        let cy = clock.y + clock.h / 2;
        let target = ((w / 10).max(16) * (h / 12).max(8)) as i32;
        let area = (clock.w * clock.h) as i32;
        // An edge cluster beats anything on the field. Among edge clusters, a
        // clock-sized box beats a speck and a blob of players.
        let score = if is_edge(cy, h) { 20_000 } else { 0 } + n as i32 - (area - target).abs();
        if best.as_ref().is_none_or(|(s, _)| score > *s) {
            best = Some((score, clock));
        }
    }
    best.map(|(_, clock)| clock)
}

fn column_bright(frame: &GrayFrame, x: usize, y0: usize, y1: usize) -> bool {
    (y0..y1).any(|y| frame.get(x, y) >= 170)
}

fn expand_clock(
    frame: &GrayFrame,
    minx: usize,
    miny: usize,
    bw: usize,
    bh: usize,
) -> Option<PxBox> {
    let y0 = miny.saturating_sub(2);
    let y1 = (miny + bh + 2).min(frame.height);
    let left_limit = minx.saturating_sub(px(frame.width, 40));
    let mut x0 = minx;
    let mut gap = 0usize;
    let mut x = minx;
    while x > left_limit {
        x -= 1;
        if column_bright(frame, x, y0, y1) {
            x0 = x;
            gap = 0;
        } else {
            gap += 1;
            if gap > px(frame.width, 3) {
                break;
            }
        }
    }
    let mut x1 = minx + bw;
    gap = 0;
    x = x1;
    let right_limit = (minx + bw + px(frame.width, 16)).min(frame.width);
    while x < right_limit {
        if column_bright(frame, x, y0, y1) {
            x1 = x + 1;
            gap = 0;
        } else {
            gap += 1;
            if gap > px(frame.width, 3) {
                break;
            }
        }
        x += 1;
    }
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let w = x1 - x0;
    let h = y1 - y0;
    if w < 8 || h < 5 || w * 2 > frame.width {
        return None;
    }
    Some(PxBox { x: x0, y: y0, w, h })
}

fn capture_marks(
    prev: &GrayFrame,
    curr: &GrayFrame,
    clock: PxBox,
    region: Option<PxBox>,
) -> Vec<Mark> {
    let mut marks = Vec::new();
    let bottom = region.is_none_or(|r| r.y + r.h > curr.height * 78 / 100);
    if bottom
        && is_edge(clock.y + clock.h / 2, curr.height)
        && in_scorebug_band(clock.y + clock.h / 2, curr.height)
    {
        if let Some(mark) = capture_bottom_scorebug(prev, curr) {
            marks.push(mark);
        }
    }
    // A memorized scorebug does not go hunting for corner marks across the frame.
    if region.is_none() {
        marks.extend(capture_corners(prev, curr));
    }
    if let Some(mark) = capture_chrome(prev, curr, clock) {
        marks.push(mark);
    }
    marks.extend(capture_logos(prev, curr, clock, region));
    marks.truncate(4);
    marks
}

fn in_scorebug_band(y: usize, h: usize) -> bool {
    h > 0 && y > h * 3 / 4
}

/// Stable pixels of a bottom band that contains a ticking clock. The clock digits are
/// left out of the mask so a one-second tick does not look like the graphic left.
fn capture_bottom_scorebug(prev: &GrayFrame, curr: &GrayFrame) -> Option<Mark> {
    let (w, h) = (curr.width, curr.height);
    let y0 = h * 78 / 100;
    let bh = h - y0;
    if bh < 4 || w == 0 {
        return None;
    }
    let band = PxBox {
        x: 0,
        y: y0,
        w,
        h: bh,
    };
    let mark = still_mark(prev, curr, band);
    let stable = mark.use_px.iter().filter(|u| **u).count();
    // A scrolling strip changes across its width. A scorebug holds still apart from the clock.
    if stable < w * bh / 2 {
        return None;
    }
    (stdev_masked(&mark.pix, &mark.use_px) >= 15.0).then_some(mark)
}

fn capture_chrome(prev: &GrayFrame, curr: &GrayFrame, clock: PxBox) -> Option<Mark> {
    let center = clock.y + clock.h / 2;
    if !is_edge(center, curr.height) {
        return None;
    }
    let clock_in_band = in_scorebug_band(center, curr.height);
    let pad = px(curr.width, 10);
    let x0 = clock.x.saturating_sub(pad);
    let y0 = clock.y.saturating_sub(pad);
    let x1 = (clock.x + clock.w + pad).min(curr.width);
    let y1 = (clock.y + clock.h + pad).min(curr.height);
    let (w, h) = (x1 - x0, y1 - y0);
    if w == 0 || h == 0 {
        return None;
    }
    let mut pix = Vec::with_capacity(w * h);
    let mut use_px = vec![false; w * h];
    for y in y0..y1 {
        for x in x0..x1 {
            pix.push(curr.get(x, y));
            let inside_clock =
                x >= clock.x && x < clock.x + clock.w && y >= clock.y && y < clock.y + clock.h;
            let stable = prev.get(x, y).abs_diff(curr.get(x, y)) < 18;
            let i = (y - y0) * w + (x - x0);
            use_px[i] = stable && !inside_clock && (clock_in_band || !in_bar(y, curr.height));
        }
    }
    let mark = Mark {
        x: x0,
        y: y0,
        w,
        h,
        pix,
        use_px,
    };
    (stdev_masked(&mark.pix, &mark.use_px) >= 15.0
        && mark.use_px.iter().filter(|p| **p).count() >= 40)
        .then_some(mark)
}

fn capture_logos(
    prev: &GrayFrame,
    frame: &GrayFrame,
    clock: PxBox,
    region: Option<PxBox>,
) -> Vec<Mark> {
    let (w, h) = (frame.width, frame.height);
    if prev.width != w || prev.height != h || w == 0 || h == 0 {
        return Vec::new();
    }
    let (x_from, y_from, x_to, y_to) = match region {
        Some(r) => (
            r.x.min(w),
            r.y.min(h),
            (r.x + r.w).min(w),
            (r.y + r.h).min(h),
        ),
        None => (0, 0, w, h),
    };
    // A player or the field moves. A watermark's opaque pixels do not.
    let mut mask = Mask::new(w, h);
    let mut flags = vec![0u8; w];
    if x_from < x_to {
        for y in (y_from..y_to).take_while(|y| !in_bar(*y, h)) {
            still_edges(prev, frame, y, x_from, x_to, &mut flags);
            leave_out(&mut flags, y, clock);
            mask.set_row(y, &flags);
        }
    }
    let mut marks = Vec::new();
    for Shape { cells, at } in Shapes::of(&mask, Touch::Sides).all {
        if cells < 40 || at.w * 2 > w || at.h * 3 > h {
            continue;
        }
        if rects_overlap(at.x, at.y, at.w, at.h, clock) {
            continue;
        }
        let mark = still_mark(prev, frame, at);
        if stdev_masked(&mark.pix, &mark.use_px) >= 20.0 {
            marks.push(mark);
        }
    }
    marks.sort_by_key(|m| std::cmp::Reverse(m.w * m.h));
    marks.truncate(2);
    marks
}

/// Compact graphics in the corners. A full-width bottom strip is not one of these:
/// that bar is only a scorebug when a clock is ticking inside it.
fn capture_corners(prev: &GrayFrame, curr: &GrayFrame) -> Vec<Mark> {
    let (w, h) = (curr.width, curr.height);
    if prev.width != w || prev.height != h || w < 8 || h < 8 {
        return Vec::new();
    }
    let cw = (w * 3 / 10).max(8);
    let ch = (h * 36 / 100).max(6);
    // The middle of the top band. A hockey scorebug hangs there, between the corners.
    let mid_w = (w * 2 / 5).max(8).min(w);
    let mid_x = (w / 2).saturating_sub(mid_w / 2);
    let windows = [
        (0usize, 0usize, cw, ch),
        (w.saturating_sub(cw), 0, cw, ch),
        (0, h.saturating_sub(ch), cw, ch.min(h)),
        (w.saturating_sub(cw), h.saturating_sub(ch), cw, ch.min(h)),
        (mid_x, 0, mid_w.min(w - mid_x), ch),
    ];
    let y = (0..h).find(|y| in_bar(*y, h)).unwrap_or(h);
    let bar = PxBox {
        x: 0,
        y,
        w,
        h: h - y,
    };
    corner_components(prev, curr, &windows, &[bar], 3, 15.0)
}

/// Still, high-contrast blobs inside `windows` (x, y, w, h) that held since `prev`: at least
/// 24 pixels, 4×4, no wider or taller than 1/`max_div` of the frame, with enough tone in them
/// (`min_stdev`). A row that is more than half still ink is a bar and is dropped. `skip`
/// leaves pixels out. The two largest come back.
pub(super) fn corner_components(
    prev: &GrayFrame,
    curr: &GrayFrame,
    windows: &[(usize, usize, usize, usize)],
    skip: &[PxBox],
    max_div: usize,
    min_stdev: f32,
) -> Vec<Mark> {
    let (w, h) = (curr.width, curr.height);
    if prev.width != w || prev.height != h || w < 8 || h < 8 {
        return Vec::new();
    }
    let mut mask = Mask::new(w, h);
    let mut flags = vec![0u8; w];
    for y in 0..h {
        flags.fill(0);
        for &(x0, y0, rw, rh) in windows {
            let x1 = (x0 + rw).min(w);
            if x0 < x1 && (y0..y0 + rh).contains(&y) {
                still_edges(prev, curr, y, x0, x1, &mut flags);
            }
        }
        for b in skip {
            leave_out(&mut flags, y, *b);
        }
        mask.set_row(y, &flags);
        if mask.count_row(y) * 2 > w {
            mask.clear_row(y);
        }
    }
    let mut marks = Vec::new();
    for Shape { cells, at } in Shapes::of(&mask, Touch::Sides).all {
        if cells < 24 || at.w < 4 || at.h < 4 || at.w * max_div > w || at.h * max_div > h {
            continue;
        }
        let mark = still_mark(prev, curr, at);
        if stdev_masked(&mark.pix, &mark.use_px) >= min_stdev {
            marks.push(mark);
        }
    }
    marks.sort_by_key(|m| std::cmp::Reverse(m.w * m.h));
    marks.truncate(2);
    marks
}

pub(super) fn rects_overlap(x: usize, y: usize, w: usize, h: usize, b: PxBox) -> bool {
    x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y
}

/// The difference up to which a pixel counts as the same as in the frame before.
fn held(p: u8, q: u8) -> bool {
    p.abs_diff(q) <= 18
}

/// Flags for pixels `x0..x1` of row `y`: 1 when the pixel held since `prev` and stands out from
/// one of the four beside it. A row at a time, so the comparisons run in vector lanes.
fn still_edges(
    prev: &GrayFrame,
    curr: &GrayFrame,
    y: usize,
    x0: usize,
    x1: usize,
    flags: &mut [u8],
) {
    let (w, h) = (curr.width, curr.height);
    let row = &curr.pixels[y * w..][..w];
    flags[x0..x1].fill(0);
    let mut contrast = |x0: usize, x1: usize, beside: &[u8]| {
        for (flag, (p, q)) in flags[x0..x1].iter_mut().zip(row[x0..x1].iter().zip(beside)) {
            *flag |= u8::from(p.abs_diff(*q) > 48);
        }
    };
    if y > 0 {
        contrast(x0, x1, &curr.pixels[(y - 1) * w + x0..]);
    }
    if y + 1 < h {
        contrast(x0, x1, &curr.pixels[(y + 1) * w + x0..]);
    }
    let from = x0.max(1);
    if from < x1 {
        contrast(from, x1, &row[from - 1..]);
    }
    let to = x1.min(w - 1);
    if x0 < to {
        contrast(x0, to, &row[x0 + 1..]);
    }
    let (before, now) = row_pair(prev, curr, y, x0, x1);
    for (flag, (&p, &q)) in flags[x0..x1].iter_mut().zip(before.iter().zip(now)) {
        *flag &= u8::from(held(p, q));
    }
}

/// No flag for the pixels of row `y` that are inside `b`.
fn leave_out(flags: &mut [u8], y: usize, b: PxBox) {
    let x1 = (b.x + b.w).min(flags.len());
    if (b.y..b.y + b.h).contains(&y) && b.x < x1 {
        flags[b.x..x1].fill(0);
    }
}

/// The picture inside `at`, with the pixels that held since `prev` marked for use.
fn still_mark(prev: &GrayFrame, curr: &GrayFrame, at: PxBox) -> Mark {
    let PxBox { x, y, w, h } = at;
    let mut use_px = Vec::with_capacity(w * h);
    for row in y..y + h {
        let (before, now) = row_pair(prev, curr, row, x, x + w);
        use_px.extend(before.iter().zip(now).map(|(&p, &q)| held(p, q)));
    }
    Mark {
        x,
        y,
        w,
        h,
        pix: curr.crop_px(x, y, w, h).pixels,
        use_px,
    }
}

fn score_marks(marks: &[Mark], frame: &GrayFrame) -> Option<bool> {
    let mut strong = false;
    let mut scored = false;
    let mut weak = true;
    for mark in marks {
        let s = mark.score(frame);
        if s < 0.0 {
            continue;
        }
        scored = true;
        if s >= 0.72 {
            strong = true;
        }
        if s >= 0.45 {
            weak = false;
        }
    }
    if !scored {
        None
    } else if strong {
        Some(true)
    } else if weak {
        Some(false)
    } else {
        None
    }
}

fn stdev_masked(px: &[u8], mask: &[bool]) -> f32 {
    let vals: Vec<f32> = px
        .iter()
        .zip(mask)
        .filter(|(_, m)| **m)
        .map(|(&p, _)| f32::from(p))
        .collect();
    if vals.len() < 2 {
        return 0.0;
    }
    let n = vals.len() as f32;
    let mean = vals.iter().sum::<f32>() / n;
    (vals.iter().map(|p| (p - mean).powi(2)).sum::<f32>() / n).sqrt()
}

fn masked_ncc(a: &[u8], b: &[u8], mask: &[bool]) -> f32 {
    if a.len() != b.len() || a.len() != mask.len() {
        return -1.0;
    }
    let mut n = 0f32;
    let mut sa = 0f32;
    let mut sb = 0f32;
    for ((p, q), m) in a.iter().zip(b).zip(mask) {
        if *m {
            n += 1.0;
            sa += f32::from(*p);
            sb += f32::from(*q);
        }
    }
    if n < 40.0 {
        return -1.0;
    }
    let ma = sa / n;
    let mb = sb / n;
    let mut va = 0f32;
    let mut vb = 0f32;
    let mut cov = 0f32;
    for ((p, q), m) in a.iter().zip(b).zip(mask) {
        if *m {
            let da = f32::from(*p) - ma;
            let db = f32::from(*q) - mb;
            va += da * da;
            vb += db * db;
            cov += da * db;
        }
    }
    let sa = (va / n).sqrt();
    let sb = (vb / n).sqrt();
    if sa < 8.0 || sb < 8.0 {
        return if sa < 8.0 && sb < 8.0 && (ma - mb).abs() < 12.0 {
            1.0
        } else {
            0.0
        };
    }
    (cov / n / (sa * sb)).clamp(-1.0, 1.0)
}

fn segment(crop: &GrayFrame) -> Vec<Glyph> {
    segment_marks(crop)
        .into_iter()
        .filter(|slot| !slot.colon)
        .map(|slot| slot.glyph)
        .collect()
}

struct InkSlot {
    glyph: Glyph,
    x: usize,
    w: usize,
    colon: bool,
}

fn segment_marks(crop: &GrayFrame) -> Vec<InkSlot> {
    let mask = ink_mask(crop);
    let (w, h) = (crop.width, crop.height);
    if w == 0 || h == 0 || mask.iter().all(|b| !*b) {
        return Vec::new();
    }
    // The clock box is padded, so measure columns against the rows that actually hold ink.
    // A hollow digit's side strokes are only a couple of pixels; the padding used to drop them
    // and split one glyph into two.
    let mut band0 = h;
    let mut band1 = 0;
    for y in 0..h {
        if (0..w).any(|x| mask[y * w + x]) {
            band0 = band0.min(y);
            band1 = band1.max(y + 1);
        }
    }
    if band1 <= band0 {
        return Vec::new();
    }
    let col_ink: Vec<bool> = (0..w)
        .map(|x| (band0..band1).any(|y| mask[y * w + x]))
        .collect();
    let mut runs = Vec::new();
    let mut x = 0;
    while x < w {
        if !col_ink[x] {
            x += 1;
            continue;
        }
        let x0 = x;
        while x < w && col_ink[x] {
            x += 1;
        }
        runs.push((x0, x));
    }
    if runs.is_empty() {
        return Vec::new();
    }
    let mut widths: Vec<usize> = runs.iter().map(|(a, b)| b - a).collect();
    widths.sort_unstable();
    let median = widths[widths.len() / 2].max(1);
    let mut glyphs = Vec::new();
    for (x0, x1) in runs {
        let gw = x1 - x0;
        // A colon is a single column. A "1" is wider than that.
        if gw == 1 && median >= 3 {
            glyphs.push(InkSlot {
                glyph: 0,
                x: x0,
                w: gw,
                colon: true,
            });
            continue;
        }
        let mut y0 = h;
        let mut y1 = 0;
        for y in 0..h {
            if (x0..x1).any(|cx| mask[y * w + cx]) {
                y0 = y0.min(y);
                y1 = y1.max(y + 1);
            }
        }
        if y1 <= y0 {
            continue;
        }
        let gh = y1 - y0;
        let mut tight = vec![false; gw * gh];
        for y in y0..y1 {
            for cx in x0..x1 {
                tight[(y - y0) * gw + (cx - x0)] = mask[y * w + cx];
            }
        }
        glyphs.push(InkSlot {
            glyph: pack(&tight, gw, gh),
            x: x0,
            w: gw,
            colon: false,
        });
    }
    glyphs
}

/// Put the leading colon back on a sub-minute clock the text engine returned as bare seconds.
/// The play clock beside it is also bare seconds, and it has no colon packed against it.
/// ADR-007: the game clock decides. See docs/adr/ADR-007-break-detector.md
fn restore_subminute_clock(frame: &GrayFrame, at: PxBox, text: &str) -> String {
    let canon = canonical_word(text);
    if is_clock_token(&canon) {
        return text.to_string();
    }
    if colon_seconds(&canon).is_some() && packed_colon_before(frame, at) {
        format!(":{canon}")
    } else {
        text.to_string()
    }
}

/// How far a stroke must sit from the plate before it counts as ink.
const COLON_CONTRAST: u8 = 36;
/// A colon is at most this many pixels wide. A digit, including "1", is wider.
const COLON_MAX_W: usize = 2;
/// Smallest gap that still counts as packed against the seconds.
const COLON_TIGHT_MIN: usize = 3;

/// A colon is two stacked dots, narrower than a digit, packed against the seconds.
/// Windows OCR often drops that leading colon on `:51`, and the play clock beside it
/// has no colon of its own. Downscaled colon dots are dim, so ink is measured against
/// the plate rather than a fixed bright floor.
fn packed_colon_before(frame: &GrayFrame, at: PxBox) -> bool {
    if at.w == 0 || at.h < 4 || frame.width == 0 || frame.height == 0 {
        return false;
    }
    let plate = plate_level(frame, at);
    let dark = plate >= 128;
    let x1 = (at.x + at.w).min(frame.width);
    let y0 = at.y.saturating_sub(1);
    let y1 = (at.y + at.h + 1).min(frame.height);
    if x1 <= at.x || y1 <= y0 + 3 {
        return false;
    }
    // A colon is a thin mark. A "1" is wider than that, and it is not a colon.
    let max_colon_w = COLON_MAX_W;
    let tight = (at.h / 2).max(COLON_TIGHT_MIN);
    let cols = ink_columns(
        frame,
        at.x.saturating_sub(tight + max_colon_w),
        x1,
        y0,
        y1,
        plate,
        dark,
    );
    let Some(digit_left) = digit_left(&cols, at.x) else {
        return false;
    };
    let digit_span = cols
        .iter()
        .find(|(x, _)| *x == digit_left)
        .map(|(_, rows)| row_span(rows))
        .unwrap_or(at.h);
    let mut i = 0;
    while i < cols.len() {
        if cols[i].0 >= digit_left {
            break;
        }
        let start = cols[i].0;
        let mut end = start;
        let mut rows = cols[i].1.clone();
        let mut j = i + 1;
        while j < cols.len()
            && cols[j].0 <= end + 1
            && cols[j].0 < digit_left
            && cols[j].0 - start < max_colon_w
        {
            end = cols[j].0;
            rows.extend(cols[j].1.iter().copied());
            j += 1;
        }
        let width = end - start + 1;
        let gap = digit_left.saturating_sub(end + 1);
        if width <= max_colon_w && gap <= tight && is_colon(&rows, digit_span) {
            return true;
        }
        i = j.max(i + 1);
    }
    false
}

fn stroke(p: u8, plate: u8, dark: bool) -> bool {
    if dark {
        plate.saturating_sub(p) >= COLON_CONTRAST
    } else {
        p.saturating_sub(plate) >= COLON_CONTRAST
    }
}

fn plate_level(frame: &GrayFrame, at: PxBox) -> u8 {
    let mut vals = Vec::new();
    let x1 = (at.x + at.w).min(frame.width);
    let y1 = (at.y + at.h).min(frame.height);
    for y in at.y..y1 {
        for x in at.x..x1 {
            vals.push(frame.get(x, y));
        }
    }
    if vals.is_empty() {
        return 0;
    }
    vals.sort_unstable();
    // A tight digit box is mostly stroke. The plate is the darker quartile.
    vals[vals.len() / 4]
}

fn ink_columns(
    frame: &GrayFrame,
    x0: usize,
    x1: usize,
    y0: usize,
    y1: usize,
    plate: u8,
    dark: bool,
) -> Vec<(usize, Vec<usize>)> {
    let mut cols = Vec::new();
    let x1 = x1.min(frame.width);
    let y1 = y1.min(frame.height);
    for x in x0.min(frame.width)..x1 {
        let rows: Vec<usize> = (y0..y1)
            .filter(|&y| stroke(frame.get(x, y), plate, dark))
            .collect();
        if !rows.is_empty() {
            cols.push((x, rows));
        }
    }
    cols
}

/// Left edge of the seconds inside the OCR box.
fn digit_left(cols: &[(usize, Vec<usize>)], box_x: usize) -> Option<usize> {
    cols.iter().map(|c| c.0).find(|&x| x >= box_x)
}

fn row_span(rows: &[usize]) -> usize {
    match (rows.iter().min(), rows.iter().max()) {
        (Some(a), Some(b)) => b - a + 1,
        _ => 0,
    }
}

/// Two dots with a gap, or a short bar the downscale smeared those dots into.
/// A digit is taller than that bar.
fn is_colon(rows: &[usize], digit_span: usize) -> bool {
    if stacked_dots(rows) {
        return true;
    }
    let span = row_span(rows);
    rows.len() >= 2 && span >= 3 && span < digit_span
}

fn stacked_dots(rows: &[usize]) -> bool {
    if rows.len() < 2 {
        return false;
    }
    let mut ys = rows.to_vec();
    ys.sort_unstable();
    ys.dedup();
    let mut clusters = 1usize;
    let mut run = 1usize;
    let mut tallest = 1usize;
    for pair in ys.windows(2) {
        if pair[1] == pair[0] + 1 {
            run += 1;
            tallest = tallest.max(run);
        } else if pair[1] > pair[0] + 1 {
            clusters += 1;
            run = 1;
        }
    }
    // Two short dots with a gap. A digit stroke with a hole is taller than a dot.
    clusters == 2 && tallest <= 2 && ys[ys.len() - 1] >= ys[0] + 3
}

/// Digits that sit against a colon. No colon means the crop is not a clock.
fn segment_clock(crop: &GrayFrame) -> Option<Vec<Glyph>> {
    let marks = segment_marks(crop);
    let colon = marks.iter().position(|slot| slot.colon)?;
    let mut before = Vec::new();
    let mut i = colon;
    while i > 0 && before.len() < 2 {
        i -= 1;
        if marks[i].colon {
            break;
        }
        let gap = marks[i + 1]
            .x
            .saturating_sub(marks[i].x.saturating_add(marks[i].w));
        if gap > marks[i].w.max(2) {
            break;
        }
        before.push(marks[i].glyph);
    }
    before.reverse();
    let mut after = Vec::new();
    let mut j = colon + 1;
    while j < marks.len() && after.len() < 2 {
        if marks[j].colon {
            break;
        }
        let gap = marks[j]
            .x
            .saturating_sub(marks[j - 1].x.saturating_add(marks[j - 1].w));
        if gap > marks[j].w.max(2) {
            break;
        }
        after.push(marks[j].glyph);
        j += 1;
    }
    if after.len() < 2 {
        return None;
    }
    let mut slots = before;
    slots.extend(after);
    (2..=4).contains(&slots.len()).then_some(slots)
}

fn ink_mask(crop: &GrayFrame) -> Vec<bool> {
    let n = crop.pixels.len() as u32;
    if n == 0 {
        return Vec::new();
    }
    let mut best = vec![false; crop.pixels.len()];
    let mut best_score = u32::MAX;
    for thr in [96u8, 128, 160] {
        for inv in [false, true] {
            let mask: Vec<bool> = crop
                .pixels
                .iter()
                .map(|&p| if inv { p < thr } else { p >= thr })
                .collect();
            let ink = mask.iter().filter(|b| **b).count() as u32;
            let ratio = ink * 100 / n;
            if (8..=60).contains(&ratio) {
                let score = ratio.abs_diff(35);
                if score < best_score {
                    best_score = score;
                    best = mask;
                }
            }
        }
    }
    best
}

pub(crate) fn pack(ink: &[bool], w: usize, h: usize) -> Glyph {
    let mut g = 0u128;
    if w == 0 || h == 0 {
        return g;
    }
    for oy in 0..12 {
        for ox in 0..8 {
            let x = ox * w / 8;
            let y = oy * h / 12;
            if ink[y * w + x] {
                g |= 1u128 << (oy * 8 + ox);
            }
        }
    }
    g
}

#[derive(Clone, Copy, Default)]
struct LineRead {
    clock: Option<u32>,
    /// Clock tokens on the line, including a shift ticker's penalty times.
    clocks: u8,
    period: Option<u8>,
    overtime: Option<u8>,
    halftime: bool,
    score: Option<(u16, u16)>,
}

/// The scorebug's line: the row of `region`, or the best of the `windows` when nothing was found.
fn scorebug_line(
    frame: &GrayFrame,
    region: Option<PxBox>,
    windows: &[(PxBox, Page)],
    learned: &[Option<Glyph>; 10],
    feed: Option<u32>,
) -> LineRead {
    if let Some(at) = region {
        // The hit is one slice of the row. The rest of that row is the same
        // scorebug: the score and a clockless overtime mark sit beside it.
        let row = PxBox {
            x: 0,
            y: at.y,
            w: frame.width.max(1),
            h: at.h.max(1),
        };
        return read_scorebug_line(frame, row, learned, feed);
    }
    let mut best = LineRead::default();
    for (_, page) in windows {
        let read = parse_tokens(&page.tokens(), feed);
        if better_line(&read, &best) {
            best = read;
        }
    }
    best
}

/// A clock beats a line without one. Otherwise the line with more of the
/// scorebug (overtime, score, period) wins, and a tie keeps the later window.
fn better_line(next: &LineRead, best: &LineRead) -> bool {
    match (shift_ticker(next), shift_ticker(best)) {
        (true, false) => return false,
        (false, true) => return true,
        _ => {}
    }
    let rank = |line: &LineRead| {
        let mut n = 0;
        if line.overtime.is_some() {
            n += 3;
        }
        if line.score.is_some() {
            n += 2;
        }
        if line.period.is_some() || line.halftime {
            n += 1;
        }
        n
    };
    match (next.clock.is_some(), best.clock.is_some()) {
        (true, false) => true,
        (false, true) => false,
        _ => rank(next) > 0 && rank(next) >= rank(best),
    }
}

fn read_scorebug_line(
    frame: &GrayFrame,
    at: PxBox,
    learned: &[Option<Glyph>; 10],
    feed: Option<u32>,
) -> LineRead {
    if at.w == 0 || at.h == 0 || at.x >= frame.width || at.y >= frame.height {
        return LineRead::default();
    }
    let crop = frame.crop_px(at.x, at.y, at.w, at.h);
    parse_tokens(&text::tokens(&crop, learned), feed)
}

fn parse_tokens(toks: &[text::Token], feed: Option<u32>) -> LineRead {
    let mut rows: Vec<Vec<text::Token>> = Vec::new();
    let mut ordered = toks.to_vec();
    ordered.sort_by_key(|t| (t.y, t.x));
    for t in ordered {
        let same = rows.last_mut().is_some_and(|row| {
            let y = row[0].y;
            let h = row[0].h.max(t.h);
            t.y < y + h && y < t.y + t.h
        });
        if same {
            rows.last_mut().expect("row").push(t);
        } else {
            rows.push(vec![t]);
        }
    }
    let mut merged = LineRead::default();
    let mut clock_row = LineRead::default();
    let mut saw_clock = false;
    for row in &mut rows {
        row.sort_by_key(|t| t.x);
        let one = parse_row(row, feed);
        // The feed already broke ties inside this row. Another row's time does not replace it.
        if one.clock.is_some() && (!saw_clock || better_line(&one, &clock_row)) {
            clock_row = one;
            saw_clock = true;
        }
        if one.period.is_some() {
            merged.period = one.period;
        }
        if one.overtime.is_some() {
            merged.overtime = one.overtime;
        }
        if one.score.is_some() {
            merged.score = one.score;
        }
        merged.halftime |= one.halftime;
    }
    merged.clock = clock_row.clock;
    merged
}

fn parse_row(toks: &[text::Token], feed: Option<u32>) -> LineRead {
    let mut words: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut prev: Option<&text::Token> = None;
    for t in toks {
        if let Some(p) = prev {
            let gap = t.x.saturating_sub(p.x + p.w);
            // A narrow "1" plus a colon is about four pixels. A space is wider than that.
            if gap > 4 && !cur.is_empty() {
                words.push(std::mem::take(&mut cur));
            }
        }
        cur.push(t.ch);
        prev = Some(t);
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    let mut line = line_from_words(&words, feed);
    // The colon, not a glued neighbour, decides the clock. `:51` then `40` stays `:51`
    // even when a small gap made the row reader pack them into one word.
    if let Some(secs) = clock_from_tokens(toks, feed) {
        line.clock = Some(secs);
        line.clocks = line.clocks.max(1);
    }
    line
}

/// Clock from a colon and the digits packed against it. A number with a wider gap
/// is the play clock or a score, and it does not join.
/// ADR-007: the game clock decides. See docs/adr/ADR-007-break-detector.md
fn clock_from_tokens(toks: &[text::Token], feed: Option<u32>) -> Option<u32> {
    let mut ordered = toks.to_vec();
    ordered.sort_by_key(|t| t.x);
    let mut times = Vec::new();
    for (i, tok) in ordered.iter().enumerate() {
        if tok.ch != ':' {
            continue;
        }
        let mut mins = String::new();
        let mut k = i;
        while k > 0 && mins.len() < 3 {
            let prev = &ordered[k - 1];
            if !prev.ch.is_ascii_digit() || !tokens_packed(prev, &ordered[k]) {
                break;
            }
            mins.insert(0, prev.ch);
            k -= 1;
        }
        let mut secs = String::new();
        let mut n = i + 1;
        while n < ordered.len() && secs.len() < 2 {
            let next = &ordered[n];
            let prev = &ordered[n - 1];
            if !next.ch.is_ascii_digit() || !tokens_packed(prev, next) {
                break;
            }
            secs.push(next.ch);
            n += 1;
        }
        if secs.is_empty() {
            continue;
        }
        let text = if mins.is_empty() {
            format!(":{secs}")
        } else {
            format!("{mins}:{secs}")
        };
        if let Some(secs) = clock_marked(&text).or_else(|| clock_tenths(&text)) {
            times.push(secs);
        } else if feed.is_some_and(|f| f > COUNT_DOWN_MAX_SECS) {
            if let Some(secs) = clock_marked_long(&text) {
                times.push(secs);
            }
        }
    }
    choose_clock(&times, feed)
}

fn tokens_packed(left: &text::Token, right: &text::Token) -> bool {
    let gap = right.x.saturating_sub(left.x.saturating_add(left.w));
    gap <= left.w.max(right.w).max(2)
}

/// Words from the system text engine. A colon may arrive as its own word or as a dot.
fn parse_read_words(raw: &[String], feed: Option<u32>) -> LineRead {
    let mut words = Vec::new();
    for w in raw {
        for part in w.split_whitespace() {
            if !part.is_empty() {
                words.push(part.to_string());
            }
        }
    }
    line_from_words(&words, feed)
}

fn line_from_words(words: &[String], feed: Option<u32>) -> LineRead {
    let words = prepare_words(words);
    let mut period = None;
    let mut overtime = None;
    let mut halftime = false;
    let mut i = 0;
    while i < words.len() {
        // "1st & 10" is the down, not the first quarter. Leaving it as a period
        // clears a clockless overtime mark on the next read.
        if down_ordinal(&words, i) {
            i += 1;
            continue;
        }
        if let Some((n, used)) = overtime_phrase(&words, i) {
            overtime = Some(n);
            i += used;
            continue;
        }
        match period_word(&words[i]) {
            Some(PeriodWord::Number(n)) => period = Some(n),
            Some(PeriodWord::Overtime(n)) => overtime = Some(n),
            Some(PeriodWord::Halftime) => halftime = true,
            None => {}
        }
        i += 1;
    }
    let clocks = words.iter().filter(|w| is_clock_token(w)).count() as u8;
    LineRead {
        clock: game_clock(&words, feed),
        clocks,
        period,
        overtime,
        halftime,
        score: score_pair(&words),
    }
}

/// One token, uppercased, with the punctuation a text engine glues on.
fn canonical_word(w: &str) -> String {
    let mut upper = String::with_capacity(w.len());
    for c in w.chars() {
        match c {
            ';' => upper.push(':'),
            '-' | '\u{2013}' | '\u{2014}' | '\u{2212}' => {}
            other => upper.extend(other.to_uppercase()),
        }
    }
    // A colon the reader split off the clock. A lone dot is that same colon.
    if !upper.is_empty() && upper.chars().all(|c| c == ':' || c == '.') {
        return if upper.contains(':') {
            ":".into()
        } else {
            ".".into()
        };
    }
    // ".51" is ":51" with the leading colon read as a dot. Trimming the dot would
    // leave bare seconds, and those are not a clock.
    if let Some(rest) = upper.strip_prefix('.') {
        if colon_seconds(rest).is_some() {
            return format!(":{rest}");
        }
    }
    let trimmed = upper
        .trim_matches(|c: char| matches!(c, '.' | ',' | '!' | '?' | '"' | '\'' | '|' | '·'))
        .to_string();
    let squeezed = if trimmed.contains('.')
        && trimmed.chars().any(|c| c.is_ascii_alphabetic())
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.')
    {
        trimmed.chars().filter(|c| *c != '.').collect()
    } else {
        trimmed
    };
    // "O/T" and "2/OT" are overtime. "1/2" is not, and stays as it was.
    if squeezed.contains('/') {
        let flat: String = squeezed.chars().filter(|c| *c != '/').collect();
        if overtime_token(&flat).is_some() {
            return flat;
        }
    }
    squeezed
}

fn prepare_words(raw: &[String]) -> Vec<String> {
    let mut words = Vec::new();
    for w in raw {
        let t = canonical_word(w);
        if t.is_empty() {
            continue;
        }
        words.push(t);
    }
    let mut joined = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let ordinal = i + 1 < words.len()
            && words[i].len() == 1
            && words[i].chars().all(|c| c.is_ascii_digit())
            && matches!(words[i + 1].as_str(), "ST" | "ND" | "RD" | "TH");
        if ordinal {
            joined.push(format!("{}{}", words[i], words[i + 1]));
            i += 2;
            continue;
        }
        // The text engine sometimes splits the overtime mark into two letters.
        if words[i].as_str() == "O" && words.get(i + 1).is_some_and(|w| w == "T") {
            joined.push("OT".into());
            i += 2;
            continue;
        }
        joined.push(words[i].clone());
        i += 1;
    }
    stitch_clocks(joined)
}

/// Put a colon back into a clock the reader split apart.
///
/// "11" ":" "04" and "11:" "04" are `11:04`. "11.04" is the same colon read as a
/// dot. "10" "38" has no colon and stays two scores. ":24" after "10" stays the
/// play clock, not `10:24`.
fn stitch_clocks(words: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < words.len() {
        if let Some(mins) = words[i].strip_suffix(':') {
            if clock_mins_text(mins) && words.get(i + 1).is_some_and(|s| clock_secs_text(s)) {
                out.push(format!("{mins}:{}", words[i + 1]));
                i += 2;
                continue;
            }
        }
        let sep = words.get(i + 1).map(String::as_str);
        if clock_mins_text(&words[i])
            && matches!(sep, Some(":" | "."))
            && words.get(i + 2).is_some_and(|s| clock_secs_text(s))
        {
            out.push(format!("{}:{}", words[i], words[i + 2]));
            i += 3;
            continue;
        }
        if words[i] == ":" || words[i] == "." {
            // ":24" split into ":" and "24" is still a clock under a minute.
            if let Some(next) = words.get(i + 1) {
                if next.chars().next().is_some_and(|c| c.is_ascii_digit())
                    && clock_tenths(&format!(":{next}")).is_some()
                {
                    out.push(format!(":{next}"));
                    i += 2;
                    continue;
                }
            }
            i += 1;
            continue;
        }
        out.push(dot_as_colon(&words[i]));
        i += 1;
    }
    out
}

fn clock_mins_text(w: &str) -> bool {
    (1..=3).contains(&w.len()) && w.chars().all(|c| c.is_ascii_digit())
}

fn clock_secs_text(w: &str) -> bool {
    if w.len() != 2 || !w.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    w.parse::<u32>().is_ok_and(|s| s < 60)
}

/// "11.04" is a colon. "25.4" is tenths and is left alone.
fn dot_as_colon(w: &str) -> String {
    let Some((mins, secs)) = w.split_once('.') else {
        return w.to_string();
    };
    if clock_mins_text(mins) && clock_secs_text(secs) {
        format!("{mins}:{secs}")
    } else {
        w.to_string()
    }
}

fn is_plain_ot(w: &str) -> bool {
    matches!(w, "OT" | "0T" | "OVERTIME")
}

/// A single overtime token: "OT", "2OT", "OT2", "2NDOT", "0T", "OVERTIME".
fn overtime_token(w: &str) -> Option<u8> {
    if is_plain_ot(w) {
        return Some(1);
    }
    if let Some(rest) = w.strip_suffix("OT").or_else(|| w.strip_suffix("0T")) {
        return ot_number(rest);
    }
    if let Some(rest) = w.strip_prefix("OT").or_else(|| w.strip_prefix("0T")) {
        return ot_number(rest);
    }
    None
}

fn ot_number(rest: &str) -> Option<u8> {
    if rest.is_empty() {
        return Some(1);
    }
    if let Some(n) = ordinal_number(rest) {
        return Some(n);
    }
    if rest.chars().all(|c| c.is_ascii_digit()) {
        let n: u8 = rest.parse().ok()?;
        return (1..=9).contains(&n).then_some(n);
    }
    None
}

fn ordinal_number(w: &str) -> Option<u8> {
    for suf in ["ST", "ND", "RD", "TH"] {
        let Some(num) = w.strip_suffix(suf) else {
            continue;
        };
        if num.len() == 1 && num.chars().all(|c| c.is_ascii_digit()) {
            let n: u8 = num.parse().ok()?;
            return (1..=9).contains(&n).then_some(n);
        }
    }
    None
}

/// One digit, the overtime index in "2 OT" or "OT 2". A score is two digits or sits on a team.
fn bare_ot_num(w: &str) -> Option<u8> {
    if w.len() != 1 {
        return None;
    }
    let n: u8 = w.parse().ok()?;
    (1..=9).contains(&n).then_some(n)
}

fn spelled_ot_count(w: &str) -> Option<u8> {
    match w {
        "DOUBLE" => Some(2),
        "TRIPLE" => Some(3),
        _ => None,
    }
}

fn bare_number(w: &str) -> bool {
    !w.is_empty() && w.chars().all(|c| c.is_ascii_digit())
}

/// "1st & 10" / "2nd and goal". The ordinal is the down.
fn down_ordinal(words: &[String], i: usize) -> bool {
    words.get(i).is_some_and(|w| ordinal_number(w).is_some())
        && words
            .get(i + 1)
            .is_some_and(|w| matches!(w.as_str(), "&" | "AND" | "GOAL"))
}

/// Overtime written across words, and how many of those words it uses.
///
/// "2nd OT", "2nd overtime", "2 OT", "OT 2", "double OT", "over time".
/// "OT 1st & 10" stays the first extra period: the ordinal is the down.
/// "IWS 3 OT" stays the first extra period: the 3 is the score.
fn overtime_phrase(words: &[String], i: usize) -> Option<(u8, usize)> {
    if let Some(n) = phrase_index(words, i) {
        if let Some(tail) = ot_tail(words, i + 1) {
            return Some((n, 1 + tail));
        }
    }
    let w = words.get(i)?;
    if is_plain_ot(w) {
        if let Some(n) = trailing_ot_index(words, i + 1) {
            return Some((n, 2));
        }
    }
    if w == "OVER" && words.get(i + 1).is_some_and(|n| n == "TIME") {
        if let Some(n) = trailing_ot_index(words, i + 2) {
            return Some((n, 3));
        }
        return Some((1, 2));
    }
    None
}

fn phrase_index(words: &[String], i: usize) -> Option<u8> {
    let w = words.get(i)?;
    if let Some(n) = ordinal_number(w).or_else(|| spelled_ot_count(w)) {
        return Some(n);
    }
    let n = bare_ot_num(w)?;
    if i > 0 && is_teamish(&words[i - 1]) {
        return None;
    }
    Some(n)
}

fn ot_tail(words: &[String], i: usize) -> Option<usize> {
    let w = words.get(i)?;
    if is_plain_ot(w) {
        return Some(1);
    }
    if w == "OVER" && words.get(i + 1).is_some_and(|n| n == "TIME") {
        return Some(2);
    }
    None
}

fn trailing_ot_index(words: &[String], i: usize) -> Option<u8> {
    if down_ordinal(words, i) {
        return None;
    }
    let w = words.get(i)?;
    if let Some(n) = ordinal_number(w) {
        return Some(n);
    }
    let n = bare_ot_num(w)?;
    // "OT 7 3" is a score, not the 7th overtime.
    if words.get(i + 1).is_some_and(|next| bare_number(next)) {
        return None;
    }
    Some(n)
}

/// Away and home totals in one scorebug read.
///
/// A number beside a team mark is a score. A clock, a shot total, and the yards
/// in "1st & 10" are not. Two totals, left then right, are the pair.
fn score_pair(words: &[String]) -> Option<(u16, u16)> {
    let mut beside_team = Vec::new();
    let mut bare = Vec::new();
    for (i, w) in words.iter().enumerate() {
        if is_distance(words, i) || is_shot_total(words, i) {
            continue;
        }
        let Some(n) = score_number(w) else {
            continue;
        };
        if i > 0 && is_teamish(&words[i - 1]) {
            beside_team.push(n);
        } else {
            bare.push(n);
        }
    }
    let pair = if beside_team.len() >= 2 {
        (beside_team[0], beside_team[1])
    } else if beside_team.len() == 1 && !bare.is_empty() {
        (beside_team[0], bare[0])
    } else if beside_team.is_empty() && bare.len() >= 2 {
        (bare[0], bare[1])
    } else {
        return None;
    };
    Some(pair)
}

fn score_number(w: &str) -> Option<u16> {
    if is_clock_token(w) || !is_number(w) {
        return None;
    }
    let n: u16 = w.parse().ok()?;
    (n <= 200).then_some(n)
}

fn is_clock_token(w: &str) -> bool {
    clock_marked(w).is_some() || clock_tenths(w).is_some()
}

/// Yards to go, not a score. "1st & 10", "and 10", "goal".
fn is_distance(words: &[String], i: usize) -> bool {
    let Some(prev) = i.checked_sub(1).and_then(|j| words.get(j)) else {
        return false;
    };
    matches!(prev.as_str(), "&" | "AND" | "GOAL")
}

/// The number immediately beside a shots label. The score sits one token further out.
fn is_shot_total(words: &[String], i: usize) -> bool {
    let shots = |j: usize| words.get(j).is_some_and(|w| is_shots(w));
    shots(i + 1) || (i > 0 && shots(i - 1))
}

/// A short team mark. Period words, overtime, and stat labels are not teams.
fn is_teamish(w: &str) -> bool {
    let n = w.chars().count();
    (2..=5).contains(&n)
        && w.chars().all(|c| c.is_ascii_alphabetic())
        && period_word(w).is_none()
        && !is_penalty(w)
        && !is_shots(w)
        && !matches!(
            w,
            "AND" | "GOAL" | "BALL" | "DOWN" | "YDS" | "YARD" | "YARDS" | "FLAG" | "SAFETY"
        )
}

/// The game clock in one scorebug read.
///
/// A clock has a colon (`11:04`, `:25`, `:25.4`). Under a minute the bug may omit
/// the leading zero (`:51`). Two scores sitting next to each other (`10` then `38`)
/// are not `10:38`, and a run of digits with no colon (`1104`, `1038`) is not one
/// either. A power-play clock and a score read next to shots on goal do not count.
/// When that leaves two times — the game clock and a shot or play clock — the one
/// nearer `feed` is kept. With no feed, the last time stands.
///
/// A soccer clock counts up past 20:00 ("67:12"). A time that long is only taken when the
/// feed's own clock is past 20:59 too, so a count-down sport never reads one.
fn game_clock(words: &[String], feed: Option<u32>) -> Option<u32> {
    let long = feed.is_some_and(|f| f > COUNT_DOWN_MAX_SECS);
    let mut marked = Vec::new();
    for (i, w) in words.iter().enumerate() {
        if penalty_clock(words, i) || shot_number(words, i) {
            continue;
        }
        let count_up = || long.then(|| clock_marked_long(w)).flatten();
        if let Some(secs) = clock_marked(w)
            .or_else(|| clock_tenths(w))
            .or_else(count_up)
        {
            marked.push(secs);
        }
    }
    choose_clock(&marked, feed)
}

/// Several times from one read. The nearest to the feed is the game clock.
/// The same distance keeps the earlier time. One time, or no feed, keeps the
/// last time, which is what a single pass used to keep.
fn choose_clock(times: &[u32], feed: Option<u32>) -> Option<u32> {
    if times.len() > 1 {
        if let Some(feed) = feed {
            return times.iter().copied().min_by_key(|secs| secs.abs_diff(feed));
        }
    }
    times.last().copied()
}

fn is_penalty(w: &str) -> bool {
    matches!(
        w,
        "POWER" | "PLAY" | "POWERPLAY" | "PP" | "PENALTY" | "PEN" | "ADVANTAGE" | "PK"
    )
}

fn is_shots(w: &str) -> bool {
    matches!(w, "SOG" | "SHOTS" | "SHOT")
}

fn is_number(w: &str) -> bool {
    !w.is_empty() && w.chars().all(|c| c.is_ascii_digit())
}

/// A clock written on a power play or a penalty, not the period clock.
fn penalty_clock(words: &[String], i: usize) -> bool {
    let near = |j: usize| words.get(j).is_some_and(|w| is_penalty(w));
    near(i.saturating_sub(1)) || (i >= 2 && near(i - 2)) || near(i + 1)
}

/// A score or a shot total sitting against an SOG label.
fn shot_number(words: &[String], i: usize) -> bool {
    if !words.get(i).is_some_and(|w| is_number(w)) {
        return false;
    }
    let label = |j: usize| words.get(j).is_some_and(|w| is_shots(w));
    if label(i + 1) || (i > 0 && label(i - 1)) {
        return true;
    }
    // "2" "18" "SOG": the score is two tokens before the label.
    i + 2 < words.len() && is_number(&words[i + 1]) && label(i + 2)
}

fn clock_marked(w: &str) -> Option<u32> {
    // A colon is required. A dot is only the tenths of "4:06.1", not a stand-in
    // that would let a score read as a time.
    let (mins, rest) = w.split_once(':')?;
    let secs = match rest.split_once('.') {
        Some((secs, frac)) if frac.len() == 1 && frac.chars().all(|c| c.is_ascii_digit()) => secs,
        _ => rest,
    };
    clock_pair(mins, secs)
}

/// The longest count-down clock any sport shows (a 20-minute period), in seconds, plus the
/// rest of that minute.
const COUNT_DOWN_MAX_SECS: u32 = 20 * 60 + 59;

/// A count-up soccer clock, `67:12` or `105:40` (up to 130 minutes).
fn clock_marked_long(w: &str) -> Option<u32> {
    let (mins, secs) = w.split_once(':')?;
    if !(2..=3).contains(&mins.len()) || secs.len() != 2 {
        return None;
    }
    let m: u32 = mins.parse().ok()?;
    let s: u32 = secs.parse().ok()?;
    (s < 60 && m <= 130).then_some(m * 60 + s)
}

fn clock_pair(mins: &str, secs: &str) -> Option<u32> {
    if !(1..=2).contains(&mins.len()) || secs.len() != 2 {
        return None;
    }
    let m: u32 = mins.parse().ok()?;
    let s: u32 = secs.parse().ok()?;
    (s < 60 && m <= 20).then_some(m * 60 + s)
}

/// A clock under a minute, written `:25.4`, `:25`, `.25`, `:7.3`, or `25.4`.
fn clock_tenths(w: &str) -> Option<u32> {
    if let Some(body) = w.strip_prefix(':').or_else(|| w.strip_prefix('.')) {
        return match body.split_once('.') {
            Some((secs, _)) => short_seconds(secs),
            None => colon_seconds(body),
        };
    }
    let (secs, frac) = w.split_once('.')?;
    if frac.len() != 1 {
        return None;
    }
    short_seconds(secs)
}

/// The seconds after a colon. A scorebug always writes two digits there (`:07`), so a colon with
/// one digit is a time that was only partly read. The built-in reader makes `:7` out of `6:46` in
/// a light pill at the sample's size; taken as 0:07 it put a wrong clock on the tile, and because
/// it flickers between `:7` and `:4` it also passed for a running clock, after which every frame
/// it could not read was a missing scorebug and so a commercial (ez-040).
fn colon_seconds(secs: &str) -> Option<u32> {
    (secs.len() == 2).then(|| short_seconds(secs)).flatten()
}

/// Seconds as written, one or two digits. One digit only stands on its own with tenths (`7.3`).
fn short_seconds(secs: &str) -> Option<u32> {
    if !(1..=2).contains(&secs.len()) || !secs.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let s: u32 = secs.parse().ok()?;
    (s < 60).then_some(s)
}

enum PeriodWord {
    Number(u8),
    Overtime(u8),
    Halftime,
}

fn period_word(w: &str) -> Option<PeriodWord> {
    let w = canonical_word(w);
    if matches!(w.as_str(), "HT" | "HALF" | "HALFTIME") {
        return Some(PeriodWord::Halftime);
    }
    if let Some(n) = overtime_token(&w) {
        return Some(PeriodWord::Overtime(n));
    }
    if let Some(d) = w
        .strip_prefix('Q')
        .or_else(|| w.strip_prefix('P'))
        .or_else(|| w.strip_suffix('Q'))
    {
        if d.len() == 1 {
            let n: u8 = d.parse().ok()?;
            return (1..=9).contains(&n).then_some(PeriodWord::Number(n));
        }
    }
    ordinal_number(&w).map(PeriodWord::Number)
}

/// Wall-clock lag for a clock read off the picture.
///
/// The scoreboard history is sparse. While the clock is counting down at a normal rate, the
/// reading is placed between the two samples it falls between. A frozen clock (a timeout, a
/// review) is skipped: one frame can't say where inside the stoppage the picture is.
pub fn delay_for_picture_clock(
    samples: &[(Millis, u8, u32)],
    clock_secs: u32,
    now: Millis,
    period: Option<u8>,
) -> Option<u64> {
    let start = now.saturating_sub(crate::model::MAX_STREAM_DELAY_MS);
    let mut best: Option<Millis> = None;
    for w in samples.windows(2) {
        let (a_at, a_period, a_clock) = w[0];
        let (b_at, b_period, b_clock) = w[1];
        if period.is_some_and(|p| p != a_period) {
            continue;
        }
        if a_at > now || b_at > now || a_period != b_period || a_clock <= b_clock {
            continue;
        }
        if clock_secs > a_clock || clock_secs < b_clock {
            continue;
        }
        let span_c = a_clock - b_clock;
        let span_t = b_at.saturating_sub(a_at);
        if span_c == 0 || span_t == 0 {
            continue;
        }
        let rate_x100 = u64::from(span_c).saturating_mul(100_000) / span_t;
        if !(40..=250).contains(&rate_x100) {
            continue;
        }
        let at = a_at + u64::from(a_clock - clock_secs) * span_t / u64::from(span_c);
        if at > now || at < start {
            continue;
        }
        best = Some(best.map_or(at, |p| p.max(at)));
    }
    best.map(|at| now - at)
}

/// How long the picture's score has been behind the feed.
///
/// A score that still matches the live board says nothing about delay. A score the feed
/// has already moved on from lines the stream up with the last time that total was current.
pub fn delay_for_picture_score(
    samples: &[(Millis, u16, u16)],
    away: u16,
    home: u16,
    now: Millis,
) -> Option<u64> {
    let live = samples.iter().rev().find(|s| s.0 <= now)?;
    if live.1 == away && live.2 == home {
        return None;
    }
    // The last poll that still showed this score is one interval before the change.
    // The change itself is the first later sample, so the stream lines up with the
    // midpoint of those two polls.
    let old_at = samples
        .iter()
        .rev()
        .find(|s| s.0 <= now && s.1 == away && s.2 == home)?
        .0;
    let new_at = samples
        .iter()
        .find(|s| s.0 > old_at && s.0 <= now && (s.1 != away || s.2 != home))?
        .0;
    let at = old_at + new_at.saturating_sub(old_at) / 2;
    let delay = now.saturating_sub(at);
    (1_000..=crate::model::MAX_STREAM_DELAY_MS)
        .contains(&delay)
        .then_some(delay)
}

/// Totals the feed has shown for this game. `showing` is the one the stream
/// should be on; `history` is the earlier ones, oldest first.
#[derive(Clone, Copy)]
pub struct ShownScores<'a> {
    pub history: &'a [(u16, u16)],
    pub showing: (u16, u16),
}

/// Whether this frame shows the game graphic.
///
/// `Some(true)` when a game clock is readable, the score matches this game, or
/// the scorebug says overtime and there is no clock (football). `Some(false)`
/// when a score was read and it is not this game, and neither a clock nor an
/// overtime mark is there. `None` when the frame does not say.
pub fn game_graphic_on(update: &PictureUpdate, scores: Option<ShownScores<'_>>) -> Option<bool> {
    if update.halftime {
        return update.bug_present;
    }
    let score_ok = score_shows_game(update.score, scores);
    // Overtime with no clock is still the game. College football keeps the
    // scorebug up and takes the clock away. A score that is not this game
    // does not count: the mark has to belong to the broadcast we are watching.
    if update.overtime.is_some() && update.clock_secs.is_none() && score_ok != Some(false) {
        return Some(true);
    }
    // A readable clock, including 0:00, means the scorebug is on the screen.
    if update.clock_secs.is_some() {
        return Some(true);
    }
    match score_ok {
        Some(true) => Some(true),
        // Digits that are not this game's score are not the scorebug.
        Some(false) => update.bug_present.map(|_| false),
        // No clock, score, halftime or overtime. Where the scorebug carries a game clock, any
        // other text (an ad's "SAVE 25%", a phone number) is a missing scorebug.
        None if update.clock_expected => update.bug_present.map(|_| false),
        // Not clocked (yet, or no game clock in this sport): a number on a still plate.
        None => update.bug_present,
    }
}

/// `Some(true)` when the read score is one this game has shown. `Some(false)`
/// when it is not. `None` when this frame has no score.
///
/// 0–0 only counts while the feed is still 0–0. Every game starts there, so an
/// old 0–0 is not evidence later.
fn score_shows_game(read: Option<(u16, u16)>, scores: Option<ShownScores<'_>>) -> Option<bool> {
    let read = read?;
    let Some(scores) = scores else {
        return Some(true);
    };
    let same = |pair: (u16, u16)| pair == read || (pair.1, pair.0) == read;
    if read == (0, 0) {
        return Some(scores.showing == (0, 0));
    }
    Some(same(scores.showing) || scores.history.iter().copied().any(same))
}

#[cfg(test)]
pub(crate) mod synth {
    use super::*;

    const W: usize = 192;
    const H: usize = 108;

    pub struct Look {
        pub logo: bool,
        pub bug: bool,
        pub bar: bool,
        pub bar_phase: u8,
        pub commercial: bool,
    }

    pub fn frame(clock_secs: u32, look: &Look) -> GrayFrame {
        let mut px = vec![0u8; W * H];
        for y in 0..H {
            for x in 0..W {
                px[y * W + x] = if look.commercial {
                    if (y / 5) % 2 == 0 {
                        28
                    } else {
                        52
                    }
                } else if (x / 8) % 2 == 0 {
                    72
                } else {
                    96
                };
            }
        }
        let mut frame = GrayFrame::new(W, H, px).unwrap();
        if look.bar {
            for y in 94..H {
                for x in 0..W {
                    let on = ((x / 4) + usize::from(look.bar_phase)) % 2 == 0;
                    frame.pixels[y * W + x] = if on { 36 } else { 210 };
                }
            }
        }
        if look.bug {
            fill_border(&mut frame, 4, 4, 56, 28, 18, 230);
            let mins = clock_secs / 60;
            let secs = clock_secs % 60;
            let text = format!("{mins:02}:{secs:02}");
            crate::breaks::text::paint(&mut frame, 12, 12, &text);
        }
        if look.logo {
            for y in 0..12 {
                for x in 0..16 {
                    let on = (x + y) % 2 == 0;
                    frame.pixels[(8 + y) * W + (158 + x)] = if on { 20 } else { 235 };
                }
            }
        }
        frame
    }

    pub(super) fn fill_border(
        frame: &mut GrayFrame,
        x: usize,
        y: usize,
        w: usize,
        h: usize,
        fill: u8,
        edge: u8,
    ) {
        for yy in y..y + h {
            for xx in x..x + w {
                let border = xx < x + 2 || yy < y + 2 || xx + 2 >= x + w || yy + 2 >= y + h;
                frame.pixels[yy * frame.width + xx] = if border { edge } else { fill };
            }
        }
    }
}

#[cfg(test)]
mod before;

#[cfg(test)]
mod tests {
    use super::*;

    /// Pairs of frames in a row: the broadcast script with its cuts, the same frame twice, noise
    /// that held in places, and frames of odd sizes.
    fn frame_pairs() -> Vec<(GrayFrame, GrayFrame)> {
        use crate::perf_tests::script_frame;
        let mut out: Vec<_> = [0u32, 1, 57, 118, 119, 120, 150, 179, 180, 240]
            .into_iter()
            .map(|i| (script_frame(i).0, script_frame(i + 1).0))
            .collect();
        out.push((script_frame(5).0, script_frame(5).0));
        let look = game_look();
        out.push((synth::frame(300, &look), synth::frame(299, &look)));
        let mut seed = 0x9e37_79b9u32;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            seed
        };
        for (w, h) in [(96, 54), (65, 41), (24, 13), (9, 8), (192, 108)] {
            for moved in [2, 30, 80] {
                let (mut a, mut b) = (GrayFrame::filled(w, h, 0), GrayFrame::filled(w, h, 0));
                for y in 0..h {
                    for x in 0..w {
                        // Blocks of light and dark, so there are edges and plain parts.
                        let i = y * w + x;
                        let v = if (x / 7 + y / 5) % 3 == 0 { 210 } else { 60 };
                        a.pixels[i] = v + (next() % 12) as u8;
                        b.pixels[i] = if next() % 100 < moved {
                            (next() % 256) as u8
                        } else {
                            a.pixels[i]
                        };
                    }
                }
                out.push((a, b));
            }
        }
        out
    }

    #[test]
    fn the_searches_find_what_the_flood_fills_found() {
        let text = |v: &dyn std::fmt::Debug| format!("{v:?}");
        let (mut clocks, mut logos, mut corners, mut bottoms) = (0, 0, 0, 0);
        for (prev, curr) in frame_pairs() {
            let (w, h) = (curr.width, curr.height);
            assert_eq!(
                changed_pixels(&prev, &curr),
                before::changed_pixels(&prev, &curr)
            );
            let at = |x: usize, y: usize, w: usize, h: usize| PxBox { x, y, w, h };
            let regions = [
                None,
                Some(at(w / 2, h * 3 / 4, w / 2, h / 4)),
                Some(at(1, 1, w / 3, h / 2)),
                Some(at(w - 2, h - 2, 9, 9)),
            ];
            for region in regions {
                let clock = find_clock_in(&prev, &curr, region);
                assert_eq!(
                    text(&clock),
                    text(&before::find_clock_in(&prev, &curr, region))
                );
                clocks += usize::from(clock.is_some());
                let clock = clock.unwrap_or(at(w / 4, h / 2, 6, 5));
                let found = capture_logos(&prev, &curr, clock, region);
                assert_eq!(
                    text(&found),
                    text(&before::capture_logos(&prev, &curr, clock, region))
                );
                logos += found.len();
                for b in [region.unwrap_or(clock), clock] {
                    assert_eq!(
                        box_stable(&prev, &curr, b),
                        before::box_stable(&prev, &curr, b)
                    );
                    assert_eq!(
                        glyphs_held(&prev, &curr, b),
                        before::glyphs_held(&prev, &curr, b)
                    );
                }
            }
            let bottom = capture_bottom_scorebug(&prev, &curr);
            assert_eq!(
                text(&bottom),
                text(&before::capture_bottom_scorebug(&prev, &curr))
            );
            bottoms += usize::from(bottom.is_some());
            // Windows that overlap, one that sticks out, and boxes that are left out.
            let windows = [
                (0, 0, w / 2, h / 2),
                (w / 3, 0, w / 2, h / 2),
                (w * 3 / 4, h * 3 / 4, w, h),
            ];
            for skip in [
                vec![],
                vec![at(0, h / 3, w, h)],
                vec![at(3, 2, 8, 6), at(w - 4, 0, 40, h)],
            ] {
                let inside = |x: usize, y: usize| skip.iter().any(|b| before::in_rect(x, y, *b));
                let found = corner_components(&prev, &curr, &windows, &skip, 3, 15.0);
                assert_eq!(
                    text(&found),
                    text(&before::corner_components(
                        &prev, &curr, &windows, inside, 3, 15.0
                    ))
                );
                corners += found.len();
            }
        }
        let found = (clocks, logos, corners, bottoms);
        assert!(
            clocks > 5 && logos > 2 && corners > 5 && bottoms > 2,
            "there was something to find: {found:?}"
        );
    }

    fn game_look() -> synth::Look {
        synth::Look {
            logo: true,
            bug: true,
            bar: true,
            bar_phase: 0,
            commercial: false,
        }
    }

    #[test]
    fn gray_roundtrip_rejects_oversize() {
        let bytes: Vec<u8> = (0..16).map(|i| i * 7).collect();
        let s = encode_gray(&bytes);
        let frame = decode_gray(&s, 4, 4).unwrap();
        assert_eq!(frame.pixels, bytes);
        assert!(decode_gray(&s, 641, 10).is_none());
        assert!(decode_gray("!!!!", 2, 2).is_none());
    }

    /// `decode_b64` before ez-006 PERF-6, kept to check the table decoder against.
    fn decode_b64_before(s: &str) -> Option<Vec<u8>> {
        fn val(c: u8) -> Option<u8> {
            match c {
                b'A'..=b'Z' => Some(c - b'A'),
                b'a'..=b'z' => Some(c - b'a' + 26),
                b'0'..=b'9' => Some(c - b'0' + 52),
                b'+' => Some(62),
                b'/' => Some(63),
                _ => None,
            }
        }
        let bytes = s.as_bytes();
        if !bytes.len().is_multiple_of(4) {
            return None;
        }
        let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
        for chunk in bytes.chunks(4) {
            let pad = chunk.iter().rev().take_while(|c| **c == b'=').count();
            if pad > 2 {
                return None;
            }
            let mut n = 0u32;
            for (i, c) in chunk.iter().enumerate() {
                if *c == b'=' {
                    if i < 2 {
                        return None;
                    }
                    continue;
                }
                n = (n << 6) | u32::from(val(*c)?);
            }
            n <<= 6 * pad as u32;
            out.push((n >> 16) as u8);
            if pad < 2 {
                out.push((n >> 8) as u8);
            }
            if pad == 0 {
                out.push(n as u8);
            }
        }
        Some(out)
    }

    #[test]
    fn the_table_decoder_accepts_and_decodes_exactly_what_the_old_one_did() {
        let mut s = 0x9e37_79b9_u32;
        let mut next = move || {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            s
        };
        // Every frame the webview can send: real base64 of every length mod 3.
        for n in (0..70).chain([416 * 234, 640 * 400]) {
            let bytes: Vec<u8> = (0..n).map(|_| next() as u8).collect();
            let text = encode_gray(&bytes);
            assert_eq!(decode_b64(&text), Some(bytes.clone()), "len {n}");
            assert_eq!(decode_b64(&text), decode_b64_before(&text), "len {n}");
        }
        // Malformed text: padding anywhere, bytes outside the alphabet, odd lengths.
        let pool = b"AZaz09+/====-_ .\n\xff";
        for round in 0..20_000 {
            let len = (next() % 17) as usize;
            let mut text: Vec<u8> = (0..len)
                .map(|_| pool[next() as usize % pool.len()])
                .collect();
            if round % 3 == 0 {
                // Mostly valid with one odd byte, so the fast and slow paths mix.
                let ok = encode_gray(&[next() as u8, next() as u8, next() as u8, 7, 9, 200]);
                text = ok.into_bytes();
                let at = next() as usize % text.len();
                text[at] = pool[next() as usize % pool.len()];
            }
            let text = String::from_utf8_lossy(&text).into_owned();
            assert_eq!(decode_b64(&text), decode_b64_before(&text), "{text:?}");
        }
        for text in [
            "", "AB==", "AB=C", "A===", "====", "ABC=DEFG", "AB==AB==", "QUJD", "QU==",
        ] {
            assert_eq!(decode_b64(text), decode_b64_before(text), "{text:?}");
        }
        // A longer text with every possible character at each place.
        let long = encode_gray(&(0..150).map(|i| (i * 7 % 251) as u8).collect::<Vec<u8>>());
        for at in 0..long.len() {
            for c in 0..128u8 {
                let mut text = long.clone().into_bytes();
                text[at] = c;
                let text = String::from_utf8(text).unwrap();
                assert_eq!(decode_b64(&text), decode_b64_before(&text), "{c} at {at}");
            }
        }
    }

    #[test]
    fn a_compact_clock_in_the_bottom_band_is_found_while_the_middle_moves() {
        let mut a = synth::frame(600, &game_look());
        let mut b = synth::frame(600, &game_look());
        // Digits sitting in the bottom strip, the place a football scorebug keeps its clock.
        for y in 96..104 {
            for x in 80..100 {
                let on = (x + y) % 3 == 0;
                a.pixels[y * a.width + x] = if on { 30 } else { 220 };
                b.pixels[y * b.width + x] = if on { 220 } else { 30 };
            }
        }
        // Players moving through the middle must not hide that cluster.
        for y in 40..70 {
            for x in 20..160 {
                b.pixels[y * b.width + x] = ((x * 3 + y) % 80) as u8 + 40;
            }
        }
        let clock = find_clock(&a, &b).expect("bottom scorebug clock");
        assert!(clock.y > 80, "clock at {clock:?}");
        assert!(clock.w * 2 <= a.width);
    }

    #[test]
    fn bottom_bar_alone_is_not_a_clock() {
        let look = game_look();
        let mut shifted = game_look();
        shifted.bar_phase = 1;
        let a = synth::frame(12 * 60 + 11, &look);
        let b = synth::frame(12 * 60 + 11, &shifted);
        assert!(
            find_clock(&a, &b).is_none(),
            "a scrolling edge bar is not the clock"
        );
    }

    fn glass_bug(clock: &str, phase: u8, x: usize) -> GrayFrame {
        let mut px = vec![0u8; 192 * 108];
        for y in 0..108 {
            for x0 in 0..192 {
                // The picture behind the glass changes by more than the still-plate allowance.
                let on = ((x0 / 5) + (y / 5) + usize::from(phase)).is_multiple_of(2);
                px[y * 192 + x0] = if on { 24 } else { 150 };
            }
        }
        let mut frame = GrayFrame::new(192, 108, px).unwrap();
        // A translucent panel: the moving picture still shows through.
        for y in 6..26 {
            for xx in 4..78 {
                let i = y * 192 + xx;
                frame.pixels[i] /= 2;
            }
        }
        crate::breaks::text::paint(&mut frame, x, 10, clock);
        frame
    }

    #[test]
    fn a_glass_scorebug_is_read_from_the_bright_clock() {
        let mut watch = PictureWatch::default();
        let a = glass_bug("12:34", 0, 12);
        let b = glass_bug("12:34", 1, 12);
        let _ = watch.push(&a);
        let up = watch.push(&b);
        assert_eq!(
            up.bug_present,
            Some(true),
            "a translucent plate still has a clock that stayed bright"
        );
        let c = glass_bug("12:33", 2, 12);
        assert_eq!(
            watch.push(&c).bug_present,
            Some(true),
            "the clock can tick while the picture behind the glass moves"
        );
    }

    #[test]
    fn a_moving_bright_clock_is_not_a_glass_scorebug() {
        let mut watch = PictureWatch::default();
        let a = glass_bug("12:34", 0, 12);
        let b = glass_bug("12:34", 1, 28);
        let _ = watch.push(&a);
        assert_ne!(
            watch.push(&b).bug_present,
            Some(true),
            "bright strokes that moved are not a held clock"
        );
    }

    #[test]
    fn clock_is_found_and_a_remaining_bar_is_not_the_game() {
        let look = game_look();
        let a = synth::frame(12 * 60 + 11, &look);
        let b = synth::frame(12 * 60 + 10, &look);
        let mut watch = PictureWatch::default();
        assert_ne!(
            watch.push(&a).bug_present,
            Some(false),
            "the first sample has no previous frame to compare"
        );
        assert_eq!(
            watch.push(&a).bug_present,
            Some(true),
            "the clock numbers are the scorebug once the plate has held still"
        );
        let up = watch.push(&b);
        assert_eq!(up.bug_present, Some(true), "the scorebug is still on");

        let mut replay = game_look();
        replay.bug = false;
        let up = watch.push(&synth::frame(0, &replay));
        assert_ne!(
            up.bug_present,
            Some(true),
            "a corner logo without a number is not the scorebug"
        );

        let mut ad = game_look();
        ad.bug = false;
        ad.logo = false;
        ad.commercial = true;
        let up = watch.push(&synth::frame(0, &ad));
        assert_eq!(
            up.bug_present,
            Some(false),
            "the edge bar stays up and is not the game"
        );
    }

    fn bottom_game(secs: u32, bug: bool, mark: bool, salt: u8) -> GrayFrame {
        let mut look = game_look();
        look.bug = false;
        look.logo = false;
        look.bar = false;
        let mut frame = synth::frame(secs, &look);
        for y in 28..78 {
            for x in 8..184 {
                frame.pixels[y * frame.width + x] =
                    salt.wrapping_mul(17).wrapping_add((x * 3 + y) as u8);
            }
        }
        if mark {
            for y in 0usize..14 {
                for x in 0usize..18 {
                    let on = (x + y).is_multiple_of(2);
                    frame.pixels[(6 + y) * frame.width + (168 + x)] = if on { 16 } else { 230 };
                }
            }
        }
        if bug {
            for y in 92..108 {
                for x in 0..frame.width {
                    frame.pixels[y * frame.width + x] = 24;
                }
            }
            let mins = secs / 60;
            let rem = secs % 60;
            crate::breaks::text::paint(&mut frame, 8, 96, &format!("ER {mins:02}:{rem:02}"));
        }
        frame
    }

    #[test]
    fn a_bottom_scorebug_and_a_corner_mark_mean_the_game_is_on() {
        let mut watch = PictureWatch::default();
        let first = bottom_game(14 * 60 + 47, true, true, 0);
        assert_ne!(watch.push(&first).bug_present, Some(false));
        assert_eq!(
            watch.push(&first).bug_present,
            Some(true),
            "the bottom scorebug's numbers are on once the plate has held still"
        );
        let up = watch.push(&bottom_game(14 * 60 + 46, true, true, 1));
        assert_eq!(up.bug_present, Some(true), "the scorebug stays on");

        let up = watch.push(&bottom_game(0, false, false, 2));
        assert_eq!(
            up.bug_present,
            Some(false),
            "the numbers leave for a commercial"
        );

        let up = watch.push(&bottom_game(0, false, true, 3));
        assert_ne!(
            up.bug_present,
            Some(true),
            "a corner mark without a number is not the scorebug"
        );

        let up = watch.push(&bottom_game(14 * 60 + 40, true, false, 4));
        assert_eq!(
            up.bug_present,
            Some(true),
            "the bottom scorebug alone means the game is on"
        );
    }

    #[test]
    fn a_still_corner_without_numbers_is_not_a_scorebug() {
        let mut watch = PictureWatch::default();
        for n in 0..4 {
            let up = watch.push(&bottom_game(600, false, true, n));
            assert_ne!(up.bug_present, Some(true), "frame {n}");
        }
    }

    #[test]
    fn a_number_on_moving_pixels_is_not_a_scorebug() {
        let mut watch = PictureWatch::default();
        for n in 0..4u8 {
            let mut frame = GrayFrame::filled(192, 108, 30);
            let shift = usize::from(n) * 8;
            for y in 0..36 {
                for x in 0..96 {
                    frame.pixels[y * 192 + x] = n.wrapping_mul(50).wrapping_add((x + y) as u8);
                }
            }
            crate::breaks::text::paint(&mut frame, 8 + shift, 8, "14:02");
            let up = watch.push(&frame);
            assert_ne!(
                up.bug_present,
                Some(true),
                "frame {n} has a number, and the pixels under it moved"
            );
        }
    }

    #[test]
    fn a_still_number_is_a_scorebug() {
        let mut frame = GrayFrame::filled(192, 108, 30);
        crate::breaks::text::paint(&mut frame, 12, 8, "14:02");
        let mut watch = PictureWatch::default();
        assert_ne!(watch.push(&frame).bug_present, Some(true));
        assert_eq!(watch.push(&frame).bug_present, Some(true));
    }

    #[test]
    fn letters_alone_are_not_a_scorebug_and_a_number_is() {
        let mut letters = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut letters, 12, 8, "CWT");
        assert_ne!(
            PictureWatch::default().push(&letters).bug_present,
            Some(true)
        );

        let mut number = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut number, 12, 8, "14:02");
        let mut numbers = PictureWatch::default();
        assert_ne!(numbers.push(&number).bug_present, Some(true));
        assert_eq!(numbers.push(&number).bug_present, Some(true));

        let mut both = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut both, 12, 8, "CWT 21");
        let mut watch = PictureWatch::default();
        assert_ne!(watch.push(&both).bug_present, Some(true));
        assert_eq!(watch.push(&both).bug_present, Some(true));
    }

    #[test]
    fn a_broadcast_scorebug_stays_on_while_the_picture_moves() {
        use crate::breaks::text::{paint_face, Face};
        let mut watch = PictureWatch::default();
        for n in 0..12u8 {
            let mut frame = GrayFrame::filled(416, 234, 40);
            for y in 40..180 {
                for x in 20..390 {
                    frame.pixels[y * 416 + x] = n.wrapping_mul(17).wrapping_add(x as u8);
                }
            }
            // Bottom-right plate, the shape of a hoops scorebug: score plus period and clock.
            for y in 180..230 {
                for x in 250..410 {
                    frame.pixels[y * 416 + x] = 12;
                }
            }
            paint_face(&mut frame, 260, 186, "CWT 9  LKS 6", Face::Broadcast);
            paint_face(&mut frame, 260, 206, "1ST 8:52", Face::Broadcast);
            // A stick in the corner is not the scorebug.
            for y in 4..40 {
                frame.pixels[y * 416 + 8] = 230;
                frame.pixels[y * 416 + 9] = 230;
            }
            let up = watch.push(&frame);
            if n == 0 {
                assert_ne!(up.bug_present, Some(false), "frame {n}");
            } else {
                assert_eq!(up.bug_present, Some(true), "frame {n}");
            }
            assert_eq!(up.clock_secs, Some(8 * 60 + 52), "frame {n}");
            assert_eq!(up.period, Some(1), "frame {n}");
        }
    }

    #[test]
    fn a_two_tone_scorebug_reads_the_clock_and_the_period() {
        use crate::breaks::text::{paint_face, Face};
        let mut frame = GrayFrame::filled(416, 234, 90);
        // The top band is the plate: dark row, then a light row with dark type.
        for y in 0..36 {
            for x in 0..220 {
                frame.pixels[y * 416 + x] = 14;
            }
        }
        for y in 36..70 {
            for x in 0..220 {
                frame.pixels[y * 416 + x] = 226;
            }
        }
        paint_face(&mut frame, 12, 8, "CWT 3  LKS 1  9:22", Face::Broadcast);
        paint_face(&mut frame, 12, 42, "2ND", Face::Broadcast);
        for y in 42..58 {
            for x in 12..160 {
                if frame.pixels[y * 416 + x] == 240 {
                    frame.pixels[y * 416 + x] = 18;
                }
            }
        }
        let mut watch = PictureWatch::default();
        let first = watch.push(&frame);
        assert_eq!(first.clock_secs, Some(9 * 60 + 22));
        assert_eq!(first.period, Some(2));
        assert_ne!(first.bug_present, Some(true));
        let up = watch.push(&frame);
        assert_eq!(up.bug_present, Some(true));
        assert_eq!(up.clock_secs, Some(9 * 60 + 22));
        assert_eq!(up.period, Some(2));
    }

    #[test]
    fn a_moving_edge_without_a_number_is_not_a_commercial() {
        let mut watch = PictureWatch::default();
        for n in 0..10u8 {
            let mut frame = GrayFrame::filled(192, 108, 30);
            for y in 20..90 {
                for x in 10..180 {
                    frame.pixels[y * 192 + x] = n.wrapping_mul(13).wrapping_add((x * 3) as u8);
                }
            }
            for y in 2..28 {
                frame.pixels[y * 192 + 4] = 220;
                frame.pixels[y * 192 + (8 + usize::from(n) % 6)] = 200;
            }
            let up = watch.push(&frame);
            assert_ne!(up.bug_present, Some(false), "frame {n}");
        }
    }

    #[test]
    fn the_scorebug_line_reads_the_clock_and_the_period() {
        let mut frame = GrayFrame::filled(192, 108, 30);
        crate::breaks::text::paint(&mut frame, 8, 8, "3RD 12:04");
        let up = PictureWatch::default().push(&frame);
        assert_eq!(up.clock_secs, Some(12 * 60 + 4));
        assert_eq!(up.period, Some(3));
        assert!(!up.halftime);

        let mut half = GrayFrame::filled(192, 108, 30);
        crate::breaks::text::paint(&mut half, 8, 8, "HT");
        let up = PictureWatch::default().push(&half);
        assert!(up.halftime);
        assert!(up.clock_secs.is_none());

        let mut extra = GrayFrame::filled(192, 108, 30);
        crate::breaks::text::paint(&mut extra, 8, 8, "OT 5:00");
        let up = PictureWatch::default().push(&extra);
        assert_eq!(up.overtime, Some(1));
        assert_eq!(up.clock_secs, Some(5 * 60));

        let mut clockless = GrayFrame::filled(192, 108, 30);
        crate::breaks::text::paint(&mut clockless, 8, 8, "CWT 24 IWS 21 OT");
        let up = PictureWatch::default().push(&clockless);
        assert_eq!(up.overtime, Some(1));
        assert_eq!(up.score, Some((24, 21)));
        assert!(up.clock_secs.is_none());
    }

    #[test]
    fn the_clock_the_score_and_clockless_overtime_decide_the_graphic() {
        let history = [(0u16, 0u16), (7, 0), (24, 21)];
        let board = ShownScores {
            history: &history,
            showing: (24, 21),
        };
        let mut up = PictureUpdate {
            bug_present: Some(false),
            clock_secs: Some(125),
            score: None,
            bug_box: None,
            period: Some(4),
            overtime: None,
            halftime: false,
            clock_in_box: false,
            clock_expected: false,
            mark: super::MarkRead::default(),
        };
        assert_eq!(game_graphic_on(&up, Some(board)), Some(true));
        up.clock_secs = Some(0);
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(true),
            "0:00 is still the scorebug"
        );
        up.clock_secs = None;
        up.score = Some((24, 21));
        assert_eq!(game_graphic_on(&up, Some(board)), Some(true));
        up.score = Some((21, 24));
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(true),
            "either side of the scorebug"
        );
        up.score = Some((7, 0));
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(true),
            "a delayed stream can still show the previous total"
        );
        up.score = Some((0, 0));
        up.bug_present = Some(true);
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(false),
            "0-0 is not this game once someone has scored"
        );
        up.score = Some((99, 1));
        assert_eq!(game_graphic_on(&up, Some(board)), Some(false));
        up.overtime = Some(1);
        up.score = Some((24, 21));
        up.bug_present = Some(false);
        assert_eq!(game_graphic_on(&up, Some(board)), Some(true));
        up.score = None;
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(true),
            "overtime with no clock and no score read is still the graphic"
        );
        up.score = Some((3, 0));
        assert_eq!(
            game_graphic_on(&up, Some(board)),
            Some(false),
            "overtime plus someone else's score is not this broadcast"
        );
        up.overtime = None;
        up.score = Some((24, 21));
        up.halftime = true;
        up.bug_present = Some(false);
        assert_eq!(game_graphic_on(&up, Some(board)), Some(false));
        up.halftime = false;
        assert_eq!(game_graphic_on(&up, None), Some(true));
    }

    #[test]
    fn delay_samples_average_and_a_wild_reading_is_ignored() {
        let mut watch = PictureWatch::default();
        assert!(watch.note_delay(20_000).is_none());
        assert_eq!(watch.note_delay(22_000), Some(21_000));
        assert_eq!(watch.note_delay(90_000), Some(21_000));
        assert_eq!(watch.note_delay(20_000), Some(20_666));
    }

    #[test]
    fn a_saved_box_is_the_only_area_checked() {
        let mut watch = PictureWatch::default();
        watch.recall(BugBox {
            x: 0.7,
            y: 0.0,
            w: 0.28,
            h: 0.25,
        });
        let mut outside = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut outside, 12, 8, "14:02");
        assert_ne!(watch.push(&outside).bug_present, Some(true));

        let mut inside = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut inside, 140, 8, "9");
        let up = watch.push(&inside);
        assert_eq!(up.bug_present, Some(true));
        assert!(up.bug_box.is_some());
    }

    #[test]
    fn the_system_read_is_the_clock_when_the_plate_holds_still() {
        let frame = GrayFrame::filled(192, 108, 40);
        let words = [
            ScreenWord {
                text: "3RD".into(),
                x: 0.05,
                y: 0.04,
                w: 0.08,
                h: 0.06,
            },
            ScreenWord {
                text: "12:04".into(),
                x: 0.16,
                y: 0.04,
                w: 0.12,
                h: 0.06,
            },
        ];
        let mut watch = PictureWatch::default();
        let first = watch.push_read(&frame, Some(&words), None);
        assert_eq!(first.clock_secs, Some(12 * 60 + 4));
        assert_eq!(first.period, Some(3));
        assert_ne!(first.bug_present, Some(true));
        let second = watch.push_read(&frame, Some(&words), None);
        assert_eq!(second.bug_present, Some(true));
        assert_eq!(second.clock_secs, Some(12 * 60 + 4));
        assert_eq!(second.period, Some(3));
    }

    fn at(text: &str, x: f32, y: f32) -> ScreenWord {
        ScreenWord {
            text: text.into(),
            x,
            y,
            w: 0.06,
            h: 0.05,
        }
    }

    #[test]
    fn a_top_middle_scorebug_beats_the_on_ice_penalty_clocks() {
        // Hockey: the scorebug hangs in the top middle. The bottom line is shift times.
        let words = vec![
            at("1", 0.34, 0.04),
            at("3RD", 0.42, 0.04),
            at("4:26", 0.50, 0.04),
            at("4", 0.60, 0.04),
            at("HINTZ", 0.08, 0.90),
            at("1:26", 0.16, 0.90),
            at("HEISKANEN", 0.24, 0.90),
            at("1:22", 0.34, 0.90),
            at("ROBERTSON", 0.42, 0.90),
            at("1:12", 0.54, 0.90),
            at("1:23", 0.70, 0.90),
        ];
        let frame = GrayFrame::filled(192, 108, 40);
        let mut watch = PictureWatch::default();
        let mut up = watch.push_read(&frame, Some(&words), None);
        for _ in 0..12 {
            up = watch.push_read(&frame, Some(&words), None);
        }
        assert_eq!(up.clock_secs, Some(4 * 60 + 26));
        assert_eq!(up.period, Some(3));
        assert_eq!(up.bug_present, Some(true));
        let saved = up.bug_box.expect("the top scorebug is the box");
        assert!(
            saved.y < 0.3 && saved.x > 0.2 && saved.x < 0.7,
            "the box stays on the top-middle bug, not the bottom line: {saved:?}"
        );
    }

    #[test]
    fn a_painted_clock_in_the_top_middle_is_the_scorebug() {
        let mut watch = PictureWatch::default();
        let mut last = None;
        for step in 0..8u32 {
            let secs = 4 * 60 + 26 - step;
            let mut frame = GrayFrame::filled(192, 108, 70);
            for y in 36..96 {
                for x in 8..184 {
                    frame.pixels[y * 192 + x] = ((x + y + step as usize) % 40) as u8 + 30;
                }
            }
            synth::fill_border(&mut frame, 68, 2, 56, 24, 16, 220);
            let text = format!("{:02}:{:02}", secs / 60, secs % 60);
            crate::breaks::text::paint(&mut frame, 76, 8, &text);
            last = Some(watch.push(&frame));
        }
        let up = last.expect("frames");
        assert_eq!(up.bug_present, Some(true));
        assert_eq!(up.clock_secs, Some(4 * 60 + 26 - 7));
    }

    fn line(texts: &[&str]) -> Vec<ScreenWord> {
        texts
            .iter()
            .enumerate()
            .map(|(i, t)| ScreenWord {
                text: (*t).into(),
                x: 0.02 + i as f32 * 0.06,
                y: 0.04,
                w: 0.05,
                h: 0.06,
            })
            .collect()
    }

    fn read_line(watch: &mut PictureWatch, texts: &[&str]) -> PictureUpdate {
        read_near(watch, texts, None)
    }

    fn read_near(watch: &mut PictureWatch, texts: &[&str], feed: Option<u32>) -> PictureUpdate {
        let frame = GrayFrame::filled(192, 108, 40);
        let words = line(texts);
        watch.push_read(&frame, Some(&words), feed)
    }

    #[test]
    fn a_score_does_not_replace_the_game_clock() {
        let mut watch = PictureWatch::default();
        let up = read_line(&mut watch, &["4TH", "4:06", "CWT", "113", "IWS", "115"]);
        assert_eq!(up.clock_secs, Some(4 * 60 + 6));
        assert_eq!(up.period, Some(4));
        assert_eq!(up.score, Some((113, 115)));
        let only = read_line(&mut PictureWatch::default(), &["115"]);
        assert!(only.clock_secs.is_none());
        assert!(only.score.is_none());
    }

    #[test]
    fn a_clock_needs_a_colon_and_scores_do_not_become_one() {
        // The glass scorebug: NY 10, 11:04, 4TH, 38. The scores are not 10:38.
        let fox = read_line(
            &mut PictureWatch::default(),
            &["1ST", "&", "10", ":24", "NY", "10", "11:04", "4TH", "38"],
        );
        assert_eq!(fox.clock_secs, Some(11 * 60 + 4));
        assert_eq!(fox.period, Some(4));
        assert_eq!(fox.score, Some((10, 38)));

        // The reader split the colon into its own word, or saw it as a dot.
        let split = read_line(
            &mut PictureWatch::default(),
            &["NY", "10", "11", ":", "04", "4TH", "38"],
        );
        assert_eq!(split.clock_secs, Some(11 * 60 + 4));
        assert_eq!(split.score, Some((10, 38)));
        let dotted = read_line(
            &mut PictureWatch::default(),
            &["NY", "10", "11.04", "4TH", "38"],
        );
        assert_eq!(dotted.clock_secs, Some(11 * 60 + 4));
        let stuck = read_line(
            &mut PictureWatch::default(),
            &["NY", "10", "11:", "04", "4TH", "38"],
        );
        assert_eq!(stuck.clock_secs, Some(11 * 60 + 4));

        // No colon: the two scores, and a packed digit run, are not a clock.
        let scores = read_line(&mut PictureWatch::default(), &["NY", "10", "38", "SEA"]);
        assert!(scores.clock_secs.is_none());
        assert_eq!(scores.score, Some((10, 38)));
        let packed = read_line(&mut PictureWatch::default(), &["4TH", "1104"]);
        assert!(packed.clock_secs.is_none());
        assert_eq!(packed.period, Some(4));
        // The colon dropped out. The leftover digits are not 11:04, 10:38, or 4:38.
        let dropped = read_line(
            &mut PictureWatch::default(),
            &["NY", "10", "11", "04", "4TH", "38"],
        );
        assert!(dropped.clock_secs.is_none());
        // A feed near 10:38 still keeps the colon clock.
        let near = read_near(
            &mut PictureWatch::default(),
            &["1ST", "&", "10", ":24", "NY", "10", "11:04", "4TH", "38"],
            Some(10 * 60 + 38),
        );
        assert_eq!(near.clock_secs, Some(11 * 60 + 4));
    }

    #[test]
    fn scores_beside_a_painted_clock_are_not_the_time() {
        let mut frame = GrayFrame::filled(220, 108, 30);
        crate::breaks::text::paint(&mut frame, 8, 8, "NY 10 11:04 4TH 38");
        let mut watch = PictureWatch::default();
        let _ = watch.push(&frame);
        let up = watch.push(&frame);
        assert_eq!(up.clock_secs, Some(11 * 60 + 4));
        assert_eq!(up.score, Some((10, 38)));
        assert_eq!(up.period, Some(4));
    }

    #[test]
    fn football_overtime_has_no_clock_and_the_score_stays_readable() {
        let mut watch = PictureWatch::default();
        let up = read_line(
            &mut watch,
            &["CWT", "24", "IWS", "21", "OT", "1ST", "&", "10"],
        );
        assert!(up.clock_secs.is_none());
        assert_eq!(up.overtime, Some(1));
        assert_eq!(up.score, Some((24, 21)));
        assert!(watch.stream_still_playing());
        let second = read_line(&mut watch, &["CWT", "17", "IWS", "17", "2OT"]);
        assert_eq!(second.overtime, Some(2));
        assert_eq!(second.score, Some((17, 17)));
        assert!(second.clock_secs.is_none());
        let word = read_line(
            &mut PictureWatch::default(),
            &["OVERTIME", "CWT", "10", "IWS", "7"],
        );
        assert_eq!(word.overtime, Some(1));
        assert_eq!(word.score, Some((10, 7)));
        assert!(word.clock_secs.is_none());
    }

    #[test]
    fn clockless_overtime_labels_name_the_extra_period() {
        let cases: &[(&[&str], u8)] = &[
            (&["2nd", "OT"], 2),
            (&["2nd OT"], 2),
            (&["1ST", "OT"], 1),
            (&["3RD", "OT"], 3),
            (&["4TH", "OVERTIME"], 4),
            (&["2ND", "OVER", "TIME"], 2),
            (&["2OT"], 2),
            (&["OT2"], 2),
            (&["2NDOT"], 2),
            (&["2-OT"], 2),
            (&["2/OT"], 2),
            (&["O.T."], 1),
            (&["2ND", "O.T."], 2),
            (&["overtime."], 1),
            (&["0T"], 1),
            (&["O", "T"], 1),
            (&["2", "OT"], 2),
            (&["OT", "2"], 2),
            (&["OT", "2ND"], 2),
            (&["DOUBLE", "OT"], 2),
            (&["TRIPLE", "OVERTIME"], 3),
        ];
        for (words, n) in cases {
            let mut watch = PictureWatch::default();
            let up = read_line(&mut watch, words);
            assert_eq!(up.overtime, Some(*n), "{words:?}");
            assert!(up.period.is_none(), "{words:?}");
            assert!(up.clock_secs.is_none(), "{words:?}");
            assert_eq!(watch.screen_overtime(), Some(*n), "{words:?}");
            assert!(watch.stream_still_playing(), "{words:?}");
        }

        // The digit beside the team is the score. The mark is still the first extra period.
        let scored = read_line(
            &mut PictureWatch::default(),
            &["CWT", "7", "IWS", "3", "OT"],
        );
        assert_eq!(scored.overtime, Some(1));
        assert_eq!(scored.score, Some((7, 3)));

        // Two bare numbers after the mark are a score, not the 7th overtime.
        let pair = read_line(&mut PictureWatch::default(), &["OT", "7", "3"]);
        assert_eq!(pair.overtime, Some(1));
        assert_eq!(pair.score, Some((7, 3)));

        // A down beside the mark is not a quarter, and it does not rename the extra period.
        let down = read_line(
            &mut PictureWatch::default(),
            &["CWT", "24", "IWS", "21", "OT", "1ST", "&", "10"],
        );
        assert_eq!(down.overtime, Some(1));
        assert!(down.period.is_none());
        let second_down = read_line(
            &mut PictureWatch::default(),
            &["2ND", "OT", "1ST", "&", "GOAL"],
        );
        assert_eq!(second_down.overtime, Some(2));
        assert!(second_down.period.is_none());

        // A quarter with a clock is still that quarter. Overtime does not stick to it.
        let mut watch = PictureWatch::default();
        read_line(&mut watch, &["2ND", "OT"]);
        assert_eq!(watch.screen_overtime(), Some(2));
        let quarter = read_line(&mut watch, &["3RD", "12:04"]);
        assert_eq!(quarter.period, Some(3));
        assert!(quarter.overtime.is_none());
        assert_eq!(quarter.clock_secs, Some(12 * 60 + 4));
        assert_eq!(watch.screen_overtime(), None);
        assert_eq!(watch.screen_period(), Some(3));

        // "1st & 10" on its own is not a period, so it does not wipe an overtime mark.
        let mut watch = PictureWatch::default();
        read_line(&mut watch, &["OVERTIME"]);
        let only_down = read_line(&mut watch, &["1ST", "&", "10"]);
        assert!(only_down.period.is_none());
        assert!(only_down.overtime.is_none());
        assert_eq!(watch.screen_overtime(), Some(1));
        assert!(watch.stream_still_playing());

        // Hockey and basketball keep a clock in overtime.
        let timed = read_line(&mut PictureWatch::default(), &["2OT", "5:00"]);
        assert_eq!(timed.overtime, Some(2));
        assert_eq!(timed.clock_secs, Some(5 * 60));
    }

    #[test]
    fn a_clockless_overtime_mark_across_the_bug_still_names_the_period() {
        let frame = GrayFrame::filled(192, 108, 40);
        let at = |text: &str, x: f32, w: f32| ScreenWord {
            text: text.into(),
            x,
            y: 0.04,
            w,
            h: 0.06,
        };
        let words = [
            at("CWT", 0.02, 0.05),
            at("24", 0.08, 0.04),
            at("IWS", 0.14, 0.05),
            at("21", 0.20, 0.04),
            at("1ST & 10", 0.42, 0.10),
            at("2nd OT", 0.78, 0.12),
        ];
        let mut watch = PictureWatch::default();
        let up = watch.push_read(&frame, Some(&words), None);
        assert_eq!(up.score, Some((24, 21)));
        assert_eq!(up.overtime, Some(2));
        assert!(up.period.is_none());
        assert!(up.clock_secs.is_none());
        assert_eq!(game_graphic_on(&up, None), Some(true));
        assert_eq!(watch.screen_overtime(), Some(2));
        assert!(watch.stream_still_playing());

        // A running quarter keeps its clock. A far "2OT" does not rename it.
        let timed = [
            at("3RD", 0.02, 0.05),
            at("12:04", 0.10, 0.08),
            at("2OT", 0.80, 0.06),
        ];
        let up = PictureWatch::default().push_read(&frame, Some(&timed), None);
        assert_eq!(up.period, Some(3));
        assert_eq!(up.clock_secs, Some(12 * 60 + 4));
        assert!(up.overtime.is_none());
    }

    #[test]
    fn overtime_with_no_digits_is_still_the_scorebug() {
        let mut watch = PictureWatch::default();
        let first = read_line(&mut watch, &["OVERTIME"]);
        assert_eq!(first.overtime, Some(1));
        assert_ne!(first.bug_present, Some(true));
        let second = read_line(&mut watch, &["OVERTIME"]);
        assert_eq!(second.overtime, Some(1));
        assert_eq!(second.bug_present, Some(true));
        assert!(watch.stream_still_playing());
    }

    #[test]
    fn a_soccer_clock_past_20_minutes_needs_a_feed_clock_past_it_too() {
        let words: Vec<String> = ["HBR", "1", "MDW", "0", "67:12"]
            .iter()
            .map(|w| w.to_string())
            .collect();
        assert_eq!(game_clock(&words, Some(4_020)), Some(67 * 60 + 12));
        assert_eq!(game_clock(&words, Some(600)), None, "a count-down feed");
        assert_eq!(game_clock(&words, None), None);
        let early: Vec<String> = ["HBR", "0", "MDW", "0", "12:40"]
            .iter()
            .map(|w| w.to_string())
            .collect();
        assert_eq!(
            game_clock(&early, Some(760)),
            Some(760),
            "under 20:00 as before"
        );
        assert_eq!(clock_marked_long("105:40"), Some(105 * 60 + 40));
        assert_eq!(clock_marked_long("131:00"), None);
        assert_eq!(clock_marked_long("7:30"), None);
    }

    #[test]
    fn a_power_play_and_shots_are_not_the_game_clock() {
        let mut watch = PictureWatch::default();
        let up = read_line(
            &mut watch,
            &[
                "2ND", ":25.4", "CWT", "2", "18", "SOG", "IWS", "2", "19", "SOG", "POWER", "PLAY",
                "1:00",
            ],
        );
        assert_eq!(up.clock_secs, Some(25));
        assert_eq!(up.period, Some(2));
        assert_eq!(up.score, Some((2, 2)));
        let dotted = read_line(
            &mut PictureWatch::default(),
            &["2ND", "25.4", "CWT", "2", "18", "SOG", "POWERPLAY", "1:00"],
        );
        assert_eq!(dotted.clock_secs, Some(25));
    }

    #[test]
    fn two_clocks_keep_the_time_nearer_the_feed() {
        let texts = &["4TH", "8:42", ":24", "CWT", "21", "IWS", "17"];
        let game = read_near(&mut PictureWatch::default(), texts, Some(8 * 60 + 40));
        assert_eq!(game.clock_secs, Some(8 * 60 + 42));
        assert_eq!(game.period, Some(4));
        assert_eq!(game.score, Some((21, 17)));
        let play = read_near(&mut PictureWatch::default(), texts, Some(22));
        assert_eq!(play.clock_secs, Some(24));
        assert_eq!(play.score, Some((21, 17)));
        // No feed: the last marked time stands.
        assert_eq!(
            read_near(&mut PictureWatch::default(), texts, None).clock_secs,
            Some(24)
        );

        let shot = &["Q3", "4:12", "0:28"];
        assert_eq!(
            read_near(&mut PictureWatch::default(), shot, Some(4 * 60 + 10)).clock_secs,
            Some(4 * 60 + 12)
        );
        assert_eq!(
            read_near(&mut PictureWatch::default(), shot, Some(30)).clock_secs,
            Some(28)
        );

        // A penalty clock stays out even when it sits nearer the feed.
        let pen = &[
            "2ND", ":25.4", "CWT", "2", "18", "SOG", "POWER", "PLAY", "1:00",
        ];
        assert_eq!(
            read_near(&mut PictureWatch::default(), pen, Some(58)).clock_secs,
            Some(25)
        );
    }

    #[test]
    fn a_separated_play_clock_can_be_the_nearer_time() {
        let frame = GrayFrame::filled(192, 108, 40);
        let words = [
            ScreenWord {
                text: "4TH".into(),
                x: 0.02,
                y: 0.04,
                w: 0.05,
                h: 0.06,
            },
            ScreenWord {
                text: "8:42".into(),
                x: 0.08,
                y: 0.04,
                w: 0.08,
                h: 0.06,
            },
            ScreenWord {
                text: "CWT".into(),
                x: 0.18,
                y: 0.04,
                w: 0.05,
                h: 0.06,
            },
            ScreenWord {
                text: "21".into(),
                x: 0.24,
                y: 0.04,
                w: 0.04,
                h: 0.06,
            },
            ScreenWord {
                text: ":24".into(),
                x: 0.78,
                y: 0.04,
                w: 0.06,
                h: 0.06,
            },
        ];
        let game = PictureWatch::default().push_read(&frame, Some(&words), Some(8 * 60 + 40));
        assert_eq!(game.clock_secs, Some(8 * 60 + 42));
        assert_eq!(game.period, Some(4));
        // The play clock is a different group. The feed does not pull it over the scorebug.
        let play = PictureWatch::default().push_read(&frame, Some(&words), Some(20));
        assert_eq!(play.clock_secs, Some(8 * 60 + 42));
        assert_eq!(play.period, Some(4));
    }

    #[test]
    fn a_ticker_clock_does_not_replace_the_scorebug() {
        let frame = GrayFrame::filled(192, 108, 40);
        let words = [
            ScreenWord {
                text: "CWT 21 IWS 17 4TH 8:42".into(),
                x: 0.02,
                y: 0.04,
                w: 0.40,
                h: 0.06,
            },
            ScreenWord {
                text: "LAK 7 EMB 3 2ND 8:40".into(),
                x: 0.02,
                y: 0.82,
                w: 0.46,
                h: 0.06,
            },
        ];
        let up = PictureWatch::default().push_read(&frame, Some(&words), Some(8 * 60 + 39));
        assert_eq!(up.clock_secs, Some(8 * 60 + 42));
        assert_eq!(up.score, Some((21, 17)));
    }

    #[test]
    fn a_play_clock_in_the_scorebug_still_loses_to_the_nearer_game_clock() {
        let texts = &["4TH", "8:42", ":07"];
        assert_eq!(
            read_near(&mut PictureWatch::default(), texts, Some(8 * 60 + 40)).clock_secs,
            Some(8 * 60 + 42)
        );
    }

    #[test]
    fn one_wild_clock_keeps_the_previous_time() {
        let mut watch = PictureWatch::default();
        assert_eq!(
            read_line(&mut watch, &["4TH", "4:06"]).clock_secs,
            Some(4 * 60 + 6)
        );
        assert_eq!(
            read_line(&mut watch, &["4TH", "1:15"]).clock_secs,
            Some(4 * 60 + 6)
        );
        assert_eq!(watch.screen_clock_secs(), Some(4 * 60 + 6));
        assert_eq!(
            read_line(&mut watch, &["4TH", "4:05"]).clock_secs,
            Some(4 * 60 + 5)
        );
    }

    #[test]
    fn a_repeated_new_clock_is_accepted() {
        let mut watch = PictureWatch::default();
        read_line(&mut watch, &["4TH", "4:06"]);
        assert_eq!(
            read_line(&mut watch, &["4TH", "2:00"]).clock_secs,
            Some(4 * 60 + 6)
        );
        assert_eq!(
            read_line(&mut watch, &["4TH", "1:58"]).clock_secs,
            Some(60 + 58)
        );
    }

    #[test]
    fn a_new_period_may_reset_the_clock() {
        let mut watch = PictureWatch::default();
        read_line(&mut watch, &["2ND", ":25"]);
        assert_eq!(
            read_line(&mut watch, &["3RD", "20:00"]).clock_secs,
            Some(20 * 60)
        );
        assert_eq!(
            read_line(&mut watch, &["OT", "5:00"]).clock_secs,
            Some(5 * 60)
        );
    }

    #[test]
    fn a_system_read_with_no_number_ignores_the_built_in_reader() {
        let mut frame = GrayFrame::filled(192, 108, 40);
        crate::breaks::text::paint(&mut frame, 12, 8, "14:02");
        let mut watch = PictureWatch::default();
        watch.push_read(&frame, Some(&[]), None);
        let up = watch.push_read(&frame, Some(&[]), None);
        assert_ne!(up.bug_present, Some(true));
        assert!(up.clock_secs.is_none());
    }

    #[test]
    fn a_full_width_bottom_bar_is_not_a_watermark() {
        let mut watch = PictureWatch::default();
        for n in 0..6u8 {
            let mut look = game_look();
            look.logo = false;
            look.bug = false;
            look.bar = true;
            look.bar_phase = 0;
            let mut frame = synth::frame(600, &look);
            for y in 20..80 {
                for x in 0..frame.width {
                    frame.pixels[y * frame.width + x] =
                        n.wrapping_mul(9).wrapping_add(x as u8).wrapping_mul(3);
                }
            }
            let up = watch.push(&frame);
            assert_ne!(up.bug_present, Some(true), "frame {n}");
        }
    }

    #[test]
    fn a_running_clock_is_read_after_one_rollover() {
        let look = game_look();
        let mut watch = PictureWatch::default();
        let mut last = None;
        for step in 0..=12 {
            let secs = 12 * 60 + 11 - step;
            last = Some(watch.push(&synth::frame(secs, &look)).clock_secs);
        }
        assert_eq!(last, Some(Some(12 * 60 + 11 - 12)));
    }

    #[test]
    fn a_scorebug_is_memorized_and_later_checks_stay_in_that_box() {
        let look = game_look();
        let mut watch = PictureWatch::default();
        for step in 0..16 {
            watch.push(&synth::frame(12 * 60 + 30 - step, &look));
        }
        let locked = watch.locked.expect("ten live checks lock the scorebug");
        assert!(
            locked.x + locked.w < 150,
            "the box stays on the scorebug, not the whole frame: {locked:?}"
        );
        let mut moved = game_look();
        moved.bug = false;
        moved.logo = false;
        let mut frame = synth::frame(30, &moved);
        for y in 8..22 {
            for x in 160..184 {
                frame.pixels[y * frame.width + x] =
                    if (x + y).is_multiple_of(2) { 240 } else { 16 };
            }
        }
        let up = watch.push(&frame);
        assert_ne!(
            up.bug_present,
            Some(true),
            "a clock outside the memorized box is not the game"
        );
        assert!(watch.clock.is_some_and(|c| c.x < 80));
        assert!(watch.locked.is_some());
    }

    #[test]
    fn eight_quiet_frames_mean_the_game_is_not_on() {
        let mut look = game_look();
        look.bug = false;
        look.logo = false;
        let frame = synth::frame(12 * 60, &look);
        let mut watch = PictureWatch::default();
        for _ in 0..7 {
            watch.push(&frame);
            assert_eq!(watch.game_on(), None);
        }
        watch.push(&frame);
        assert_eq!(watch.game_on(), Some(false));
        assert!(!watch.clock_stuck());
    }

    #[test]
    fn a_busy_picture_without_a_clock_is_not_game_off() {
        let mut watch = PictureWatch::default();
        for n in 0..12 {
            let mut pixels = vec![0u8; 192 * 108];
            for (i, p) in pixels.iter_mut().enumerate() {
                *p = (i as u8).wrapping_mul(3).wrapping_add(n);
            }
            let frame = GrayFrame {
                width: 192,
                height: 108,
                pixels,
            };
            watch.push(&frame);
            assert_eq!(watch.game_on(), None);
        }
    }

    #[test]
    fn a_clock_that_stops_counting_is_stuck() {
        let look = game_look();
        let mut watch = PictureWatch::default();
        let mut last_secs = 0;
        for step in 0..=12 {
            last_secs = 12 * 60 + 11 - step;
            watch.push(&synth::frame(last_secs, &look));
        }
        assert!(!watch.clock_stuck());
        let held = synth::frame(last_secs, &look);
        for _ in 0..19 {
            watch.push(&held);
        }
        assert!(watch.clock_stuck());
    }

    const BUG: [&str; 4] = ["CWT", "21", "IWS", "17"];

    /// The scorebug words with a 4th-quarter clock.
    fn bug_at(clock: &str) -> Vec<&str> {
        let mut words = vec!["4TH", clock];
        words.extend(BUG);
        words
    }

    /// A watch that has seen this stream's game clock run: 4:06 down to 4:03.
    fn clock_ran() -> PictureWatch {
        let mut watch = PictureWatch::default();
        for clock in ["4:06", "4:05", "4:04", "4:03"] {
            read_line(&mut watch, &bug_at(clock));
        }
        watch
    }

    #[test]
    fn commercial_text_with_a_number_is_not_the_scorebug_once_the_clock_ran() {
        let mut watch = clock_ran();
        for ad in [
            &["SAVE", "25%", "TODAY"][..],
            &["CALL", "1-800-555-0199"],
            &["CHANNEL", "212"],
            &["2", "FOR", "$5"],
        ] {
            for n in 0..3 {
                let up = read_line(&mut watch, ad);
                assert_eq!(up.bug_present, Some(false), "{ad:?} read {n}");
                assert_eq!(up.clock_secs, None, "{ad:?} read {n}");
                assert_eq!(game_graphic_on(&up, None), Some(false), "{ad:?} read {n}");
            }
        }
        // Back from the break. The clock stopped where it was.
        let back = read_line(&mut watch, &bug_at("4:03"));
        assert_eq!(back.clock_secs, Some(4 * 60 + 3));
        assert_eq!(back.bug_present, Some(true));
        assert_eq!(game_graphic_on(&back, None), Some(true));
    }

    #[test]
    fn a_promo_time_that_never_ticks_is_not_the_game_clock() {
        let mut watch = clock_ran();
        // Straight after the scorebug, one read that jumped keeps the previous time (the
        // misread rule every stream has). The second read did not move: not the game clock.
        let first = read_line(&mut watch, &["SAT", "7:30", "ET"]);
        assert_eq!(first.clock_secs, Some(4 * 60 + 3));
        for n in 1..5 {
            let up = read_line(&mut watch, &["SAT", "7:30", "ET"]);
            assert_eq!(up.clock_secs, None, "read {n}");
            assert_eq!(up.bug_present, Some(false), "read {n}");
            assert_eq!(game_graphic_on(&up, None), Some(false), "read {n}");
        }
        assert_eq!(watch.screen_clock_secs(), None);
        let back = read_line(&mut watch, &bug_at("4:03"));
        assert_eq!(back.clock_secs, Some(4 * 60 + 3));
        assert_eq!(back.bug_present, Some(true));
    }

    #[test]
    fn a_still_ad_banner_with_a_number_is_not_the_scorebug_once_the_clock_ran() {
        let look = game_look();
        let mut watch = PictureWatch::default();
        let mut on = 0;
        for step in 0..6 {
            let up = watch.push(&synth::frame(12 * 60 + 30 - step, &look));
            on += usize::from(up.bug_present == Some(true));
        }
        assert!(on >= 4, "the synthetic scorebug reads as the game: {on}");
        let mut ad = synth::frame(
            0,
            &synth::Look {
                logo: false,
                bug: false,
                bar: false,
                bar_phase: 0,
                commercial: true,
            },
        );
        crate::breaks::text::paint(&mut ad, 70, 8, "SALE 25");
        for n in 0..4 {
            let up = watch.push(&ad);
            assert_eq!(up.bug_present, Some(false), "frame {n}");
            assert_eq!(game_graphic_on(&up, None), Some(false), "frame {n}");
        }
    }

    #[test]
    fn a_stopped_clock_zero_halftime_and_clockless_overtime_stay_the_scorebug() {
        // A timeout: the clock stops and the scorebug stays.
        let mut watch = clock_ran();
        for n in 0..30 {
            let up = read_line(&mut watch, &bug_at("4:03"));
            assert_eq!(up.bug_present, Some(true), "stopped read {n}");
            assert_eq!(game_graphic_on(&up, None), Some(true), "stopped read {n}");
        }
        // The clock runs out. 0:00 is still the scorebug.
        let mut watch = PictureWatch::default();
        for clock in [":05", ":04", ":03", ":02", ":01", "0:00"] {
            read_line(&mut watch, &bug_at(clock));
        }
        for n in 0..10 {
            let up = read_line(&mut watch, &bug_at("0:00"));
            assert_eq!(up.clock_secs, Some(0), "0:00 read {n}");
            assert_eq!(up.bug_present, Some(true), "0:00 read {n}");
        }
        assert!(!watch.stream_still_playing());
        // Halftime and football overtime have no clock and are still the game graphic.
        let mut watch = clock_ran();
        let half = read_line(&mut watch, &["HALFTIME", "CWT", "21", "IWS", "17"]);
        assert_eq!(half.bug_present, Some(true));
        assert_eq!(game_graphic_on(&half, None), Some(true));
        let mut watch = clock_ran();
        let ot = read_line(&mut watch, &["OT", "CWT", "24", "IWS", "24"]);
        assert_eq!(ot.bug_present, Some(true));
        assert_eq!(game_graphic_on(&ot, None), Some(true));
        let only = read_line(&mut watch, &["2OT"]);
        assert_eq!(only.bug_present, Some(true));
        assert_eq!(game_graphic_on(&only, None), Some(true));
    }

    #[test]
    fn two_clock_ticks_make_a_stream_clocked_and_text_counts_until_then() {
        // Not clocked yet: the old rule, a number on a still plate.
        let mut watch = PictureWatch::default();
        read_line(&mut watch, &["SAVE", "25%"]);
        let up = read_line(&mut watch, &["SAVE", "25%"]);
        assert_eq!(up.bug_present, Some(true));
        assert!(!up.clock_expected);
        // One tick is not enough. A promo time that repeats never ticks.
        let mut watch = PictureWatch::default();
        for clock in ["4:06", "4:05"] {
            read_line(&mut watch, &bug_at(clock));
        }
        assert!(!watch.clocked());
        let mut promo = PictureWatch::default();
        for _ in 0..6 {
            read_line(&mut promo, &["SAT", "7:30", "ET"]);
        }
        assert!(!promo.clocked());
        // Two ticks.
        read_line(&mut watch, &bug_at("4:04"));
        assert!(watch.clocked());
        assert!(read_line(&mut watch, &bug_at("4:03")).clock_expected);
    }

    /// ez-040, from a real phone: the scorebug said `1ST 6:46` and the tile said `0:07`.
    #[test]
    fn a_colon_with_one_digit_is_a_partly_read_time_and_not_a_clock() {
        let words = |list: &[&str]| -> Vec<String> { list.iter().map(|w| w.to_string()).collect() };
        for text in [":7", ".7", "6:4"] {
            let line = parse_read_words(&words(&["MIA", "7", "BOS", "14", text]), Some(406));
            assert_eq!(line.clock, None, "{text}");
        }
        for (text, secs) in [
            (":07", 7),
            (".07", 7),
            (":7.3", 7),
            ("7.3", 7),
            ("6:46", 406),
        ] {
            let line = parse_read_words(&words(&["MIA", "BOS", text]), None);
            assert_eq!(line.clock, Some(secs), "{text}");
        }
        // The built-in reader's tokens: a colon and the only digit it could make out.
        let tok = |ch: char, x: usize| text::Token {
            ch,
            x,
            y: 0,
            w: if ch == ':' { 1 } else { 4 },
            h: 7,
        };
        assert_eq!(clock_from_tokens(&[tok(':', 0), tok('7', 3)], None), None);
        let whole = [tok(':', 0), tok('0', 3), tok('7', 8)];
        assert_eq!(clock_from_tokens(&whole, None), Some(7));
    }

    /// Partly read times flicker by a few seconds, which is what a running clock looks like. On
    /// the phone that made the stream clocked, and each frame with no time was then a commercial.
    #[test]
    fn partly_read_times_never_make_a_stream_clocked() {
        let mut watch = PictureWatch::default();
        for text in [":7", ":4", ":7", ":1", ":7", ":4"] {
            read_line(&mut watch, &["MIA", "7", "BOS", "14", text]);
        }
        assert!(!watch.clocked());
        assert_eq!(watch.display_clock_secs(), None);
        let up = read_line(&mut watch, &["MIA", "7", "BOS", "14"]);
        assert!(!up.clock_expected);
        assert_eq!(game_graphic_on(&up, None), Some(true));
    }

    #[test]
    fn a_sport_without_a_game_clock_keeps_the_number_rule() {
        let mut watch = PictureWatch::default();
        watch.set_game_clock(false);
        // A pitch clock ticks, then leaves between pitches.
        for clock in [":15", ":14", ":13", ":12"] {
            read_line(&mut watch, &["TOP", "3RD", clock, "CWT", "2", "IWS", "1"]);
        }
        assert!(!watch.clocked());
        let up = read_line(&mut watch, &["TOP", "3RD", "1", "OUT"]);
        assert_eq!(up.bug_present, Some(true));
        assert!(!up.clock_expected);
        assert_eq!(game_graphic_on(&up, None), Some(true));
        // Turning the flag off also forgets a clock that had run.
        let mut watch = clock_ran();
        assert!(watch.clocked());
        watch.set_game_clock(false);
        assert!(!watch.clocked());
    }

    #[test]
    fn a_score_that_went_backwards_is_not_the_scorebug_and_a_new_one_is() {
        let mut watch = clock_ran();
        // The clock was missed and the score moved on: still this scorebug.
        let up = read_line(&mut watch, &["CWT", "28", "IWS", "17"]);
        assert_eq!(up.score, Some((28, 17)));
        assert_eq!(up.bug_present, Some(true));
        // Lower than the last score read beside the clock: another graphic's numbers.
        let low = read_line(&mut watch, &["CWT", "3", "IWS", "0"]);
        assert_eq!(low.score, None);
        assert_eq!(low.bug_present, Some(false));
        assert_eq!(game_graphic_on(&low, None), Some(false));
    }

    #[test]
    fn a_period_that_moves_on_licenses_the_new_clock_and_one_going_back_does_not() {
        let mut watch = PictureWatch::default();
        for clock in [":03", ":02", ":01", "0:00"] {
            read_line(&mut watch, &["1ST", clock, "CWT", "7", "IWS", "3"]);
        }
        assert!(watch.clocked());
        // Before the kickoff the new quarter's clock has not started.
        let next = read_line(&mut watch, &["2ND", "15:00", "CWT", "7", "IWS", "3"]);
        assert_eq!(next.clock_secs, Some(15 * 60));
        assert_eq!(next.bug_present, Some(true));
        assert_eq!(watch.screen_period(), Some(2));
        // A promo naming an earlier period does not carry its time in.
        for n in 0..3 {
            let up = read_line(&mut watch, &["1ST", "7:30", "PM"]);
            if n > 0 {
                assert_eq!(up.clock_secs, None, "read {n}");
                assert_eq!(up.bug_present, Some(false), "read {n}");
            }
        }
        assert_eq!(watch.screen_period(), Some(2));
    }

    #[test]
    fn text_alone_is_off_where_the_clock_is_expected() {
        let up = PictureUpdate {
            bug_present: Some(true),
            clock_secs: None,
            score: None,
            bug_box: None,
            period: None,
            overtime: None,
            halftime: false,
            clock_in_box: false,
            clock_expected: true,
            mark: super::MarkRead::default(),
        };
        assert_eq!(game_graphic_on(&up, None), Some(false));
        let not_clocked = PictureUpdate {
            clock_expected: false,
            ..up.clone()
        };
        assert_eq!(game_graphic_on(&not_clocked, None), Some(true));
        let unknown = PictureUpdate {
            bug_present: None,
            ..up.clone()
        };
        assert_eq!(game_graphic_on(&unknown, None), None);
        // The clock, a score of this game, halftime and clockless overtime still decide.
        let clock = PictureUpdate {
            clock_secs: Some(0),
            ..up.clone()
        };
        assert_eq!(game_graphic_on(&clock, None), Some(true));
        let overtime = PictureUpdate {
            overtime: Some(2),
            ..up.clone()
        };
        assert_eq!(game_graphic_on(&overtime, None), Some(true));
        let half = PictureUpdate {
            halftime: true,
            ..up.clone()
        };
        assert_eq!(game_graphic_on(&half, None), Some(true));
        let history = [(0u16, 0u16), (7, 0)];
        let board = ShownScores {
            history: &history,
            showing: (7, 0),
        };
        let score = PictureUpdate {
            score: Some((7, 0)),
            ..up
        };
        assert_eq!(game_graphic_on(&score, Some(board)), Some(true));
    }

    #[test]
    fn a_past_score_sets_the_delay_and_the_live_score_does_not() {
        let samples = [(0, 0u16, 0u16), (30_000, 7, 3), (90_000, 10, 3)];
        assert_eq!(
            delay_for_picture_score(&samples, 7, 3, 90_000),
            Some(30_000)
        );
        assert_eq!(delay_for_picture_score(&samples, 10, 3, 90_000), None);
    }

    #[test]
    fn delay_follows_a_running_clock_and_skips_a_freeze() {
        let samples = [(0, 1u8, 731u32), (11_000, 1, 720)];
        assert_eq!(
            delay_for_picture_clock(&samples, 721, 30_000, None),
            Some(20_000)
        );
        assert_eq!(
            delay_for_picture_clock(&samples, 720, 31_000, Some(1)),
            Some(20_000)
        );
        assert_eq!(
            delay_for_picture_clock(&samples, 721, 30_000, Some(2)),
            None
        );
        let frozen = [(0, 2u8, 120u32), (20_000, 2, 120)];
        assert_eq!(delay_for_picture_clock(&frozen, 120, 30_000, None), None);
    }

    #[test]
    fn a_size_change_does_not_panic_and_relearns() {
        let mut watch = PictureWatch::default();
        let small = GrayFrame::filled(416, 234, 40);
        let large = GrayFrame::filled(640, 360, 80);
        let tiny = GrayFrame::filled(160, 90, 20);
        watch.push(&small);
        watch.push(&large);
        watch.push(&tiny);
        watch.push(&large);
        assert!(watch.seen());
    }

    #[test]
    fn picture_score_delay_uses_the_poll_that_shows_the_new_score() {
        let mut samples = Vec::new();
        for t in (0..=50_000).step_by(10_000) {
            samples.push((t, 0u16, 0u16));
        }
        for t in (60_000..=120_000).step_by(10_000) {
            samples.push((t, 7u16, 0u16));
        }
        // Change sits between the 50s and 60s polls. A 40s-late picture still showing
        // the old score is read at now = 95s.
        let delay = delay_for_picture_score(&samples, 0, 0, 95_000).unwrap();
        assert!(
            (delay as i64 - 40_000).abs() <= 5_000,
            "delay {delay} not within 5s of 40s"
        );
    }

    fn clock_word(
        text: &str,
        x: usize,
        y: usize,
        w: usize,
        h: usize,
        fw: usize,
        fh: usize,
    ) -> ScreenWord {
        ScreenWord {
            text: text.into(),
            x: x as f32 / fw as f32,
            y: y as f32 / fh as f32,
            w: w as f32 / fw as f32,
            h: h as f32 / fh as f32,
        }
    }

    #[test]
    fn a_subminute_clock_keeps_its_colon_and_ignores_a_loose_neighbour() {
        // The bug writes `:51`, not `0:51`. The text engine may drop the colon.
        let shown = read_line(&mut PictureWatch::default(), &["2ND", ":51", "40"]);
        assert_eq!(shown.clock_secs, Some(51));
        let dotted = read_line(&mut PictureWatch::default(), &["2ND", ".51", "40"]);
        assert_eq!(dotted.clock_secs, Some(51));
        let split = read_line(&mut PictureWatch::default(), &["2ND", ":", "51", "40"]);
        assert_eq!(split.clock_secs, Some(51));

        // Bare seconds with no colon in the picture are not a clock. The play clock
        // beside them is the same kind of number.
        let bare = read_line(&mut PictureWatch::default(), &["2ND", "51", "40"]);
        assert!(bare.clock_secs.is_none());

        let mut frame = GrayFrame::filled(220, 108, 30);
        crate::breaks::text::paint(&mut frame, 8, 90, ":51 40");
        let toks = crate::breaks::text::tokens(&frame, &[None; 10]);
        let five = toks.iter().find(|t| t.ch == '5').expect("seconds");
        let four = toks.iter().find(|t| t.ch == '4').expect("play clock");
        let words = [
            clock_word("2ND", 8, 90, 18, 8, 220, 108),
            clock_word("51", five.x, five.y, 12, five.h.max(7), 220, 108),
            clock_word("40", four.x, four.y, 12, four.h.max(7), 220, 108),
        ];
        let up = PictureWatch::default().push_read(&frame, Some(&words), None);
        assert_eq!(up.clock_secs, Some(51));

        // The play clock has no colon packed against it, so those digits stay a number.
        let only_play = [clock_word(
            "40",
            four.x,
            four.y,
            12,
            four.h.max(7),
            220,
            108,
        )];
        let play = PictureWatch::default().push_read(&frame, Some(&only_play), None);
        assert!(play.clock_secs.is_none());

        // Built-in tokens: the play clock is close, and it still does not join `:51`.
        let line = parse_tokens(&toks, None);
        assert_eq!(line.clock, Some(51));
        let mut watch = PictureWatch::default();
        let _ = watch.push(&frame);
        assert_eq!(watch.push(&frame).clock_secs, Some(51));
    }
}
