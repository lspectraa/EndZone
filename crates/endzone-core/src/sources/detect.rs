//! What did the user paste or drop? One pure function per input, used by the single paste box
//! in Settings › Sources. Nothing here fetches: a URL is only classified by its shape. The shell
//! may look at a fetched body afterwards with [`looks_like_channel_list`].

use super::entries::EntryKind;
use super::lineup::{self, Channel};
use super::url::{self, StreamHint, UrlError};
use serde::{Deserialize, Serialize};

/// What the paste box found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetectedKind {
    /// Playlist text (`#EXTM3U` / `#EXTINF` lines), pasted or from a dropped file.
    M3uText,
    /// The address of a playlist (`.m3u`, or a playlist-style query).
    PlaylistUrl,
    /// An add-on manifest address, or an add-on install link turned into one.
    Addon,
    /// One stream address.
    StreamLink,
    /// An antenna tuner on the home network (an address like 192.168.1.20).
    Tuner,
    /// Nothing usable. `problem` says why and what to do.
    Unknown,
}

impl DetectedKind {
    /// The entry this becomes when saved.
    pub fn entry_kind(self) -> Option<EntryKind> {
        match self {
            Self::M3uText | Self::PlaylistUrl => Some(EntryKind::Playlist),
            Self::Addon => Some(EntryKind::Addon),
            Self::StreamLink => Some(EntryKind::StreamLink),
            Self::Tuner => Some(EntryKind::Tuner),
            Self::Unknown => None,
        }
    }
}

/// One line of the preview's checks ("Address looks right", "3 channels skipped").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub ok: bool,
    pub text: String,
}

/// A plain-language problem with the next step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub reason: String,
    pub next_step: String,
}

/// Channel group and how many channels are in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupCount {
    pub name: String,
    pub count: usize,
}

/// What a playlist holds, before it is saved.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistPreview {
    /// Channels that will be saved.
    pub channels: usize,
    /// Lines `parse_m3u` could not read (no address, bad address).
    pub skipped: usize,
    /// Copy-protected channels, never saved.
    pub protected: usize,
    pub groups: Vec<GroupCount>,
    /// The first few channel names, for the preview.
    pub first: Vec<String>,
}

/// How many channel names the preview lists.
pub const PREVIEW_FIRST: usize = 6;
/// Channels without a group are shown under this name.
pub const NO_GROUP: &str = "No group";

/// The paste box's answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Detection {
    pub kind: DetectedKind,
    /// The cleaned address (manifest URL for an add-on install link, `host[:port]` for a tuner).
    /// Empty for playlist text.
    pub address: String,
    /// Host shown in the preview ("example.com").
    pub host: String,
    /// A name to start with. The user can change it before saving.
    pub name: String,
    pub checks: Vec<Check>,
    pub playlist: Option<PlaylistPreview>,
    pub problem: Option<Problem>,
}

impl Detection {
    fn unknown(reason: &str, next_step: &str) -> Self {
        Self {
            kind: DetectedKind::Unknown,
            address: String::new(),
            host: String::new(),
            name: String::new(),
            checks: vec![],
            playlist: None,
            problem: Some(Problem {
                reason: reason.into(),
                next_step: next_step.into(),
            }),
        }
    }

    fn found(kind: DetectedKind, address: String, host: String, name: String) -> Self {
        Self {
            kind,
            address,
            host,
            name,
            checks: vec![],
            playlist: None,
            problem: None,
        }
    }

    fn check(mut self, ok: bool, text: impl Into<String>) -> Self {
        self.checks.push(Check {
            ok,
            text: text.into(),
        });
        self
    }
}

