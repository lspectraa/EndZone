//! Built-in bitmap reader for a scorebug.
//!
//! The live app does not use this for a frame the system text engine has already read.
//! It remains for a frame that arrived with no read, and for tests. A crop is split into
//! ink blobs and each blob is matched against a small pixel face and a taller condensed
//! face. A scorebug has to show a number. Letters may be there and are not required.

use super::ink::{count_where, Mask, Shape, Shapes, Touch};
use super::picture::{Glyph, PxBox};
use super::scorebug::GrayFrame;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Digit(u8),
    Letter(char),
}

struct Proto {
    bits: Glyph,
    /// Pixels set in `bits`.
    ones: u32,
    kind: Kind,
}

/// A read of one crop. `dominant` is the share of glyphs that share the most common label.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct CropText {
    pub digits: u16,
    pub letters: u16,
    pub glyphs: u16,
    pub dominant: f32,
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
    pub found: bool,
}

/// Hamming distance past this is not that character. An exact face matches near 0.
/// A second face of the same character lands further out on the 8×12 grid.
const MAX_DIST: u32 = 22;
const DIGITS: [[u8; 7]; 10] = [
    [
        0b11111, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11111,
    ],
    [
        0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
    ],
    [
        0b11111, 0b00001, 0b00001, 0b11111, 0b10000, 0b10000, 0b11111,
    ],
    [
        0b11111, 0b00001, 0b00001, 0b11111, 0b00001, 0b00001, 0b11111,
    ],
    [
        0b10001, 0b10001, 0b10001, 0b11111, 0b00001, 0b00001, 0b00001,
    ],
    [
        0b11111, 0b10000, 0b10000, 0b11111, 0b00001, 0b00001, 0b11111,
    ],
    [
        0b11111, 0b10000, 0b10000, 0b11111, 0b10001, 0b10001, 0b11111,
    ],
    [
        0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
    ],
    [
        0b11111, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b11111,
    ],
    [
        0b11111, 0b10001, 0b10001, 0b11111, 0b00001, 0b00001, 0b11111,
    ],
];

const LETTERS: [[u8; 7]; 26] = [
    [
        0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001,
    ], // A
    [
        0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110,
    ], // B
    [
        0b01111, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b01111,
    ], // C
    [
        0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110,
    ], // D
    [
        0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111,
    ], // E
    [
        0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000,
    ], // F
    [
        0b01111, 0b10000, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111,
    ], // G
    [
        0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001,
    ], // H
    [
        0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b11111,
    ], // I
    [
        0b00111, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100,
    ], // J
    [
        0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001,
    ], // K
    [
        0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111,
    ], // L
    [
        0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001,
    ], // M
    [
        0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001,
    ], // N
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ], // O
    [
        0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000,
    ], // P
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101,
    ], // Q
    [
        0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001,
    ], // R
    [
        0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110,
    ], // S
    [
        0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100,
    ], // T
    [
        0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ], // U
    [
        0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100,
    ], // V
    [
        0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b10101, 0b01010,
    ], // W
    [
        0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001,
    ], // X
    [
        0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100,
    ], // Y
    [
        0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111,
    ], // Z
];

/// Taller condensed shapes, closer to a broadcast scorebug than the 5×7 pixel face.
const BROADCAST_DIGITS: [[u8; 9]; 10] = [
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ],
    [
        0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
    ],
    [
        0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b10000, 0b11111,
    ],
    [
        0b11110, 0b00001, 0b00001, 0b00110, 0b00001, 0b00001, 0b00001, 0b00001, 0b11110,
    ],
    [
        0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010, 0b00010, 0b00010,
    ],
    [
        0b11111, 0b10000, 0b10000, 0b11110, 0b00001, 0b00001, 0b00001, 0b10001, 0b01110,
    ],
    [
        0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ],
    [
        0b11111, 0b00001, 0b00010, 0b00010, 0b00100, 0b00100, 0b01000, 0b01000, 0b01000,
    ],
    [
        0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ],
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b00010, 0b01100,
    ],
];

