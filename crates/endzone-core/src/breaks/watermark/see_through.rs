//! The network mark when the picture shows through it (ez-047, ADR-011 update of 2026-12-29).
//!
//! Many broadcasters draw their corner mark half transparent. Its pixels follow the picture under
//! them, so they never hold still, and [`super::NetworkMarks`]' first way of learning a mark (a
//! graphic whose pixels hold) does not find it. What does hold is the *step* at its outline: from
//! the picture into a light letter it gets lighter, on every frame, whatever the picture is. The
//! steps of the picture itself go up in one frame and down in the next.
//!
//! - **Voting.** While the scorebug is up, every sample in which a corner moved votes on each pair
//!   of neighbouring pixels there: lighter, darker, or no step. After [`VOTE_FRAMES`] samples the
//!   pairs that kept their direction are joined into shapes.
//! - **Checking.** A shape then has to be on [`CHECK_HERE`] of the next [`CHECK_FRAMES`] samples,
//!   which had no part in finding it.
//! - **Reading.** A learned mark is scored by how many of its steps go the right way on a frame.
//!   With the mark on screen nearly all do. On any other picture about as many go up as down.
//!
//! A corner that did not move does not vote, so one long still shot can't teach its own edges.
//!
//! Most of the cost is the voting, so the search in which a mark is found is the last one, and one
//! that finds none is followed by a rest, longer each time ([`Search`]).

use super::super::ink::{count_pairs, Mask, Shapes, Touch};
use super::super::picture::{rects_overlap, PxBox};
use super::super::scorebug::GrayFrame;

/// Grey levels between two neighbouring pixels that count as a step. Above the noise of the video,
/// below the outline of a 15% mark on a mid-tone picture.
const STEP: u8 = 6;
/// Samples that vote before a corner is searched, and the net votes (lighter less darker) a pair
/// needs. A pair in a moving picture votes both ways.
const VOTE_FRAMES: u8 = 16;
const VOTES_AGREE: i8 = 11;
/// Samples a shape is checked on afterwards, and how many must show it.
const CHECK_FRAMES: u8 = 6;
const CHECK_HERE: u8 = 5;
/// Shapes checked at a time in one corner.
const CHECK_MAX: usize = 4;
/// A pixel moved when it differs by more than this from the sample before. Video noise is less.
const MOVED: u8 = 5;
/// A corner moved when this share of its pixels, in percent, moved.
const CORNER_MOVED: usize = 25;
/// Steps a mark needs. A letter has about twenty.
const MIN_STEPS: usize = 40;
/// Pixels between two parts (the letters of a name) that still belong to one mark.
const JOIN: usize = 2;
/// At or below this score the mark is gone; at or above `HERE` it is there. Random steps average
/// 0, a mark on a busy picture 0.6 and more.
const GONE: f32 = 0.25;
const HERE: f32 = 0.55;
/// A frame with the scorebug up and the mark gone adds two strikes, one with the mark takes one
/// back. A mark that is missing on more than a third of the game was part of the picture.
const STRIKES_OUT: u8 = 16;
/// Marks kept per stream.
const MAX: usize = 2;
/// Samples with the scorebug up in one search. It takes 22 in which the corner moved to find a mark.
const SEARCH: u16 = 60;
/// Samples left out after the first search that found nothing. It doubles up to the longest.
const REST: u16 = 60;
const REST_MAX: u16 = 480;

/// The outline of a mark: neighbouring pixels, and which of the two is lighter.
#[derive(Debug, Clone)]
struct Outline {
    /// Index of a pixel in the frame, and whether the next one (to the right, or below) is lighter.
    right: Vec<(u32, bool)>,
    below: Vec<(u32, bool)>,
}

impl Outline {
    fn len(&self) -> usize {
        self.right.len() + self.below.len()
    }

    /// 1 when every step goes the way the mark's do, 0 for a picture without it, −1 for its
    /// negative.
    fn score(&self, frame: &GrayFrame) -> f32 {
        let most = i32::from(STEP);
        let steps = |steps: &[(u32, bool)], next: usize| -> i32 {
            steps
                .iter()
                .map(|&(i, up)| {
                    let i = i as usize;
                    let d = i32::from(frame.pixels[i + next]) - i32::from(frame.pixels[i]);
                    (if up { d } else { -d }).clamp(-most, most)
                })
                .sum()
        };
        let sum = steps(&self.right, 1) + steps(&self.below, frame.width);
        sum as f32 / (most as f32 * self.len().max(1) as f32)
    }
}

/// A shape being checked.
#[derive(Debug, Clone)]
struct Trial {
    outline: Outline,
    here: u8,
}

