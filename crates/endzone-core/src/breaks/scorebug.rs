//! Scorebug confirmation and boundary hints (research §6.3, §6.6 steps 2–3).
//!
//! Pure functions over downscaled grayscale frames:
//! - [`BugTemplate`]: normalized cross-correlation of a user-drawn box against a template
//!   captured once per network, tolerant of a few pixels of jitter.
//! - [`is_black_frame`] and [`is_silent`]: break-boundary hints.
//!
//! Only used for streams the app decodes itself. Never for DRM / provider-window tiles.

use crate::model::BugBox;

/// An 8-bit grayscale frame (row-major).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GrayFrame {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
}

impl GrayFrame {
    pub fn new(width: usize, height: usize, pixels: Vec<u8>) -> Option<Self> {
        (width > 0 && height > 0 && pixels.len() == width * height).then_some(Self {
            width,
            height,
            pixels,
        })
    }

    pub fn filled(width: usize, height: usize, v: u8) -> Self {
        Self {
            width,
            height,
            pixels: vec![v; width * height],
        }
    }

    /// From RGBA bytes (e.g. canvas `getImageData`), using BT.601 luma.
    pub fn from_rgba(width: usize, height: usize, rgba: &[u8]) -> Option<Self> {
        if rgba.len() != width * height * 4 {
            return None;
        }
        let pixels = rgba
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| {
                ((u32::from(p[0]) * 299 + u32::from(p[1]) * 587 + u32::from(p[2]) * 114) / 1000)
                    as u8
            })
            .collect();
        Self::new(width, height, pixels)
    }

    pub fn get(&self, x: usize, y: usize) -> u8 {
        self.pixels
            .get(y.saturating_mul(self.width).saturating_add(x))
            .copied()
            .unwrap_or(0)
    }

    /// Box-filter resize to `w`×`h`.
    pub fn resize(&self, w: usize, h: usize) -> GrayFrame {
        let w = w.max(1);
        let h = h.max(1);
        let mut out = Vec::with_capacity(w * h);
        for oy in 0..h {
            let y0 = oy * self.height / h;
            let y1 = ((oy + 1) * self.height / h).max(y0 + 1).min(self.height);
            for ox in 0..w {
                let x0 = ox * self.width / w;
                let x1 = ((ox + 1) * self.width / w).max(x0 + 1).min(self.width);
                let mut sum = 0u32;
                let mut n = 0u32;
                for y in y0..y1 {
                    for x in x0..x1 {
                        sum += u32::from(self.get(x, y));
                        n += 1;
                    }
                }
                out.push((sum / n.max(1)) as u8);
            }
        }
        GrayFrame {
            width: w,
            height: h,
            pixels: out,
        }
    }

    /// Crop a pixel rectangle (clamped to the frame).
    pub fn crop_px(&self, x: usize, y: usize, w: usize, h: usize) -> GrayFrame {
        let x = x.min(self.width - 1);
        let y = y.min(self.height - 1);
        let w = w.clamp(1, self.width - x);
        let h = h.clamp(1, self.height - y);
        let mut out = Vec::with_capacity(w * h);
        for row in y..y + h {
            out.extend_from_slice(&self.pixels[row * self.width + x..row * self.width + x + w]);
        }
        GrayFrame {
            width: w,
            height: h,
            pixels: out,
        }
    }

    /// Pixel rectangle for a normalized box.
    pub fn box_px(&self, b: &BugBox) -> (usize, usize, usize, usize) {
        let x = (b.x.clamp(0.0, 1.0) * self.width as f32) as usize;
        let y = (b.y.clamp(0.0, 1.0) * self.height as f32) as usize;
        let w = ((b.w.clamp(0.0, 1.0) * self.width as f32) as usize).max(1);
        let h = ((b.h.clamp(0.0, 1.0) * self.height as f32) as usize).max(1);
        (x, y, w, h)
    }

    fn mean_std(&self) -> (f32, f32) {
        let n = self.pixels.len() as f32;
        let mean = self.pixels.iter().map(|&p| f32::from(p)).sum::<f32>() / n;
        let var = self
            .pixels
            .iter()
            .map(|&p| (f32::from(p) - mean).powi(2))
            .sum::<f32>()
            / n;
        (mean, var.sqrt())
    }
}

/// Normalized cross-correlation of two equally sized frames, in `-1.0..=1.0`.
/// Flat (zero-variance) inputs return 1.0 if both are flat at the same level, else 0.0.
pub fn ncc(a: &GrayFrame, b: &GrayFrame) -> f32 {
    if a.width != b.width || a.height != b.height {
        return 0.0;
    }
    let (ma, sa) = a.mean_std();
    let (mb, sb) = b.mean_std();
    if sa < 1.0 || sb < 1.0 {
        return if sa < 1.0 && sb < 1.0 && (ma - mb).abs() < 8.0 {
            1.0
        } else {
            0.0
        };
    }
    let n = a.pixels.len() as f32;
    let cov = a
        .pixels
        .iter()
        .zip(&b.pixels)
        .map(|(&x, &y)| (f32::from(x) - ma) * (f32::from(y) - mb))
        .sum::<f32>()
        / n;
    (cov / (sa * sb)).clamp(-1.0, 1.0)
}

/// A scorebug template captured from a user-drawn box.
#[derive(Debug, Clone, PartialEq)]
pub struct BugTemplate {
    pub bug_box: BugBox,
    pub template: GrayFrame,
    /// NCC at or above this counts as "bug present".
    pub threshold: f32,
    /// Pixels of jitter searched in each direction.
    pub search_px: usize,
}

