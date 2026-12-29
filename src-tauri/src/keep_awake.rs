//! Keep the display on while games play on the multiview (ez-055). One command, desktop only: the
//! page says whether a stream is playing in front of the user, and the shell asks the OS not to dim,
//! blank or sleep, or takes that back. The phone does the same with a window flag
//! (`mobile.rs`, `set_keep_awake`).
//!
//! The request never outlives the app: Windows ties it to a thread, macOS to the process and Linux
//! to a D-Bus connection.

// The phone keeps the shared parts but holds its screen through the media plugin.
#![cfg_attr(not(desktop), allow(dead_code))]

use std::sync::mpsc::Receiver;

/// Shown by the OS next to a held request (`powercfg /requests`, `pmset -g assertions`, KDE's
/// battery menu).
#[cfg(any(test, all(desktop, not(windows))))]
const REASON: &str = "Games are playing";

/// The operating system's side of it.
trait Display {
    /// Ask for the display to stay on. False when nothing took the request.
    fn hold(&mut self) -> bool;
    /// Take the request back. Only called while it is held.
    fn release(&mut self);
}

/// Follows what the page last asked for until every sender is gone.
fn run(asked: &Receiver<bool>, os: &mut impl Display) {
    let mut held = false;
    while let Ok(mut on) = asked.recv() {
        // The OS call can take a moment. Only the newest request counts after it.
        while let Ok(newer) = asked.try_recv() {
            on = newer;
        }
        if on && !held {
            held = os.hold();
        } else if !on && held {
            os.release();
            held = false;
        }
    }
    if held {
        os.release();
    }
}

/// One thread for the life of the app: Windows drops the request with the thread that made it, and
/// the D-Bus calls must not hold up the window.
#[cfg(desktop)]
fn ask(on: bool) -> Result<(), String> {
    use std::sync::mpsc::{channel, Sender};
    use std::sync::OnceLock;
    static ASK: OnceLock<Option<Sender<bool>>> = OnceLock::new();
    let sender = ASK.get_or_init(|| {
        let (tx, rx) = channel();
        std::thread::Builder::new()
            .name("endzone-awake".into())
            .spawn(move || run(&rx, &mut os::Os::default()))
            .ok()
            .map(|_| tx)
    });
    sender
        .as_ref()
        .and_then(|tx| tx.send(on).ok())
        .ok_or_else(|| "The screen can't be kept on here".into())
}

#[cfg(desktop)]
#[tauri::command]
pub fn keep_awake(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window keeps the screen on".into());
    }
    ask(on)
}

/// Phone builds: the command is not granted. The stub keeps the command list the same on every
/// platform, and refuses if it is ever reached.
#[cfg(not(desktop))]
#[tauri::command]
pub fn keep_awake(_window: tauri::WebviewWindow, _on: bool) -> Result<(), String> {
    Err("The phone keeps its screen on by itself".into())
}

#[cfg(windows)]
mod os {
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;