/// One corner of the picture while a mark is looked for.
#[derive(Debug, Clone)]
struct Corner {
    at: PxBox,
    /// Votes per pixel, row by row: the next one to the right is lighter (+) or darker (−).
    right: Vec<i8>,
    /// The same for the pixel below.
    below: Vec<i8>,
    voted: u8,
    trials: Vec<Trial>,
    checked: u8,
    /// Its mark has been found in this search.
    done: bool,
}

impl Corner {
    fn new(at: PxBox) -> Self {
        Self {
            at,
            right: vec![0; at.w * at.h],
            below: vec![0; at.w * at.h],
            voted: 0,
            trials: Vec::new(),
            checked: 0,
            done: false,
        }
    }

    fn moved(&self, prev: &GrayFrame, frame: &GrayFrame) -> bool {
        let PxBox { x, y, w, h } = self.at;
        let moved: usize = (y..y + h)
            .map(|y| {
                let row = y * frame.width + x;
                count_pairs(
                    &prev.pixels[row..row + w],
                    &frame.pixels[row..row + w],
                    |p, q| p.abs_diff(q) > MOVED,
                )
            })
            .sum();
        moved * 100 >= w * h * CORNER_MOVED
    }

    /// The marks this sample completes.
    fn observe(&mut self, prev: &GrayFrame, frame: &GrayFrame, exclude: &[PxBox]) -> Vec<Outline> {
        if self.done || !self.moved(prev, frame) {
            return Vec::new();
        }
        if self.trials.is_empty() {
            self.vote(frame);
            if self.voted == VOTE_FRAMES {
                self.trials = self.search(frame, exclude);
                self.checked = 0;
                self.voted = 0;
                self.right.fill(0);
                self.below.fill(0);
            }
            return Vec::new();
        }
        for t in &mut self.trials {
            t.here += u8::from(t.outline.score(frame) >= HERE);
        }
        self.checked += 1;
        if self.checked < CHECK_FRAMES {
            return Vec::new();
        }
        std::mem::take(&mut self.trials)
            .into_iter()
            .filter(|t| t.here >= CHECK_HERE)
            .map(|t| t.outline)
            .collect()
    }

    fn vote(&mut self, frame: &GrayFrame) {
        let PxBox { x, y, w, h } = self.at;
        self.voted += 1;
        for row in 0..h {
            let from = (y + row) * frame.width + x;
            let here = &frame.pixels[from..][..w];
            // The last column and the last row of the picture have no neighbour.
            if let Some(next) = frame.pixels.get(from + 1..from + 1 + w) {
                let n = w - usize::from(x + w == frame.width);
                add_votes(&mut self.right[row * w..][..n], here, next);
            }
            if let Some(next) = frame.pixels.get(from + frame.width..from + frame.width + w) {
                add_votes(&mut self.below[row * w..][..w], here, next);
            }
        }
    }

    /// Shapes made of the pairs that kept their direction, outside `exclude`: the ones with the
    /// most steps.
    fn search(&self, frame: &GrayFrame, exclude: &[PxBox]) -> Vec<Trial> {
        let PxBox { x, y, w, h } = self.at;
        let agree = |v: i8| v.abs() >= VOTES_AGREE;
        // Every pixel with a step, and the ones around it, so the letters of a name touch.
        let mut near = vec![0u8; w * h];
        for (i, _) in (self.right.iter().zip(&self.below).enumerate())
            .filter(|(_, (r, b))| agree(**r) || agree(**b))
        {
            let (cx, cy) = (i % w, i / w);
            for row in cy.saturating_sub(JOIN)..(cy + JOIN + 1).min(h) {
                near[row * w + cx.saturating_sub(JOIN)..row * w + (cx + JOIN + 1).min(w)].fill(1);
            }
        }
        let mut mask = Mask::new(w, h);
        for (row, flags) in near.chunks(w).enumerate() {
            mask.set_row(row, flags);
        }
        let mut trials: Vec<Trial> = Shapes::of(&mask, Touch::Sides)
            .all
            .iter()
            .filter_map(|shape| {
                let s = shape.at;
                // It goes on outside the corner: a bar, a ticker, the edge of a wide scorebug.
                let runs_out = if x == 0 { s.x + s.w == w } else { s.x == 0 }
                    || if y == 0 { s.y + s.h == h } else { s.y == 0 };
                let at = PxBox {
                    x: x + s.x,
                    y: y + s.y,
                    ..s
                };
                if runs_out
                    || exclude
                        .iter()
                        .any(|b| rects_overlap(at.x, at.y, at.w, at.h, *b))
                {
                    return None;
                }
                let steps = |votes: &[i8]| -> Vec<(u32, bool)> {
                    (s.y..s.y + s.h)
                        .flat_map(|row| (s.x..s.x + s.w).map(move |col| (row, col)))
                        .filter(|(row, col)| agree(votes[row * w + col]))
                        .map(|(row, col)| {
                            let i = (y + row) * frame.width + x + col;
                            (i as u32, votes[row * w + col] > 0)
                        })
                        .collect()
                };
                let outline = Outline {
                    right: steps(&self.right),
                    below: steps(&self.below),
                };
                (outline.len() >= MIN_STEPS && closed(&outline.right) && closed(&outline.below))
                    .then_some(Trial { outline, here: 0 })
            })
            .collect();
        trials.sort_by_key(|t| std::cmp::Reverse(t.outline.len()));
        trials.truncate(CHECK_MAX);
        trials
    }
}