/// Count channels, groups and skipped lines in playlist text.
pub fn preview_m3u(text: &str) -> (PlaylistPreview, Vec<Channel>) {
    let parsed = lineup::parse_m3u(text);
    let protected = parsed.channels.iter().filter(|c| c.drm).count();
    let usable: Vec<Channel> = parsed
        .channels
        .into_iter()
        .filter(|c| !c.drm && url::parse_http_url(&c.url).is_ok())
        .collect();
    let mut groups: Vec<GroupCount> = Vec::new();
    for c in &usable {
        let name = c
            .group
            .as_deref()
            .map(str::trim)
            .filter(|g| !g.is_empty())
            .unwrap_or(NO_GROUP);
        match groups.iter_mut().find(|g| g.name == name) {
            Some(g) => g.count += 1,
            None => groups.push(GroupCount {
                name: name.to_string(),
                count: 1,
            }),
        }
    }
    let first = usable
        .iter()
        .take(PREVIEW_FIRST)
        .map(|c| c.name.clone())
        .collect();
    (
        PlaylistPreview {
            channels: usable.len(),
            skipped: parsed.skipped,
            protected,
            groups,
            first,
        },
        usable,
    )
}

fn has_m3u_lines(text: &str) -> bool {
    text.lines().any(|l| {
        let l = l.trim_start();
        l.starts_with("#EXTM3U") || l.starts_with("#EXTINF")
    })
}

/// A fetched body is a channel list (an IPTV-style playlist), not one HLS stream's own
/// playlist. HLS media and master playlists carry `#EXT-X-` tags; a channel list does not.
pub fn looks_like_channel_list(body: &str) -> bool {
    if !body.contains("#EXTINF") {
        return false;
    }
    let hls = [
        "#EXT-X-TARGETDURATION",
        "#EXT-X-STREAM-INF",
        "#EXT-X-MEDIA-SEQUENCE",
        "#EXT-X-PLAYLIST-TYPE",
        "#EXT-X-KEY",
        "#EXT-X-MAP",
    ];
    if hls.iter().any(|t| body.contains(t)) {
        return false;
    }
    !lineup::parse_m3u(body).channels.is_empty()
}

fn playlist_text(text: &str, name: &str) -> Detection {
    let (preview, _) = preview_m3u(text);
    let mut d = Detection::found(
        DetectedKind::M3uText,
        String::new(),
        String::new(),
        name.to_string(),
    );
    if preview.channels == 0 {
        d.problem = Some(Problem {
            reason: "The playlist has no channels EndZone can play.".into(),
            next_step: "Check that each channel line is followed by an http:// or https:// \
                        address, then paste it again."
                .into(),
        });
        d = d.check(false, "No playable channels");
    } else {
        d = d.check(
            true,
            format!(
                "{} channel{} in {} group{}",
                preview.channels,
                plural(preview.channels),
                preview.groups.len(),
                plural(preview.groups.len())
            ),
        );
    }
    if preview.skipped > 0 {
        d = d.check(
            false,
            format!(
                "{} line{} skipped (no usable address)",
                preview.skipped,
                plural(preview.skipped)
            ),
        );
    }
    if preview.protected > 0 {
        d = d.check(
            false,
            format!(
                "{} copy-protected channel{} left out",
                preview.protected,
                plural(preview.protected)
            ),
        );
    }
    d.playlist = Some(preview);
    d
}

fn plural(n: usize) -> &'static str {
    if n == 1 {
        ""
    } else {
        "s"
    }
}

fn url_problem(e: &UrlError) -> Detection {
    let next = match e {
        UrlError::Scheme(_) => "Paste an address that starts with http:// or https://.",
        UrlError::Credentials => {
            "Remove the user name and password from the address. If the source needs them, \
             use the link it gives you after signing in."
        }
        UrlError::LocalStreamingServer => {
            "Use the add-on's own address (it ends in /manifest.json) instead."
        }
        UrlError::NotManifest => "Copy the add-on's install link; it ends in /manifest.json.",
        _ => "Copy the full address again and paste it here.",
    };
    Detection::unknown(&e.to_string(), next)
}

/// `host` or `host:port` with nothing else: a tuner on the home network.
fn bare_host(s: &str) -> Option<String> {
    if s.contains("://") || s.contains('/') || s.contains(char::is_whitespace) {
        return None;
    }
    let p = url::parse_http_url(&format!("http://{s}")).ok()?;
    let host_like = p.is_local || p.host.ends_with(".local") || p.host.ends_with(".lan");
    host_like.then(|| match p.port {
        Some(port) => format!("{}:{port}", p.host),
        None => p.host,
    })
}

