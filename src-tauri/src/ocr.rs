//! System text recognition for a scorebug.
//!
//! The webview captures the top and bottom bands of a decoded frame. Windows reads
//! those bands with `Windows.Media.Ocr`. macOS reads them with Vision. The core then
//! requires both that read and a patch that held still. Other targets leave the read
//! empty, and the core's built-in reader is used.

use endzone_core::breaks::picture::ScreenWord;
use endzone_core::engine::OcrSample;

pub(crate) enum Outcome {
    /// Constructed where the system text engine is available.
    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    Words(Vec<ScreenWord>),
    /// The engine was available and the sample could not be read. The frame is skipped.
    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    Failed,
    /// This build has no system text engine.
    #[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
    Unavailable,
}

pub(crate) fn recognize(sample: &OcrSample) -> Outcome {
    #[cfg(any(windows, target_os = "macos"))]
    {
        recognize_sample(sample)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = sample;
        Outcome::Unavailable
    }
}

/// Map a word box from a band image into fractions of the full picture.
// Windows and macOS place words. Other platforms keep this for the tests.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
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

#[cfg(any(windows, target_os = "macos"))]
const MAX_W: usize = 1280;
#[cfg(any(windows, target_os = "macos"))]
const MAX_H: usize = 800;

#[cfg(any(windows, target_os = "macos"))]
struct RawWord {
    text: String,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[cfg(any(windows, target_os = "macos"))]
fn recognize_sample(sample: &OcrSample) -> Outcome {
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
        match platform::read_band(&bytes[..top * w], w, top) {
            Ok(found) => map_into(
                &mut words,
                &found,
                w,
                top,
                sample.top_frac,
                sample.bottom_frac,
                true,
            ),
            Err(()) => return Outcome::Failed,
        }
    }
    let bot = h - top;
    if bot >= 8 {
        match platform::read_band(&bytes[top * w..], w, bot) {
            Ok(found) => map_into(
                &mut words,
                &found,
                w,
                bot,
                sample.top_frac,
                sample.bottom_frac,
                false,
            ),
            Err(()) => return Outcome::Failed,
        }
    }
    Outcome::Words(words)
}

#[cfg(any(windows, target_os = "macos"))]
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
#[cfg(any(windows, target_os = "macos"))]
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

#[cfg(any(windows, target_os = "macos"))]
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

#[cfg(windows)]
mod platform {
    use super::RawWord;
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Security::Cryptography::CryptographicBuffer;

    pub(super) static ENGINE_CREATES: AtomicUsize = AtomicUsize::new(0);

    thread_local! {
        static ENGINE: RefCell<Option<OcrEngine>> = const { RefCell::new(None) };
    }

    fn with_engine<T>(
        f: impl FnOnce(&OcrEngine) -> windows::core::Result<T>,
    ) -> windows::core::Result<T> {
        ENGINE.with(|slot| {
            let mut slot = slot.borrow_mut();
            if slot.is_none() {
                *slot = Some(OcrEngine::TryCreateFromUserProfileLanguages()?);
                ENGINE_CREATES.fetch_add(1, Ordering::SeqCst);
            }
            f(slot.as_ref().expect("engine"))
        })
    }

    pub(super) fn read_band(gray: &[u8], w: usize, h: usize) -> Result<Vec<RawWord>, ()> {
        read_band_win(gray, w, h).map_err(|_| ())
    }

    fn read_band_win(gray: &[u8], w: usize, h: usize) -> windows::core::Result<Vec<RawWord>> {
        let (pixels, w, h, scale) = super::scale_up(gray, w, h);
        let bgra = gray_bgra(&pixels);
        let buffer = CryptographicBuffer::CreateFromByteArray(&bgra)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &buffer,
            BitmapPixelFormat::Bgra8,
            w as i32,
            h as i32,
        )?;
        with_engine(|engine| {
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
        })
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
    use super::place_word;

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

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn the_system_engine_reads_a_clock_line() {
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