const BROADCAST_LETTERS: [[u8; 9]; 26] = [
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001, 0b10001,
    ], // A
    [
        0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110,
    ], // B
    [
        0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110,
    ], // C
    [
        0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110,
    ], // D
    [
        0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111,
    ], // E
    [
        0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000,
    ], // F
    [
        0b01110, 0b10001, 0b10000, 0b10000, 0b10111, 0b10001, 0b10001, 0b10001, 0b01111,
    ], // G
    [
        0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001,
    ], // H
    [
        0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
    ], // I
    [
        0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100,
    ], // J
    [
        0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10010, 0b10001, 0b10001,
    ], // K
    [
        0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111,
    ], // L
    [
        0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001,
    ], // M
    [
        0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001,
    ], // N
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ], // O
    [
        0b11110, 0b10001, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000, 0b10000,
    ], // P
    [
        0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b10001, 0b01101,
    ], // Q
    [
        0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001, 0b10001, 0b10001,
    ], // R
    [
        0b01111, 0b10000, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b00001, 0b11110,
    ], // S
    [
        0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100,
    ], // T
    [
        0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
    ], // U
    [
        0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b01010, 0b00100,
    ], // V
    [
        0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b10101, 0b10101, 0b01010, 0b01010,
    ], // W
    [
        0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b01010, 0b10001, 0b10001,
    ], // X
    [
        0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100,
    ], // Y
    [
        0b11111, 0b00001, 0b00010, 0b00100, 0b00100, 0b01000, 0b10000, 0b10000, 0b11111,
    ], // Z
];

struct Blob {
    bits: Glyph,
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

fn rows_for(ch: char) -> Option<[u8; 7]> {
    match ch {
        '0'..='9' => Some(DIGITS[(ch as u8 - b'0') as usize]),
        'A'..='Z' => Some(LETTERS[(ch as u8 - b'A') as usize]),
        'a'..='z' => Some(LETTERS[(ch as u8 - b'a') as usize]),
        _ => None,
    }
}

/// Which built-in face to draw. Tests use both. The live reader matches either.
#[derive(Clone, Copy)]
pub(crate) enum Face {
    Pixel,
    Broadcast,
}

/// Draw `text` in the pixel face. `:` is a colon, and a space is a gap.
pub(crate) fn paint(frame: &mut GrayFrame, x: usize, y: usize, text: &str) {
    paint_face(frame, x, y, text, Face::Pixel);
}

/// Draw `text` in `face`.
pub(crate) fn paint_face(frame: &mut GrayFrame, mut x: usize, y: usize, text: &str, face: Face) {
    for ch in text.chars() {
        x = x.saturating_add(paint_char(frame, x, y, ch, face));
    }
}

fn paint_char(frame: &mut GrayFrame, x: usize, y: usize, ch: char, face: Face) -> usize {
    if ch == ' ' {
        return 4;
    }
    if ch == ':' {
        let (high, low) = match face {
            Face::Pixel => (2usize, 5usize),
            Face::Broadcast => (3usize, 7usize),
        };
        if y + high < frame.height && x < frame.width {
            frame.pixels[(y + high) * frame.width + x] = 240;
        }
        if y + low < frame.height && x < frame.width {
            frame.pixels[(y + low) * frame.width + x] = 240;
        }
        return 2;
    }
    match face {
        Face::Pixel => {
            let Some(rows) = rows_for(ch) else {
                return 0;
            };
            stamp(frame, x, y, &rows);
        }
        Face::Broadcast => {
            let idx = match ch {
                '0'..='9' => (ch as u8 - b'0') as usize,
                'A'..='Z' => (ch as u8 - b'A') as usize,
                'a'..='z' => (ch as u8 - b'a') as usize,
                _ => return 0,
            };
            if ch.is_ascii_digit() {
                stamp(frame, x, y, &BROADCAST_DIGITS[idx]);
            } else {
                stamp(frame, x, y, &BROADCAST_LETTERS[idx]);
            }
        }
    }
    6
}

fn stamp(frame: &mut GrayFrame, x: usize, y: usize, rows: &[u8]) {
    for (row, bits) in rows.iter().enumerate() {
        for col in 0..5 {
            if bits & (1 << (4 - col)) == 0 {
                continue;
            }
            let px = x + col;
            let py = y + row;
            if py < frame.height && px < frame.width {
                frame.pixels[py * frame.width + px] = 240;
            }
        }
    }
}

fn prototypes() -> &'static [Proto] {
    static P: OnceLock<Vec<Proto>> = OnceLock::new();
    P.get_or_init(|| {
        let mut out = Vec::with_capacity(72);
        let chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        for face in [Face::Pixel, Face::Broadcast] {
            for ch in chars.chars() {
                let mut frame = GrayFrame::filled(12, 16, 16);
                if matches!(face, Face::Pixel) {
                    paint(&mut frame, 2, 2, &ch.to_string());
                } else {
                    paint_face(&mut frame, 2, 2, &ch.to_string(), face);
                }
                let (blobs, _) = blobs_in(&frame);
                let Some(blob) = blobs.first() else {
                    continue;
                };
                let kind = if let Some(d) = ch.to_digit(10) {
                    Kind::Digit(d as u8)
                } else {
                    Kind::Letter(ch)
                };
                out.push(Proto {
                    bits: blob.bits,
                    ones: blob.bits.count_ones(),
                    kind,
                });
            }
        }
        out
    })
}