fn is_playlist_path(p: &url::ParsedUrl) -> bool {
    let path = p.path.to_ascii_lowercase();
    let query = p
        .url
        .split_once('?')
        .map(|(_, q)| q.to_ascii_lowercase())
        .unwrap_or_default();
    path.ends_with(".m3u")
        || path.ends_with("/get.php")
        || path.ends_with("/playlist")
        || query.split('&').any(|kv| {
            matches!(
                kv,
                "type=m3u" | "type=m3u_plus" | "output=m3u" | "format=m3u"
            )
        })
}

/// Classify what the user pasted into the paste box.
pub fn detect_paste(text: &str) -> Detection {
    let t = text.trim();
    if t.is_empty() {
        return Detection::unknown(
            "Nothing to add yet.",
            "Paste a link, an add-on address or playlist text, or drop a .m3u file.",
        );
    }
    if has_m3u_lines(t) {
        return playlist_text(t, "Pasted playlist");
    }
    if t.lines().count() > 1 {
        return Detection::unknown(
            "That doesn't look like a link or a playlist.",
            "Paste one address at a time, or playlist text that starts with #EXTM3U.",
        );
    }
    if let Some(rest) = t.strip_prefix("stremio://") {
        let https = format!("https://{rest}");
        return match url::validate_manifest_url(&https) {
            Ok((p, _)) => Detection::found(DetectedKind::Addon, p.url, p.host.clone(), p.host)
                .check(true, "Add-on link turned into its https:// address")
                .check(true, "Address ends in /manifest.json"),
            Err(e) => url_problem(&e),
        };
    }
    if let Some(host) = bare_host(t) {
        return Detection::found(
            DetectedKind::Tuner,
            host.clone(),
            host,
            "Antenna tuner".into(),
        )
        .check(true, "Address is on your home network");
    }
    if !t.contains("://") {
        return Detection::unknown(
            "That doesn't look like a link or a playlist.",
            "Paste the full address starting with http:// or https://, or drop a .m3u file.",
        );
    }
    let p = match url::parse_http_url(t) {
        Ok(p) => p,
        Err(e) => return url_problem(&e),
    };
    if p.path.ends_with("/manifest.json") {
        return Detection::found(DetectedKind::Addon, p.url, p.host.clone(), p.host)
            .check(true, "Address ends in /manifest.json");
    }
    if is_playlist_path(&p) {
        let host = p.host.clone();
        return Detection::found(DetectedKind::PlaylistUrl, p.url, host.clone(), host)
            .check(true, "Looks like a playlist address");
    }
    if p.is_local && p.path == "/" {
        let host = match p.port {
            Some(port) => format!("{}:{port}", p.host),
            None => p.host.clone(),
        };
        return Detection::found(
            DetectedKind::Tuner,
            host.clone(),
            host,
            "Antenna tuner".into(),
        )
        .check(true, "Address is on your home network");
    }
    let hint = match p.hint {
        StreamHint::Hls => "Looks like an HLS stream (.m3u8)",
        StreamHint::MpegTs => "Looks like an MPEG-TS stream; it may need mpv",
        StreamHint::Progressive => "Looks like a video file",
        StreamHint::Unknown => "Stream type not obvious from the address; the player will try HLS",
    };
    let ok = !matches!(p.hint, StreamHint::Unknown);
    let host = p.host.clone();
    Detection::found(DetectedKind::StreamLink, p.url, host.clone(), host).check(ok, hint)
}

