//! System text recognition for a scorebug.
//!
//! The webview captures the top and bottom bands of a decoded frame. Windows reads
//! those bands with `Windows.Media.Ocr`. macOS reads them with Vision. Android reads them
//! with ML Kit's on-device Latin text model (bundled in the APK; the pictures stay on the phone,
//! see docs/SECURITY.md for what ML Kit itself reports to Google). The core then
//! requires both that read and a patch that held still. Other targets leave the read
//! empty, and the core's built-in reader is used.
//!
//! On Android a failed or slow read (3 s) skips the frame, as on Windows and macOS, and five
//! failures in a row rest the system read for 15 s. The core's reader never stands in for it:
//! that reader sees the 416-wide motion sample, where `6:46` came out as `:7`, and those times put
//! false clocks and false commercials on the phone while ML Kit was failing (ez-040).
//!
//! A Windows PC with no OCR language installed has no text engine. Its frames go to the core
//! reader too, and the engine is not looked for again for a minute (a language may be added
//! while the app runs).
//!
//! Under a minute the scorebug writes `:51`. Windows OCR often misses that clock on the
//! bottom band at its captured size, while the play clock beside it (`40`) is read. When the
//! first read has no clock, the band is read again at twice the size, nearest neighbour, and
//! only a clock word from that read is kept. A bare number is not a clock. Android does the same
//! for a band that has a number on it.

use endzone_core::breaks::picture::ScreenWord;
use endzone_core::engine::OcrSample;

pub(crate) enum Outcome {
    /// Constructed where the system text engine is available.
    #[cfg_attr(
        not(any(windows, target_os = "macos", target_os = "android")),
        allow(dead_code)
    )]
    Words(Vec<ScreenWord>),
    /// The engine was available and the sample could not be read. The frame is skipped.
    #[cfg_attr(
        not(any(windows, target_os = "macos", target_os = "android")),
        allow(dead_code)
    )]
    Failed,
    /// This build or PC has no system text engine (Windows: no OCR language installed). The
    /// core's built-in reader takes the frame.
    Unavailable,
}

/// Why the system engine did not read a band.
#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BandError {
    /// There is no engine to read with (Windows: no OCR language installed).
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    NoEngine,
    /// The engine was there and the read failed.
    Failed,
}

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
impl From<()> for BandError {
    fn from((): ()) -> Self {
        Self::Failed
    }
}

/// This build has a system text engine, so the webview's OCR bands are read. Elsewhere
/// `recognize` is always `Unavailable` and the bands are not captured (ez-006 PERF-3). Keep it
/// in step with the `cfg`s in `recognize`.
pub(crate) const SYSTEM_TEXT: bool = cfg!(any(windows, target_os = "macos", target_os = "android"));

