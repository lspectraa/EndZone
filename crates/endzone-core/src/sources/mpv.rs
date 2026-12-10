//! mpv as a subprocess player backend (ADR-004): one mpv window per tile, controlled over its
//! JSON IPC socket. This module only *builds* the command line and IPC messages (pure, tested);
//! the shell decides whether to spawn. Embedded libmpv rendering is deferred.

use super::url::{parse_http_url, UrlError};
use serde_json::json;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MpvLaunch {
    pub program: String,
    pub args: Vec<String>,
    pub ipc_path: String,
}

/// IPC socket path for a tile (named pipe on Windows, Unix socket elsewhere).
pub fn ipc_path(tile: u8, windows: bool, tmp_dir: &str) -> String {
    if windows {
        format!(r"\\.\pipe\endzone-mpv-{tile}")
    } else {
        format!("{}/endzone-mpv-{tile}.sock", tmp_dir.trim_end_matches('/'))
    }
}

/// Build the mpv command for a tile. Headers go through [`super::clean_headers`] (token names,
/// no commas or control characters, since mpv's `--http-header-fields` is comma-separated).
pub fn launch(
    tile: u8,
    url: &str,
    headers: &[(String, String)],
    muted: bool,
    small: bool,
    ipc: &str,
) -> Result<MpvLaunch, UrlError> {
    let parsed = parse_http_url(url)?;
    let mut args = vec![
        "--no-terminal".to_string(),
        "--force-window=immediate".to_string(),
        "--keep-open=no".to_string(),
        format!("--title=EndZone tile {}", tile + 1),
        format!("--input-ipc-server={ipc}"),
        format!("--mute={}", if muted { "yes" } else { "no" }),
        "--cache=yes".to_string(),
        "--demuxer-max-bytes=50MiB".to_string(),
    ];
    if small {
        // Ask for ≤720p on non-featured tiles (adaptive streams only).
        args.push("--ytdl-format=bestvideo[height<=720]+bestaudio/best[height<=720]".into());
        args.push("--hls-bitrate=min".into());
    }
    let fields: Vec<String> = super::clean_headers(headers)
        .iter()
        .map(|(k, v)| format!("{k}: {v}"))
        .collect();
    if !fields.is_empty() {
        args.push(format!("--http-header-fields={}", fields.join(",")));
    }
    args.push("--".into());
    args.push(parsed.url);
    Ok(MpvLaunch {
        program: "mpv".into(),
        args,
        ipc_path: ipc.to_string(),
    })
}

/// `{"command": ["set_property", "mute", true]}` + newline.
pub fn ipc_set_mute(muted: bool) -> String {
    format!(
        "{}\n",
        json!({ "command": ["set_property", "mute", muted] })
    )
}

pub fn ipc_set_volume(volume: u8) -> String {
    format!(
        "{}\n",
        json!({ "command": ["set_property", "volume", volume.min(100)] })
    )
}

pub fn ipc_quit() -> String {
    format!("{}\n", json!({ "command": ["quit"] }))
}

/// Request a screenshot to a file (for scorebug sampling of decoded tuner streams).
pub fn ipc_screenshot(path: &str) -> String {
    format!(
        "{}\n",
        json!({ "command": ["screenshot-to-file", path, "video"] })
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_command() {
        let ipc = ipc_path(2, false, "/tmp/");
        assert_eq!(ipc, "/tmp/endzone-mpv-2.sock");
        assert_eq!(ipc_path(0, true, ""), r"\\.\pipe\endzone-mpv-0");
        let l = launch(
            2,
            "http://192.168.1.50:5004/auto/v4.1",
            &[
                ("Referer".into(), "https://example.org/".into()),
                ("X-Bad".into(), "a,b".into()),
            ],
            true,
            true,
            &ipc,
        )
        .unwrap();
        assert_eq!(l.program, "mpv");
        assert!(l.args.contains(&"--mute=yes".to_string()));
        assert!(l.args.contains(&"--title=EndZone tile 3".to_string()));
        assert!(l
            .args
            .contains(&"--http-header-fields=Referer: https://example.org/".to_string()));
        assert_eq!(l.args.last().unwrap(), "http://192.168.1.50:5004/auto/v4.1");
        assert_eq!(
            l.args[l.args.len() - 2],
            "--",
            "URL can't be read as an option"
        );
        assert!(launch(0, "file:///tmp/x", &[], false, false, &ipc).is_err());
    }

    #[test]
    fn ipc_messages() {
        assert_eq!(
            ipc_set_mute(true),
            "{\"command\":[\"set_property\",\"mute\",true]}\n"
        );
        assert_eq!(
            ipc_set_volume(150),
            "{\"command\":[\"set_property\",\"volume\",100]}\n"
        );
        assert_eq!(ipc_quit(), "{\"command\":[\"quit\"]}\n");
        assert!(ipc_screenshot("/tmp/a.png").contains("screenshot-to-file"));
    }
}
