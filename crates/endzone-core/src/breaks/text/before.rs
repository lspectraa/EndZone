//! The built-in reader as it was before ez-039: masks of `bool`s, a flood fill per mark, and a
//! second look at every mark for the colons. The tests read the same crops with both.

use super::super::picture::{pack, Glyph};
use super::{classify, rects_overlap, stacked, Blob, CropText, GrayFrame, Kind, Speck, Token};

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
            bits: pack(&tight, gw, gh),
            x: minx,
            y: miny,
            w: gw,
            h: gh,
        });
    }
    out
}

/// Characters in `crop`, left to right. Learned clock digits count as numbers.
pub(super) fn tokens(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> Vec<Token> {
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
pub(super) fn read_crop(crop: &GrayFrame, learned: &[Option<Glyph>; 10]) -> CropText {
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
