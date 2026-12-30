//! Phone-only native bridge: one IPC command (`mobile_media`) for the Android media plugin
//! (background audio session, picture-in-picture, immersive mode, keeping the screen on, insets,
//! system media volume).
//!
//! The desktop build keeps the command so the handler list is the same on every platform, but
//! it only answers with an error there, and only the Android capability (`mobile.json`)
//! grants it. Native events come back to the UI as the `mobile-media` app event.

use serde::{Deserialize, Serialize};

/// Longest title / subtitle passed to the media notification.
const MAX_TEXT: usize = 160;

/// What the UI asks the phone to do. Tagged like the engine commands.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MediaCommand {
    /// Start, update or stop the background audio session (foreground service + media
    /// notification). `muted` shows the Unmute action and reports the session as paused.
    SetSession {
        active: bool,
        title: String,
        subtitle: String,
        muted: bool,
    },
    /// Whether leaving the app may enter picture-in-picture (auto-enter on Android 12+).
    SetPip { allowed: bool },
    /// Enter picture-in-picture now (the Player's PiP button).
    EnterPip,
    /// Hide the system bars (landscape multiview / player) or bring them back.
    SetImmersive { on: bool },
    /// Keep the screen on while a game plays on the multiview (ez-055), or let it time out again.
    SetKeepAwake { on: bool },
    /// Picture-in-picture state, insets, system media volume, notification permission, battery
    /// saver.
    GetState,
    /// Set the phone's media volume (STREAM_MUSIC), 0..=max.
    SetSystemVolume { level: u32 },
    /// Give up EndZone's own audio focus request (the WebView manages focus itself).
    ReleaseFocus,
    /// Ask for the notification permission (Android 13+). Media notifications show without it.
    RequestNotifications,
}

impl MediaCommand {
    /// Reject oversized text before it reaches the native side.
    pub fn validate(&self) -> Result<(), String> {
        if let MediaCommand::SetSession {
            title, subtitle, ..
        } = self
        {
            if title.chars().count() > MAX_TEXT || subtitle.chars().count() > MAX_TEXT {
                return Err("That title is too long".into());
            }
        }
        Ok(())
    }

    /// Command name on the Kotlin plugin.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub fn method(&self) -> &'static str {
        match self {
            MediaCommand::SetSession { .. } => "setSession",
            MediaCommand::SetPip { .. } => "setPip",
            MediaCommand::EnterPip => "enterPip",
            MediaCommand::SetImmersive { .. } => "setImmersive",
            MediaCommand::SetKeepAwake { .. } => "setKeepAwake",
            MediaCommand::GetState => "getState",
            MediaCommand::SetSystemVolume { .. } => "setSystemVolume",
            MediaCommand::ReleaseFocus => "releaseFocus",
            MediaCommand::RequestNotifications => "requestNotifications",
        }
    }

    /// Arguments for the Kotlin command: the fields without the `type` tag.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub fn payload(&self) -> serde_json::Value {
        let mut v = serde_json::to_value(self).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            o.remove("type");
        }
        v
    }
}

/// One event from the phone, passed on to the UI only if it is a JSON object with a `type`
/// (the UI validates the rest, see `parseNativeEvent`).
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn event_payload(raw: &str) -> Option<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    v.get("type")?.as_str()?;
    Some(v)
}