/// A row of votes: +1 where `next` is lighter than `here`, −1 where it is darker.
fn add_votes(votes: &mut [i8], here: &[u8], next: &[u8]) {
    for (v, (&p, &q)) in votes.iter_mut().zip(here.iter().zip(next)) {
        *v += i8::from(q.saturating_sub(p) >= STEP) - i8::from(p.saturating_sub(q) >= STEP);
    }
}

/// An outline goes in and comes out again, so it has steps both ways: at least one in four. The
/// edge of the stands or a shade across the corner goes one way.
fn closed(steps: &[(u32, bool)]) -> bool {
    let lighter = steps.iter().filter(|(_, up)| *up).count();
    let fewer = lighter.min(steps.len() - lighter);
    fewer > 0 && fewer * 4 >= steps.len()
}

/// The four corners, and when to look at them.
#[derive(Debug, Clone, Default)]
struct Search {
    corners: Vec<Corner>,
    /// Samples left in this search.
    left: u16,
    /// Samples left out before the next one.
    rest: u16,
    last_rest: u16,
}

impl Search {
    /// Whether this sample is looked at.
    fn due(&mut self) -> bool {
        if self.rest > 0 {
            self.rest -= 1;
            return false;
        }
        if self.corners.is_empty() {
            self.left = SEARCH;
            return true;
        }
        if self.left > 0 {
            return true;
        }
        self.last_rest = (self.last_rest * 2).clamp(REST, REST_MAX);
        self.rest = self.last_rest - 1;
        self.corners = Vec::new();
        false
    }

    /// The marks found on this sample.
    fn look(&mut self, prev: &GrayFrame, frame: &GrayFrame, exclude: &[PxBox]) -> Vec<Outline> {
        let (w, h) = (frame.width, frame.height);
        if (prev.width, prev.height) != (w, h) || w < 64 || h < 36 || !self.due() {
            return Vec::new();
        }
        self.left -= 1;
        if self.corners.is_empty() {
            let (cw, ch) = (w / 4, h / 4);
            self.corners = [(0, 0), (w - cw, 0), (0, h - ch), (w - cw, h - ch)]
                .map(|(x, y)| Corner::new(PxBox { x, y, w: cw, h: ch }))
                .into();
        }
        let mut marks = Vec::new();
        for corner in &mut self.corners {
            let found = corner.observe(prev, frame, exclude);
            corner.done |= !found.is_empty();
            marks.extend(found);
        }
        marks
    }
}

/// The see-through network marks of one stream.
#[derive(Debug, Clone, Default)]
pub(super) struct SeeThroughMarks {
    /// Each with its strikes ([`STRIKES_OUT`]).
    learned: Vec<(Outline, u8)>,
    search: Search,
    /// Frame size the pixel places above belong to.
    size: (usize, usize),
}

impl SeeThroughMarks {
    /// A mark has been learned on this stream.
    pub(super) fn found(&self) -> bool {
        !self.learned.is_empty()
    }

