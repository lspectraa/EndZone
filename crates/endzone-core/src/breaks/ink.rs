//! Connected marks on a small grayscale picture, found a row at a time (ez-039).
//!
//! The picture watch looks for characters, clocks and logos: pixels that pass a test and touch
//! each other. A [`Mask`] holds the answer of the test as one bit per pixel. [`Shapes`] joins the
//! runs of set bits of one row to the runs they touch in the row above, so a pixel is looked at
//! once, 64 at a time, and not by a flood fill that asks for each of its neighbours.

use super::picture::{Glyph, PxBox};

/// One bit per pixel. Every row starts a new word.
pub(super) struct Mask {
    w: usize,
    h: usize,
    /// Words per row.
    stride: usize,
    words: Vec<u64>,
}

/// Bit `i` of the answer is `flags[i]`, which is 0 or 1.
fn bits(flags: &[u8; 64]) -> u64 {
    let mut out = 0;
    for (i, eight) in flags.as_chunks::<8>().0.iter().enumerate() {
        // The product moves the low bit of byte k to bit 56 + k.
        let byte = u64::from_le_bytes(*eight).wrapping_mul(0x0102_0408_1020_4080) >> 56;
        out |= byte << (8 * i);
    }
    out
}

impl Mask {
    pub(super) fn new(w: usize, h: usize) -> Self {
        let stride = w.div_ceil(64);
        Self {
            w,
            h,
            stride,
            words: vec![0; stride * h],
        }
    }

    fn row(&self, y: usize) -> &[u64] {
        &self.words[y * self.stride..][..self.stride]
    }

    /// Row `y`: the pixels of `row` that pass `test`.
    pub(super) fn set_row_where(&mut self, y: usize, row: &[u8], test: impl Fn(u8) -> bool) {
        let words = &mut self.words[y * self.stride..][..self.stride];
        for (word, px) in words.iter_mut().zip(row.chunks(64)) {
            let mut flags = [0u8; 64];
            for (flag, &p) in flags.iter_mut().zip(px) {
                *flag = u8::from(test(p));
            }
            *word = bits(&flags);
        }
    }

    /// Row `y`: the pixels whose flag is 1. The others are 0.
    pub(super) fn set_row(&mut self, y: usize, flags: &[u8]) {
        self.set_row_where(y, flags, |f| f != 0);
    }

    pub(super) fn clear_row(&mut self, y: usize) {
        self.words[y * self.stride..][..self.stride].fill(0);
    }

    pub(super) fn count_row(&self, y: usize) -> usize {
        count(self.row(y))
    }

    pub(super) fn count(&self) -> usize {
        count(&self.words)
    }
}

fn count(words: &[u64]) -> usize {
    words.iter().map(|w| w.count_ones() as usize).sum()
}

/// Pixels in a block whose passes are summed in bytes, so in vector lanes: whole lanes, and at most
/// 255 so that the sum fits.
const BLOCK: usize = 224;

/// Pixels that pass `test`.
pub(super) fn count_where(px: &[u8], test: impl Fn(u8) -> bool) -> usize {
    px.chunks(BLOCK)
        .map(|px| usize::from(px.iter().map(|&p| u8::from(test(p))).sum::<u8>()))
        .sum()
}

/// Pairs of pixels at the same place that pass `test`.
pub(super) fn count_pairs(a: &[u8], b: &[u8], test: impl Fn(u8, u8) -> bool) -> usize {
    a.chunks(BLOCK)
        .zip(b.chunks(BLOCK))
        .map(|(a, b)| {
            let n: u8 = a.iter().zip(b).map(|(&p, &q)| u8::from(test(p, q))).sum();
            usize::from(n)
        })
        .sum()
}

/// Which pixels are neighbours.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Touch {
    /// The four beside a pixel.
    Sides,
    /// The eight around it.
    Corners,
}

/// Set pixels `x0..x1` of one row.
struct Run {
    x0: u32,
    x1: u32,
    /// While joining: an earlier run of the same shape, or itself. After: the shape's place in
    /// [`Shapes::all`].
    of: u32,
}

/// Pixels that touch each other: how many, and the box around them.
#[derive(Clone, Copy)]
pub(super) struct Shape {
    pub(super) cells: usize,
    pub(super) at: PxBox,
}

/// Every shape of a mask, in the order of their first pixels.
pub(super) struct Shapes {
    runs: Vec<Run>,
    /// Where each row's runs start, and the end of the last row's.
    rows: Vec<usize>,
    pub(super) all: Vec<Shape>,
}