/// The Kotlin side (`EndZoneMediaPlugin`, `MediaPlaybackService`, `ScorebugOcrPlugin`) behind
/// two inline plugins.
#[cfg(target_os = "android")]
pub mod android {
    use std::sync::{mpsc, Arc, OnceLock};
    use std::time::Duration;
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Emitter, Manager, Runtime, Wry};

    /// App event the UI listens to (`src/bridge/mobileNative.ts`).
    pub const EVENT: &str = "mobile-media";

    pub struct Media<R: Runtime>(pub Arc<PluginHandle<R>>);

    /// The ML Kit scorebug reader (`ScorebugOcrPlugin`), used from `ocr.rs` off the main thread.
    static OCR: OnceLock<Arc<PluginHandle<Wry>>> = OnceLock::new();

    /// Registers `ScorebugOcrPlugin` under its own plugin name.
    pub fn init_ocr() -> TauriPlugin<Wry> {
        Builder::new("endzone-ocr")
            .setup(|_app, api| {
                let handle =
                    api.register_android_plugin("app.endzone.desktop", "ScorebugOcrPlugin")?;
                let _ = OCR.set(Arc::new(handle));
                Ok(())
            })
            .build()
    }

    /// Read one band on the phone. Blocking, with a timeout: the call runs on its own thread and
    /// a late answer is dropped (ocr.rs rests the reader after repeated failures).
    pub fn recognize(args: serde_json::Value, timeout: Duration) -> Result<serde_json::Value, ()> {
        let handle = Arc::clone(OCR.get().ok_or(())?);
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("endzone-ocr".into())
            .spawn(move || {
                let r = handle.run_mobile_plugin::<serde_json::Value>("recognize", args);
                let _ = tx.send(r);
            })
            .map_err(|_| ())?;
        match rx.recv_timeout(timeout) {
            Ok(Ok(v)) => Ok(v),
            _ => Err(()),
        }
    }

    /// No JS-callable plugin commands are granted: the UI goes through `mobile_media` only.
    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("endzone-mobile")
            .setup(|app, api| {
                let handle = Arc::new(
                    api.register_android_plugin("app.endzone.desktop", "EndZoneMediaPlugin")?,
                );
                app.manage(Media(Arc::clone(&handle)));
                let emitter = app.clone();
                // Hand Kotlin a Rust channel for its events. Off the setup thread, which may be
                // the one that runs Android-context work.
                std::thread::Builder::new()
                    .name("endzone-media".into())
                    .spawn(move || {
                        let channel: Channel<serde_json::Value> = Channel::new(move |body| {
                            let raw = match body {
                                InvokeResponseBody::Json(s) => s,
                                InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into(),
                            };
                            if let Some(v) = super::event_payload(&raw) {
                                let _ = emitter.emit(EVENT, v);
                            }
                            Ok(())
                        });
                        let args = serde_json::json!({ "handler": channel });
                        // Without the channel the commands still work; only the phone's events
                        // (PiP, buttons, volume) don't reach the UI. The shell logs nothing.
                        let _ =
                            handle.run_mobile_plugin::<serde_json::Value>("setEventChannel", args);
                    })?;
                Ok(())
            })
            .build()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_use_the_engine_tag_style() {
        let c: MediaCommand = serde_json::from_value(serde_json::json!({
            "type": "set_session", "active": true, "title": "TEX–LSU", "subtitle": "Q4 6:52", "muted": false
        }))
        .unwrap();
        assert_eq!(c.method(), "setSession");
        let c: MediaCommand =
            serde_json::from_value(serde_json::json!({ "type": "set_pip", "allowed": true }))
                .unwrap();
        assert_eq!(c, MediaCommand::SetPip { allowed: true });
        let c: MediaCommand =
            serde_json::from_value(serde_json::json!({ "type": "set_keep_awake", "on": true }))
                .unwrap();
        assert_eq!(c.method(), "setKeepAwake");
        assert_eq!(c.payload(), serde_json::json!({ "on": true }));
        assert!(
            serde_json::from_value::<MediaCommand>(serde_json::json!({ "type": "open_url" }))
                .is_err()
        );
    }

    #[test]
    fn kotlin_payload_drops_the_tag() {
        let c = MediaCommand::SetSystemVolume { level: 7 };
        assert_eq!(c.payload(), serde_json::json!({ "level": 7 }));
        assert_eq!(MediaCommand::EnterPip.payload(), serde_json::json!({}));
        let s = MediaCommand::SetSession {
            active: true,
            title: "TEX–LSU".into(),
            subtitle: "TEX 17 · LSU 20 · Live".into(),
            muted: false,
        };
        assert_eq!(s.payload()["title"], "TEX–LSU");
        assert!(s.payload().get("type").is_none());
    }

    #[test]
    fn every_command_is_a_method_of_the_kotlin_plugin() {
        let kotlin = include_str!(
            "../gen/android/app/src/main/java/app/endzone/desktop/EndZoneMediaPlugin.kt"
        );
        for c in [
            MediaCommand::SetSession {
                active: false,
                title: String::new(),
                subtitle: String::new(),
                muted: false,
            },
            MediaCommand::SetPip { allowed: false },
            MediaCommand::EnterPip,
            MediaCommand::SetImmersive { on: false },
            MediaCommand::SetKeepAwake { on: false },
            MediaCommand::GetState,
            MediaCommand::SetSystemVolume { level: 0 },
            MediaCommand::ReleaseFocus,
            MediaCommand::RequestNotifications,
        ] {
            let method = format!("  @Command\n  fun {}(invoke: Invoke) {{", c.method());
            assert!(kotlin.contains(&method), "{method}");
        }
        // The flag that keeps the screen on goes both ways.
        for call in ["addFlags", "clearFlags"] {
            let line =
                format!("activity.window.{call}(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)");
            assert!(kotlin.contains(&line), "{line}");
        }
    }

    #[test]
    fn only_typed_json_objects_reach_the_ui() {
        assert_eq!(
            event_payload(r#"{"type":"pip","active":true}"#),
            Some(serde_json::json!({ "type": "pip", "active": true }))
        );
        assert_eq!(event_payload(r#"{"active":true}"#), None);
        assert_eq!(event_payload(r#"{"type":3}"#), None);
        assert_eq!(event_payload("not json"), None);
        assert_eq!(event_payload("[1]"), None);
    }

    #[test]
    fn long_text_is_refused() {
        let c = MediaCommand::SetSession {
            active: true,
            title: "x".repeat(MAX_TEXT + 1),
            subtitle: String::new(),
            muted: false,
        };
        assert!(c.validate().is_err());
        let ok = MediaCommand::SetSession {
            active: true,
            title: "TEX 17 · LSU 20".into(),
            subtitle: "Q4 6:52".into(),
            muted: true,
        };
        assert!(ok.validate().is_ok());
    }
}
