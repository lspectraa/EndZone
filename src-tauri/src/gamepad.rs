//! Controllers read natively (desktop only). The webview's Gamepad API can't be relied on:
//! WebKitGTK may not see a pad at all, and WebView2 can stop reporting one (the Steam overlay,
//! some Windows builds, a pad that hasn't been woken). So a thread reads every controller with
//! gilrs and sends the UI the standard-layout snapshots `endzone_core::gamepad` builds, as the
//! `pads` event. The UI merges them with the webview's own pads (`src/lib/input`), so a press
//! that both see acts once.
//!
//! Nothing is logged and nothing leaves the machine: the event goes to the main window only.

/// The event the UI listens for: every connected pad (`PadSnapshot[]` in gamepad.ts).
#[cfg_attr(not(desktop), allow(dead_code))]
pub const PADS_EVENT: &str = "pads";

#[cfg(desktop)]
mod imp {
    use super::PADS_EVENT;
    use endzone_core::gamepad::{pad_id, NativeAxis, NativeButton, PadHub};
    use gilrs::{Axis, Button, EventType, GamepadId, Gilrs};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter};

    /// Least time between two snapshots while a stick moves, so the webview isn't flooded.
    const MIN_GAP: Duration = Duration::from_millis(12);
    /// One wait for an event. The thread sleeps in the OS between events.
    const WAIT: Duration = Duration::from_millis(500);

    pub fn spawn(app: AppHandle) {
        let _ = std::thread::Builder::new()
            .name("gamepad".into())
            .spawn(move || run(app));
    }

    fn index(id: GamepadId) -> u32 {
        u32::try_from(usize::from(id)).unwrap_or(u32::MAX)
    }

    fn button(b: Button) -> NativeButton {
        match b {
            Button::South => NativeButton::South,
            Button::East => NativeButton::East,
            Button::North => NativeButton::North,
            Button::West => NativeButton::West,
            Button::LeftTrigger => NativeButton::LeftBumper,
            Button::LeftTrigger2 => NativeButton::LeftTrigger,
            Button::RightTrigger => NativeButton::RightBumper,
            Button::RightTrigger2 => NativeButton::RightTrigger,
            Button::Select => NativeButton::Select,
            Button::Start => NativeButton::Start,
            Button::Mode => NativeButton::Mode,
            Button::LeftThumb => NativeButton::LeftThumb,
            Button::RightThumb => NativeButton::RightThumb,
            Button::DPadUp => NativeButton::DPadUp,
            Button::DPadDown => NativeButton::DPadDown,
            Button::DPadLeft => NativeButton::DPadLeft,
            Button::DPadRight => NativeButton::DPadRight,
            _ => NativeButton::Other,
        }
    }

    fn axis(a: Axis) -> NativeAxis {
        match a {
            Axis::LeftStickX => NativeAxis::LeftStickX,
            Axis::LeftStickY => NativeAxis::LeftStickY,
            Axis::RightStickX => NativeAxis::RightStickX,
            Axis::RightStickY => NativeAxis::RightStickY,
            Axis::LeftZ => NativeAxis::LeftZ,
            Axis::RightZ => NativeAxis::RightZ,
            Axis::DPadX => NativeAxis::DPadX,
            Axis::DPadY => NativeAxis::DPadY,
            _ => NativeAxis::Other,
        }
    }

    fn connect(gilrs: &Gilrs, hub: &mut PadHub, id: GamepadId) {
        let pad = gilrs.gamepad(id);
        hub.connect(
            index(id),
            pad_id(pad.name(), pad.vendor_id(), pad.product_id()),
        );
    }

    fn apply(gilrs: &Gilrs, hub: &mut PadHub, ev: gilrs::Event) {
        let i = index(ev.id);
        match ev.event {
            EventType::Connected => connect(gilrs, hub, ev.id),
            EventType::Disconnected => hub.disconnect(i),
            EventType::ButtonPressed(b, _) => hub.button(i, button(b), true, 1.0),
            EventType::ButtonReleased(b, _) => hub.button(i, button(b), false, 0.0),
            // Analog buttons (triggers) report their travel; digital ones repeat press/release.
            EventType::ButtonChanged(b, v, _) => {
                if matches!(b, Button::LeftTrigger2 | Button::RightTrigger2) {
                    hub.button(i, button(b), v >= 0.5, v);
                }
            }
            EventType::AxisChanged(a, v, _) => hub.axis(i, axis(a), v),
            _ => {}
        }
    }

    fn drain(gilrs: &mut Gilrs, hub: &mut PadHub) {
        while let Some(ev) = gilrs.next_event() {
            apply(gilrs, hub, ev);
        }
    }

    fn run(app: AppHandle) {
        // No backend for this system, or it failed to start: the webview's Gamepad API and the
        // keyboard still work.
        let Ok(mut gilrs) = Gilrs::new() else {
            return;
        };
        let mut hub = PadHub::new();
        let ids: Vec<GamepadId> = gilrs.gamepads().map(|(id, _)| id).collect();
        for id in ids {
            connect(&gilrs, &mut hub, id);
        }
        let mut last = Instant::now() - MIN_GAP;
        loop {
            if let Some(ev) = gilrs.next_event_blocking(Some(WAIT)) {
                apply(&gilrs, &mut hub, ev);
                drain(&mut gilrs, &mut hub);
            }
            if !hub.has_changes() {
                continue;
            }
            let wait = MIN_GAP.saturating_sub(last.elapsed());
            if !wait.is_zero() {
                std::thread::sleep(wait);
                drain(&mut gilrs, &mut hub);
            }
            // A tap inside one batch comes out as two snapshots: pressed, then released.
            while let Some(pads) = hub.take_changed() {
                let _ = app.emit_to("main", PADS_EVENT, pads);
            }
            last = Instant::now();
        }
    }
}

#[cfg(desktop)]
pub use imp::spawn;

/// The phone has no native pad reader (its UI has no controller map).
#[cfg(not(desktop))]
pub fn spawn(_app: tauri::AppHandle) {}
