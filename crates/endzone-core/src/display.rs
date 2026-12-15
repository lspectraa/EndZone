//! Display facts for the desktop shell (ez-002): SteamOS Game Mode detection and the
//! `--fullscreen` launch flag. There is no separate TV mode: the app looks and reads input the
//! same way everywhere, and Game Mode only decides what gamescope needs (a fullscreen window).
//!
//! Pure functions only. The shell reads three environment variables and the command line and
//! passes them in; nothing here touches the process environment, the clock or a window.

use serde::Serialize;

/// Why the shell thinks it runs in SteamOS Game Mode (or Steam's gamepad UI).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModeInfo {
    /// Game Mode or Steam's gamepad UI: the window starts fullscreen and stays fullscreen.
    pub detected: bool,
    /// The variables that matched, for Settings ("XDG_CURRENT_DESKTOP=gamescope").
    pub signals: Vec<String>,
}

/// Environment variables the detection reads. Nothing else is read.
pub const ENV_DESKTOP: &str = "XDG_CURRENT_DESKTOP";
pub const ENV_STEAM_OS: &str = "SteamOS";
pub const ENV_GAMEPAD_UI: &str = "SteamGamepadUI";

fn is_one(v: Option<String>) -> bool {
    v.is_some_and(|v| v.trim() == "1")
}

/// Detect Game Mode from the three variables (`env` returns a variable's value).
///
/// - `XDG_CURRENT_DESKTOP` lists `gamescope` (a colon-separated list, any case): the SteamOS
///   Game Mode session. Heroic uses this alone.
/// - `SteamGamepadUI=1`: Steam's gamepad UI launched the app (Game Mode, or Big Picture on a TV).
/// - `SteamOS=1` is reported but is not Game Mode by itself: Steam also sets it for
///   apps it starts from Desktop Mode, where the window manager is an ordinary desktop.
///
/// Files such as `/etc/os-release` are not read: the Flatpak sandbox hides them.
pub fn detect_game_mode(env: impl Fn(&str) -> Option<String>) -> GameModeInfo {
    let mut signals = Vec::new();
    let gamescope = env(ENV_DESKTOP).is_some_and(|v| {
        v.split(':')
            .any(|d| d.trim().eq_ignore_ascii_case("gamescope"))
    });
    if gamescope {
        signals.push(format!("{ENV_DESKTOP}=gamescope"));
    }
    let gamepad_ui = is_one(env(ENV_GAMEPAD_UI));
    if gamepad_ui {
        signals.push(format!("{ENV_GAMEPAD_UI}=1"));
    }
    if is_one(env(ENV_STEAM_OS)) {
        signals.push(format!("{ENV_STEAM_OS}=1"));
    }
    GameModeInfo {
        detected: gamescope || gamepad_ui,
        signals,
    }
}

/// Flags read from the command line.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LaunchFlags {
    /// `--fullscreen`: start fullscreen (the Steam launch-option fallback for when Game Mode
    /// isn't detected, or a TV-connected desktop).
    pub fullscreen: bool,
}

/// The flag that asks for fullscreen at startup.
pub const FLAG_FULLSCREEN: &str = "--fullscreen";

/// Read the launch flags from the arguments after the program name. Unknown arguments are
/// ignored (GTK, Steam and the desktop file may add their own). An argument that is not
/// valid UTF-8 is skipped: `std::env::args()` would panic on it, so callers pass `args_os()`.
pub fn parse_launch_args<I, S>(args: I) -> LaunchFlags
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let mut flags = LaunchFlags::default();
    for arg in args {
        let Some(arg) = arg.as_ref().to_str() else {
            continue;
        };
        if arg == FLAG_FULLSCREEN {
            flags.fullscreen = true;
        }
    }
    flags
}

/// Fullscreen the main window at startup: asked for on the command line, or Game Mode
/// (gamescope has no window shell, so a window that doesn't fullscreen itself stays small).
pub fn fullscreen_at_start(flags: LaunchFlags, game_mode: bool) -> bool {
    flags.fullscreen || game_mode
}