/// Read the paste as a type the user picked ("pick the type"). The same checks apply; a paste
/// that cannot be that type comes back as `Unknown` with the reason.
pub fn detect_as(text: &str, kind: DetectedKind) -> Detection {
    let t = text.trim();
    let auto = detect_paste(t);
    if auto.kind == kind || kind == DetectedKind::Unknown {
        return auto;
    }
    match kind {
        DetectedKind::M3uText => {
            if has_m3u_lines(t) {
                playlist_text(t, "Pasted playlist")
            } else {
                Detection::unknown(
                    "That isn't playlist text.",
                    "Playlist text starts with #EXTM3U and has #EXTINF lines.",
                )
            }
        }
        DetectedKind::PlaylistUrl | DetectedKind::StreamLink => match url::parse_http_url(t) {
            Ok(p) => {
                let host = p.host.clone();
                Detection::found(kind, p.url, host.clone(), host)
                    .check(true, "Saved as the type you picked")
            }
            Err(e) => url_problem(&e),
        },
        DetectedKind::Addon => {
            let raw = t
                .strip_prefix("stremio://")
                .map(|r| format!("https://{r}"))
                .unwrap_or_else(|| t.to_string());
            match url::validate_manifest_url(&raw) {
                Ok((p, _)) => Detection::found(kind, p.url, p.host.clone(), p.host)
                    .check(true, "Address ends in /manifest.json"),
                Err(e) => url_problem(&e),
            }
        }
        DetectedKind::Tuner => {
            let host = t
                .trim_start_matches("http://")
                .trim_start_matches("https://")
                .trim_end_matches('/');
            match lineup::discover_request(host) {
                Ok(_) if !host.contains('/') => Detection::found(
                    kind,
                    host.to_string(),
                    host.to_string(),
                    "Antenna tuner".into(),
                )
                .check(true, "Saved as the type you picked"),
                _ => Detection::unknown(
                    "That isn't a tuner address.",
                    "Enter the tuner's address on your network, like 192.168.1.20.",
                ),
            }
        }
        DetectedKind::Unknown => auto,
    }
}

