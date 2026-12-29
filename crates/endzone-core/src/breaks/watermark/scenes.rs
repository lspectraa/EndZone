//! Synthetic broadcast pictures for the network mark tests (ez-047): a camera that pans and cuts,
//! a scorebug with a running clock, and the broadcaster's letters in the top right corner, drawn
//! at any opacity. 416×234 is the size `hlsPlayer.captureFrame` sends. No real mark, team or
//! stream is in here.

use crate::breaks::scorebug::GrayFrame;
use crate::breaks::text::{paint_face, Face};
use std::sync::OnceLock;

pub(crate) const W: usize = 416;
pub(crate) const H: usize = 234;

/// What the broadcast shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Show {
    /// The game: scorebug and network mark.
    Live,
    /// A highlight: the network mark, no scorebug.
    Highlight,
    /// A commercial: neither.
    Commercial,
}

/// The scorebug's plate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Bug {
    /// A dark plate.
    Solid,
    /// A dark plate, and a sponsor's patch on its own in the other bottom corner. The patch comes
    /// and goes with the scorebug.
    Patch,
    /// The picture shows through the plate.
    Glass,
}

/// The letters of the made-up network, and where they sit.
const LETTERS: &str = "KXTV";
const MARK_AT: (usize, usize) = (352, 14);
/// The tone of the letters. Not pure white, as on air.
const MARK_TONE: f32 = 238.0;

/// One stream. Every frame it hands out is the next sample.
pub(crate) struct Broadcast {
    /// 1.0 is a fully visible mark, 0.3 a see-through one, `None` a channel with no mark.
    pub(crate) opacity: Option<f32>,
    pub(crate) clock: u32,
    /// Added to the tone of the picture. A snow game is about +110.
    pub(crate) lift: f32,
    /// Share of the shots, in percent, that are the same still view (a fixed camera).
    pub(crate) fixed: u32,
    pub(crate) bug: Bug,
    /// Samples a second. Settings → Commercial check goes up to 4.
    pub(crate) rate: u32,
    /// The mark stays up through commercials, as a restreamer's does.
    pub(crate) stays: bool,
    seed: u32,
    n: u32,
}

impl Broadcast {
    pub(crate) fn new(seed: u32, opacity: Option<f32>) -> Self {
        Self {
            opacity,
            clock: 900,
            lift: 0.0,
            fixed: 0,
            bug: Bug::Solid,
            rate: 1,
            stays: false,
            seed,
            n: 0,
        }
    }

    pub(crate) fn next(&mut self, show: Show) -> GrayFrame {
        self.n += 1;
        let mut f = self.picture(show);
        if show != Show::Commercial || self.stays {
            if let Some(opacity) = self.opacity {
                blend_mark(&mut f, opacity);
            }
        }
        if show == Show::Live {
            self.clock -= u32::from(self.n.is_multiple_of(self.rate));
            scorebug(&mut f, self.clock, self.bug);
        }
        self.noise(&mut f);
        f
    }

    /// What the video compression leaves: up to two levels either way, new on every frame.
    fn noise(&self, f: &mut GrayFrame) {
        let grain = world(true);
        let from = hash(self.seed, self.n, 3) as usize % (grain.len() - f.pixels.len());
        for (p, &g) in f.pixels.iter_mut().zip(&grain[from..]) {
            *p = p.saturating_add(g % 5).saturating_sub(2);
        }
    }

    /// The camera. A shot lasts four seconds and pans; the next one is somewhere else, with
    /// another exposure.
    fn picture(&self, show: Show) -> GrayFrame {
        let second = self.n / self.rate;
        let fixed = show != Show::Commercial && hash(self.seed, second / 4, 4) % 100 < self.fixed;
        let (shot, t) = if fixed {
            (hash(self.seed, 0, 2), 0)
        } else {
            let t = (self.n % (4 * self.rate)) as usize;
            (hash(self.seed, second / 4, 1), t)
        };
        let pan = |speed: u32| t * speed as usize / self.rate as usize;
        let world = world(show == Show::Commercial);
        let ox = (shot % 420) as usize + pan(3 + (shot >> 9) % 15);
        let oy = ((shot >> 13) % 300) as usize + pan((shot >> 22) % 5);
        let gain = 0.55 + ((shot >> 5) % 8) as f32 * 0.07;
        let lift = 10.0 + ((shot >> 17) % 40) as f32 + self.lift;
        let mut f = GrayFrame::filled(W, H, 0);
        for (y, row) in f.pixels.chunks_mut(W).enumerate() {
            let from = (oy + y) * WORLD_W + ox;
            for (p, &v) in row.iter_mut().zip(&world[from..from + W]) {
                *p = (f32::from(v) * gain + lift).clamp(0.0, 255.0) as u8;
            }
        }
        f
    }
}

fn hash(a: u32, b: u32, c: u32) -> u32 {
    let mut h =
        a.wrapping_mul(0x9e37_79b1) ^ b.wrapping_mul(0x85eb_ca77) ^ c.wrapping_mul(0xc2b2_ae3d);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    h ^ (h >> 15)
}

