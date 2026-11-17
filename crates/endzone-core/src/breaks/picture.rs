//! Picture watch for a decoded tile.
//!
//! A freeze-frame of a stream the app decodes itself (never a provider window) is used two ways:
//!
//! 1. **Delay.** The game clock is a small bright cluster that changes about once a second. The
//!    ones digit is watched until a tens rollover labels the glyphs, then the reading is lined
//!    up with the scoreboard history. That lag is the stream delay.
//! 2. **Breaks.** Two things mean the game is on: a corner watermark that stays put, and a
//!    scorebug whose clock sits along the top or the bottom edge. A wide strip glued to the
//!    bottom with no clock is not a scorebug — those bars stay up through a commercial, so
//!    they are ignored. When the watermark and the scorebug both leave, the tile is in a break.
//!
//! Samples that are unreadable are skipped. A miss is reported only after a mark has been learned
//! and then fails to match.

use crate::breaks::scorebug::GrayFrame;
use crate::model::Millis;

const BAR_FROM: f32 = 0.82;
const MATCH_DIST: u32 = 6;
/// Live samples of the same scorebug before its box is memorized.
const BUG_LOCK: u16 = 10;
/// A 192-wide grab shrinks a broadcast digit to a couple of pixels, and `0` / `8` become
/// the same glyph. 640 keeps a 1080p clock near the size the reader is tested at.
const MAX_W: usize = 640;
const MAX_H: usize = 400;

type Glyph = u128;