pub(crate) fn recognize(sample: &OcrSample) -> Outcome {
    #[cfg(any(windows, target_os = "macos"))]
    {
        recognize_sample(sample)
    }
    #[cfg(target_os = "android")]
    {
        static BREAKER: std::sync::Mutex<Breaker> = std::sync::Mutex::new(Breaker::new());
        read_or_rest(&BREAKER, mono_ms, || recognize_sample(sample))
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
    {
        let _ = sample;
        Outcome::Unavailable
    }
}

/// Map a word box from a band image into fractions of the full picture.
// Windows and macOS place words. Other platforms keep this for the tests.
#[cfg_attr(
    not(any(windows, target_os = "macos", target_os = "android")),
    allow(dead_code)
)]
fn place_word(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    img_w: f32,
    band_h: f32,
    top_frac: f32,
    bottom_frac: f32,
    top_band: bool,
) -> Option<ScreenWord> {
    if img_w <= 1.0 || band_h <= 1.0 || (top_band && !(0.0..1.0).contains(&top_frac)) {
        return None;
    }
    if !top_band && !(0.0..1.0).contains(&bottom_frac) {
        return None;
    }
    let vals = [x, y, w, h];
    if vals.iter().any(|v| !v.is_finite() || *v < 0.0) {
        return None;
    }
    let x_n = (x / img_w).clamp(0.0, 1.0);
    let w_n = (w / img_w).clamp(0.0, 1.0 - x_n);
    let (y_n, h_n) = if top_band {
        let y_n = (y / band_h) * top_frac;
        let h_n = (h / band_h) * top_frac;
        (y_n, h_n)
    } else {
        let y0 = 1.0 - bottom_frac;
        let y_n = y0 + (y / band_h) * bottom_frac;
        let h_n = (h / band_h) * bottom_frac;
        (y_n, h_n)
    };
    if w_n <= 0.0 || h_n <= 0.0 || y_n >= 1.0 {
        return None;
    }
    Some(ScreenWord {
        text: String::new(),
        x: x_n,
        y: y_n.clamp(0.0, 1.0),
        w: w_n,
        h: h_n.min(1.0 - y_n.clamp(0.0, 1.0)),
    })
}

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
const MAX_W: usize = 1280;
#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
const MAX_H: usize = 800;

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
#[derive(Debug)]
struct RawWord {
    text: String,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[cfg(any(windows, target_os = "macos", target_os = "android"))]
fn recognize_sample(sample: &OcrSample) -> Outcome {
    recognize_with(sample, platform::read_band)
}

/// What a failed band read means for the frame. With no engine the core reads the frame
/// itself; a failed read skips it.
#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
fn outcome_of(err: BandError) -> Outcome {
    match err {
        BandError::NoEngine => Outcome::Unavailable,
        BandError::Failed => Outcome::Failed,
    }
}

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
fn recognize_with<E: Into<BandError>>(
    sample: &OcrSample,
    mut read_band: impl FnMut(&[u8], usize, usize) -> Result<Vec<RawWord>, E>,
) -> Outcome {
    let w = usize::from(sample.width);
    let h = usize::from(sample.height);
    let top = usize::from(sample.top);
    if w == 0 || h == 0 || w > MAX_W || h > MAX_H || top > h || sample.gray.len() > 1_400_000 {
        return Outcome::Failed;
    }
    let Some(bytes) = decode_b64(&sample.gray) else {
        return Outcome::Failed;
    };
    if bytes.len() != w * h {
        return Outcome::Failed;
    }
    let mut words = Vec::new();
    if top >= 8 {
        match read_band(&bytes[..top * w], w, top) {
            Ok(found) => map_into(
                &mut words,
                &found,
                w,
                top,
                sample.top_frac,
                sample.bottom_frac,
                true,
            ),
            Err(e) => return outcome_of(e.into()),
        }
    }
    let bot = h - top;
    if bot >= 8 {
        match read_band(&bytes[top * w..], w, bot) {
            Ok(found) => map_into(
                &mut words,
                &found,
                w,
                bot,
                sample.top_frac,
                sample.bottom_frac,
                false,
            ),
            Err(e) => return outcome_of(e.into()),
        }
    }
    Outcome::Words(words)
}

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
fn map_into(
    out: &mut Vec<ScreenWord>,
    found: &[RawWord],
    img_w: usize,
    band_h: usize,
    top_frac: f32,
    bottom_frac: f32,
    top_band: bool,
) {
    for word in found {
        let Some(mut placed) = place_word(
            word.x,
            word.y,
            word.w,
            word.h,
            img_w as f32,
            band_h as f32,
            top_frac,
            bottom_frac,
            top_band,
        ) else {
            continue;
        };
        placed.text = word.text.clone();
        if placed.text.chars().count() > 32 {
            placed.text = placed.text.chars().take(32).collect();
        }
        out.push(placed);
        if out.len() == 48 {
            break;
        }
    }
}

/// A short band is scaled up so the system engine can see the glyphs.
#[cfg(any(windows, target_os = "macos", target_os = "android"))]
fn scale_up(gray: &[u8], w: usize, h: usize) -> (Vec<u8>, usize, usize, f32) {
    if h >= 64 || w > MAX_W / 2 {
        return (gray.to_vec(), w, h, 1.0);
    }
    let nw = w * 2;
    let nh = h * 2;
    if nw > MAX_W || nh > MAX_H {
        return (gray.to_vec(), w, h, 1.0);
    }
    let mut out = vec![0u8; nw * nh];
    for y in 0..nh {
        for x in 0..nw {
            out[y * nw + x] = gray[(y / 2) * w + (x / 2)];
        }
    }
    (out, nw, nh, 2.0)
}

/// Second read (Windows and Android) of a band that came back with no clock. Nearest neighbour,
/// so the doubled strokes stay the same pixels the first read saw.
/// ADR-007: the game clock decides. See docs/adr/ADR-007-break-detector.md
#[cfg(any(windows, target_os = "android", test))]
const OCR_RETRY_SCALE: f32 = 2.0;

#[cfg(any(windows, target_os = "android", test))]
fn nearest_twice(gray: &[u8], w: usize, h: usize) -> Option<(Vec<u8>, usize, usize)> {
    if w == 0 || h == 0 || gray.len() != w.saturating_mul(h) {
        return None;
    }
    let factor = OCR_RETRY_SCALE as usize;
    if factor < 2 || factor as f32 != OCR_RETRY_SCALE {
        return None;
    }
    let nw = w.checked_mul(factor)?;
    let nh = h.checked_mul(factor)?;
    let mut out = vec![0u8; nw.checked_mul(nh)?];
    for y in 0..nh {
        for x in 0..nw {
            out[y * nw + x] = gray[(y / factor) * w + (x / factor)];
        }
    }
    Some((out, nw, nh))
}

/// Android's second read, as on Windows, for a band that has a number and no clock. A band with
/// no number has no scorebug on it, and the phone does not spend a read there.
#[cfg(any(target_os = "android", test))]
fn add_missed_clock<E>(
    words: &mut Vec<RawWord>,
    gray: &[u8],
    w: usize,
    h: usize,
    read: impl FnOnce(&[u8], usize, usize) -> Result<Vec<RawWord>, E>,
) {
    let has_number = |t: &str| t.chars().any(|c| c.is_ascii_digit());
    if !words.iter().any(|word| has_number(&word.text))
        || words.iter().any(|word| looks_like_clock(&word.text))
    {
        return;
    }
    let Some((big, bw, bh)) = nearest_twice(gray, w, h) else {
        return;
    };
    // The first read stands when this one fails.
    let Ok(again) = read(&big, bw, bh) else {
        return;
    };
    words.extend(
        again
            .into_iter()
            .filter(|word| looks_like_clock(&word.text))
            .map(|word| RawWord {
                text: word.text,
                x: word.x / OCR_RETRY_SCALE,
                y: word.y / OCR_RETRY_SCALE,
                w: word.w / OCR_RETRY_SCALE,
                h: word.h / OCR_RETRY_SCALE,
            }),
    );
}

/// A clock word: `:51`, `.51`, `0:51`, `12:34`, `8.52`. Bare seconds are a play clock or a
/// score until a colon is there, so `40` does not count. A colon with one digit after it is a
/// clock that was only partly read.
#[cfg(any(windows, target_os = "android", test))]
fn looks_like_clock(text: &str) -> bool {
    let t = text.trim();
    if let Some(rest) = t.strip_prefix(':').or_else(|| t.strip_prefix('.')) {
        return rest.len() >= 2 && short_clock_secs(rest);
    }
    if t.split_once(':').is_some_and(|(_, rest)| rest.len() < 2) {
        return false;
    }
    let Some((mins, rest)) = t.split_once(':').or_else(|| t.split_once('.')) else {
        return false;
    };
    if mins.is_empty() || mins.len() > 3 || !mins.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    short_clock_secs(rest)
}

#[cfg(any(windows, target_os = "android", test))]
fn short_clock_secs(rest: &str) -> bool {
    let secs = match rest.split_once('.') {
        Some((secs, frac)) if frac.len() == 1 && frac.chars().all(|c| c.is_ascii_digit()) => secs,
        _ => rest,
    };
    (1..=2).contains(&secs.len()) && secs.chars().all(|c| c.is_ascii_digit())
}

/// Sextet value of each base64 byte; 0xFF for `=` and anything else outside the alphabet.
#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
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

#[cfg(any(windows, target_os = "macos", target_os = "android", test))]
fn decode_b64(s: &str) -> Option<Vec<u8>> {
    let val = |c: u8| {
        let v = B64_VAL[usize::from(c)];
        (v != 0xFF).then_some(v)
    };
    let bytes = s.as_bytes();
    if bytes.is_empty() || !bytes.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    let (chunks, _) = bytes.as_chunks::<4>();
    for chunk in chunks {
        let [a, b, c, d] = *chunk;
        // Four alphabet characters, from the table (ez-006 PERF-6). A chunk with `=` or any
        // other byte takes the per-character rules below, so what is accepted is unchanged.
        let v = [
            B64_VAL[usize::from(a)],
            B64_VAL[usize::from(b)],
            B64_VAL[usize::from(c)],
            B64_VAL[usize::from(d)],
        ];
        if (v[0] | v[1] | v[2] | v[3]) & 0xC0 == 0 {
            out.extend_from_slice(&[
                (v[0] << 2) | (v[1] >> 4),
                (v[1] << 4) | (v[2] >> 2),
                (v[2] << 6) | v[3],
            ]);
            continue;
        }
        let (Some(a), Some(b)) = (val(a), val(b)) else {
            return None;
        };
        out.push((a << 2) | (b >> 4));
        if c != b'=' {
            let c = val(c)?;
            out.push((b << 4) | (c >> 2));
            if d != b'=' {
                let d = val(d)?;
                out.push((c << 6) | d);
            }
        }
    }
    Some(out)
}

/// Standard base64 with padding (the Android plugin decodes it with `Base64.NO_WRAP`).
#[cfg(any(target_os = "android", test))]
fn encode_b64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(char::from(T[(n >> 18) as usize & 63]));
        out.push(char::from(T[(n >> 12) as usize & 63]));
        out.push(if chunk.len() > 1 {
            char::from(T[(n >> 6) as usize & 63])
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            char::from(T[n as usize & 63])
        } else {
            '='
        });
    }
    out
}

