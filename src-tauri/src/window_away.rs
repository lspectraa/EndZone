//! Whether the main window is minimized or hidden, for the webview's picture sampler (ez-006).
//! Not every webview fires `visibilitychange` when its window is minimized, so the shell tells
//! the page as well (the `window-away` event, `true` while away). Picture samples pause while
//! either says so. Desktop only: the phone pauses on `document.hidden`.

// The phone keeps the shared parts but has no window to use them on.
#![cfg_attr(not(desktop), allow(dead_code))]

/// `window-away` payload: true while the main window is minimized or hidden.
pub const AWAY_EVENT: &str = "window-away";

/// Last value emitted, so a resize or focus change that does not change it stays quiet.
/// 0 unknown, 1 shown, 2 away.
#[cfg(desktop)]
static LAST_AWAY: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// `last` is 0 unknown, 1 shown, 2 away. `None` means this value was already emitted.
pub(crate) fn away_emission(last: u8, away: bool) -> Option<u8> {
    let next = u8::from(away) + 1;
    (last != next).then_some(next)
}

/// Minimizing and restoring resize the window or move the focus on every desktop. Read the
/// state after the event, on the main thread (as `fullscreen_win::watch` does).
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
    use tauri::Manager;
    if window.label() != "main"
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
        )
    {
        return;
    }
    let app = window.app_handle().clone();
    let _ = app.clone().run_on_main_thread(move || {
        let Some(w) = app.get_webview_window("main") else {
            return;
        };
        let minimized = w.is_minimized().unwrap_or(false);
        let visible = w.is_visible().unwrap_or(true);
        emit_away(&w, minimized || !visible);
    });
}

#[cfg(desktop)]
fn emit_away(window: &tauri::WebviewWindow, away: bool) {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;
    let previous = LAST_AWAY.swap(u8::from(away) + 1, Ordering::Relaxed);
    if away_emission(previous, away).is_none() {
        return;
    }
    let _ = window.emit(AWAY_EVENT, away);
}

#[cfg(test)]
mod tests {
    use super::{away_emission, AWAY_EVENT};

    #[test]
    fn away_is_sent_once_per_change() {
        assert_eq!(away_emission(0, false), Some(1), "the first state is sent");
        assert_eq!(
            away_emission(1, false),
            None,
            "a resize while shown stays quiet"
        );
        assert_eq!(away_emission(1, true), Some(2), "minimized");
        assert_eq!(
            away_emission(2, true),
            None,
            "a focus change while minimized"
        );
        assert_eq!(away_emission(2, false), Some(1), "shown again");
        assert_eq!(AWAY_EVENT, "window-away");
    }
}
