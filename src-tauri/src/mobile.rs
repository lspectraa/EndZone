//! Phone-only native bridge: one IPC command (`mobile_media`) for the Android media plugin
//! (background audio session, picture-in-picture, immersive mode, insets, system media volume).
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
    /// Picture-in-picture state, insets, system media volume, notification permission.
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
            MediaCommand::GetState => "getState",
            MediaCommand::SetSystemVolume { .. } => "setSystemVolume",
            MediaCommand::ReleaseFocus => "releaseFocus",
            MediaCommand::RequestNotifications => "requestNotifications",
        }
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
        assert!(
            serde_json::from_value::<MediaCommand>(serde_json::json!({ "type": "open_url" }))
                .is_err()
        );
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