/// Words from the Android plugin's answer (`{"words":[{"text","x","y","w","h"}]}`, band pixels).
/// Anything malformed is dropped; at most 48 words.
#[cfg(any(target_os = "android", test))]
fn parse_words(v: &serde_json::Value) -> Vec<RawWord> {
    let Some(list) = v.get("words").and_then(|w| w.as_array()) else {
        return Vec::new();
    };
    let num = |o: &serde_json::Value, k: &str| {
        o.get(k)
            .and_then(|n| n.as_f64())
            .filter(|n| n.is_finite() && *n >= 0.0)
            .map(|n| n as f32)
    };
    list.iter()
        .filter_map(|o| {
            let text = o.get("text")?.as_str()?.trim();
            if text.is_empty() {
                return None;
            }
            Some(RawWord {
                text: text.to_string(),
                x: num(o, "x")?,
                y: num(o, "y")?,
                w: num(o, "w")?,
                h: num(o, "h")?,
            })
        })
        .take(48)
        .collect()
}

/// Turns the system read off for a while after repeated failures (Android: a slow or broken
/// text engine must not cost a thread and 3 s on every frame).
#[cfg(any(target_os = "android", test))]
struct Breaker {
    fails: u32,
    open_until: u64,
}

#[cfg(any(target_os = "android", test))]
impl Breaker {
    const FAILS: u32 = 5;
    /// Short: no frame is looked at while the reader rests.
    const OFF_MS: u64 = 15_000;

