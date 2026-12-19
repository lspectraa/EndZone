//! Controllers read natively by the desktop shell, in the W3C "standard" gamepad layout.
//!
//! The webview's Gamepad API can't be relied on: WebKitGTK may not see a pad at all, and
//! WebView2 can stop reporting one (the Steam overlay, some Windows builds, a pad that hasn't been
//! woken). So the shell also reads every controller itself and sends the UI the same snapshot
//! shape `navigator.getGamepads()` gives. The UI's button map (`src/lib/input/gamepad.ts`) then
//! reads both kinds of pad the same way and merges them, so a press seen by both acts once.
//!
//! Pure. The shell maps its controller library's names onto [`NativeButton`] and
//! [`NativeAxis`] and calls [`PadHub`]; nothing here reads a device, the clock or a window.

use std::collections::BTreeMap;

use serde::Serialize;

/// Button slots of the standard mapping (W3C Gamepad, "Remapping"), Xbox names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(usize)]
pub enum StdButton {
    A = 0,
    B = 1,
    X = 2,
    Y = 3,
    Lb = 4,
    Rb = 5,
    Lt = 6,
    Rt = 7,
    View = 8,
    Menu = 9,
    L3 = 10,
    R3 = 11,
    Up = 12,
    Down = 13,
    Left = 14,
    Right = 15,
    Home = 16,
}

/// How many buttons a standard pad reports.
pub const STD_BUTTONS: usize = 17;
/// How many axes a standard pad reports: left X, left Y, right X, right Y.
pub const STD_AXES: usize = 4;

/// Buttons as a native controller library names them (SDL / gilrs style).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeButton {
    /// Bottom face button (Xbox A, PlayStation ✕).
    South,
    /// Right face button (B, ○).
    East,
    /// Top face button (Y, △).
    North,
    /// Left face button (X, □).
    West,
    /// Left bumper (LB, L1).
    LeftBumper,
    /// Left trigger (LT, L2), analog on most pads.
    LeftTrigger,
    RightBumper,
    RightTrigger,
    /// View / Back / Select / Create.
    Select,
    /// Menu / Start / Options.
    Start,
    /// Guide / PS / Steam. Reported, never bound by the UI.
    Mode,
    LeftThumb,
    RightThumb,
    DPadUp,
    DPadDown,
    DPadLeft,
    DPadRight,
    /// Back grips, C/Z and anything else: ignored.
    Other,
}

impl NativeButton {
    /// The standard slot, or None for a button the standard layout doesn't have.
    pub fn standard(self) -> Option<StdButton> {
        use NativeButton as N;
        Some(match self {
            N::South => StdButton::A,
            N::East => StdButton::B,
            N::West => StdButton::X,
            N::North => StdButton::Y,
            N::LeftBumper => StdButton::Lb,
            N::RightBumper => StdButton::Rb,
            N::LeftTrigger => StdButton::Lt,
            N::RightTrigger => StdButton::Rt,
            N::Select => StdButton::View,
            N::Start => StdButton::Menu,
            N::LeftThumb => StdButton::L3,
            N::RightThumb => StdButton::R3,
            N::DPadUp => StdButton::Up,
            N::DPadDown => StdButton::Down,
            N::DPadLeft => StdButton::Left,
            N::DPadRight => StdButton::Right,
            N::Mode => StdButton::Home,
            N::Other => return None,
        })
    }
}

/// Axes as a native library reports them: sticks and the D-pad with **up and right positive**,
/// triggers from 0 (released) to 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeAxis {
    LeftStickX,
    LeftStickY,
    RightStickX,
    RightStickY,
    /// The left trigger as an axis (some pads report it here instead of as a button value).
    LeftZ,
    RightZ,
    /// A hat-style D-pad (pads that don't report D-pad buttons).
    DPadX,
    DPadY,
    Other,
}

/// Axis values are rounded to this step, so stick noise doesn't send a new snapshot every
/// millisecond. The UI only compares them with thresholds (a 0.5 deadzone).
pub const AXIS_STEP: f32 = 0.05;
/// A hat D-pad or a trigger axis past this counts as pressed (the UI's trigger threshold).
pub const PRESS_AT: f32 = 0.5;

