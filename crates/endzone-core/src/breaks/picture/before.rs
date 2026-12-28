//! The searches of a picture sample as they were before ez-039: a `bool` per pixel and a flood
//! fill per mark. The tests search the same frames with both.

use super::{expand_clock, in_bar, is_edge, rects_overlap, stdev_masked, Mark, PxBox};
use crate::breaks::scorebug::GrayFrame;

pub(super) fn changed_pixels(a: &GrayFrame, b: &GrayFrame) -> usize {
    if a.width != b.width || a.height != b.height {
        return usize::MAX;
    }
    a.pixels
        .iter()
        .zip(&b.pixels)
        .filter(|(p, q)| p.abs_diff(**q) > 40)
        .count()
}

pub(super) fn glyphs_held(prev: &GrayFrame, curr: &GrayFrame, b: PxBox) -> bool {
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
        for x in b.x..x1 {
            n += 1;
            let c = curr.get(x, y);
            let p = prev.get(x, y);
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
    let mut same = 0usize;
    let mut n = 0usize;
    for y in b.y..y1 {
        for x in b.x..x1 {
            n += 1;
            if prev.get(x, y).abs_diff(curr.get(x, y)) <= 18 {
                same += 1;
            }
        }
    }
    n >= 20 && same * 100 / n >= 70
}

pub(super) fn find_clock_in(
    prev: &GrayFrame,
    curr: &GrayFrame,
    region: Option<PxBox>,
) -> Option<PxBox> {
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

pub(super) fn capture_bottom_scorebug(prev: &GrayFrame, curr: &GrayFrame) -> Option<Mark> {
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

pub(super) fn capture_logos(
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

pub(super) fn corner_components(
    prev: &GrayFrame,
    curr: &GrayFrame,
    windows: &[(usize, usize, usize, usize)],
    skip: impl Fn(usize, usize) -> bool,
    max_div: usize,
    min_stdev: f32,
) -> Vec<Mark> {
    let (w, h) = (curr.width, curr.height);
    if prev.width != w || prev.height != h || w < 8 || h < 8 {
        return Vec::new();
    }
    let mut mask = vec![false; w * h];
    for &(x0, y0, rw, rh) in windows {
        for y in y0..(y0 + rh).min(h) {
            for x in x0..(x0 + rw).min(w) {
                if skip(x, y) {
                    continue;
                }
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
        if cells.len() < 24 || bw < 4 || bh < 4 || bw * max_div > w || bh * max_div > h {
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
        if stdev_masked(&crop.pixels, &use_px) < min_stdev {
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

pub(super) fn neighbor_contrast(frame: &GrayFrame, x: usize, y: usize) -> bool {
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

fn in_box(x: usize, y: usize, region: Option<PxBox>) -> bool {
    match region {
        None => true,
        Some(r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h,
    }
}

pub(super) fn in_rect(x: usize, y: usize, b: PxBox) -> bool {
    x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h
}