const WORLD_W: usize = 960;
const WORLD_H: usize = 600;

/// The place the camera looks at: soft shapes, grain, and boxes with hard edges (players, boards,
/// signs). A commercial has its own, with bigger and harder boxes and lettering.
fn world(commercial: bool) -> &'static [u8] {
    static WORLDS: [OnceLock<Vec<u8>>; 2] = [const { OnceLock::new() }; 2];
    WORLDS[usize::from(commercial)].get_or_init(|| {
        let salt = if commercial { 77 } else { 11 };
        let mut f = GrayFrame::filled(WORLD_W, WORLD_H, 0);
        for y in 0..WORLD_H {
            for x in 0..WORLD_W {
                let v = 105.0
                    + 90.0 * (soft(x, y, 64, salt) - 0.5)
                    + 60.0 * (soft(x, y, 14, salt + 1) - 0.5)
                    + 34.0 * (soft(x, y, 3, salt + 2) - 0.5);
                f.pixels[y * WORLD_W + x] = v.clamp(0.0, 255.0) as u8;
            }
        }
        for i in 0..if commercial { 90 } else { 260 } {
            let r = hash(salt, i, 5);
            let (w, h) = if commercial {
                (30 + (r % 90) as usize, 12 + ((r >> 8) % 50) as usize)
            } else {
                (4 + (r % 14) as usize, 8 + ((r >> 8) % 24) as usize)
            };
            let x = hash(salt, i, 6) as usize % (WORLD_W - w);
            let y = hash(salt, i, 7) as usize % (WORLD_H - h);
            let tone = (hash(salt, i, 8) % 256) as u8;
            for row in y..y + h {
                f.pixels[row * WORLD_W + x..][..w].fill(tone);
            }
            if commercial && w > 60 {
                paint_face(&mut f, x + 4, y + 2, "SAVE BIG NOW", Face::Broadcast);
            }
        }
        f.pixels
    })
}

/// Smooth noise, 0–1, with `cell` pixels between its points.
fn soft(x: usize, y: usize, cell: usize, salt: u32) -> f32 {
    let at = |i: usize, j: usize| (hash(i as u32, j as u32, salt) % 1024) as f32 / 1023.0;
    let (i, j) = (x / cell, y / cell);
    let (u, v) = (
        (x % cell) as f32 / cell as f32,
        (y % cell) as f32 / cell as f32,
    );
    let top = at(i, j) * (1.0 - u) + at(i + 1, j) * u;
    let low = at(i, j + 1) * (1.0 - u) + at(i + 1, j + 1) * u;
    top * (1.0 - v) + low * v
}

/// The letters at twice the size of the painted face, with soft edges: how much of each pixel
/// they cover.
fn letters() -> &'static (usize, usize, Vec<f32>) {
    static LETTERS_MASK: OnceLock<(usize, usize, Vec<f32>)> = OnceLock::new();
    LETTERS_MASK.get_or_init(|| {
        let (w, h) = (LETTERS.len() * 6 + 2, 12);
        let mut small = GrayFrame::filled(w, h, 0);
        paint_face(&mut small, 1, 1, LETTERS, Face::Broadcast);
        let (bw, bh) = (w * 2, h * 2);
        let on = |x: isize, y: isize| {
            let inside = x >= 0 && y >= 0 && (x as usize) < bw && (y as usize) < bh;
            f32::from(u8::from(
                inside && small.get(x as usize / 2, y as usize / 2) > 0,
            ))
        };
        let mut mask = Vec::with_capacity(bw * bh);
        for y in 0..bh as isize {
            for x in 0..bw as isize {
                let beside = on(x - 1, y) + on(x + 1, y) + on(x, y - 1) + on(x, y + 1);
                mask.push(on(x, y) * 0.6 + beside * 0.1);
            }
        }
        (bw, bh, mask)
    })
}

fn blend_mark(f: &mut GrayFrame, opacity: f32) {
    let (w, h, mask) = letters();
    let (x0, y0) = MARK_AT;
    for y in 0..*h {
        for x in 0..*w {
            let a = mask[y * w + x] * opacity;
            let p = &mut f.pixels[(y0 + y) * W + x0 + x];
            *p = (f32::from(*p) * (1.0 - a) + MARK_TONE * a).round() as u8;
        }
    }
}

/// The scorebug in the bottom left corner: `CWT 9  LKS 6` over `1ST m:ss`.
fn scorebug(f: &mut GrayFrame, clock: u32, bug: Bug) {
    for y in 184..228 {
        for p in &mut f.pixels[y * W + 8..][..150] {
            *p = if bug == Bug::Glass { *p / 2 + 8 } else { 14 };
        }
    }
    paint_face(f, 18, 190, "CWT 9  LKS 6", Face::Broadcast);
    let line = format!("1ST {}:{:02}", clock / 60, clock % 60);
    paint_face(f, 18, 208, &line, Face::Broadcast);
    if bug == Bug::Patch {
        for y in 200..224 {
            f.pixels[y * W + 340..][..60].fill(30);
        }
        paint_face(f, 350, 207, "WAVES", Face::Broadcast);
    }
}