fn quantize(v: f32) -> f32 {
    if !v.is_finite() {
        return 0.0;
    }
    let q = (v.clamp(-1.0, 1.0) / AXIS_STEP).round() * AXIS_STEP;
    // -0.0 and rounding dust compare equal to their neighbours; keep the JSON tidy.
    let q = (q * 100.0).round() / 100.0;
    if q == 0.0 {
        0.0
    } else {
        q
    }
}

/// One button in a snapshot, as `GamepadButton` has it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct ButtonState {
    pub pressed: bool,
    pub value: f32,
}

impl ButtonState {
    const UP: ButtonState = ButtonState {
        pressed: false,
        value: 0.0,
    };
}

/// One pad as the UI reads it: the fields of `Gamepad` it uses (`PadSnapshot` in gamepad.ts).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PadSnapshot {
    /// The shell's id for the pad (not the webview's `Gamepad.index`).
    pub index: u32,
    /// Name plus `(vendor:product)` in hex when known, for the glyph family (`padFamily`).
    pub id: String,
    /// Always "standard": the shell has already mapped the buttons.
    pub mapping: &'static str,
    pub connected: bool,
    pub buttons: Vec<ButtonState>,
    pub axes: Vec<f32>,
}

/// The `id` string for a pad: its name, then the USB ids when the library knows them.
pub fn pad_id(name: &str, vendor: Option<u16>, product: Option<u16>) -> String {
    let name = name.trim();
    let name = if name.is_empty() { "Controller" } else { name };
    match (vendor, product) {
        (Some(v), Some(p)) => format!("{name} ({v:04x}:{p:04x})"),
        (Some(v), None) => format!("{name} ({v:04x})"),
        _ => name.to_string(),
    }
}

#[derive(Debug, Clone)]
struct Pad {
    id: String,
    buttons: [ButtonState; STD_BUTTONS],
    axes: [f32; STD_AXES],
    /// D-pad presses that came from a hat axis, kept apart from real D-pad buttons so one
    /// releasing doesn't clear the other.
    hat: [bool; 4],
    dpad_buttons: [bool; 4],
    /// Trigger values from an axis, kept apart from the button reports for the same reason.
    trigger_axis: [f32; 2],
    trigger_button: [ButtonState; 2],
    /// Buttons pressed at some point since the last snapshot went out.
    seen: [bool; STD_BUTTONS],
    /// Which buttons the last snapshot sent showed pressed.
    sent: [bool; STD_BUTTONS],
}

impl Pad {
    fn new(id: String) -> Self {
        Self {
            id,
            buttons: [ButtonState::UP; STD_BUTTONS],
            axes: [0.0; STD_AXES],
            hat: [false; 4],
            dpad_buttons: [false; 4],
            trigger_axis: [0.0; 2],
            trigger_button: [ButtonState::UP; 2],
            seen: [false; STD_BUTTONS],
            sent: [false; STD_BUTTONS],
        }
    }

    /// Note every button that is down now, so a press released before the next snapshot still
    /// goes out once.
    fn note_presses(&mut self) {
        for (seen, b) in self.seen.iter_mut().zip(self.buttons.iter()) {
            *seen |= b.pressed;
        }
    }

    /// The snapshot to send, and whether another must follow: a button pressed and released
    /// since the last one is sent pressed first, then (next call) released.
    fn take(&mut self, index: u32) -> (PadSnapshot, bool) {
        let mut snap = self.snapshot(index);
        let mut more = false;
        for (slot, b) in snap.buttons.iter_mut().enumerate() {
            if !b.pressed && self.seen[slot] && !self.sent[slot] {
                *b = ButtonState {
                    pressed: true,
                    value: 1.0,
                };
                more = true;
            }
            self.sent[slot] = b.pressed;
        }
        self.seen = [false; STD_BUTTONS];
        self.note_presses();
        (snap, more)
    }

