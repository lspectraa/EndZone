//! Built-in bitmap reader for a scorebug.
//!
//! The live app does not use this for a frame the system text engine has already read.
//! It remains for a frame that arrived with no read, and for tests. A crop is split into
//! ink blobs and each blob is matched against a small pixel face and a taller condensed
//! face. A scorebug has to show a number. Letters may be there and are not required.

use super::picture::{self, Glyph};
use super::scorebug::GrayFrame;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Digit(u8),
    Letter(char),
}

struct Proto {
    bits: Glyph,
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
                let blobs = blobs_in(&frame);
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
    for proto in prototypes() {
        let d = dist(proto.bits, g);
        if d > MAX_DIST {
            continue;
        }
        let slot = match proto.kind {
            Kind::Digit(_) => &mut best_digit,
            Kind::Letter(_) => &mut best_letter,
        };
        if slot.is_none_or(|(_, bd)| d < bd) {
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
fn ink_masks(crop: &GrayFrame) -> Vec<Vec<bool>> {
    let n = crop.pixels.len();
    let (w, h) = (crop.width, crop.height);
    if n == 0 || w == 0 || h == 0 {
        return Vec::new();
    }
    let mut bright = vec![false; n];
    let mut dark = vec![false; n];
    let strip = 16.min(h).max(1);
    let step = (strip / 2).max(1);
    let mut y0 = 0usize;
    while y0 < h {
        let y1 = (y0 + strip).min(h);
        let median = strip_median(&crop.pixels[y0 * w..y1 * w]);
        for y in y0..y1 {
            for x in 0..w {
                let p = crop.pixels[y * w + x];
                let i = y * w + x;
                if p >= 170 && u16::from(p) >= u16::from(median) + 40 {
                    bright[i] = true;
                }
                if p <= 70 && u16::from(median) >= u16::from(p) + 40 {
                    dark[i] = true;
                }
            }
        }
        if y1 == h {
            break;
        }
        y0 += step;
    }
    let usable = |mask: &[bool]| {
        let c = mask.iter().filter(|b| **b).count();
        c >= 6 && c * 5 < n * 2
    };
    let mut out = Vec::new();
    if usable(&bright) {
        out.push(bright);
    }
    if usable(&dark) {
        out.push(dark);
    }
    out
}

/// The value at index `len / 2` of the strip once sorted (the median `ink_masks` has always
/// used), counted in a 256-bin histogram instead of sorting a copy. The sort was most of the
/// built-in reader's time per frame (ez-006 PERF-2). Same value, so the same masks.
fn strip_median(rows: &[u8]) -> u8 {
    let mut hist = [0u32; 256];
    for &p in rows {
        hist[usize::from(p)] += 1;
    }
    let rank = rows.len() / 2;
    let mut below = 0usize;
    for (v, &c) in hist.iter().enumerate() {
        below += c as usize;
        if below > rank {
            return v as u8;
        }
    }
    u8::MAX
}

fn blobs_in(crop: &GrayFrame) -> Vec<Blob> {
    blobs_of(crop, &ink_masks(crop))
}

/// Character blobs from masks `ink_masks` already made for this crop.
fn blobs_of(crop: &GrayFrame, masks: &[Vec<bool>]) -> Vec<Blob> {
    let mut out = Vec::new();
    for mask in masks {
        for blob in blobs_from_mask(crop, mask) {
            let overlaps = out.iter().any(|kept: &Blob| {
                rects_overlap(
                    kept.x, kept.y, kept.w, kept.h, blob.x, blob.y, blob.w, blob.h,
                )
            });
            if !overlaps {
                out.push(blob);
            }
        }
    }
    out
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

fn blobs_from_mask(crop: &GrayFrame, mask: &[bool]) -> Vec<Blob> {
    let (w, h) = (crop.width, crop.height);
    if w == 0 || h == 0 || mask.len() != w * h {
        return Vec::new();
    }
    let mut seen = vec![false; mask.len()];
    let mut out = Vec::new();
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
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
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
        let gw = maxx - minx;
        let gh = maxy - miny;
        // A rule, a border, or a stripe is wider than a character. A colon dot is smaller.
        let fill = cells.len() * 100 / (gw * gh).max(1);
        // A character is taller than it is wide, and not a solid block or a speck.
        if cells.len() < 6 || gh < 4 || gw < 2 || gw * 2 > gh * 3 || !(15..=75).contains(&fill) {
            continue;
        }
        // A border through a tall search window is not a character. A digit in that
        // window is a fraction of the window's height.
        if h > 24 && gh * 3 > h {
            continue;
        }
        let mut tight = vec![false; gw * gh];
        let mut columns = 0usize;
        for col in 0..gw {
            let used = (0..gh).any(|row| {
                let src = (miny + row) * w + (minx + col);
                mask[src]
            });
            if used {
                columns += 1;
            }
        }
        // One column is a stick or a goal line, not a digit.
        if columns < 2 {
            continue;
        }
        for &c in &cells {
            let x = c % w;
            let y = c / w;
            tight[(y - miny) * gw + (x - minx)] = true;
        }
        out.push(Blob {
            bits: picture::pack(&tight, gw, gh),
            x: minx,
            y: miny,
            w: gw,
            h: gh,
        });
    }
    out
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

/// Characters in `crop`, left to right. Learned clock digits count as numbers.
pub(crate) fn tokens(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Vec<Token> {
    // One pass over the crop: the colon finder reuses these masks and blobs.
    let masks = ink_masks(crop);
    let blobs = blobs_of(crop, &masks);
    let mut out = Vec::new();
    for blob in &blobs {
        let Some(kind) = classify(blob.bits, learned) else {
            continue;
        };
        let ch = match kind {
            Kind::Digit(d) => char::from(b'0' + d),
            Kind::Letter(c) => c,
        };
        out.push(Token {
            ch,
            x: blob.x,
            y: blob.y,
            w: blob.w,
            h: blob.h,
        });
    }
    // A colon is two small dots, too small to be a character. The clock keeps it,
    // so a time is read as `11:04` and two scores with no colon stay scores.
    out.extend(colons_in(crop, &masks, &blobs));
    out.sort_by_key(|t| (t.x, t.y));
    out
}

struct Speck {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

/// Colons in `crop`: a stacked pair of dots that is not part of a character. `masks` and
/// `chars` are the crop's `ink_masks` and the blobs read from them.
fn colons_in(crop: &GrayFrame, masks: &[Vec<bool>], chars: &[Blob]) -> Vec<Token> {
    let mut dots = Vec::new();
    for mask in masks {
        dots.extend(specks(crop, mask));
    }
    dots.sort_by_key(|d| (d.x, d.y));
    let mut used = vec![false; dots.len()];
    let mut out = Vec::new();
    for i in 0..dots.len() {
        if used[i] {
            continue;
        }
        let mut partner = None;
        for j in (i + 1)..dots.len() {
            if used[j] || !stacked(&dots[i], &dots[j]) {
                continue;
            }
            partner = Some(j);
            break;
        }
        let Some(j) = partner else {
            continue;
        };
        let a = &dots[i];
        let b = &dots[j];
        let x = a.x.min(b.x);
        let y = a.y.min(b.y);
        let w = (a.x + a.w).max(b.x + b.w).saturating_sub(x).max(1);
        let h = (a.y + a.h).max(b.y + b.h).saturating_sub(y).max(1);
        let inside = chars
            .iter()
            .any(|c| rects_overlap(c.x, c.y, c.w, c.h, x, y, w, h));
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

fn stacked(a: &Speck, b: &Speck) -> bool {
    let (top, bot) = if a.y <= b.y { (a, b) } else { (b, a) };
    if bot.y <= top.y {
        return false;
    }
    let aligned = top.x < bot.x + bot.w + 2 && bot.x < top.x + top.w + 2;
    if !aligned {
        return false;
    }
    let gap = bot.y.saturating_sub(top.y + top.h);
    gap <= 8 && bot.y + bot.h > top.y + top.h
}

fn specks(crop: &GrayFrame, mask: &[bool]) -> Vec<Speck> {
    let (w, h) = (crop.width, crop.height);
    if w == 0 || h == 0 || mask.len() != w * h {
        return Vec::new();
    }
    let mut seen = vec![false; mask.len()];
    let mut out = Vec::new();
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
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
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
        let gw = maxx - minx;
        let gh = maxy - miny;
        // A character is larger than one dot of a colon.
        if cells.is_empty() || cells.len() > 16 || gw > 5 || gh > 5 || gw == 0 || gh == 0 {
            continue;
        }
        out.push(Speck {
            x: minx,
            y: miny,
            w: gw,
            h: gh,
        });
    }
    out
}

/// Read letters and numbers in `crop`. Learned clock digits count as numbers too.
pub(crate) fn read_crop(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> CropText {
    let mut digits = 0u16;
    let mut letters = 0u16;
    let mut counts = [0u16; 36];
    let mut minx = usize::MAX;
    let mut miny = usize::MAX;
    let mut maxx = 0usize;
    let mut maxy = 0usize;
    let mut glyphs = 0u16;
    for blob in blobs_in(crop) {
        let Some(kind) = classify(blob.bits, learned) else {
            continue;
        };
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

    /// `tokens` as it was before ez-006 PERF-2: masks by sorting, and the colon finder making
    /// its own masks and blobs again.
    fn tokens_before(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Vec<Token> {
        let masks = |crop: &GrayFrame| {
            let (w, h) = (crop.width, crop.height);
            let n = crop.pixels.len();
            let mut bright = vec![false; n];
            let mut dark = vec![false; n];
            let strip = 16.min(h).max(1);
            let step = (strip / 2).max(1);
            let mut y0 = 0usize;
            while y0 < h {
                let y1 = (y0 + strip).min(h);
                let median = sorted_median(&crop.pixels[y0 * w..y1 * w]);
                for i in y0 * w..y1 * w {
                    let p = crop.pixels[i];
                    bright[i] |= p >= 170 && u16::from(p) >= u16::from(median) + 40;
                    dark[i] |= p <= 70 && u16::from(median) >= u16::from(p) + 40;
                }
                if y1 == h {
                    break;
                }
                y0 += step;
            }
            let usable = |m: &[bool]| {
                let c = m.iter().filter(|b| **b).count();
                c >= 6 && c * 5 < n * 2
            };
            [bright, dark]
                .into_iter()
                .filter(|m| usable(m))
                .collect::<Vec<_>>()
        };
        let mut out: Vec<Token> = blobs_of(crop, &masks(crop))
            .iter()
            .filter_map(|b| {
                let ch = match classify(b.bits, learned)? {
                    Kind::Digit(d) => char::from(b'0' + d),
                    Kind::Letter(c) => c,
                };
                Some(Token {
                    ch,
                    x: b.x,
                    y: b.y,
                    w: b.w,
                    h: b.h,
                })
            })
            .collect();
        let again = masks(crop);
        out.extend(colons_in(crop, &again, &blobs_of(crop, &masks(crop))));
        out.sort_by_key(|t| (t.x, t.y));
        out
    }

    #[test]
    fn tokens_read_the_same_as_before_the_single_pass() {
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
        let mut read = 0;
        for crop in &crops {
            let now = tokens(crop, &[None; 10]);
            assert_eq!(now, tokens_before(crop, &[None; 10]));
            read += now.len();
        }
        assert!(read > 50, "the crops have characters to read ({read})");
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