/// What `get_display_mode` returns to the UI.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayMode {
    pub game_mode: GameModeInfo,
    /// `--fullscreen` was on the command line.
    pub launch_fullscreen: bool,
    /// The main window is fullscreen right now.
    pub fullscreen: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| map.get(k).cloned()
    }

    #[test]
    fn a_plain_desktop_is_not_game_mode() {
        let info = detect_game_mode(env_of(&[("XDG_CURRENT_DESKTOP", "KDE")]));
        assert!(!info.detected);
        assert!(info.signals.is_empty());
        assert!(!detect_game_mode(env_of(&[])).detected);
    }

    #[test]
    fn the_gamescope_session_is_game_mode() {
        let info = detect_game_mode(env_of(&[("XDG_CURRENT_DESKTOP", "gamescope")]));
        assert!(info.detected);
        assert_eq!(info.signals, vec!["XDG_CURRENT_DESKTOP=gamescope"]);
        // A colon-separated list, any case, with spaces.
        for v in ["GameScope", "KDE:gamescope", " gamescope :x"] {
            assert!(
                detect_game_mode(env_of(&[("XDG_CURRENT_DESKTOP", v)])).detected,
                "{v}"
            );
        }
        // A desktop whose name only contains the word is not the session.
        assert!(!detect_game_mode(env_of(&[("XDG_CURRENT_DESKTOP", "notgamescope")])).detected);
    }

    #[test]
    fn steams_gamepad_ui_is_game_mode() {
        let info = detect_game_mode(env_of(&[("SteamGamepadUI", "1")]));
        assert!(info.detected);
        assert_eq!(info.signals, vec!["SteamGamepadUI=1"]);
        assert!(!detect_game_mode(env_of(&[("SteamGamepadUI", "0")])).detected);
        assert!(!detect_game_mode(env_of(&[("SteamGamepadUI", "")])).detected);
    }

    #[test]
    fn steamos_alone_is_reported_but_is_not_game_mode() {
        let info = detect_game_mode(env_of(&[("SteamOS", "1"), ("XDG_CURRENT_DESKTOP", "KDE")]));
        assert!(!info.detected, "Desktop Mode on a Deck sets SteamOS=1 too");
        assert_eq!(info.signals, vec!["SteamOS=1"]);
    }

    #[test]
    fn all_three_signals_are_listed_in_order() {
        let info = detect_game_mode(env_of(&[
            ("SteamOS", "1"),
            ("SteamGamepadUI", "1"),
            ("XDG_CURRENT_DESKTOP", "gamescope"),
        ]));
        assert!(info.detected);
        assert_eq!(
            info.signals,
            vec![
                "XDG_CURRENT_DESKTOP=gamescope",
                "SteamGamepadUI=1",
                "SteamOS=1"
            ]
        );
    }

    #[test]
    fn only_the_three_variables_are_read() {
        let asked = std::cell::RefCell::new(Vec::new());
        detect_game_mode(|k| {
            asked.borrow_mut().push(k.to_string());
            None
        });
        let mut asked = asked.into_inner();
        asked.sort();
        assert_eq!(
            asked,
            vec!["SteamGamepadUI", "SteamOS", "XDG_CURRENT_DESKTOP"]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_non_utf8_argument_is_skipped() {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;

        let bad = OsString::from_vec(vec![0xff]);
        assert!(!parse_launch_args([bad]).fullscreen);

        // The bad argument is not the flag, and it does not hide a later real one.
        let bad = OsString::from_vec(b"--fullscreen\xff".to_vec());
        let flag = OsString::from("--fullscreen");
        assert!(parse_launch_args([bad, flag]).fullscreen);
    }

    #[test]
    fn the_fullscreen_flag_is_found_anywhere_and_others_are_ignored() {
        assert!(!parse_launch_args(Vec::<String>::new()).fullscreen);
        assert!(parse_launch_args(["--fullscreen"]).fullscreen);
        assert!(parse_launch_args(["--gtk-debug", "x", "--fullscreen"]).fullscreen);
        assert!(!parse_launch_args(["--fullscreen=0", "fullscreen", "-f"]).fullscreen);
        assert!(!parse_launch_args(["--FULLSCREEN"]).fullscreen);
    }

    #[test]
    fn startup_fullscreen_follows_the_flag_or_game_mode() {
        let on = LaunchFlags { fullscreen: true };
        let off = LaunchFlags::default();
        assert!(fullscreen_at_start(on, false));
        assert!(fullscreen_at_start(off, true));
        assert!(fullscreen_at_start(on, true));
        assert!(!fullscreen_at_start(off, false));
    }

    #[test]
    fn the_display_mode_serializes_for_the_ui() {
        let d = DisplayMode {
            game_mode: detect_game_mode(env_of(&[("SteamGamepadUI", "1")])),
            launch_fullscreen: true,
            fullscreen: false,
        };
        let v = serde_json::to_value(d).unwrap();
        assert_eq!(v["gameMode"]["detected"], true);
        assert_eq!(v["gameMode"]["signals"][0], "SteamGamepadUI=1");
        assert_eq!(v["launchFullscreen"], true);
        assert_eq!(v["fullscreen"], false);
    }
}
