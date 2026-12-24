//! App fullscreen for the main window. One command, desktop only: read the frame, enter or leave
//! OS fullscreen, or put a saved frame back. The webview does not get the general window API.
//! Game fullscreen (the multiview layout) uses the same command: it enters with the layout and
//! leaves only a window this session fullscreened. A window that started fullscreen is left
//! alone. Android is not granted this command.

// The phone keeps the shared parts but has no window to use them on.
#![cfg_attr(not(desktop), allow(dead_code))]

use serde::Serialize;
#[cfg(desktop)]
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size};

/// `window-fullscreen` payload: true while the main window is OS-fullscreen.
pub const FULLSCREEN_EVENT: &str = "window-fullscreen";

/// Last value emitted, so a resize that does not change fullscreen stays quiet.
/// 0 unknown, 1 windowed, 2 fullscreen.
#[cfg(desktop)]
static LAST_FULLSCREEN: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WindowFrame {
    fullscreen: bool,
    maximized: bool,
    /// Null when the compositor will not report a position.
    x: Option<i32>,
    y: Option<i32>,
    width: u32,
    height: u32,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// What `window_mode` is being asked to do, after the arguments check out.
#[derive(Debug)]
pub(crate) enum WindowRequest {
    Frame,
    Fullscreen(bool),
    Restore {
        maximized: bool,
        x: Option<i32>,
        y: Option<i32>,
        width: u32,
        height: u32,
    },
}

/// `last` is 0 unknown, 1 windowed, 2 fullscreen. `None` means this value was already emitted.
pub(crate) fn fullscreen_emission(last: u8, on: bool) -> Option<u8> {
    let next = u8::from(on) + 1;
    if last == next {
        None
    } else {
        Some(next)
    }
}

pub(crate) fn restore_size(width: Option<u32>, height: Option<u32>) -> Result<(u32, u32), String> {
    match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => Ok((w, h)),
        _ => Err("Window size is missing".into()),
    }
}

/// Reject a foreign window, an unknown op, a fullscreen call with no flag, and a
/// restore that has no real size. Maximized restore does not need a size.
pub(crate) fn parse_window_request(
    label: &str,
    op: &str,
    on: Option<bool>,
    maximized: Option<bool>,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<WindowRequest, String> {
    if label != "main" {
        return Err("Fullscreen is only available on the main window".into());
    }
    match op {
        "frame" => Ok(WindowRequest::Frame),
        "fullscreen" => Ok(WindowRequest::Fullscreen(
            on.ok_or("Missing fullscreen flag")?,
        )),
        "restore" => {
            if maximized.unwrap_or(false) {
                return Ok(WindowRequest::Restore {
                    maximized: true,
                    x,
                    y,
                    width: 0,
                    height: 0,
                });
            }
            let (width, height) = restore_size(width, height)?;
            Ok(WindowRequest::Restore {
                maximized: false,
                x,
                y,
                width,
                height,
            })
        }
        _ => Err("Unknown window operation".into()),
    }
}

/// Queue a fullscreen read after the current window event. Reading inside the event holds
/// the window lock on some platforms.
pub fn watch(window: &tauri::Window, event: &tauri::WindowEvent) {
    #[cfg(desktop)]
    watch_desktop(window, event);
    #[cfg(not(desktop))]
    {
        let _ = (window, event);
    }
}

#[cfg(desktop)]
fn watch_desktop(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main" {
        return;
    }
    if let tauri::WindowEvent::Resized(_) = event {
        let app = window.app_handle().clone();
        let _ = app.clone().run_on_main_thread(move || {
            let Some(w) = app.get_webview_window("main") else {
                return;
            };
            let Ok(on) = w.is_fullscreen() else {
                return;
            };
            emit_fullscreen(&w, on);
        });
    }
}

#[cfg(desktop)]
fn emit_fullscreen(window: &tauri::WebviewWindow, on: bool) {
    use std::sync::atomic::Ordering;
    let previous = LAST_FULLSCREEN.swap(u8::from(on) + 1, Ordering::Relaxed);
    if fullscreen_emission(previous, on).is_none() {
        return;
    }
    let _ = window.emit(FULLSCREEN_EVENT, on);
}