    const fn new() -> Self {
        Self {
            fails: 0,
            open_until: 0,
        }
    }

    fn allow(&self, now_ms: u64) -> bool {
        now_ms >= self.open_until
    }

    fn record(&mut self, ok: bool, now_ms: u64) {
        if ok {
            self.fails = 0;
            return;
        }
        self.fails += 1;
        if self.fails >= Self::FAILS {
            self.fails = 0;
            self.open_until = now_ms.saturating_add(Self::OFF_MS);
        }
    }
}

/// One read behind the breaker. A failed read and a resting reader both skip the frame.
#[cfg(any(target_os = "android", test))]
fn read_or_rest(
    breaker: &std::sync::Mutex<Breaker>,
    now_ms: impl Fn() -> u64,
    read: impl FnOnce() -> Outcome,
) -> Outcome {
    let lock = || breaker.lock().unwrap_or_else(|e| e.into_inner());
    if !lock().allow(now_ms()) {
        return Outcome::Failed;
    }
    let out = read();
    lock().record(!matches!(out, Outcome::Failed), now_ms());
    out
}

/// When to look for a missing system text engine again (Windows: no OCR language installed).
/// Shared by every reading thread, so a PC with no engine does not try on every band.
#[cfg(any(windows, test))]
struct EngineRest {
    retry_at: std::sync::atomic::AtomicU64,
}

#[cfg(any(windows, test))]
impl EngineRest {
    const OFF_MS: u64 = 60_000;

    const fn new() -> Self {
        Self {
            retry_at: std::sync::atomic::AtomicU64::new(0),
        }
    }

    /// Whether to try creating the engine now.
    fn allow(&self, now_ms: u64) -> bool {
        now_ms >= self.retry_at.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Creating the engine failed at `now_ms`.
    fn missing(&self, now_ms: u64) {
        self.retry_at.store(
            now_ms.saturating_add(Self::OFF_MS),
            std::sync::atomic::Ordering::Relaxed,
        );
    }
}

/// Monotonic milliseconds for the breaker (shell side; the core keeps its injected clock).
#[cfg(any(target_os = "android", windows))]
fn mono_ms() -> u64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

#[cfg(target_os = "android")]
mod platform {
    use super::RawWord;
    use std::time::Duration;

    /// Longest wait for ML Kit on one band.
    const TIMEOUT: Duration = Duration::from_secs(3);