#[derive(Debug, Clone, Copy)]
struct PxBox {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

#[derive(Debug, Clone)]
struct Mark {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    pix: Vec<u8>,
    use_px: Vec<bool>,
}

impl Mark {
    /// `-1` when this frame can't be scored. Otherwise normalized correlation on the
    /// unmasked pixels.
    fn score(&self, frame: &GrayFrame) -> f32 {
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
    /// Away and home totals read from the scorebug, once the clock's digits are known.
    pub score: Option<(u16, u16)>,
}

/// Per-tile memory of the clock font and the compact marks. Not persisted: a new session
/// relearns from the picture in about ten seconds of a running clock.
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
    /// Reads in a row that missed a clock we already knew how to decode.
    clock_misses: u16,
    last_clock: Option<u32>,
    /// Last compact clock along the top or bottom edge. A second look at the same box
    /// can replace a template that never matched the picture.
    edge_seen: Option<PxBox>,
    /// Live samples of this scorebug. A commercial does not add one.
    bug_hits: u16,
    /// After [`BUG_LOCK`] live samples, searches stay inside this box.
    locked: Option<PxBox>,
    /// A corner watermark has to hold still for a few frames before it counts.
    pending_marks: Vec<(Mark, u8)>,
    /// `Some(true)` while a compact mark says the game is on screen.
    /// `Some(false)` after eight quiet frames with no mark. `None` while the picture
    /// is still moving and no mark has been learned — that stays bright.
    game_on: Option<bool>,
}

impl PictureWatch {
    pub fn seen(&self) -> bool {
        self.seen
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

    /// The user asked to follow the picture again, so the next stable pair may move the delay.
    pub fn follow_again(&mut self) {
        self.pending_delay = None;
        self.confident = false;
    }

    /// A second reading within 1.5 s of the previous one is stable enough to apply.
    pub fn confirm_delay(&mut self, delay: u64) -> bool {
        let ok = self
            .pending_delay
            .is_some_and(|p| delay.abs_diff(p) <= 1_500);
        self.pending_delay = Some(delay);
        if ok {
            self.confident = true;
        }
        ok
    }

    pub fn push(&mut self, frame: &GrayFrame) -> PictureUpdate {
        self.seen = true;
        self.samples = self.samples.saturating_add(1);
        // A size change (adaptive bitrate) must drop the previous frame too. Keeping it
        // and clearing only the marks makes the next corner search index off the end.
        if self
            .prev
            .as_ref()
            .is_some_and(|p| p.width != frame.width || p.height != frame.height)
        {
            self.clear_geometry();
            self.prev = None;
        }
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
        let marks_hold = score_marks(&self.marks, frame) == Some(true);
        let relocate = region.is_none() && marks_hold && self.samples.is_multiple_of(30);
        if !marks_hold || relocate {
            if let Some(prev) = &self.prev {
                if let Some(clock) = find_clock_in(prev, frame, region) {
                    let edge = is_edge(clock.y + clock.h / 2, frame.height);
                    if edge {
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
                        let weak = score_marks(&self.marks, frame) == Some(false);
                        let bottom = has_bottom_scorebug(&fresh, frame.width, frame.height);
                        if !fresh.is_empty()
                            && (self.marks.is_empty()
                                || (confirmed && weak && (same_bug || bottom)))
                        {
                            self.marks = fresh;
                        }
                        self.edge_seen = Some(clock);
                    }
                    let old_edge = self
                        .clock
                        .is_some_and(|old| is_edge(old.y + old.h / 2, frame.height));
                    if !old_edge || edge {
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
        } else {
            self.pending_marks.clear();
        }
        let clock_secs = self.clock.and_then(|clock| self.read_clock(frame, clock));
        let score = self.clock.and_then(|clock| self.read_score(frame, clock));
        let bug_present = if self.marks.is_empty() {
            None
        } else {
            score_marks(&self.marks, frame)
        };
        if let Some(secs) = clock_secs {
            self.clock_misses = 0;
            if self.last_clock == Some(secs) {
                self.same_clock = self.same_clock.saturating_add(1);
            } else {
                self.last_clock = Some(secs);
                self.same_clock = 1;
            }
        } else if self.clock.is_some() {
            self.clock_misses = self.clock_misses.saturating_add(1);
        }
        // A decoded game clock means the period is on screen, even when the corner
        // marks were never learned (a wide scorebug at the top or along the bottom).
        let clock_on = clock_secs.is_some_and(|s| s > 0);
        let clock_off = self.clock_misses >= 5 && self.protos.iter().any(|p| p.is_some());
        let bug_present = if clock_on {
            Some(true)
        } else if clock_off {
            bug_present.or(Some(false))
        } else {
            bug_present
        };
        if bug_present == Some(true) {
            if let Some(clock) = self.clock {
                if is_edge(clock.y + clock.h / 2, frame.height) {
                    self.bug_hits = self.bug_hits.saturating_add(1);
                    if self.locked.is_none() && self.bug_hits >= BUG_LOCK {
                        self.locked = Some(scorebug_region(clock, frame.width, frame.height));
                    }
                }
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
        self.prev = Some(frame.clone());
        PictureUpdate {
            bug_present,
            clock_secs,
            score,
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
        self.clock_misses = 0;
        self.edge_seen = None;
        self.pending_marks.clear();
        self.bug_hits = 0;
        self.locked = None;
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
        let mut slots = segment(&crop);
        if slots.len() > 4 {
            slots.truncate(4);
        }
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

fn decode_b64(s: &str) -> Option<Vec<u8>> {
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
    a.pixels
        .iter()
        .zip(&b.pixels)
        .filter(|(p, q)| p.abs_diff(**q) > 40)
        .count()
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

fn in_box(x: usize, y: usize, region: Option<PxBox>) -> bool {
    match region {
        None => true,
        Some(r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h,
    }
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
    let mut seen = vec![false; w * h];
    let mut best: Option<(i32, PxBox)> = None;
    for y in y_from..y_to {
        for x in x_from..x_to {
            let i = y * w + x;
            if seen[i] || prev.get(x, y).abs_diff(curr.get(x, y)) <= 40 {
                continue;
            }
            let mut stack = vec![i];
            seen[i] = true;
            let mut minx = x;
            let mut miny = y;
            let mut maxx = x + 1;
            let mut maxy = y + 1;
            let mut n = 0usize;
            while let Some(p) = stack.pop() {
                n += 1;
                let px0 = p % w;
                let py = p / w;
                minx = minx.min(px0);
                miny = miny.min(py);
                maxx = maxx.max(px0 + 1);
                maxy = maxy.max(py + 1);
                for (dx, dy) in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
                    let nx = px0 as isize + dx;
                    let ny = py as isize + dy;
                    if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                        continue;
                    }
                    let (nx, ny) = (nx as usize, ny as usize);
                    if !in_box(nx, ny, region) {
                        continue;
                    }
                    let j = ny * w + nx;
                    if seen[j] {
                        continue;
                    }
                    if prev.get(nx, ny).abs_diff(curr.get(nx, ny)) <= 40 {
                        continue;
                    }
                    seen[j] = true;
                    stack.push(j);
                }
            }
            let bw = maxx - minx;
            let bh = maxy - miny;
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
    let mut pix = Vec::with_capacity(w * bh);
    let mut use_px = vec![false; w * bh];
    let mut stable = 0usize;
    for y in y0..h {
        for x in 0..w {
            let i = (y - y0) * w + x;
            let p = curr.get(x, y);
            pix.push(p);
            if prev.get(x, y).abs_diff(p) <= 18 {
                use_px[i] = true;
                stable += 1;
            }
        }
    }
    // A scrolling strip changes across its width. A scorebug holds still apart from the clock.
    if stable < w * bh / 2 {
        return None;
    }
    let mark = Mark {
        x: 0,
        y: y0,
        w,
        h: bh,
        pix,
        use_px,
    };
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
    let mut mask = vec![false; w * h];
    let (x_from, y_from, x_to, y_to) = match region {
        Some(r) => (
            r.x.min(w),
            r.y.min(h),
            (r.x + r.w).min(w),
            (r.y + r.h).min(h),
        ),
        None => (0, 0, w, h),
    };
    for y in y_from..y_to {
        if in_bar(y, h) {
            continue;
        }
        for x in x_from..x_to {
            if in_rect(x, y, clock) {
                continue;
            }
            // A player or the field moves. A watermark's opaque pixels do not.
            let stable = prev.get(x, y).abs_diff(frame.get(x, y)) <= 18;
            mask[y * w + x] = stable && neighbor_contrast(frame, x, y);
        }
    }
    let mut marks = Vec::new();
    let mut seen = vec![false; w * h];
    for i in 0..mask.len() {
        if !mask[i] || seen[i] {
            continue;
        }
        let mut stack = vec![i];
        let mut cells = Vec::new();
        seen[i] = true;
        while let Some(n) = stack.pop() {
            cells.push(n);
            let x = n % w;
            let y = n / w;
            for (dx, dy) in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
                let nx = x as isize + dx;
                let ny = y as isize + dy;
                if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                    continue;
                }
                let j = ny as usize * w + nx as usize;
                if mask[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        let mut minx = w;
        let mut miny = h;
        let mut maxx = 0;
        let mut maxy = 0;
        for &c in &cells {
            let x = c % w;
            let y = c / w;
            minx = minx.min(x);
            miny = miny.min(y);
            maxx = maxx.max(x + 1);
            maxy = maxy.max(y + 1);
        }
        let bw = maxx - minx;
        let bh = maxy - miny;
        if cells.len() < 40 || bw * 2 > w || bh * 3 > h {
            continue;
        }
        if rects_overlap(minx, miny, bw, bh, clock) {
            continue;
        }
        let crop = frame.crop_px(minx, miny, bw, bh);
        let mut use_px = vec![false; bw * bh];
        for y in miny..maxy {
            for x in minx..maxx {
                if prev.get(x, y).abs_diff(frame.get(x, y)) <= 18 {
                    use_px[(y - miny) * bw + (x - minx)] = true;
                }
            }
        }
        if stdev_masked(&crop.pixels, &use_px) < 20.0 {
            continue;
        }
        marks.push(Mark {
            x: minx,
            y: miny,
            w: bw,
            h: bh,
            use_px,
            pix: crop.pixels,
        });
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
    let mut mask = vec![false; w * h];
    let cw = (w * 3 / 10).max(8);
    let ch = (h * 36 / 100).max(6);
    let windows = [
        (0usize, 0usize, cw, ch),
        (w.saturating_sub(cw), 0, cw, ch),
        (0, h.saturating_sub(ch), cw, ch.min(h)),
        (w.saturating_sub(cw), h.saturating_sub(ch), cw, ch.min(h)),
    ];
    for &(x0, y0, rw, rh) in &windows {
        for y in y0..(y0 + rh).min(h) {
            if in_bar(y, h) {
                continue;
            }
            for x in x0..(x0 + rw).min(w) {
                if prev.get(x, y).abs_diff(curr.get(x, y)) > 18 {
                    continue;
                }
                if neighbor_contrast(curr, x, y) {
                    mask[y * w + x] = true;
                }
            }
        }
    }
    for y in 0..h {
        let n = (0..w).filter(|&x| mask[y * w + x]).count();
        if n * 2 > w {
            for x in 0..w {
                mask[y * w + x] = false;
            }
        }
    }
    let mut marks = Vec::new();
    let mut seen = vec![false; w * h];
    for i in 0..mask.len() {
        if !mask[i] || seen[i] {
            continue;
        }
        let mut stack = vec![i];
        let mut cells = Vec::new();
        seen[i] = true;
        while let Some(p) = stack.pop() {
            cells.push(p);
            let x = p % w;
            let y = p / w;
            for (dx, dy) in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
                let nx = x as isize + dx;
                let ny = y as isize + dy;
                if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                    continue;
                }
                let j = ny as usize * w + nx as usize;
                if mask[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        let mut minx = w;
        let mut miny = h;
        let mut maxx = 0usize;
        let mut maxy = 0usize;
        for &c in &cells {
            let x = c % w;
            let y = c / w;
            minx = minx.min(x);
            miny = miny.min(y);
            maxx = maxx.max(x + 1);
            maxy = maxy.max(y + 1);
        }
        let bw = maxx - minx;
        let bh = maxy - miny;
        if cells.len() < 24 || bw < 4 || bh < 4 || bw * 3 > w || bh * 3 > h {
            continue;
        }
        let crop = curr.crop_px(minx, miny, bw, bh);
        let mut use_px = vec![false; bw * bh];
        for y in miny..maxy {
            for x in minx..maxx {
                if prev.get(x, y).abs_diff(curr.get(x, y)) <= 18 {
                    use_px[(y - miny) * bw + (x - minx)] = true;
                }
            }
        }
        if stdev_masked(&crop.pixels, &use_px) < 15.0 {
            continue;
        }
        marks.push(Mark {
            x: minx,
            y: miny,
            w: bw,
            h: bh,
            pix: crop.pixels,
            use_px,
        });
    }
    marks.sort_by_key(|m| std::cmp::Reverse(m.w * m.h));
    marks.truncate(2);
    marks
}

fn in_rect(x: usize, y: usize, b: PxBox) -> bool {
    x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h
}

fn rects_overlap(x: usize, y: usize, w: usize, h: usize, b: PxBox) -> bool {
    x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y
}

fn neighbor_contrast(frame: &GrayFrame, x: usize, y: usize) -> bool {
    let p = frame.get(x, y);
    for (dx, dy) in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
        let nx = x as isize + dx;
        let ny = y as isize + dy;
        if nx < 0 || ny < 0 || nx >= frame.width as isize || ny >= frame.height as isize {
            continue;
        }
        if p.abs_diff(frame.get(nx as usize, ny as usize)) > 48 {
            return true;
        }
    }
    false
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
        glyphs.push(pack(&tight, gw, gh));
    }
    glyphs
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

fn pack(ink: &[bool], w: usize, h: usize) -> Glyph {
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

/// Wall-clock lag for a clock read off the picture.
///
/// The scoreboard history is sparse. While the clock is counting down at a normal rate, the
/// reading is placed between the two samples it falls between. A frozen clock (a timeout, a
/// review) is skipped: one frame can't say where inside the stoppage the picture is.
pub fn delay_for_picture_clock(
    samples: &[(Millis, u8, u32)],
    clock_secs: u32,
    now: Millis,
) -> Option<u64> {
    let start = now.saturating_sub(crate::model::MAX_STREAM_DELAY_MS);
    let mut best: Option<Millis> = None;
    for w in samples.windows(2) {
        let (a_at, a_period, a_clock) = w[0];
        let (b_at, b_period, b_clock) = w[1];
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

#[cfg(test)]
pub(crate) mod synth {
    use super::*;

    const W: usize = 192;
    const H: usize = 108;
    const FONT: [[&str; 7]; 10] = [
        [
            "11111", "10001", "10001", "10001", "10001", "10001", "11111",
        ],
        [
            "00100", "01100", "00100", "00100", "00100", "00100", "01110",
        ],
        [
            "11111", "00001", "00001", "11111", "10000", "10000", "11111",
        ],
        [
            "11111", "00001", "00001", "11111", "00001", "00001", "11111",
        ],
        [
            "10001", "10001", "10001", "11111", "00001", "00001", "00001",
        ],
        [
            "11111", "10000", "10000", "11111", "00001", "00001", "11111",
        ],
        [
            "11111", "10000", "10000", "11111", "10001", "10001", "11111",
        ],
        [
            "11111", "00001", "00010", "00100", "01000", "01000", "01000",
        ],
        [
            "11111", "10001", "10001", "11111", "10001", "10001", "11111",
        ],
        [
            "11111", "10001", "10001", "11111", "00001", "00001", "11111",
        ],
    ];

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
            draw_text(&mut frame, 12, 12, &text);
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

    fn fill_border(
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

    fn draw_text(frame: &mut GrayFrame, mut x: usize, y: usize, text: &str) {
        for ch in text.chars() {
            if ch == ':' {
                if y + 2 < frame.height && x < frame.width {
                    frame.pixels[(y + 2) * frame.width + x] = 240;
                }
                if y + 5 < frame.height && x < frame.width {
                    frame.pixels[(y + 5) * frame.width + x] = 240;
                }
                x += 2;
                continue;
            }
            let Some(d) = ch.to_digit(10) else { continue };
            for (row, bits) in FONT[d as usize].iter().enumerate() {
                for (col, bit) in bits.chars().enumerate() {
                    if bit == '1' && y + row < frame.height && x + col < frame.width {
                        frame.pixels[(y + row) * frame.width + x + col] = 240;
                    }
                }
            }
            x += 6;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn clock_is_found_and_a_remaining_bar_is_not_the_game() {
        let look = game_look();
        let a = synth::frame(12 * 60 + 11, &look);
        let b = synth::frame(12 * 60 + 10, &look);
        let mut watch = PictureWatch::default();
        assert!(watch.push(&a).bug_present.is_none());
        let up = watch.push(&b);
        assert_eq!(up.bug_present, Some(true), "logo and scorebug are on");

        let mut replay = game_look();
        replay.bug = false;
        let up = watch.push(&synth::frame(0, &replay));
        assert_eq!(
            up.bug_present,
            Some(true),
            "a corner mark still means the game is on"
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
            for y in 96..106 {
                for x in 6usize..36 {
                    frame.pixels[y * frame.width + x] = if x.is_multiple_of(2) { 220 } else { 40 };
                }
                for x in 150usize..186 {
                    frame.pixels[y * frame.width + x] = if x.is_multiple_of(2) { 210 } else { 30 };
                }
            }
            let phase = (secs % 10) as usize;
            for y in 96..106 {
                for x in 80..100 {
                    let on = (x + y + phase).is_multiple_of(3);
                    frame.pixels[y * frame.width + x] = if on { 230 } else { 20 };
                }
            }
        }
        frame
    }

    #[test]
    fn a_bottom_scorebug_and_a_corner_mark_mean_the_game_is_on() {
        let mut watch = PictureWatch::default();
        assert!(watch
            .push(&bottom_game(14 * 60 + 47, true, true, 0))
            .bug_present
            .is_none());
        let up = watch.push(&bottom_game(14 * 60 + 46, true, true, 1));
        assert_eq!(
            up.bug_present,
            Some(true),
            "scorebug and corner mark are on"
        );

        let up = watch.push(&bottom_game(0, false, false, 2));
        assert_eq!(up.bug_present, Some(false), "both leave for a commercial");

        let up = watch.push(&bottom_game(0, false, true, 3));
        assert_eq!(
            up.bug_present,
            Some(true),
            "a corner mark alone means the game is on"
        );

        let up = watch.push(&bottom_game(14 * 60 + 40, true, false, 4));
        assert_eq!(
            up.bug_present,
            Some(true),
            "the bottom scorebug alone means the game is on"
        );
    }

    #[test]
    fn a_corner_mark_holds_while_the_field_moves() {
        let mut watch = PictureWatch::default();
        for n in 0..3 {
            let up = watch.push(&bottom_game(600, false, true, n));
            assert_eq!(up.bug_present, None, "frame {n}");
        }
        let up = watch.push(&bottom_game(600, false, true, 4));
        assert_eq!(up.bug_present, Some(true), "the corner mark held still");
        let up = watch.push(&bottom_game(600, false, false, 5));
        assert_eq!(up.bug_present, Some(false), "the corner mark left");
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
        assert_eq!(delay_for_picture_clock(&samples, 721, 30_000), Some(20_000));
        assert_eq!(delay_for_picture_clock(&samples, 720, 31_000), Some(20_000));
        let frozen = [(0, 2u8, 120u32), (20_000, 2, 120)];
        assert_eq!(delay_for_picture_clock(&frozen, 120, 30_000), None);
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
}