fn dist(a: Glyph, b: Glyph) -> u32 {
    (a ^ b).count_ones()
}

fn learned_digit(g: Glyph, learned: &[Option<Glyph>; 10]) -> Option<u8> {
    let mut best: Option<(u8, u32)> = None;
    for (i, proto) in learned.iter().enumerate() {
        let Some(proto) = proto else { continue };
        let d = dist(*proto, g);
        if d <= 6 && best.is_none_or(|(_, bd)| d < bd) {
            best = Some((i as u8, d));
        }
    }
    best.map(|(i, _)| i)
}

fn classify(g: Glyph, learned: &[Option<Glyph>; 10]) -> Option<Kind> {
    if let Some(d) = learned_digit(g, learned) {
        return Some(Kind::Digit(d));
    }
    let mut best_digit: Option<(Kind, u32)> = None;
    let mut best_letter: Option<(Kind, u32)> = None;
    let ones = g.count_ones();
    for proto in prototypes() {
        let slot = match proto.kind {
            Kind::Digit(_) => &mut best_digit,
            Kind::Letter(_) => &mut best_letter,
        };
        // Two shapes differ in at least as many pixels as one has more than the other.
        let to_beat = slot.map_or(MAX_DIST + 1, |(_, bd)| bd);
        if proto.ones.abs_diff(ones) >= to_beat {
            continue;
        }
        let d = dist(proto.bits, g);
        if d < to_beat {
            *slot = Some((proto.kind, d));
        }
    }
    match (best_digit, best_letter) {
        (Some((kind, _)), None) | (None, Some((kind, _))) => Some(kind),
        (Some((digit, dd)), Some((letter, ld))) => {
            // The closer face wins. An exact tie keeps the digit, since a scorebug
            // is verified by its numbers.
            if ld < dd {
                Some(letter)
            } else {
                Some(digit)
            }
        }
        (None, None) => None,
    }
}