    fn snapshot(&self, index: u32) -> PadSnapshot {
        PadSnapshot {
            index,
            id: self.id.clone(),
            mapping: "standard",
            connected: true,
            buttons: self.buttons.to_vec(),
            axes: self.axes.to_vec(),
        }
    }

    /// Recompute the D-pad buttons from both sources. True when a slot changed.
    fn sync_dpad(&mut self) -> bool {
        let slots = [
            StdButton::Up,
            StdButton::Down,
            StdButton::Left,
            StdButton::Right,
        ];
        let mut changed = false;
        for (i, slot) in slots.into_iter().enumerate() {
            let on = self.hat[i] || self.dpad_buttons[i];
            let next = ButtonState {
                pressed: on,
                value: if on { 1.0 } else { 0.0 },
            };
            if self.buttons[slot as usize] != next {
                self.buttons[slot as usize] = next;
                changed = true;
            }
        }
        changed
    }

    /// Recompute LT / RT from the button report and the axis report: the larger one wins.
    fn sync_trigger(&mut self, which: usize) -> bool {
        let slot = if which == 0 {
            StdButton::Lt
        } else {
            StdButton::Rt
        } as usize;
        let b = self.trigger_button[which];
        let value = quantize(b.value.max(self.trigger_axis[which]).clamp(0.0, 1.0));
        let next = ButtonState {
            pressed: b.pressed || value >= PRESS_AT,
            value,
        };
        if self.buttons[slot] == next {
            return false;
        }
        self.buttons[slot] = next;
        true
    }

    fn button(&mut self, b: NativeButton, pressed: bool, value: f32) -> bool {
        let Some(slot) = b.standard() else {
            return false;
        };
        let value = if value.is_finite() {
            value.clamp(0.0, 1.0)
        } else if pressed {
            1.0
        } else {
            0.0
        };
        match slot {
            StdButton::Up | StdButton::Down | StdButton::Left | StdButton::Right => {
                let i = slot as usize - StdButton::Up as usize;
                self.dpad_buttons[i] = pressed;
                self.sync_dpad()
            }
            StdButton::Lt | StdButton::Rt => {
                let which = usize::from(slot == StdButton::Rt);
                self.trigger_button[which] = ButtonState { pressed, value };
                self.sync_trigger(which)
            }
            _ => {
                let next = ButtonState {
                    pressed,
                    value: if pressed { value.max(1.0) } else { 0.0 },
                };
                if self.buttons[slot as usize] == next {
                    return false;
                }
                self.buttons[slot as usize] = next;
                true
            }
        }
    }

    fn axis(&mut self, a: NativeAxis, value: f32) -> bool {
        let v = quantize(value);
        let set = |axes: &mut [f32; STD_AXES], i: usize, v: f32| {
            if axes[i] == v {
                false
            } else {
                axes[i] = v;
                true
            }
        };
        match a {
            NativeAxis::LeftStickX => set(&mut self.axes, 0, v),
            // The standard layout has up negative; native libraries have it positive.
            NativeAxis::LeftStickY => set(&mut self.axes, 1, quantize(-v)),
            NativeAxis::RightStickX => set(&mut self.axes, 2, v),
            NativeAxis::RightStickY => set(&mut self.axes, 3, quantize(-v)),
            NativeAxis::LeftZ | NativeAxis::RightZ => {
                let which = usize::from(a == NativeAxis::RightZ);
                self.trigger_axis[which] = v.max(0.0);
                self.sync_trigger(which)
            }
            NativeAxis::DPadX => {
                self.hat[2] = v <= -PRESS_AT;
                self.hat[3] = v >= PRESS_AT;
                self.sync_dpad()
            }
            NativeAxis::DPadY => {
                self.hat[0] = v >= PRESS_AT;
                self.hat[1] = v <= -PRESS_AT;
                self.sync_dpad()
            }
            NativeAxis::Other => false,
        }
    }
}

/// Every connected pad, keyed by the shell's id. Changes mark the hub dirty; the shell sends
/// [`PadHub::take_changed`] to the UI.
#[derive(Debug, Default, Clone)]
pub struct PadHub {
    pads: BTreeMap<u32, Pad>,
    dirty: bool,
}