impl BugTemplate {
    /// Capture the template from a frame where the bug is visible.
    pub fn capture(frame: &GrayFrame, bug_box: BugBox) -> Self {
        let (x, y, w, h) = frame.box_px(&bug_box);
        Self {
            bug_box,
            template: frame.crop_px(x, y, w, h),
            threshold: 0.6,
            search_px: 2,
        }
    }

    /// Best NCC of the template inside the box (± jitter). Frames of a different size than the
    /// capture are handled because the box is normalized and the crop is resized.
    pub fn score(&self, frame: &GrayFrame) -> f32 {
        let (x, y, w, h) = frame.box_px(&self.bug_box);
        let s = self.search_px as isize;
        let mut best = -1.0f32;
        for dy in -s..=s {
            for dx in -s..=s {
                let cx = (x as isize + dx).max(0) as usize;
                let cy = (y as isize + dy).max(0) as usize;
                let crop = frame.crop_px(cx, cy, w, h);
                let crop =
                    if crop.width != self.template.width || crop.height != self.template.height {
                        crop.resize(self.template.width, self.template.height)
                    } else {
                        crop
                    };
                best = best.max(ncc(&crop, &self.template));
            }
        }
        best
    }

    pub fn is_present(&self, frame: &GrayFrame) -> bool {
        self.score(frame) >= self.threshold
    }
}

/// Black-frame hint: at least `ratio` of pixels at or below `luma_max`.
pub fn is_black_frame(frame: &GrayFrame, luma_max: u8, ratio: f32) -> bool {
    let dark = frame.pixels.iter().filter(|&&p| p <= luma_max).count();
    dark as f32 >= frame.pixels.len() as f32 * ratio
}

/// Silence hint: RMS of PCM samples (−1..1) below `threshold_db` dBFS.
pub fn is_silent(samples: &[f32], threshold_db: f32) -> bool {
    if samples.is_empty() {
        return false;
    }
    let rms = (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt();
    let db = if rms <= 0.0 {
        f32::NEG_INFINITY
    } else {
        20.0 * rms.log10()
    };
    db < threshold_db
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A 64×36 "broadcast" frame: textured field with an optional scorebug at top-left.
    pub fn frame(bug: bool, shift: usize) -> GrayFrame {
        let (w, h) = (64, 36);
        let mut px = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                // Field stripes.
                px[y * w + x] = if (x / 6) % 2 == 0 { 70 } else { 90 };
            }
        }
        if bug {
            for y in 2..8 {
                for x in 2 + shift..20 + shift {
                    // Bug: dark box with bright digits pattern.
                    let digit = (x % 4 == 0) || (y == 4);
                    px[y * w + x] = if digit { 240 } else { 20 };
                }
            }
        }
        GrayFrame::new(w, h, px).unwrap()
    }

    pub fn bug_box() -> BugBox {
        BugBox {
            x: 0.0,
            y: 0.0,
            w: 22.0 / 64.0,
            h: 10.0 / 36.0,
        }
    }

    #[test]
    fn template_matches_bug_and_rejects_missing_bug() {
        let t = BugTemplate::capture(&frame(true, 0), bug_box());
        assert!(t.score(&frame(true, 0)) > 0.99);
        assert!(t.is_present(&frame(true, 1)), "tolerates jitter");
        assert!(!t.is_present(&frame(false, 0)));
        // Commercial: flat dark frame.
        assert!(!t.is_present(&GrayFrame::filled(64, 36, 30)));
    }

    #[test]
    fn works_across_resolutions() {
        let t = BugTemplate::capture(&frame(true, 0), bug_box());
        let big = frame(true, 0).resize(128, 72);
        assert!(t.score(&big) > 0.8, "{}", t.score(&big));
        assert!(!t.is_present(&frame(false, 0).resize(128, 72)));
    }

    #[test]
    fn ncc_basics() {
        let a = frame(true, 0);
        assert!((ncc(&a, &a) - 1.0).abs() < 1e-5);
        let inv = GrayFrame::new(
            a.width,
            a.height,
            a.pixels.iter().map(|p| 255 - p).collect(),
        )
        .unwrap();
        assert!(ncc(&a, &inv) < -0.99);
        assert_eq!(ncc(&a, &GrayFrame::filled(3, 3, 0)), 0.0);
    }

    #[test]
    fn rgba_conversion_and_resize() {
        let rgba = [255, 255, 255, 255, 0, 0, 0, 255];
        let f = GrayFrame::from_rgba(2, 1, &rgba).unwrap();
        assert_eq!(f.pixels, vec![255, 0]);
        assert!(GrayFrame::from_rgba(3, 1, &rgba).is_none());
        let r = GrayFrame::new(4, 2, vec![0, 0, 100, 100, 0, 0, 100, 100])
            .unwrap()
            .resize(2, 1);
        assert_eq!(r.pixels, vec![0, 100]);
    }

    #[test]
    fn black_frames_and_silence() {
        assert!(is_black_frame(&GrayFrame::filled(16, 9, 10), 24, 0.98));
        assert!(!is_black_frame(&frame(false, 0), 24, 0.98));
        assert!(is_silent(&[0.0; 480], -50.0));
        assert!(is_silent(&[0.001; 480], -50.0));
        assert!(!is_silent(&[0.2, -0.2, 0.3, -0.1], -50.0));
        assert!(!is_silent(&[], -50.0));
    }
}