/// Bright and dark strokes on a plainer plate. Each horizontal strip has its own cutoff,
/// so a dark row and a light row in the same bug are both read. A tight clock crop is
/// mostly digits, so the clock reader's ratio mask does not work on a wider window.
fn ink_masks(crop: &GrayFrame) -> Vec<Mask> {
    let n = crop.pixels.len();
    let (w, h) = (crop.width, crop.height);
    if n == 0 || w == 0 || h == 0 {
        return Vec::new();
    }
    // Strips overlap by half, so most rows have two cutoffs. A pixel that passes either is ink:
    // the lower one for bright strokes, the higher one for dark strokes.
    let mut bright_from = vec![None::<u8>; h];
    let mut dark_to = vec![None::<u8>; h];
    let strip = 16.min(h).max(1);
    let step = (strip / 2).max(1);
    let mut y0 = 0usize;
    while y0 < h {
        let y1 = (y0 + strip).min(h);
        let median = strip_median(&crop.pixels[y0 * w..y1 * w]);
        // At least 40 from the plate, and light or dark in itself.
        if let Some(cut) = median.checked_add(40).map(|v| v.max(170)) {
            for from in &mut bright_from[y0..y1] {
                *from = Some(from.map_or(cut, |v| v.min(cut)));
            }
        }
        if let Some(cut) = median.checked_sub(40).map(|v| v.min(70)) {
            for to in &mut dark_to[y0..y1] {
                *to = Some(to.map_or(cut, |v| v.max(cut)));
            }
        }
        if y1 == h {
            break;
        }
        y0 += step;
    }
    let mut bright = Mask::new(w, h);
    let mut dark = Mask::new(w, h);
    for (y, row) in crop.pixels.chunks(w).enumerate() {
        if let Some(from) = bright_from[y] {
            bright.set_row_where(y, row, |p| p >= from);
        }
        if let Some(to) = dark_to[y] {
            dark.set_row_where(y, row, |p| p <= to);
        }
    }
    let usable = |mask: &Mask| {
        let c = mask.count();
        c >= 6 && c * 5 < n * 2
    };
    [bright, dark].into_iter().filter(usable).collect()
}