impl PadHub {
    pub fn new() -> Self {
        Self::default()
    }

    /// A pad appeared (or was there at startup). A known id keeps its state.
    pub fn connect(&mut self, index: u32, id: String) {
        if let Some(p) = self.pads.get_mut(&index) {
            if p.id != id {
                p.id = id;
                self.dirty = true;
            }
            return;
        }
        self.pads.insert(index, Pad::new(id));
        self.dirty = true;
    }

    pub fn disconnect(&mut self, index: u32) {
        if self.pads.remove(&index).is_some() {
            self.dirty = true;
        }
    }

    /// A button changed. `value` is the analog travel (0–1) where the pad has one; otherwise
    /// pass 1.0 or 0.0. Events for a pad that never connected connect it with an empty name.
    pub fn button(&mut self, index: u32, b: NativeButton, pressed: bool, value: f32) {
        let pad = self
            .pads
            .entry(index)
            .or_insert_with(|| Pad::new(pad_id("", None, None)));
        if pad.button(b, pressed, value) {
            pad.note_presses();
            self.dirty = true;
        }
    }

    /// An axis moved (`value` -1–1, up and right positive; triggers 0–1).
    pub fn axis(&mut self, index: u32, a: NativeAxis, value: f32) {
        let pad = self
            .pads
            .entry(index)
            .or_insert_with(|| Pad::new(pad_id("", None, None)));
        if pad.axis(a, value) {
            pad.note_presses();
            self.dirty = true;
        }
    }

    /// Every pad, in id order.
    pub fn snapshots(&self) -> Vec<PadSnapshot> {
        self.pads.iter().map(|(i, p)| p.snapshot(*i)).collect()
    }

    /// Something changed since the last [`PadHub::take_changed`].
    pub fn has_changes(&self) -> bool {
        self.dirty
    }

    /// The snapshots to send when anything changed since the last call, else None. A button
    /// pressed and released in between is sent pressed, and the hub stays changed so the next
    /// call sends it released: a quick tap is never lost between two snapshots.
    pub fn take_changed(&mut self) -> Option<Vec<PadSnapshot>> {
        if !self.dirty {
            return None;
        }
        let mut more = false;
        let out = self
            .pads
            .iter_mut()
            .map(|(i, p)| {
                let (snap, m) = p.take(*i);
                more |= m;
                snap
            })
            .collect();
        self.dirty = more;
        Some(out)
    }