impl Shapes {
    pub(super) fn of(mask: &Mask, touch: Touch) -> Self {
        let reach = u32::from(touch == Touch::Corners);
        let mut runs: Vec<Run> = Vec::new();
        let mut rows = Vec::with_capacity(mask.h + 1);
        rows.push(0);
        // The runs of the row above.
        let mut above = 0..0;
        for y in 0..mask.h {
            let first = runs.len();
            let mut from = above.start;
            each_run(mask.row(y), mask.w, |x0, x1| {
                let me = runs.len();
                runs.push(Run {
                    x0,
                    x1,
                    of: me as u32,
                });
                while from < above.end && runs[from].x1 + reach <= x0 {
                    from += 1;
                }
                let mut near = from;
                while near < above.end && runs[near].x0 < x1 + reach {
                    join(&mut runs, near, me);
                    near += 1;
                }
            });
            above = first..runs.len();
            rows.push(runs.len());
        }
        let all = Self::measure(&mut runs, &rows);
        Self { runs, rows, all }
    }

    /// The runs' shapes. A run points at itself or at an earlier run, whose shape is known by then.
    fn measure(runs: &mut [Run], rows: &[usize]) -> Vec<Shape> {
        struct Bounds {
            cells: usize,
            x0: u32,
            x1: u32,
            y0: usize,
            y1: usize,
        }
        let mut all: Vec<Bounds> = Vec::new();
        for (y, row) in rows.windows(2).enumerate() {
            for i in row[0]..row[1] {
                let Run { x0, x1, of } = runs[i];
                let shape = if of as usize == i {
                    all.push(Bounds {
                        cells: 0,
                        x0,
                        x1,
                        y0: y,
                        y1: y,
                    });
                    all.len() - 1
                } else {
                    runs[of as usize].of as usize
                };
                runs[i].of = shape as u32;
                let b = &mut all[shape];
                b.cells += (x1 - x0) as usize;
                b.x0 = b.x0.min(x0);
                b.x1 = b.x1.max(x1);
                b.y1 = y + 1;
            }
        }
        all.iter()
            .map(|b| Shape {
                cells: b.cells,
                at: PxBox {
                    x: b.x0 as usize,
                    y: b.y0,
                    w: (b.x1 - b.x0) as usize,
                    h: b.y1 - b.y0,
                },
            })
            .collect()
    }

    /// Shape `i` drawn on the 8×12 grid of a [`Glyph`], without anything else that is in its box.
    /// The same samples as `picture::pack` takes.
    pub(super) fn glyph(&self, i: usize) -> Glyph {
        let PxBox { x, y, w, h } = self.all[i].at;
        let mut glyph: Glyph = 0;
        for oy in 0..12 {
            let row = y + oy * h / 12;
            let runs = &self.runs[self.rows[row]..self.rows[row + 1]];
            let from = runs.partition_point(|r| r.x1 as usize <= x);
            for run in runs[from..].iter().take_while(|r| (r.x0 as usize) < x + w) {
                if run.of as usize != i {
                    continue;
                }
                for ox in 0..8 {
                    if (run.x0 as usize..run.x1 as usize).contains(&(x + ox * w / 8)) {
                        glyph |= 1 << (oy * 8 + ox);
                    }
                }
            }
        }
        glyph
    }
}

/// Calls `with(x0, x1)` for every run of set bits, left to right.
fn each_run(words: &[u64], w: usize, mut with: impl FnMut(u32, u32)) {
    let mut open = None;
    for (i, &word) in words.iter().enumerate() {
        // The bits that differ from the one before them.
        let mut edges = word ^ (word << 1 | u64::from(open.is_some()));
        while edges != 0 {
            let x = i as u32 * 64 + edges.trailing_zeros();
            edges &= edges - 1;
            match open.take() {
                None => open = Some(x),
                Some(x0) => with(x0, x),
            }
        }
    }
    if let Some(x0) = open {
        with(x0, w as u32);
    }
}

/// Make the shapes of two runs one. The earliest run stands for the whole shape.
fn join(runs: &mut [Run], a: usize, b: usize) {
    let (a, b) = (first_of(runs, a), first_of(runs, b));
    runs[a.max(b)].of = a.min(b) as u32;
}

fn first_of(runs: &mut [Run], mut i: usize) -> usize {
    while runs[i].of as usize != i {
        // Halve the way for the next one that asks.
        runs[i].of = runs[runs[i].of as usize].of;
        i = runs[i].of as usize;
    }
    i
}