    #[link(name = "kernel32")]
    extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }

    #[derive(Default)]
    pub struct Os;

    impl super::Display for Os {
        fn hold(&mut self) -> bool {
            // SAFETY: takes flags by value and touches no memory of ours. Zero means it failed.
            unsafe {
                SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
                    != 0
            }
        }

        fn release(&mut self) {
            // SAFETY: as above. ES_CONTINUOUS alone clears what this thread asked for.
            unsafe {
                SetThreadExecutionState(ES_CONTINUOUS);
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod os {
    use std::ffi::{c_char, c_void, CString};

    const UTF8: u32 = 0x0800_0100;
    const LEVEL_ON: u32 = 255;
    const SUCCESS: i32 = 0;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(
            allocator: *const c_void,
            text: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFRelease(object: *const c_void);
    }

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            kind: *const c_void,
            level: u32,
            name: *const c_void,
            id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(id: u32) -> i32;
    }

    #[derive(Default)]
    pub struct Os {
        assertion: Option<u32>,
    }

    impl super::Display for Os {
        fn hold(&mut self) -> bool {
            let Ok(reason) = CString::new(super::REASON) else {
                return false;
            };
            // SAFETY: both strings outlive the calls that read them, each CFString made here is
            // released once, and `id` is a plain out value.
            unsafe {
                let kind = CFStringCreateWithCString(
                    std::ptr::null(),
                    c"PreventUserIdleDisplaySleep".as_ptr(),
                    UTF8,
                );
                let name = CFStringCreateWithCString(std::ptr::null(), reason.as_ptr(), UTF8);
                let mut id = 0;
                if !kind.is_null()
                    && !name.is_null()
                    && IOPMAssertionCreateWithName(kind, LEVEL_ON, name, &mut id) == SUCCESS
                {
                    self.assertion = Some(id);
                }
                for text in [kind, name] {
                    if !text.is_null() {
                        CFRelease(text);
                    }
                }
            }
            self.assertion.is_some()
        }

        fn release(&mut self) {
            if let Some(id) = self.assertion.take() {
                // SAFETY: an id the create call above returned, released once.
                unsafe {
                    IOPMAssertionRelease(id);
                }
            }
        }
    }
}

/// Linux: the desktop's screen saver service, or the portal where a sandbox hides that one
/// (Flatpak). Called through GIO, which the GTK window already loads.
#[cfg(all(desktop, not(windows), not(target_os = "macos")))]
mod os {
    use std::ffi::{c_char, c_int, c_void, CStr, CString};
    use std::ptr::{null, null_mut};

    const SESSION_BUS: c_int = 2;
    /// `G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | …_MESSAGE_BUS_CONNECTION`
    const CLIENT: c_int = 1 | 8;
    const TIMEOUT_MS: c_int = 5_000;
    /// The portal's "idle" flag.
    const PORTAL_IDLE: u32 = 8;

    #[link(name = "gio-2.0")]
    extern "C" {
        fn g_dbus_address_get_for_bus_sync(
            bus: c_int,
            cancel: *mut c_void,
            error: *mut *mut c_void,
        ) -> *mut c_char;
        fn g_dbus_connection_new_for_address_sync(
            address: *const c_char,
            flags: c_int,
            observer: *mut c_void,
            cancel: *mut c_void,
            error: *mut *mut c_void,
        ) -> *mut c_void;
        fn g_dbus_connection_call_sync(
            connection: *mut c_void,
            bus_name: *const c_char,
            object_path: *const c_char,
            interface: *const c_char,
            method: *const c_char,
            parameters: *mut c_void,
            reply_type: *const c_char,
            flags: c_int,
            timeout_ms: c_int,
            cancel: *mut c_void,
            error: *mut *mut c_void,
        ) -> *mut c_void;
        fn g_dbus_connection_close_sync(
            connection: *mut c_void,
            cancel: *mut c_void,
            error: *mut *mut c_void,
        ) -> c_int;
    }

    #[link(name = "gobject-2.0")]
    extern "C" {
        fn g_object_unref(object: *mut c_void);
    }

    #[link(name = "glib-2.0")]
    extern "C" {
        fn g_free(memory: *mut c_void);
        fn g_variant_parse(
            kind: *const c_char,
            text: *const c_char,
            limit: *const c_char,
            end: *mut *const c_char,
            error: *mut *mut c_void,
        ) -> *mut c_void;
        fn g_variant_get_child_value(value: *mut c_void, index: usize) -> *mut c_void;
        fn g_variant_get_uint32(value: *mut c_void) -> u32;
        fn g_variant_unref(value: *mut c_void);
    }

    struct Service {
        name: &'static CStr,
        path: &'static CStr,
        interface: &'static CStr,
    }

    const SCREEN_SAVER: Service = Service {
        name: c"org.freedesktop.ScreenSaver",
        path: c"/org/freedesktop/ScreenSaver",
        interface: c"org.freedesktop.ScreenSaver",
    };
    const PORTAL: Service = Service {
        name: c"org.freedesktop.portal.Desktop",
        path: c"/org/freedesktop/portal/desktop",
        interface: c"org.freedesktop.portal.Inhibit",
    };

    /// A connection of our own: closing it drops the request, whoever holds it, and losing it does
    /// not end the app the way losing GTK's shared one can.
    struct Connection(*mut c_void);

    impl Connection {
        fn open() -> Option<Self> {
            // SAFETY: the address is freed once after its only use. A null error pointer means the
            // reason for a failure is not reported.
            unsafe {
                let address = g_dbus_address_get_for_bus_sync(SESSION_BUS, null_mut(), null_mut());
                if address.is_null() {
                    return None;
                }
                let connection = g_dbus_connection_new_for_address_sync(
                    address,
                    CLIENT,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                );
                g_free(address.cast());
                (!connection.is_null()).then_some(Self(connection))
            }
        }

        /// `arguments` is GVariant text of type `takes`. The answer, when it is of type `gives`,
        /// goes to `read` and is freed after it.
        fn call<T>(
            &self,
            to: &Service,
            method: &CStr,
            takes: &CStr,
            arguments: &str,
            gives: &CStr,
            read: impl FnOnce(*mut c_void) -> T,
        ) -> Option<T> {
            let arguments = CString::new(arguments).ok()?;
            // SAFETY: every string outlives the call. `call_sync` takes the floating reference
            // `g_variant_parse` returns, also when the call fails.
            unsafe {
                let parameters = g_variant_parse(
                    takes.as_ptr(),
                    arguments.as_ptr(),
                    null(),
                    null_mut(),
                    null_mut(),
                );
                if parameters.is_null() {
                    return None;
                }
                let answer = g_dbus_connection_call_sync(
                    self.0,
                    to.name.as_ptr(),
                    to.path.as_ptr(),
                    to.interface.as_ptr(),
                    method.as_ptr(),
                    parameters,
                    gives.as_ptr(),
                    0,
                    TIMEOUT_MS,
                    null_mut(),
                    null_mut(),
                );
                if answer.is_null() {
                    return None;
                }
                let value = read(answer);
                g_variant_unref(answer);
                Some(value)
            }
        }
    }

    impl Drop for Connection {
        fn drop(&mut self) {
            // SAFETY: the one reference `open` got.
            unsafe {
                g_dbus_connection_close_sync(self.0, null_mut(), null_mut());
                g_object_unref(self.0);
            }
        }
    }

    enum Held {
        /// The screen saver service's cookie.
        ScreenSaver(Connection, u32),
        /// The portal ends its request with the connection.
        Portal(#[allow(dead_code)] Connection),
    }

    #[derive(Default)]
    pub struct Os {
        held: Option<Held>,
    }

    impl super::Display for Os {
        fn hold(&mut self) -> bool {
            let Some(connection) = Connection::open() else {
                return false;
            };
            let cookie = connection.call(
                &SCREEN_SAVER,
                c"Inhibit",
                c"(ss)",
                &format!("('EndZone', '{}')", super::REASON),
                c"(u)",
                // SAFETY: the answer was checked to be `(u)`, and the child is freed once.
                |answer| unsafe {
                    let child = g_variant_get_child_value(answer, 0);
                    let cookie = g_variant_get_uint32(child);
                    g_variant_unref(child);
                    cookie
                },
            );
            self.held = match cookie {
                Some(cookie) => Some(Held::ScreenSaver(connection, cookie)),
                None => connection
                    .call(
                        &PORTAL,
                        c"Inhibit",
                        c"(sua{sv})",
                        &format!("('', {PORTAL_IDLE}, {{'reason': <'{}'>}})", super::REASON),
                        c"(o)",
                        |_| (),
                    )
                    .map(|()| Held::Portal(connection)),
            };
            self.held.is_some()
        }

        fn release(&mut self) {
            if let Some(Held::ScreenSaver(connection, cookie)) = &self.held {
                connection.call(
                    &SCREEN_SAVER,
                    c"UnInhibit",
                    c"(u)",
                    &format!("({cookie},)"),
                    c"()",
                    |_| (),
                );
            }
            self.held = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{run, Display, REASON};
    use std::sync::mpsc::channel;

    #[derive(Default)]
    struct Fake {
        calls: Vec<&'static str>,
        refuse: bool,
    }

    impl Display for Fake {
        fn hold(&mut self) -> bool {
            self.calls.push("hold");
            !self.refuse
        }

        fn release(&mut self) {
            self.calls.push("release");
        }
    }

    /// Runs `asked` one at a time: each is handled before the next is sent.
    fn after(asked: &[bool], refuse: bool) -> Vec<&'static str> {
        let mut os = Fake {
            refuse,
            ..Fake::default()
        };
        std::thread::scope(|s| {
            let (tx, rx) = channel();
            let os = &mut os;
            s.spawn(move || run(&rx, os));
            for on in asked {
                tx.send(*on).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        });
        os.calls
    }

    #[test]
    fn the_display_is_held_once_and_released_when_nothing_plays() {
        assert_eq!(after(&[false], false), Vec::<&str>::new());
        assert_eq!(
            after(&[true, true, false, false], false),
            ["hold", "release"]
        );
        assert_eq!(
            after(&[true, false, true, false], false),
            ["hold", "release", "hold", "release"]
        );
    }

    #[test]
    fn the_display_is_released_when_the_app_goes_away_while_it_is_held() {
        assert_eq!(after(&[true], false), ["hold", "release"]);
    }

    #[test]
    fn a_refused_request_is_asked_again_and_never_released() {
        assert_eq!(after(&[true, false], true), ["hold"]);
        assert_eq!(after(&[true, true], true), ["hold", "hold"]);
    }

    #[test]
    fn the_reason_can_be_written_into_a_bus_message() {
        // It goes between single quotes in GVariant text.
        assert!(REASON.chars().all(|c| c.is_ascii_alphabetic() || c == ' '));
    }

    /// Asks the real session bus. Run by hand, on a desktop or against a stand-in service:
    /// `cargo test -p endzone --lib keep_awake -- --ignored --nocapture`.
    #[cfg(all(desktop, not(windows), not(target_os = "macos")))]
    #[test]
    #[ignore = "holds the display through the session bus for a second"]
    fn the_session_bus_takes_the_request() {
        let mut os = super::os::Os::default();
        assert!(os.hold(), "no screen saver service and no portal answered");
        std::thread::sleep(std::time::Duration::from_secs(1));
        os.release();
    }
}