    pub fn is_empty(&self) -> bool {
        self.pads.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hub_with_pad() -> PadHub {
        let mut h = PadHub::new();
        h.connect(0, pad_id("Xbox Controller", Some(0x045e), Some(0x0b13)));
        h.take_changed();
        h
    }

    fn pressed(h: &PadHub, b: StdButton) -> bool {
        h.snapshots()[0].buttons[b as usize].pressed
    }

    #[test]
    fn snapshots_have_the_standard_shape() {
        let mut h = PadHub::new();
        h.connect(
            3,
            pad_id("Steam Virtual Gamepad", Some(0x28de), Some(0x11ff)),
        );
        let s = h.take_changed().unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].index, 3);
        assert_eq!(s[0].id, "Steam Virtual Gamepad (28de:11ff)");
        assert_eq!(s[0].mapping, "standard");
        assert_eq!(s[0].buttons.len(), STD_BUTTONS);
        assert_eq!(s[0].axes.len(), STD_AXES);
        let v = serde_json::to_value(&s[0]).unwrap();
        assert_eq!(v["connected"], true);
        assert_eq!(v["buttons"][0]["pressed"], false);
        assert_eq!(v["axes"][1], 0.0);
        // Nothing changed since: no new snapshot.
        assert!(h.take_changed().is_none());
    }

    #[test]
    fn pad_ids_carry_the_usb_ids_for_the_glyphs() {
        assert_eq!(
            pad_id("DualSense", Some(0x054c), Some(0x0ce6)),
            "DualSense (054c:0ce6)"
        );
        assert_eq!(pad_id("  ", None, None), "Controller");
        assert_eq!(pad_id("Pad", Some(0x45e), None), "Pad (045e)");
    }

    #[test]
    fn face_shoulder_and_menu_buttons_land_in_their_standard_slots() {
        let mut h = hub_with_pad();
        for (b, slot) in [
            (NativeButton::South, StdButton::A),
            (NativeButton::East, StdButton::B),
            (NativeButton::West, StdButton::X),
            (NativeButton::North, StdButton::Y),
            (NativeButton::LeftBumper, StdButton::Lb),
            (NativeButton::RightBumper, StdButton::Rb),
            (NativeButton::Select, StdButton::View),
            (NativeButton::Start, StdButton::Menu),
            (NativeButton::LeftThumb, StdButton::L3),
            (NativeButton::RightThumb, StdButton::R3),
            (NativeButton::DPadUp, StdButton::Up),
            (NativeButton::DPadRight, StdButton::Right),
            (NativeButton::Mode, StdButton::Home),
        ] {
            h.button(0, b, true, 1.0);
            assert!(pressed(&h, slot), "{b:?}");
            assert_eq!(h.snapshots()[0].buttons[slot as usize].value, 1.0);
            assert!(h.take_changed().is_some(), "{b:?} marks a change");
            h.button(0, b, false, 0.0);
            assert!(!pressed(&h, slot), "{b:?} released");
            assert!(h.take_changed().is_some());
        }
        // A button the standard layout lacks changes nothing.
        h.button(0, NativeButton::Other, true, 1.0);
        assert!(h.take_changed().is_none());
    }

    #[test]
    fn sticks_flip_y_to_the_standard_up_negative() {
        let mut h = hub_with_pad();
        h.axis(0, NativeAxis::LeftStickY, 0.9); // pushed up
        h.axis(0, NativeAxis::LeftStickX, -0.7); // and left
        h.axis(0, NativeAxis::RightStickY, -0.3);
        let s = &h.snapshots()[0];
        assert_eq!(s.axes, vec![-0.7, -0.9, 0.0, 0.3]);
    }

    #[test]
    fn stick_noise_inside_a_step_sends_nothing() {
        let mut h = hub_with_pad();
        h.axis(0, NativeAxis::LeftStickX, 0.51);
        assert!(h.take_changed().is_some());
        h.axis(0, NativeAxis::LeftStickX, 0.505);
        h.axis(0, NativeAxis::LeftStickX, 0.52);
        assert!(h.take_changed().is_none(), "still 0.5 after rounding");
        h.axis(0, NativeAxis::LeftStickX, f32::NAN);
        assert_eq!(
            h.snapshots()[0].axes[0],
            0.0,
            "a bad value reads as centred"
        );
        h.axis(0, NativeAxis::LeftStickX, 7.0);
        assert_eq!(h.snapshots()[0].axes[0], 1.0, "clamped");
    }

    #[test]
    fn triggers_report_their_travel_and_press_halfway() {
        let mut h = hub_with_pad();
        h.button(0, NativeButton::LeftTrigger, false, 0.3);
        let lt = h.snapshots()[0].buttons[StdButton::Lt as usize];
        assert!(!lt.pressed);
        assert_eq!(lt.value, 0.3);
        h.button(0, NativeButton::LeftTrigger, false, 0.6);
        assert!(pressed(&h, StdButton::Lt), "past half-way counts");
        // A pad that reports the trigger as an axis instead.
        h.axis(0, NativeAxis::RightZ, 0.8);
        assert!(pressed(&h, StdButton::Rt));
        assert_eq!(h.snapshots()[0].buttons[StdButton::Rt as usize].value, 0.8);
        h.axis(0, NativeAxis::RightZ, 0.0);
        assert!(!pressed(&h, StdButton::Rt));
    }

    #[test]
    fn a_hat_dpad_becomes_dpad_buttons() {
        let mut h = hub_with_pad();
        h.axis(0, NativeAxis::DPadY, 1.0); // up
        assert!(pressed(&h, StdButton::Up));
        assert!(!pressed(&h, StdButton::Down));
        h.axis(0, NativeAxis::DPadY, -1.0);
        assert!(!pressed(&h, StdButton::Up));
        assert!(pressed(&h, StdButton::Down));
        h.axis(0, NativeAxis::DPadX, -1.0);
        assert!(pressed(&h, StdButton::Left));
        h.axis(0, NativeAxis::DPadX, 0.0);
        h.axis(0, NativeAxis::DPadY, 0.0);
        for b in [
            StdButton::Up,
            StdButton::Down,
            StdButton::Left,
            StdButton::Right,
        ] {
            assert!(!pressed(&h, b), "{b:?}");
        }
    }

    #[test]
    fn a_hat_release_does_not_clear_a_held_dpad_button() {
        let mut h = hub_with_pad();
        h.button(0, NativeButton::DPadUp, true, 1.0);
        h.axis(0, NativeAxis::DPadY, 1.0);
        h.axis(0, NativeAxis::DPadY, 0.0);
        assert!(pressed(&h, StdButton::Up), "the button is still down");
        h.button(0, NativeButton::DPadUp, false, 0.0);
        assert!(!pressed(&h, StdButton::Up));
    }

    #[test]
    fn connect_and_disconnect_keep_the_list_current() {
        let mut h = PadHub::new();
        assert!(h.is_empty());
        h.connect(1, "B".into());
        h.connect(0, "A".into());
        let ids: Vec<_> = h
            .take_changed()
            .unwrap()
            .into_iter()
            .map(|p| p.index)
            .collect();
        assert_eq!(ids, vec![0, 1]);
        // Connecting a known pad again keeps its state and sends nothing new.
        h.button(1, NativeButton::South, true, 1.0);
        h.take_changed();
        h.connect(1, "B".into());
        assert!(h.take_changed().is_none());
        assert!(h.snapshots()[1].buttons[0].pressed);
        h.disconnect(1);
        assert_eq!(h.take_changed().unwrap().len(), 1);
        h.disconnect(1);
        assert!(h.take_changed().is_none(), "already gone");
        h.disconnect(0);
        assert_eq!(h.take_changed().unwrap(), vec![]);
        assert!(h.is_empty());
    }

    #[test]
    fn a_tap_inside_one_batch_is_sent_pressed_then_released() {
        let mut h = hub_with_pad();
        h.button(0, NativeButton::RightBumper, true, 1.0);
        h.button(0, NativeButton::RightBumper, false, 0.0);
        let first = h.take_changed().unwrap();
        assert!(first[0].buttons[StdButton::Rb as usize].pressed);
        assert!(h.has_changes(), "the release still has to go out");
        let second = h.take_changed().unwrap();
        assert!(!second[0].buttons[StdButton::Rb as usize].pressed);
        assert!(h.take_changed().is_none());
        // A press that is still held is sent once, and nothing follows.
        h.button(0, NativeButton::South, true, 1.0);
        assert!(h.take_changed().unwrap()[0].buttons[0].pressed);
        assert!(h.take_changed().is_none());
        // Released after it went out: one snapshot, released.
        h.button(0, NativeButton::South, false, 0.0);
        assert!(!h.take_changed().unwrap()[0].buttons[0].pressed);
        assert!(h.take_changed().is_none());
    }

    #[test]
    fn a_hat_flick_inside_one_batch_still_goes_out() {
        let mut h = hub_with_pad();
        h.axis(0, NativeAxis::DPadY, -1.0);
        h.axis(0, NativeAxis::DPadY, 0.0);
        assert!(h.take_changed().unwrap()[0].buttons[StdButton::Down as usize].pressed);
        assert!(!h.take_changed().unwrap()[0].buttons[StdButton::Down as usize].pressed);
    }

    #[test]
    fn an_event_from_an_unannounced_pad_adds_it() {
        let mut h = PadHub::new();
        h.button(5, NativeButton::South, true, 1.0);
        let s = h.take_changed().unwrap();
        assert_eq!(s[0].index, 5);
        assert_eq!(s[0].id, "Controller");
        assert!(s[0].buttons[0].pressed);
    }
}