    pub(super) fn read_band(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, ()> {
        let (pixels, sw, sh, scale) = super::scale_up(gray, w, h);
        let mut found = recognize_pixels(&pixels, sw, sh)?;
        if scale == 1.0 {
            super::add_missed_clock(&mut found, gray, w, h, recognize_pixels);
        } else {
            for word in &mut found {
                word.x /= scale;
                word.y /= scale;
                word.w /= scale;
                word.h /= scale;
            }
        }
        Ok(found)
    }

    fn recognize_pixels(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, ()> {
        let args = serde_json::json!({
            "width": w,
            "height": h,
            "gray": super::encode_b64(gray),
        });
        let answer = crate::mobile::android::recognize(args, TIMEOUT)?;
        Ok(super::parse_words(&answer))
    }
}

#[cfg(windows)]
mod platform {
    use super::{BandError, RawWord};
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Security::Cryptography::CryptographicBuffer;

    pub(super) static ENGINE_CREATES: AtomicUsize = AtomicUsize::new(0);

    /// Set when no engine could be made (no OCR language installed), for every thread.
    static NO_ENGINE: super::EngineRest = super::EngineRest::new();

    thread_local! {
        static ENGINE: RefCell<Option<OcrEngine>> = const { RefCell::new(None) };
    }

    fn with_engine<T>(
        f: impl FnOnce(&OcrEngine) -> windows::core::Result<T>,
    ) -> Result<T, BandError> {
        ENGINE.with(|slot| {
            let mut slot = slot.borrow_mut();
            if slot.is_none() {
                let now = super::mono_ms();
                if !NO_ENGINE.allow(now) {
                    return Err(BandError::NoEngine);
                }
                match OcrEngine::TryCreateFromUserProfileLanguages() {
                    Ok(engine) => {
                        *slot = Some(engine);
                        ENGINE_CREATES.fetch_add(1, Ordering::SeqCst);
                    }
                    Err(_) => {
                        NO_ENGINE.missing(now);
                        return Err(BandError::NoEngine);
                    }
                }
            }
            f(slot.as_ref().expect("engine")).map_err(|_| BandError::Failed)
        })
    }

    pub(super) fn read_band(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, BandError> {
        with_engine(|engine| read_band_win(engine, gray, w, h))
    }

    fn read_band_win(
        engine: &OcrEngine,
        gray: &[u8],
        w: usize,
        h: usize,
    ) -> windows::core::Result<Vec<RawWord>> {
        let (pixels, sw, sh, scale) = super::scale_up(gray, w, h);
        let mut words = recognize_pixels(engine, &pixels, sw, sh, scale)?;
        // The captured bottom band often drops `:51` and still reads the play clock.
        // A second read at twice the size finds that clock. Bare numbers stay out.
        // ADR-007: the game clock decides. See docs/adr/ADR-007-break-detector.md
        if scale == 1.0 && !words.iter().any(|word| super::looks_like_clock(&word.text)) {
            if let Some((big, bw, bh)) = super::nearest_twice(gray, w, h) {
                if let Ok(again) = recognize_pixels(engine, &big, bw, bh, super::OCR_RETRY_SCALE) {
                    for word in again {
                        if super::looks_like_clock(&word.text)
                            && !words.iter().any(|seen| seen.text == word.text)
                        {
                            words.push(word);
                        }
                    }
                }
            }
        }
        Ok(words)
    }

    fn recognize_pixels(
        engine: &OcrEngine,
        gray: &[u8],
        w: usize,
        h: usize,
        scale: f32,
    ) -> windows::core::Result<Vec<RawWord>> {
        let bgra = gray_bgra(gray);
        let buffer = CryptographicBuffer::CreateFromByteArray(&bgra)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &buffer,
            BitmapPixelFormat::Bgra8,
            w as i32,
            h as i32,
        )?;
        let result = engine.RecognizeAsync(&bitmap)?.get()?;
        let mut words = Vec::new();
        for line in result.Lines()? {
            for word in line.Words()? {
                let text = word.Text()?.to_string();
                if text.trim().is_empty() {
                    continue;
                }
                let r = word.BoundingRect()?;
                words.push(RawWord {
                    text,
                    x: r.X / scale,
                    y: r.Y / scale,
                    w: r.Width / scale,
                    h: r.Height / scale,
                });
            }
        }
        Ok(words)
    }

    fn gray_bgra(gray: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(gray.len() * 4);
        for p in gray {
            out.extend_from_slice(&[*p, *p, *p, 255]);
        }
        out
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::RawWord;

    /// Keep this layout in step with `EzOcrWord` in `ocr_vision.m`.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct EzOcrWord {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: [u8; 96],
    }

    unsafe extern "C" {
        fn ez_ocr_gray(
            gray: *const u8,
            width: i32,
            height: i32,
            out: *mut EzOcrWord,
            cap: i32,
        ) -> i32;
        #[cfg(test)]
        fn ez_ocr_draw_clock(out: *mut u8, width: i32, height: i32) -> i32;
    }

    pub(super) fn read_band(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, ()> {
        let (pixels, sw, sh, scale) = super::scale_up(gray, w, h);
        let mut found = recognize_pixels(&pixels, sw, sh)?;
        if scale != 1.0 {
            for word in &mut found {
                word.x /= scale;
                word.y /= scale;
                word.w /= scale;
                word.h /= scale;
            }
        }
        found.sort_by(|a, b| a.y.total_cmp(&b.y).then_with(|| a.x.total_cmp(&b.x)));
        Ok(found)
    }

    fn recognize_pixels(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, ()> {
        let (Ok(width), Ok(height)) = (i32::try_from(w), i32::try_from(h)) else {
            return Err(());
        };
        if gray.len() != w.saturating_mul(h) {
            return Err(());
        }
        const CAP: usize = 48;
        let mut buf = [EzOcrWord {
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            text: [0; 96],
        }; CAP];
        let Ok(cap) = i32::try_from(CAP) else {
            return Err(());
        };
        // Vision writes at most `CAP` words into `buf`. A negative return means the read failed.
        let n = unsafe { ez_ocr_gray(gray.as_ptr(), width, height, buf.as_mut_ptr(), cap) };
        let Ok(n) = usize::try_from(n) else {
            return Err(());
        };
        if n > CAP {
            return Err(());
        }
        let mut words = Vec::with_capacity(n);
        for word in buf.into_iter().take(n) {
            let text = text_of(&word.text);
            if text.is_empty() {
                continue;
            }
            words.push(RawWord {
                text,
                x: word.x,
                y: word.y,
                w: word.w,
                h: word.h,
            });
        }
        Ok(words)
    }

    fn text_of(bytes: &[u8]) -> String {
        let n = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
        String::from_utf8_lossy(&bytes[..n]).trim().to_string()
    }

    #[cfg(test)]
    pub(super) fn draw_clock(out: &mut [u8], w: usize, h: usize) -> i32 {
        assert_eq!(out.len(), w * h);
        let (Ok(width), Ok(height)) = (i32::try_from(w), i32::try_from(h)) else {
            return -1;
        };
        unsafe { ez_ocr_draw_clock(out.as_mut_ptr(), width, height) }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        add_missed_clock, decode_b64, encode_b64, looks_like_clock, nearest_twice, parse_words,
        place_word, read_or_rest, recognize_with, BandError, Breaker, EngineRest, Outcome, RawWord,
        OCR_RETRY_SCALE,
    };

    #[test]
    fn a_clock_word_needs_a_colon_and_a_bare_play_clock_does_not_count() {
        assert!(looks_like_clock(":51"));
        assert!(looks_like_clock(".51"));
        assert!(looks_like_clock("0:51"));
        assert!(looks_like_clock("12:34"));
        assert!(looks_like_clock("8.52"));
        assert!(looks_like_clock("4:06.1"));
        assert!(!looks_like_clock("40"));
        assert!(!looks_like_clock("51"));
        assert!(!looks_like_clock("2ND"));
        assert!(!looks_like_clock("11-2"));
        // A partly read clock is not one either, so the second read still looks for it.
        assert!(!looks_like_clock(":7"));
        assert!(!looks_like_clock("6:4"));
        assert!(looks_like_clock(":7.3"));
        assert!(looks_like_clock("7.3"));
    }

    /// The real-phone report (ez-040): with ML Kit failing on every frame, the 416-wide sample
    /// went to the core's reader, which put `0:07` on a picture showing `6:46`.
    #[test]
    fn a_phone_read_that_fails_skips_the_frame_as_on_a_pc() {
        let breaker = std::sync::Mutex::new(Breaker::new());
        let mut reads = 0;
        for _ in 0..8 {
            let out = read_or_rest(
                &breaker,
                || 1_000,
                || {
                    reads += 1;
                    Outcome::Failed
                },
            );
            assert!(matches!(out, Outcome::Failed), "never the core's reader");
        }
        assert_eq!(reads, 5, "then it rests, and still skips");
        let out = read_or_rest(&breaker, || 16_000, || Outcome::Words(Vec::new()));
        assert!(matches!(out, Outcome::Words(_)));
    }

    fn raw(text: &str, x: f32) -> RawWord {
        RawWord {
            text: text.into(),
            x,
            y: 4.0,
            w: 20.0,
            h: 8.0,
        }
    }

    #[test]
    fn the_phone_reads_a_band_twice_when_the_clock_is_missing() {
        let band = [0u8; 64 * 16];
        let big = |gray: &[u8], w: usize, h: usize| {
            assert_eq!((gray.len(), w, h), (128 * 32, 128, 32));
            Ok::<_, ()>(vec![raw("6:46", 80.0), raw("24", 100.0)])
        };
        let mut words = vec![raw("MIA", 0.0), raw("7", 20.0)];
        add_missed_clock(&mut words, &band, 64, 16, big);
        let texts: Vec<_> = words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(
            texts,
            ["MIA", "7", "6:46"],
            "only the clock is taken from it"
        );
        let clock = &words[2];
        assert_eq!(
            (clock.x, clock.y, clock.w, clock.h),
            (40.0, 2.0, 10.0, 4.0),
            "in the band's own pixels"
        );
        // A clock that was read, a band with no number and a failed second read stay as they are.
        let never =
            |_: &[u8], _: usize, _: usize| -> Result<Vec<RawWord>, ()> { panic!("no second read") };
        let mut words = vec![raw("7", 0.0), raw("6:46", 20.0)];
        add_missed_clock(&mut words, &band, 64, 16, never);
        let mut words = vec![raw("ESPN", 0.0)];
        add_missed_clock(&mut words, &band, 64, 16, never);
        let mut words = vec![raw("7", 0.0)];
        add_missed_clock(&mut words, &band, 64, 16, |_, _, _| {
            Err::<Vec<RawWord>, ()>(())
        });
        assert_eq!(words.len(), 1);
    }

    #[test]
    fn nearest_twice_repeats_each_pixel() {
        let gray = [1u8, 2, 3, 4];
        assert_eq!(OCR_RETRY_SCALE, 2.0);
        let (out, w, h) = nearest_twice(&gray, 2, 2).expect("scaled");
        assert_eq!((w, h), (4, 4));
        assert_eq!(out, vec![1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4]);
    }

    #[test]
    fn base64_round_trips_for_the_android_plugin() {
        for n in 0..10usize {
            let bytes: Vec<u8> = (0..n as u8).map(|i| i.wrapping_mul(37)).collect();
            let text = encode_b64(&bytes);
            assert_eq!(text.len() % 4, 0);
            if n > 0 {
                assert_eq!(decode_b64(&text).unwrap(), bytes);
            }
        }
        assert_eq!(encode_b64(b"Man"), "TWFu");
        assert_eq!(encode_b64(b"Ma"), "TWE=");
        assert_eq!(encode_b64(b"M"), "TQ==");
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
        if bytes.is_empty() || !bytes.len().is_multiple_of(4) {
            return None;
        }
        let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
        for chunk in bytes.chunks(4) {
            let (a, b, c, d) = (chunk[0], chunk[1], chunk[2], chunk[3]);
            let (Some(a), Some(b)) = (val(a), val(b)) else {
                return None;
            };
            out.push((a << 2) | (b >> 4));
            if c != b'=' {
                let c = val(c)?;
                out.push((b << 4) | (c >> 2));
                if d != b'=' {
                    let d = val(d)?;
                    out.push((c << 6) | d);
                }
            }
        }
        Some(out)
    }

    #[test]
    fn the_table_decoder_accepts_and_decodes_exactly_what_the_old_one_did() {
        let mut s = 0x2545_f491_u32;
        let mut next = move || {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            s
        };
        for n in (0..70).chain([1280 * 468]) {
            let bytes: Vec<u8> = (0..n).map(|_| next() as u8).collect();
            let text = encode_b64(&bytes);
            assert_eq!(decode_b64(&text), decode_b64_before(&text), "len {n}");
        }
        let pool = b"AZaz09+/====-_ .\n";
        for round in 0..20_000 {
            let len = (next() % 17) as usize;
            let mut text: Vec<u8> = (0..len)
                .map(|_| pool[next() as usize % pool.len()])
                .collect();
            if round % 3 == 0 {
                let mut ok =
                    encode_b64(&[next() as u8, next() as u8, next() as u8, 7, 9, 200]).into_bytes();
                let at = next() as usize % ok.len();
                ok[at] = pool[next() as usize % pool.len()];
                text = ok;
            }
            let text = String::from_utf8(text).unwrap();
            assert_eq!(decode_b64(&text), decode_b64_before(&text), "{text:?}");
        }
        for text in [
            "", "AB==", "AB=C", "A===", "====", "ABC=DEFG", "AB==AB==", "QUJD",
        ] {
            assert_eq!(decode_b64(text), decode_b64_before(text), "{text:?}");
        }
    }

    #[test]
    fn plugin_words_are_checked_and_capped() {
        let v = serde_json::json!({ "words": [
            { "text": " 8:52 ", "x": 10, "y": 4, "w": 40, "h": 12 },
            { "text": "", "x": 1, "y": 1, "w": 1, "h": 1 },
            { "text": "TEX", "x": -1, "y": 1, "w": 1, "h": 1 },
            { "text": "LSU", "x": 1, "y": 1, "w": "wide", "h": 1 },
            { "x": 1, "y": 1, "w": 1, "h": 1 }
        ]});
        let words = parse_words(&v);
        assert_eq!(words.len(), 1);
        let w = &words[0];
        assert_eq!(w.text, "8:52");
        assert_eq!((w.x, w.y, w.w, w.h), (10.0, 4.0, 40.0, 12.0));
        assert!(parse_words(&serde_json::json!({ "nope": [] })).is_empty());
        let many: Vec<_> = (0..80)
            .map(|i| serde_json::json!({ "text": "A", "x": i, "y": 0, "w": 1, "h": 1 }))
            .collect();
        assert_eq!(parse_words(&serde_json::json!({ "words": many })).len(), 48);
    }

    #[test]
    fn five_failures_rest_the_system_read_for_a_while() {
        let mut b = Breaker::new();
        assert!(b.allow(0));
        for _ in 0..4 {
            b.record(false, 1_000);
        }
        assert!(b.allow(1_000));
        b.record(true, 1_500);
        for _ in 0..5 {
            b.record(false, 2_000);
        }
        assert!(!b.allow(2_000));
        assert!(!b.allow(16_999));
        assert!(b.allow(17_000));
    }

    fn two_band_sample() -> endzone_core::engine::OcrSample {
        endzone_core::engine::OcrSample {
            width: 16,
            height: 20,
            top: 10,
            top_frac: 0.35,
            bottom_frac: 0.30,
            gray: encode_b64(&[0u8; 16 * 20]),
        }
    }

    /// ez-006 PERF-15: a Windows PC with no OCR language used to skip every sampled frame.
    #[test]
    fn with_no_text_engine_the_core_reads_the_frame_and_a_failed_read_skips_it() {
        let sample = two_band_sample();
        let mut calls = 0;
        let out = recognize_with(&sample, |_: &[u8], _, _| {
            calls += 1;
            Err::<Vec<RawWord>, _>(BandError::NoEngine)
        });
        assert!(matches!(out, Outcome::Unavailable));
        assert_eq!(
            calls, 1,
            "no engine for the top band means none for the bottom"
        );

        let mut bands = 0;
        let out = recognize_with(&sample, |_: &[u8], _, _| {
            bands += 1;
            if bands == 1 {
                Ok(Vec::new())
            } else {
                Err(BandError::Failed)
            }
        });
        assert!(matches!(out, Outcome::Failed), "the bottom band failed");
        assert_eq!(bands, 2);
        // Android and macOS readers report a failed read as `()`.
        let out = recognize_with(&sample, |_: &[u8], _, _| Err::<Vec<RawWord>, ()>(()));
        assert!(matches!(out, Outcome::Failed));

        let out = recognize_with(&sample, |_: &[u8], w, h| {
            Ok::<_, BandError>(vec![RawWord {
                text: "8:52".into(),
                x: 0.0,
                y: 0.0,
                w: w as f32 / 4.0,
                h: h as f32 / 2.0,
            }])
        });
        let Outcome::Words(words) = out else {
            panic!("a read band gives words");
        };
        assert_eq!(words.len(), 2);
        assert!(words.iter().all(|w| w.text == "8:52"));
        assert!(words[0].y < 0.35 && words[1].y > 0.65);
    }

    /// ez-006 PERF-3: the webview captures the bands only when `SYSTEM_TEXT` says a system
    /// engine reads them. A build that never reads them must say so, and the desktop and
    /// phone builds that do must not.
    #[test]
    fn the_band_flag_matches_what_this_build_reads() {
        let out = super::recognize(&two_band_sample());
        if !super::SYSTEM_TEXT {
            assert!(matches!(out, Outcome::Unavailable));
        }
        let reads_bands = cfg!(any(windows, target_os = "macos", target_os = "android"));
        assert_eq!(super::SYSTEM_TEXT, reads_bands);
    }

    #[test]
    fn a_pc_with_no_text_engine_looks_for_one_again_after_a_minute() {
        let rest = EngineRest::new();
        assert!(rest.allow(0));
        rest.missing(1_000);
        assert!(!rest.allow(1_000));
        assert!(!rest.allow(60_999));
        assert!(rest.allow(61_000));
    }

    #[test]
    fn a_word_in_the_top_band_stays_in_the_top_of_the_picture() {
        let word = place_word(10.0, 20.0, 30.0, 10.0, 100.0, 40.0, 0.35, 0.30, true).unwrap();
        assert!((word.x - 0.10).abs() < 0.001);
        assert!((word.y - 0.175).abs() < 0.001, "y {}", word.y);
        assert!((word.h - 0.0875).abs() < 0.001, "h {}", word.h);
    }

    #[test]
    fn a_word_in_the_bottom_band_stays_in_the_bottom_of_the_picture() {
        let word = place_word(0.0, 0.0, 20.0, 10.0, 100.0, 30.0, 0.35, 0.30, false).unwrap();
        assert!((word.y - 0.70).abs() < 0.001, "y {}", word.y);
        assert!((word.h - 0.10).abs() < 0.001, "h {}", word.h);
    }

    /// Windows keeps one text engine per thread and counts creates process-wide.
    /// These tests have to take turns or one thread's create looks like the other's.
    #[cfg(windows)]
    fn ocr_engine_tests() -> std::sync::MutexGuard<'static, ()> {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn the_system_engine_reads_a_clock_line() {
        #[cfg(windows)]
        let _guard = ocr_engine_tests();
        let (gray, w, h) = clock_line();
        let words = super::platform::read_band(&gray, w, h).expect("system text engine");
        let text = words
            .iter()
            .map(|word| word.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let upper = text.to_ascii_uppercase();
        assert!(
            upper.contains("8:52") || upper.contains("8.52") || upper.contains("852"),
            "system engine read {text:?}"
        );
        #[cfg(target_os = "macos")]
        assert!(
            words.iter().any(|word| word.y < h as f32 / 2.0),
            "the clock should be placed in the top half: {text:?}"
        );
    }

    #[cfg(windows)]
    fn clock_line() -> (Vec<u8>, usize, usize) {
        draw_clock_line()
    }

    #[cfg(target_os = "macos")]
    fn clock_line() -> (Vec<u8>, usize, usize) {
        let width = 640usize;
        let height = 120usize;
        let mut gray = vec![255u8; width * height];
        let rc = super::platform::draw_clock(&mut gray, width, height);
        assert_eq!(rc, 0, "could not draw the clock line");
        let dark = |rows: &[u8]| rows.iter().filter(|p| **p < 200).count();
        let mid = gray.len() / 2;
        assert!(
            dark(&gray[..mid]) > dark(&gray[mid..]),
            "the drawn line should sit in the top half"
        );
        (gray, width, height)
    }

    #[cfg(windows)]
    fn draw_clock_line() -> (Vec<u8>, usize, usize) {
        use std::ffi::c_void;
        use windows::core::w;
        use windows::Win32::Foundation::COLORREF;
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject,
            SelectObject, SetBkMode, SetTextColor, TextOutW, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
            CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DIB_RGB_COLORS,
            OUT_DEFAULT_PRECIS, RGBQUAD, TRANSPARENT,
        };

        let width = 640i32;
        let height = 120i32;
        unsafe {
            let dc = CreateCompatibleDC(None);
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                bmiColors: [RGBQUAD::default()],
            };
            let mut bits: *mut c_void = std::ptr::null_mut();
            let bitmap =
                CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).expect("dib");
            let _old = SelectObject(dc, bitmap.into());
            let n = (width * height) as usize;
            let pixels = std::slice::from_raw_parts_mut(bits as *mut u8, n * 4);
            for px in pixels.chunks_exact_mut(4) {
                px.copy_from_slice(&[255, 255, 255, 255]);
            }
            let font = CreateFontW(
                64,
                0,
                0,
                0,
                700,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                0,
                w!("Arial"),
            );
            let _old_font = SelectObject(dc, font.into());
            let _ = SetTextColor(dc, COLORREF(0));
            let _ = SetBkMode(dc, TRANSPARENT);
            let label: Vec<u16> = "1ST 8:52".encode_utf16().collect();
            let _ = TextOutW(dc, 24, 28, &label);
            let mut gray = vec![0u8; n];
            for (i, px) in pixels.chunks_exact(4).enumerate() {
                gray[i] = px[0];
            }
            let _ = DeleteObject(font.into());
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(dc);
            (gray, width as usize, height as usize)
        }
    }

    #[cfg(windows)]
    #[test]
    fn two_reads_share_one_engine() {
        use std::sync::atomic::Ordering;
        let _guard = ocr_engine_tests();
        let before = super::platform::ENGINE_CREATES.load(Ordering::SeqCst);
        let _ = super::platform::read_band(&[0; 16], 4, 4);
        let _ = super::platform::read_band(&[0; 16], 4, 4);
        let created = super::platform::ENGINE_CREATES.load(Ordering::SeqCst) - before;
        assert!(
            created <= 1,
            "each band built its own text engine ({created})"
        );
    }
}