/// A file dropped on the paste box. Only `.m3u` / `.m3u8` playlists are read.
pub fn detect_file(file_name: &str, text: &str) -> Detection {
    let lower = file_name.trim().to_ascii_lowercase();
    if !(lower.ends_with(".m3u") || lower.ends_with(".m3u8")) {
        return Detection::unknown(
            "Only .m3u and .m3u8 playlist files can be dropped here.",
            "Drop a playlist file, or paste its address instead.",
        );
    }
    if !has_m3u_lines(text) {
        return Detection::unknown(
            "That file has no channels in it.",
            "Open it in a text editor: a playlist starts with #EXTM3U and has #EXTINF lines.",
        );
    }
    let stem = file_name
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(file_name)
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(file_name);
    let name = super::clean_label(stem, super::MAX_LABEL);
    let name = if name.is_empty() {
        "Dropped playlist".to_string()
    } else {
        name
    };
    playlist_text(text, &name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const M3U: &str = "#EXTM3U\n\
        #EXTINF:-1 tvg-id=\"a\" group-title=\"Sports\",Example Sports 1\n\
        https://live.example.com/one.m3u8\n\
        #EXTINF:-1 group-title=\"Sports\",Example Sports 2\n\
        https://live.example.com/two.m3u8\n\
        #EXTINF:-1 group-title=\"News\",Example News\n\
        https://live.example.com/news.m3u8\n\
        #EXTINF:-1,Broken entry\n\
        not a url\n";

    #[test]
    fn playlist_text_is_previewed_with_groups_and_skipped_lines() {
        let d = detect_paste(M3U);
        assert_eq!(d.kind, DetectedKind::M3uText);
        let p = d.playlist.expect("preview");
        assert_eq!(p.channels, 3);
        assert_eq!(p.skipped, 1);
        assert_eq!(
            p.groups,
            vec![
                GroupCount {
                    name: "Sports".into(),
                    count: 2
                },
                GroupCount {
                    name: "News".into(),
                    count: 1
                }
            ]
        );
        assert_eq!(p.first[0], "Example Sports 1");
        assert!(d
            .checks
            .iter()
            .any(|c| !c.ok && c.text.contains("1 line skipped")));
        assert!(d.problem.is_none());
    }

    #[test]
    fn a_playlist_address_is_a_playlist() {
        let d = detect_paste("https://lists.example.com/my/list.m3u");
        assert_eq!(d.kind, DetectedKind::PlaylistUrl);
        assert_eq!(d.host, "lists.example.com");
        let d = detect_paste("https://lists.example.com/get.php?username=u&type=m3u_plus");
        assert_eq!(d.kind, DetectedKind::PlaylistUrl);
    }

    #[test]
    fn an_addon_manifest_and_a_stremio_link_are_addons() {
        let d = detect_paste("https://addon.example.com/abc/manifest.json");
        assert_eq!(d.kind, DetectedKind::Addon);
        assert_eq!(d.address, "https://addon.example.com/abc/manifest.json");
        let d = detect_paste("stremio://addon.example.com/abc/manifest.json");
        assert_eq!(d.kind, DetectedKind::Addon);
        assert_eq!(d.address, "https://addon.example.com/abc/manifest.json");
        let bad = detect_paste("stremio://addon.example.com/abc");
        assert_eq!(bad.kind, DetectedKind::Unknown);
        assert!(bad.problem.unwrap().next_step.contains("manifest.json"));
    }

    #[test]
    fn a_plain_stream_address_is_a_stream_link() {
        let d = detect_paste("https://live.example.com/game/index.m3u8?token=abc");
        assert_eq!(d.kind, DetectedKind::StreamLink);
        assert!(d.checks[0].ok);
        let d = detect_paste("https://live.example.com/watch");
        assert_eq!(d.kind, DetectedKind::StreamLink);
        assert!(!d.checks[0].ok, "type not obvious is flagged");
    }

    #[test]
    fn a_home_network_address_is_a_tuner() {
        for s in [
            "192.168.1.20",
            "192.168.1.20:5004",
            "http://10.0.0.5/",
            "tuner.local",
        ] {
            let d = detect_paste(s);
            assert_eq!(d.kind, DetectedKind::Tuner, "{s}");
        }
        assert_eq!(
            detect_paste("192.168.1.20:5004").address,
            "192.168.1.20:5004"
        );
        // A stream on a local relay is still a stream.
        assert_eq!(
            detect_paste("http://192.168.1.20/live/ch4.m3u8").kind,
            DetectedKind::StreamLink
        );
    }

    #[test]
    fn garbage_and_empty_get_a_reason_and_a_next_step() {
        for s in [
            "",
            "   ",
            "hello there",
            "ftp://files.example.com/x",
            "two\nlines",
        ] {
            let d = detect_paste(s);
            assert_eq!(d.kind, DetectedKind::Unknown, "{s:?}");
            let p = d.problem.expect("problem");
            assert!(!p.reason.is_empty() && !p.next_step.is_empty());
        }
        let creds = detect_paste("https://user:pw@live.example.com/a.m3u8");
        assert_eq!(creds.kind, DetectedKind::Unknown);
    }

    #[test]
    fn a_dropped_playlist_file_is_read_and_other_files_are_refused() {
        let d = detect_file("My Channels.m3u8", M3U);
        assert_eq!(d.kind, DetectedKind::M3uText);
        assert_eq!(d.name, "My Channels");
        assert_eq!(d.playlist.unwrap().channels, 3);
        let wrong = detect_file("notes.txt", M3U);
        assert_eq!(wrong.kind, DetectedKind::Unknown);
        let empty = detect_file("empty.m3u", "just words");
        assert_eq!(empty.kind, DetectedKind::Unknown);
    }

    #[test]
    fn picking_the_type_rereads_the_paste() {
        let d = detect_as("https://live.example.com/watch", DetectedKind::PlaylistUrl);
        assert_eq!(d.kind, DetectedKind::PlaylistUrl);
        let d = detect_as("hello", DetectedKind::Addon);
        assert_eq!(d.kind, DetectedKind::Unknown);
        let d = detect_as("192.168.1.9", DetectedKind::Tuner);
        assert_eq!(d.kind, DetectedKind::Tuner);
    }

    #[test]
    fn a_channel_list_body_is_told_apart_from_an_hls_playlist() {
        assert!(looks_like_channel_list(M3U));
        let hls = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg1.ts\n";
        assert!(!looks_like_channel_list(hls));
        assert!(!looks_like_channel_list("<html></html>"));
    }
}