    /// How clearly a learned mark is on `frame` (0 gone – 1 there), or `None` when there is none.
    /// Looks for one while the scorebug is up.
    pub(super) fn observe(
        &mut self,
        prev: Option<&GrayFrame>,
        frame: &GrayFrame,
        bug_up: bool,
        exclude: &[PxBox],
    ) -> Option<f32> {
        let size = (frame.width, frame.height);
        if self.size != size {
            *self = Self {
                size,
                ..Self::default()
            };
        }
        let mut best: Option<f32> = None;
        for (outline, strikes) in &mut self.learned {
            let s = outline.score(frame);
            if bug_up && s <= GONE {
                *strikes += 2;
            } else if bug_up && s >= HERE {
                *strikes = strikes.saturating_sub(1);
            }
            best = Some(best.map_or(s, |b| b.max(s)));
        }
        self.learned.retain(|(_, strikes)| *strikes < STRIKES_OUT);
        if best.is_some() && !self.found() {
            // The channel had a mark and may have another one now: look again at once.
            self.search = Search::default();
        }
        // The search that finds a mark is finished, in case the first one was something that comes
        // and goes with the scorebug. No other follows while a mark is known.
        let look = bug_up && self.learned.len() < MAX && (!self.found() || self.search.left > 0);
        if let Some(prev) = prev.filter(|_| look) {
            for mark in self.search.look(prev, frame, exclude) {
                if self.learned.len() < MAX {
                    self.learned.push((mark, 0));
                }
            }
        }
        if self.found() && (self.search.left == 0 || self.learned.len() == MAX) {
            self.search = Search::default();
        }
        best.map(|s| ((s - GONE) / (HERE - GONE)).clamp(0.0, 1.0))
    }
}

#[cfg(test)]
mod tests {
    use super::super::scenes::{Broadcast, Show};
    use super::*;

    /// Samples looked at, one by one, on a channel with no mark.
    fn looked_at(samples: usize) -> Vec<bool> {
        let mut search = Search::default();
        (0..samples)
            .map(|_| {
                let due = search.due();
                if due {
                    search.left -= 1;
                    // `look` fills the corners on the first sample of a search.
                    search.corners = vec![Corner::new(PxBox::ZERO)];
                }
                due
            })
            .collect()
    }

    #[test]
    fn a_search_that_finds_nothing_rests_longer_each_time() {
        let looked = looked_at(3_600);
        let runs: Vec<(bool, usize)> = looked
            .chunk_by(|a, b| a == b)
            .map(|c| (c[0], c.len()))
            .collect();
        let n = |x: u16| usize::from(x);
        assert_eq!(
            runs[..9],
            [
                (true, n(SEARCH)),
                (false, 60),
                (true, n(SEARCH)),
                (false, 120),
                (true, n(SEARCH)),
                (false, 240),
                (true, n(SEARCH)),
                (false, n(REST_MAX)),
                (true, n(SEARCH)),
            ]
        );
        // An hour of play on a channel with no mark: about one sample in six.
        let share = looked.iter().filter(|l| **l).count() * 100 / looked.len();
        assert!(share <= 17, "{share}%");
    }

    #[test]
    fn a_mark_that_shows_up_after_the_first_search_is_found_by_a_later_one() {
        let mut b = Broadcast::new(6, None);
        let mut marks = SeeThroughMarks::default();
        let mut prev = None;
        let mut found_at = None;
        for i in 0..200 {
            if i == 80 {
                b.opacity = Some(0.3);
            }
            let frame = b.next(Show::Live);
            marks.observe(prev.as_ref(), &frame, true, &[]);
            prev = Some(frame);
            if marks.found() && found_at.is_none() {
                found_at = Some(i);
            }
        }
        let at = found_at.expect("found in the second search");
        assert!((120..180).contains(&at), "found at {at}");
    }

    /// Baseball goes back to the same view for every pitch.
    #[test]
    fn a_view_the_camera_keeps_coming_back_to_teaches_nothing() {
        for seed in 1..=4 {
            let mut b = Broadcast::new(seed, None);
            b.fixed = 45;
            let mut marks = SeeThroughMarks::default();
            let mut prev = None;
            for i in 0..60 {
                let frame = b.next(Show::Live);
                marks.observe(prev.as_ref(), &frame, true, &[]);
                assert!(!marks.found(), "seed {seed}, sample {i}");
                prev = Some(frame);
            }
        }
    }

    #[test]
    fn another_frame_size_starts_over() {
        let mut b = Broadcast::new(1, Some(0.3));
        let mut marks = SeeThroughMarks::default();
        let mut prev = None;
        for _ in 0..30 {
            let frame = b.next(Show::Live);
            marks.observe(prev.as_ref(), &frame, true, &[]);
            prev = Some(frame);
        }
        assert!(marks.found());
        let small = GrayFrame::filled(96, 54, 40);
        assert_eq!(marks.observe(prev.as_ref(), &small, true, &[]), None);
        assert!(!marks.found());
        // Too small to look at, and a first frame.
        let tiny = GrayFrame::filled(8, 6, 40);
        assert_eq!(marks.observe(Some(&tiny), &tiny, true, &[]), None);
        assert_eq!(marks.observe(None, &small, true, &[]), None);
    }
}