#[cfg(test)]
mod tests {
    use super::super::picture::pack;
    use super::*;

    /// The flood fill every search used before: the pixels of each shape, by first pixel.
    fn flood(on: &[bool], w: usize, h: usize, touch: Touch) -> Vec<Vec<usize>> {
        let mut seen = vec![false; on.len()];
        let mut out = Vec::new();
        for i in 0..on.len() {
            if !on[i] || seen[i] {
                continue;
            }
            let mut stack = vec![i];
            let mut cells = Vec::new();
            seen[i] = true;
            while let Some(n) = stack.pop() {
                cells.push(n);
                let (x, y) = ((n % w) as isize, (n / w) as isize);
                for dy in -1..=1isize {
                    for dx in -1..=1isize {
                        let beside = dx == 0 || dy == 0;
                        let (nx, ny) = (x + dx, y + dy);
                        if (touch == Touch::Sides && !beside)
                            || nx < 0
                            || ny < 0
                            || nx >= w as isize
                            || ny >= h as isize
                        {
                            continue;
                        }
                        let j = ny as usize * w + nx as usize;
                        if on[j] && !seen[j] {
                            seen[j] = true;
                            stack.push(j);
                        }
                    }
                }
            }
            out.push(cells);
        }
        out
    }

    #[test]
    fn shapes_are_those_of_a_flood_fill() {
        let mut seed = 0x2545_f491u32;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            seed
        };
        let mut found = 0;
        for (w, h) in [
            (1, 1),
            (1, 9),
            (7, 5),
            (63, 6),
            (64, 7),
            (65, 8),
            (128, 5),
            (150, 40),
        ] {
            // From a few pixels to nearly all of them: specks, mazes and holes.
            for share in [0, 10, 35, 50, 60, 85, 100] {
                let on: Vec<bool> = (0..w * h).map(|_| next() % 100 < share).collect();
                let mut mask = Mask::new(w, h);
                for (y, row) in on.chunks(w).enumerate() {
                    let flags: Vec<u8> = row.iter().map(|&b| u8::from(b)).collect();
                    mask.set_row(y, &flags);
                    assert_eq!(mask.count_row(y), row.iter().filter(|b| **b).count());
                }
                assert_eq!(mask.count(), on.iter().filter(|b| **b).count());
                for touch in [Touch::Sides, Touch::Corners] {
                    let shapes = Shapes::of(&mask, touch);
                    let want = flood(&on, w, h, touch);
                    assert_eq!(shapes.all.len(), want.len(), "{w}x{h} {share}% {touch:?}");
                    for (i, (shape, cells)) in shapes.all.iter().zip(&want).enumerate() {
                        let xs = || cells.iter().map(|c| c % w);
                        let ys = || cells.iter().map(|c| c / w);
                        let (x0, y0) = (xs().min().unwrap(), ys().min().unwrap());
                        let (gw, gh) = (xs().max().unwrap() + 1 - x0, ys().max().unwrap() + 1 - y0);
                        let at = shape.at;
                        assert_eq!((at.x, at.y, at.w, at.h), (x0, y0, gw, gh));
                        assert_eq!(shape.cells, cells.len());
                        let mut tight = vec![false; gw * gh];
                        for c in cells {
                            tight[(c / w - y0) * gw + (c % w - x0)] = true;
                        }
                        assert_eq!(shapes.glyph(i), pack(&tight, gw, gh));
                        found += 1;
                    }
                }
            }
        }
        assert!(found > 1_000, "{found} shapes compared");
    }

    #[test]
    fn counts_are_not_cut_off_at_a_byte() {
        let px: Vec<u8> = (0..1_000).map(|i| (i % 256) as u8).collect();
        assert_eq!(count_where(&px, |_| true), 1_000);
        assert_eq!(count_where(&px, |p| p < 100), 400);
        let other = vec![50; 1_000];
        assert_eq!(count_pairs(&px, &other, |_, _| true), 1_000);
        assert_eq!(count_pairs(&px, &other, |p, q| p == q), 4);
    }

    #[test]
    fn a_cleared_row_parts_what_it_joined() {
        let mut mask = Mask::new(70, 3);
        for y in 0..3 {
            mask.set_row_where(y, &[200; 70], |p| p > 100);
        }
        assert_eq!(Shapes::of(&mask, Touch::Corners).all.len(), 1);
        mask.clear_row(1);
        assert_eq!(Shapes::of(&mask, Touch::Corners).all.len(), 2);
    }
}