#[cfg(desktop)]
fn read_frame(window: &tauri::WebviewWindow) -> Result<WindowFrame, String> {
    let fullscreen = window.is_fullscreen().map_err(err)?;
    let maximized = window.is_maximized().map_err(err)?;
    let (x, y) = match window.outer_position() {
        Ok(p) => (Some(p.x), Some(p.y)),
        // Wayland may refuse a position. The UI then restores by maximize, or trusts the OS.
        Err(_) => (None, None),
    };
    let size = window.outer_size().map_err(err)?;
    Ok(WindowFrame {
        fullscreen,
        maximized,
        x,
        y,
        width: size.width,
        height: size.height,
    })
}

#[cfg(desktop)]
fn restore(
    window: &tauri::WebviewWindow,
    maximized: bool,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<(), String> {
    if maximized {
        window.maximize().map_err(err)?;
        return Ok(());
    }
    let (Some(x), Some(y)) = (x, y) else {
        return Err("Window size is missing".into());
    };
    let (width, height) = restore_size(width, height)?;
    // set_size is ignored while the window is still maximized.
    let _ = window.unmaximize();
    window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(err)?;
    window
        .set_size(Size::Physical(PhysicalSize::new(width, height)))
        .map_err(err)?;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub fn window_mode(
    window: tauri::WebviewWindow,
    op: String,
    on: Option<bool>,
    maximized: Option<bool>,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<WindowFrame, String> {
    let request = parse_window_request(window.label(), &op, on, maximized, x, y, width, height)?;
    match request {
        WindowRequest::Frame => read_frame(&window),
        WindowRequest::Fullscreen(on) => {
            window.set_fullscreen(on).map_err(err)?;
            read_frame(&window)
        }
        WindowRequest::Restore {
            maximized,
            x,
            y,
            width,
            height,
        } => {
            restore(&window, maximized, x, y, Some(width), Some(height))?;
            read_frame(&window)
        }
    }
}

/// Phone builds: the command is not granted. The stub keeps the command list the same on
/// every platform, and refuses if it is ever reached.
#[cfg(not(desktop))]
#[tauri::command]
pub fn window_mode(
    window: tauri::WebviewWindow,
    op: String,
    on: Option<bool>,
    maximized: Option<bool>,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<WindowFrame, String> {
    let _ = parse_window_request(window.label(), &op, on, maximized, x, y, width, height)?;
    Err("Fullscreen is a desktop control".into())
}

#[cfg(test)]
mod tests {
    use super::{fullscreen_emission, parse_window_request, restore_size, WindowRequest};

    #[test]
    fn fullscreen_emission_skips_a_repeat_and_reports_a_change() {
        assert_eq!(fullscreen_emission(0, false), Some(1));
        assert_eq!(fullscreen_emission(1, false), None);
        assert_eq!(fullscreen_emission(1, true), Some(2));
        assert_eq!(fullscreen_emission(2, true), None);
        assert_eq!(fullscreen_emission(2, false), Some(1));
    }

    #[test]
    fn window_request_rejects_a_foreign_window_and_a_bad_op() {
        let err = parse_window_request("provider", "frame", None, None, None, None, None, None);
        assert_eq!(
            err.unwrap_err(),
            "Fullscreen is only available on the main window"
        );
        let err = parse_window_request("main", "zoom", None, None, None, None, None, None);
        assert_eq!(err.unwrap_err(), "Unknown window operation");
    }

    #[test]
    fn fullscreen_requires_a_flag_and_restore_requires_a_real_size() {
        let err = parse_window_request("main", "fullscreen", None, None, None, None, None, None);
        assert_eq!(err.unwrap_err(), "Missing fullscreen flag");
        assert!(matches!(
            parse_window_request(
                "main",
                "fullscreen",
                Some(true),
                None,
                None,
                None,
                None,
                None
            ),
            Ok(WindowRequest::Fullscreen(true))
        ));
        assert_eq!(
            restore_size(Some(0), Some(720)).unwrap_err(),
            "Window size is missing"
        );
        assert_eq!(
            restore_size(None, Some(720)).unwrap_err(),
            "Window size is missing"
        );
        assert_eq!(restore_size(Some(1280), Some(800)).unwrap(), (1280, 800));
        let err = parse_window_request(
            "main",
            "restore",
            None,
            Some(false),
            Some(1),
            Some(2),
            Some(0),
            Some(9),
        );
        assert_eq!(err.unwrap_err(), "Window size is missing");
        assert!(matches!(
            parse_window_request("main", "restore", None, Some(true), None, None, None, None),
            Ok(WindowRequest::Restore {
                maximized: true,
                ..
            })
        ));
        assert!(matches!(
            parse_window_request("main", "frame", None, None, None, None, None, None),
            Ok(WindowRequest::Frame)
        ));
    }
}