/// The value at index `len / 2` of the strip once sorted (the median `ink_masks` has always
/// used): the lowest value that more than `len / 2` pixels do not exceed. Found by halving the
/// range and counting, which looks at 16 pixels at a time; the sort and then a histogram were
/// most of the built-in reader's time per frame (ez-006 PERF-2, ez-039).
fn strip_median(rows: &[u8]) -> u8 {
    let rank = rows.len() / 2;
    let (mut lo, mut hi) = (0u8, u8::MAX);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if count_where(rows, |p| p <= mid) > rank {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    lo
}

/// A character, from one shape of a mask. `h` is the crop's height.
fn character(shapes: &Shapes, i: usize, h: usize) -> Option<Blob> {
    let Shape { cells, at } = shapes.all[i];
    let (gw, gh) = (at.w, at.h);
    let fill = cells * 100 / (gw * gh).max(1);
    // A rule, a border, or a stripe is wider than a character. A colon dot is smaller.
    // A character is taller than it is wide, and not a solid block or a speck. One column is a
    // stick or a goal line, not a digit.
    if cells < 6 || gh < 4 || gw < 2 || gw * 2 > gh * 3 || !(15..=75).contains(&fill) {
        return None;
    }
    // A border through a tall search window is not a character. A digit in that
    // window is a fraction of the window's height.
    if h > 24 && gh * 3 > h {
        return None;
    }
    Some(Blob {
        bits: shapes.glyph(i),
        x: at.x,
        y: at.y,
        w: gw,
        h: gh,
    })
}

/// One dot of a colon. A character is larger.
fn speck(shape: &Shape) -> Option<Speck> {
    let PxBox { x, y, w, h } = shape.at;
    (shape.cells <= 16 && w <= 5 && h <= 5).then_some(Speck { x, y, w, h })
}

/// Character blobs in `crop`, and the dots that may be a colon.
fn blobs_in(crop: &GrayFrame) -> (Vec<Blob>, Vec<Speck>) {
    let mut chars: Vec<Blob> = Vec::new();
    let mut dots = Vec::new();
    for mask in ink_masks(crop) {
        let shapes = Shapes::of(&mask, Touch::Corners);
        for (i, shape) in shapes.all.iter().enumerate() {
            dots.extend(speck(shape));
            let Some(blob) = character(&shapes, i, crop.height) else {
                continue;
            };
            let overlaps = chars.iter().any(|kept| {
                rects_overlap(
                    kept.x, kept.y, kept.w, kept.h, blob.x, blob.y, blob.w, blob.h,
                )
            });
            if !overlaps {
                chars.push(blob);
            }
        }
    }
    (chars, dots)
}

fn rects_overlap(
    ax: usize,
    ay: usize,
    aw: usize,
    ah: usize,
    bx: usize,
    by: usize,
    bw: usize,
    bh: usize,
) -> bool {
    ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah
}

/// One recognized character, in crop coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Token {
    pub ch: char,
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

#[derive(Clone, Copy)]
struct Speck {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

/// How far beside each other the two dots of a colon may be.
const DOT_SLACK: usize = 2;

fn stacked(a: &Speck, b: &Speck) -> bool {
    let (top, bot) = if a.y <= b.y { (a, b) } else { (b, a) };
    if bot.y <= top.y {
        return false;
    }
    let aligned = top.x < bot.x + bot.w + DOT_SLACK && bot.x < top.x + top.w + DOT_SLACK;
    if !aligned {
        return false;
    }
    let gap = bot.y.saturating_sub(top.y + top.h);
    gap <= 8 && bot.y + bot.h > top.y + top.h
}

/// Characters in `crop`, left to right. Learned clock digits count as numbers.
pub(crate) fn tokens(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Vec<Token> {
    Page::read(crop, learned).tokens()
}

/// Read letters and numbers in `crop`. Learned clock digits count as numbers too.
pub(crate) fn read_crop(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> CropText {
    Page::read(crop, learned).text()
}

/// What one crop shows. Found once: the numbers, the words and the colons all come from it.
pub(crate) struct Page {
    chars: Vec<(Blob, Option<Kind>)>,
    dots: Vec<Speck>,
}

impl Page {
    /// Read `crop`. Learned clock digits count as numbers.
    pub(crate) fn read(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Self {
        let (blobs, mut dots) = blobs_in(crop);
        dots.sort_by_key(|d| (d.x, d.y));
        let chars = blobs
            .into_iter()
            .map(|b| {
                let kind = classify(b.bits, learned);
                (b, kind)
            })
            .collect();
        Self { chars, dots }
    }

    fn known(&self) -> impl Iterator<Item = (&Blob, Kind)> {
        self.chars
            .iter()
            .filter_map(|(b, kind)| kind.map(|kind| (b, kind)))
    }

    /// Characters, left to right.
    pub(crate) fn tokens(&self) -> Vec<Token> {
        let mut out: Vec<Token> = self
            .known()
            .map(|(b, kind)| Token {
                ch: match kind {
                    Kind::Digit(d) => char::from(b'0' + d),
                    Kind::Letter(c) => c,
                },
                x: b.x,
                y: b.y,
                w: b.w,
                h: b.h,
            })
            .collect();
        // A colon is two small dots, too small to be a character. The clock keeps it,
        // so a time is read as `11:04` and two scores with no colon stay scores.
        out.extend(self.colons());
        out.sort_by_key(|t| (t.x, t.y));
        out
    }

    /// Colons: a stacked pair of dots that is not part of a character.
    fn colons(&self) -> Vec<Token> {
        let dots = &self.dots;
        let mut used = vec![false; dots.len()];
        let mut out = Vec::new();
        for i in 0..dots.len() {
            if used[i] {
                continue;
            }
            let a = &dots[i];
            // The dots are in order of x: past this one's reach none is above or below it.
            let Some(j) = (i + 1..dots.len())
                .take_while(|&j| dots[j].x < a.x + a.w + DOT_SLACK)
                .find(|&j| !used[j] && stacked(a, &dots[j]))
            else {
                continue;
            };
            let b = &dots[j];
            let x = a.x.min(b.x);
            let y = a.y.min(b.y);
            let w = (a.x + a.w).max(b.x + b.w).saturating_sub(x).max(1);
            let h = (a.y + a.h).max(b.y + b.h).saturating_sub(y).max(1);
            let inside = self
                .chars
                .iter()
                .any(|(c, _)| rects_overlap(c.x, c.y, c.w, c.h, x, y, w, h));
            if inside {
                continue;
            }
            used[i] = true;
            used[j] = true;
            out.push(Token {
                ch: ':',
                x,
                y,
                w,
                h,
            });
        }
        out
    }

    /// How many letters and numbers there are, and where.
    pub(crate) fn text(&self) -> CropText {
        let mut digits = 0u16;
        let mut letters = 0u16;
        let mut counts = [0u16; 36];
        let mut minx = usize::MAX;
        let mut miny = usize::MAX;
        let mut maxx = 0usize;
        let mut maxy = 0usize;
        let mut glyphs = 0u16;
        for (blob, kind) in self.known() {
            let key = match kind {
                Kind::Digit(d) => usize::from(d),
                Kind::Letter(ch) => 10 + (ch as usize - 'A' as usize),
            };
            if key < counts.len() {
                counts[key] = counts[key].saturating_add(1);
            }
            match kind {
                Kind::Digit(_) => digits = digits.saturating_add(1),
                Kind::Letter(_) => letters = letters.saturating_add(1),
            }
            glyphs = glyphs.saturating_add(1);
            minx = minx.min(blob.x);
            miny = miny.min(blob.y);
            maxx = maxx.max(blob.x + blob.w);
            maxy = maxy.max(blob.y + blob.h);
        }
        let dominant = if glyphs == 0 {
            0.0
        } else {
            f32::from(counts.iter().copied().max().unwrap_or(0)) / f32::from(glyphs)
        };
        // A long run of the same shape is a stripe or a border, not a line of text.
        if glyphs > 6 && dominant >= 0.75 {
            return CropText {
                digits: 0,
                letters: 0,
                glyphs: 0,
                dominant: 0.0,
                x: 0,
                y: 0,
                w: 0,
                h: 0,
                found: false,
            };
        }
        let found = glyphs > 0 && maxx > minx && maxy > miny;
        CropText {
            digits,
            letters,
            glyphs,
            dominant,
            x: if found { minx } else { 0 },
            y: if found { miny } else { 0 },
            w: if found { maxx - minx } else { 0 },
            h: if found { maxy - miny } else { 0 },
            found,
        }
    }
}

#[cfg(test)]
mod before;

#[cfg(test)]
mod tests {
    use super::*;

    /// The strip median before ez-006 PERF-2: sort a copy of the strip, take index len / 2.
    fn sorted_median(rows: &[u8]) -> u8 {
        let mut s = rows.to_vec();
        s.sort_unstable();
        s[s.len() / 2]
    }

    fn noise(w: usize, h: usize, seed: u32, lo: u8, span: u32) -> GrayFrame {
        let mut s = seed | 1;
        let mut f = GrayFrame::filled(w, h, 0);
        for p in &mut f.pixels {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            *p = lo.saturating_add((s % span) as u8);
        }
        f
    }

    #[test]
    fn the_histogram_median_is_the_sorted_median() {
        let mut seed = 7u32;
        for len in (1..=40).chain([255, 256, 257, 16 * 416, 16 * 1280]) {
            for (lo, span) in [(0u8, 256u32), (100, 3), (0, 1), (250, 6)] {
                seed = seed.wrapping_mul(747_796_405).wrapping_add(1);
                let f = noise(len, 1, seed, lo, span);
                assert_eq!(
                    strip_median(&f.pixels),
                    sorted_median(&f.pixels),
                    "len {len}"
                );
            }
        }
    }

    /// A clock font learned from the crop itself: its first characters are 0, 1, 2 …
    fn learned_from(crop: &GrayFrame) -> [Option<Glyph>; 10] {
        let mut learned = [None; 10];
        for (slot, blob) in learned.iter_mut().zip(blobs_in(crop).0) {
            *slot = Some(blob.bits);
        }
        learned
    }

    #[test]
    fn a_crop_reads_the_same_as_with_the_flood_fills() {
        let mut crops = Vec::new();
        for (i, text) in ["CWT 9  LKS 6", "1ST 12:04", "ER 7", "Q4 0:59", "REPLAY"]
            .iter()
            .enumerate()
        {
            for (bg, ink) in [(20u8, 230u8), (210, 30), (120, 250)] {
                let mut f = GrayFrame::filled(96 + 8 * i, 18 + i * 3, bg);
                paint_face(&mut f, 2, 2, text, Face::Broadcast);
                if ink < bg {
                    for p in &mut f.pixels {
                        *p = if *p != bg { ink } else { bg };
                    }
                }
                crops.push(f.clone());
                paint(&mut f, 3, 3 + i, text);
                crops.push(f);
            }
        }
        for seed in 1..40u32 {
            crops.push(noise(
                20 + seed as usize * 7,
                5 + seed as usize % 31,
                seed,
                0,
                256,
            ));
        }
        // Specks, so there are many dots to pair into colons.
        for seed in 1..20u32 {
            let mut f = noise(120, 40, seed, 0, 256);
            for p in &mut f.pixels {
                *p = if *p > 236 { 240 } else { 60 + *p / 8 };
            }
            crops.push(f);
        }
        let (mut read, mut colons) = (0, 0);
        for crop in &crops {
            for learned in [[None; 10], learned_from(crop)] {
                let page = Page::read(crop, &learned);
                let now = page.tokens();
                assert_eq!(now, before::tokens(crop, &learned));
                assert_eq!(page.text(), before::read_crop(crop, &learned));
                read += now.len();
                colons += now.iter().filter(|t| t.ch == ':').count();
            }
        }
        assert!(read > 50, "the crops have characters to read ({read})");
        assert!(colons > 50, "and colons ({colons})");
    }

    #[test]
    fn every_shape_reads_as_its_own_kind() {
        for ch in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".chars() {
            let mut frame = GrayFrame::filled(16, 14, 20);
            paint(&mut frame, 2, 2, &ch.to_string());
            let read = read_crop(&frame, &[None; 10]);
            if ch.is_ascii_digit() {
                assert_eq!(read.digits, 1, "{ch} should be a number");
                assert_eq!(read.letters, 0, "{ch}");
            } else if ch == 'O' {
                // At this grid a closed O is the same shape as a zero.
                assert!(
                    read.digits + read.letters == 1,
                    "{ch} should be one character"
                );
            } else {
                assert_eq!(read.letters, 1, "{ch} should be a letter");
                assert_eq!(read.digits, 0, "{ch}");
            }
        }
    }

    #[test]
    fn numbers_are_required_and_letters_are_optional() {
        let mut both = GrayFrame::filled(80, 20, 20);
        paint(&mut both, 2, 4, "ER 7");
        let read = read_crop(&both, &[None; 10]);
        assert!(read.digits >= 1, "a score line has a number");
        assert!(read.letters >= 1, "a team mark is read when it is there");

        let mut clock = GrayFrame::filled(80, 20, 20);
        paint(&mut clock, 2, 4, "14:02");
        let read = read_crop(&clock, &[None; 10]);
        assert!(read.digits >= 2);
        assert_eq!(read.letters, 0, "a clock does not need letters");

        let mut name = GrayFrame::filled(80, 20, 20);
        paint(&mut name, 2, 4, "CWT");
        let read = read_crop(&name, &[None; 10]);
        assert_eq!(read.digits, 0, "letters alone are not a scorebug");
        assert!(read.letters >= 2);
    }

    #[test]
    fn the_broadcast_face_reads_as_its_own_kind() {
        for ch in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".chars() {
            let mut frame = GrayFrame::filled(16, 16, 20);
            paint_face(&mut frame, 2, 2, &ch.to_string(), Face::Broadcast);
            let read = read_crop(&frame, &[None; 10]);
            if ch.is_ascii_digit() {
                assert_eq!(read.digits, 1, "{ch} should be a number");
                assert_eq!(read.letters, 0, "{ch}");
            } else if ch == 'O' {
                // At this grid a closed O is the same shape as a zero.
                assert!(
                    read.digits + read.letters == 1,
                    "{ch} should be one character"
                );
            } else {
                assert_eq!(read.letters, 1, "{ch} should be a letter");
                assert_eq!(read.digits, 0, "{ch}");
            }
        }
    }

    #[test]
    fn a_stick_is_not_a_digit() {
        let mut frame = GrayFrame::filled(40, 40, 20);
        for y in 2..30 {
            frame.pixels[y * 40 + 8] = 240;
            frame.pixels[y * 40 + 9] = 240;
        }
        let read = read_crop(&frame, &[None; 10]);
        assert_eq!(read.digits, 0);
    }
}
