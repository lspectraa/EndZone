//! Sources the user adds. EndZone ships with none.
//!
//! Inputs: an HLS stream URL, an add-on manifest URL, or a local tuner lineup / M3U.
//! Playback uses a plain `url`, a `ytId`, or an `externalUrl`. Other fields on an add-on
//! result do not refuse it. Nothing here talks to the network: requests are described and
//! responses parsed.

pub mod addon;
pub mod check;
pub mod detect;
pub mod entries;
pub mod lineup;
pub mod match_book;
pub mod matching;
pub mod mpv;
pub mod url;

use crate::model::{Source, SourceKind};
use crate::open_times::Opened;
use crate::tracked::Tracked;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Authorization wording. The settings screen does not display it.
pub const AUTHORIZED_NOTICE: &str = "Only add sources you're authorized to use.";
pub const DRM_NOTICE: &str = "EndZone never bypasses DRM; protected services open in their own \
     window and the director only focuses, mutes and resizes them.";
pub const SHIPS_EMPTY: &str = "EndZone ships with no sources. Everything here was added by you.";
/// Maximum tiles on the stage.
pub const MAX_TILES: usize = 8;

/// Most extra request headers kept per stream.
pub const MAX_HEADERS: usize = 8;
/// Longest header value kept.
pub const MAX_HEADER_VALUE: usize = 512;
/// Longest label/name kept from an add-on, tuner or playlist.
pub const MAX_LABEL: usize = 80;

/// Headers a stream source may never set: they control the connection, carry credentials or
/// identify the origin. Everything that isn't a plain RFC 7230 token name is dropped too.
const FORBIDDEN_HEADERS: [&str; 14] = [
    "host",
    "cookie",
    "authorization",
    "proxy-authorization",
    "connection",
    "content-length",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    "keep-alive",
    "expect",
    "origin",
    "x-goog-api-key",
];

/// Clean extra request headers that came from an add-on or a playlist (untrusted input):
/// token-only names, no control characters or commas in values (mpv joins fields with commas),
/// no connection/credential headers, at most [`MAX_HEADERS`].
pub fn clean_headers(headers: &[(String, String)]) -> Vec<(String, String)> {
    let token = |c: char| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c);
    headers
        .iter()
        .map(|(k, v)| (k.trim(), v.trim()))
        .filter(|(k, v)| {
            !k.is_empty()
                && k.len() <= 64
                && k.chars().all(token)
                && !FORBIDDEN_HEADERS.contains(&k.to_ascii_lowercase().as_str())
                && !k.to_ascii_lowercase().starts_with("proxy-")
                && !k.to_ascii_lowercase().starts_with("sec-")
                && v.len() <= MAX_HEADER_VALUE
                && !v.chars().any(|c| c.is_control() || c == ',')
        })
        .take(MAX_HEADERS)
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

/// Trim, drop control characters and cap the length of a label from untrusted input.
pub fn clean_label(s: &str, max: usize) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(max)
        .collect()
}

/// The user's sources. Empty on first run.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceList {
    /// With a stamp, so [`match_book::MatchBook`] can tell the list it has read (ez-039).
    pub sources: Tracked<Vec<Source>>,
    #[serde(default)]
    next_id: u32,
    /// Other addresses from the same add-on channel, in the order to try them.
    /// Kept with the source so a later session can switch mirrors after one fails.
    #[serde(default)]
    mirrors: BTreeMap<String, Vec<SourceKind>>,
    /// What the user added, in their order (the fallback order). Older saves have none;
    /// [`SourceList::ensure_entries`] builds them from the channels.
    #[serde(default)]
    pub entries: Vec<entries::SourceEntry>,
    #[serde(default)]
    next_entry: u32,
    /// Game id → the stream to try first for that game.
    #[serde(default)]
    pub pins: BTreeMap<String, String>,
    /// Source id → when it was opened and what for. ADR-019, see docs/adrs/019-old-games.md.
    #[serde(default)]
    pub opened: BTreeMap<String, Opened>,
    /// Streams the user took off a tile that are still saved, such as a channel. They don't open by
    /// themselves until the user opens them again. ADR-019, see docs/adrs/019-old-games.md.
    #[serde(default)]
    pub taken_off: BTreeSet<String>,
}

impl SourceList {
    pub fn is_empty(&self) -> bool {
        self.sources.is_empty()
    }

    pub fn len(&self) -> usize {
        self.sources.len()
    }

    fn mint_id(&mut self) -> String {
        self.next_id += 1;
        format!("src-{}", self.next_id)
    }

    pub fn add(
        &mut self,
        label: String,
        kind: SourceKind,
        hint: Option<String>,
        origin: &str,
    ) -> &Source {
        let id = self.mint_id();
        self.sources.push(Source {
            id,
            label,
            kind,
            broadcast_hint: hint,
            match_text: String::new(),
            origin: origin.into(),
            linear: false,
            breaks_off: false,
        });
        self.sources.last().expect("just pushed")
    }

    /// Add a pasted HLS/HTTP URL after validation.
    pub fn add_stream_url(
        &mut self,
        input: &str,
        hint: Option<String>,
    ) -> Result<&Source, url::UrlError> {
        let p = url::validate_stream_url(input)?;
        let label = format!("HLS stream URL · {}", p.host);
        let hint = hint
            .map(|h| clean_label(&h, MAX_LABEL))
            .filter(|h| !h.is_empty());
        Ok(self.add(
            label,
            SourceKind::StreamUrl {
                url: p.url,
                headers: vec![],
            },
            hint,
            "HLS stream URL",
        ))
    }

    /// Add a stream accepted from an add-on. A kind that would not pass [`Self::sanitize`]
    /// is refused, so a saved mirror cannot enter the library through failover.
    pub fn add_addon_stream(
        &mut self,
        s: &addon::AcceptedStream,
        channel_name: &str,
    ) -> Option<&Source> {
        let kind = sanitized_mirror(&s.kind)?;
        let channel_name = clean_label(channel_name, MAX_LABEL);
        let kind_label = match kind {
            SourceKind::ProviderWindow { .. } => "Provider window",
            SourceKind::VideoEmbed { .. } => "Video embed",
            _ => "Add-on channel",
        };
        // The channel title is the game. A mirror label is only a fallback when the
        // title is too short to be one. The shell may replace this once it can see
        // the live board.
        let text = matching::channel_text_to_keep(&channel_name, "", &s.match_text, "", &[]);
        let id = {
            let source = self.add(
                format!("{kind_label} · {channel_name}"),
                kind,
                Some(channel_name),
                "Add-on manifest",
            );
            source.id.clone()
        };
        if let Some(stored) = self.sources.iter_mut().find(|src| src.id == id) {
            stored.match_text = text;
        }
        self.sources.iter().find(|src| src.id == id)
    }

    /// Mark a saved add-on stream as a linear network, or clear that mark.
    pub fn set_linear(&mut self, id: &str, linear: bool) -> bool {
        let Some(s) = self.sources.iter_mut().find(|s| s.id == id) else {
            return false;
        };
        s.linear = linear;
        true
    }

    /// Add a tuner/M3U channel. Copy-protected channels and bad URLs are refused.
    pub fn add_channel(&mut self, c: &lineup::Channel) -> Option<&Source> {
        if c.drm || url::parse_http_url(&c.url).is_err() {
            return None;
        }
        let c = &lineup::Channel {
            number: c
                .number
                .as_deref()
                .map(|n| clean_label(n, 16))
                .filter(|n| !n.is_empty()),
            name: clean_label(&c.name, MAX_LABEL),
            headers: clean_headers(&c.headers),
            ..c.clone()
        };
        let label = match &c.number {
            Some(n) => format!("Antenna tuner · ch {n}"),
            None => format!("Local tuner · {}", c.name),
        };
        let kind = if c.headers.is_empty() {
            SourceKind::Tuner {
                url: c.url.clone(),
                channel: c.number.clone().unwrap_or_default(),
                name: c.name.clone(),
            }
        } else {
            SourceKind::StreamUrl {
                url: c.url.clone(),
                headers: c.headers.clone(),
            }
        };
        Some(self.add(label, kind, Some(c.name.clone()), "Local tuner"))
    }

    /// Re-check sources and saved mirrors loaded from disk. Drop a source whose URL no
    /// longer validates, a mirror that is not an http(s) address, a video id, or a provider
    /// window, and any mirror whose source was dropped. Returns how many entries were dropped.
    pub fn sanitize(&mut self) -> usize {
        let sources_before = self.sources.len();
        let mirrors_before: usize = self.mirrors.values().map(|v| v.len()).sum();
        self.sources.retain(|s| match &s.kind {
            SourceKind::StreamUrl { url, .. }
            | SourceKind::Tuner { url, .. }
            | SourceKind::ProviderWindow { external_url: url } => url::parse_http_url(url).is_ok(),
            SourceKind::VideoEmbed { video_id } => addon::video_id_ok(video_id),
            SourceKind::Demo => true,
        });
        for s in self.sources.iter_mut() {
            s.label = clean_label(&s.label, MAX_LABEL + 32);
            if let SourceKind::StreamUrl { headers, .. } = &mut s.kind {
                *headers = clean_headers(headers);
            }
        }
        let kept: BTreeSet<String> = self.sources.iter().map(|s| s.id.clone()).collect();
        self.mirrors.retain(|id, _| kept.contains(id));
        self.opened.retain(|id, _| kept.contains(id));
        self.taken_off.retain(|id| kept.contains(id));
        for kinds in self.mirrors.values_mut() {
            let mut next = Vec::new();
            for kind in kinds.drain(..) {
                if let Some(kind) = sanitized_mirror(&kind) {
                    next.push(kind);
                }
            }
            *kinds = next;
        }
        self.mirrors.retain(|_, kinds| !kinds.is_empty());
        let mirrors_after: usize = self.mirrors.values().map(|v| v.len()).sum();
        sources_before - self.sources.len() + mirrors_before - mirrors_after
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let n = self.sources.len();
        self.sources.retain(|s| s.id != id);
        self.mirrors.remove(id);
        self.opened.remove(id);
        self.taken_off.remove(id);
        for e in &mut self.entries {
            e.channels.retain(|c| c != id);
            e.hidden.remove(id);
            e.groups.remove(id);
            e.renamed.remove(id);
        }
        self.pins.retain(|_, s| s != id);
        n != self.sources.len()
    }

    /// Remember the other addresses of this channel. An empty list clears them.
    pub fn set_mirrors(&mut self, id: &str, kinds: Vec<SourceKind>) {
        if kinds.is_empty() {
            self.mirrors.remove(id);
        } else {
            self.mirrors.insert(id.to_string(), kinds);
        }
    }

    pub fn mirrors_of(&self, id: &str) -> Vec<SourceKind> {
        self.mirrors.get(id).cloned().unwrap_or_default()
    }

    pub fn clear_mirrors(&mut self, id: &str) {
        self.mirrors.remove(id);
    }

    /// Point an existing source at a new address. The id stays, so a tile assignment does too.
    pub fn set_stream(&mut self, id: &str, kind: SourceKind, match_text: String) -> bool {
        let Some(s) = self.sources.iter_mut().find(|s| s.id == id) else {
            return false;
        };
        s.kind = kind;
        if !match_text.is_empty() {
            s.match_text = match_text;
        }
        true
    }

    pub fn get(&self, id: &str) -> Option<&Source> {
        self.sources.iter().find(|s| s.id == id)
    }

    /// Replace the text used to line this source up with a game. The address stays.
    pub fn set_match_text(&mut self, id: &str, match_text: &str) -> bool {
        let text = clean_label(match_text, 240);
        let Some(s) = self.sources.iter_mut().find(|s| s.id == id) else {
            return false;
        };
        if text.is_empty() || s.match_text == text {
            return false;
        }
        s.match_text = text;
        true
    }
}

/// Short type label for the per-tile table.
pub fn type_label(kind: &SourceKind) -> &'static str {
    match kind {
        SourceKind::StreamUrl { .. } => "HLS stream URL",
        SourceKind::VideoEmbed { .. } => "Video embed",
        SourceKind::ProviderWindow { .. } => "Provider window",
        SourceKind::Tuner { .. } => "Antenna tuner",
        SourceKind::Demo => "Demo graphics",
    }
}

/// A mirror may only be an http(s) stream, a video id, or a provider window.
/// Headers are cleaned the same way as a source the user added.
fn sanitized_mirror(kind: &SourceKind) -> Option<SourceKind> {
    match kind {
        SourceKind::StreamUrl { url, headers } => {
            url::parse_http_url(url).ok()?;
            Some(SourceKind::StreamUrl {
                url: url.clone(),
                headers: clean_headers(headers),
            })
        }
        SourceKind::ProviderWindow { external_url } => {
            url::parse_http_url(external_url).ok()?;
            Some(SourceKind::ProviderWindow {
                external_url: external_url.clone(),
            })
        }
        SourceKind::VideoEmbed { video_id } if addon::video_id_ok(video_id) => {
            Some(SourceKind::VideoEmbed {
                video_id: video_id.clone(),
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::DetectionMode;

    #[test]
    fn first_run_is_empty_with_notice() {
        let l = SourceList::default();
        assert!(l.is_empty());
        assert_eq!(
            AUTHORIZED_NOTICE,
            "Only add sources you're authorized to use."
        );
    }

    fn h(k: &str, v: &str) -> (String, String) {
        (k.to_string(), v.to_string())
    }

    #[test]
    fn untrusted_headers_are_cleaned() {
        let got = clean_headers(&[
            h("Referer", "https://example.org/"),
            h(" User-Agent ", " EndZoneTest/1.0 "),
            h("Host", "evil.example.net"),
            h("cookie", "a=b"),
            h("Authorization", "Bearer x"),
            h("Proxy-Foo", "x"),
            h("Sec-Fetch-Mode", "cors"),
            h("X-Split", "a,b"),
            h("X-Inject", "a\r\nHost: evil.example.net"),
            h("Bad Name", "x"),
            h("Bad:Name", "x"),
            h("", "x"),
            h("X-Long", &"v".repeat(MAX_HEADER_VALUE + 1)),
        ]);
        assert_eq!(
            got,
            vec![
                h("Referer", "https://example.org/"),
                h("User-Agent", "EndZoneTest/1.0")
            ]
        );
        let many: Vec<_> = (0..20).map(|i| h(&format!("X-H{i}"), "v")).collect();
        assert_eq!(clean_headers(&many).len(), MAX_HEADERS);
    }

    #[test]
    fn labels_are_trimmed_and_capped() {
        assert_eq!(clean_label("  Ch\u{0} 4.1\n ", 80), "Ch 4.1");
        assert_eq!(clean_label(&"x".repeat(500), MAX_LABEL).len(), MAX_LABEL);
    }

    #[test]
    fn channels_are_revalidated_when_added() {
        let base = lineup::Channel {
            number: Some("4.1".into()),
            name: "Ch 4.1".into(),
            url: "http://192.168.1.50:5004/auto/v4.1".into(),
            hd: true,
            drm: false,
            group: None,
            headers: vec![],
        };
        let mut l = SourceList::default();
        for url in [
            "file:///etc/passwd",
            "http://127.0.0.1:11470/stream",
            "http://u:p@192.168.1.50/auto/v4.1",
        ] {
            let c = lineup::Channel {
                url: url.into(),
                ..base.clone()
            };
            assert!(l.add_channel(&c).is_none(), "{url}");
        }
        let c = lineup::Channel {
            name: "x".repeat(300),
            headers: vec![
                h("Host", "evil.example.net"),
                h("Referer", "https://example.org/"),
            ],
            ..base.clone()
        };
        let src = l.add_channel(&c).unwrap();
        match &src.kind {
            SourceKind::StreamUrl { headers, .. } => {
                assert_eq!(headers, &vec![h("Referer", "https://example.org/")])
            }
            other => panic!("{other:?}"),
        }
        assert!(src.broadcast_hint.as_ref().unwrap().len() <= MAX_LABEL);
    }

    #[test]
    fn sources_loaded_from_disk_are_rechecked() {
        let mut l = SourceList::default();
        l.add_stream_url("https://stream.example.org/a.m3u8", None)
            .unwrap();
        // Simulate entries written by an older build or edited by hand.
        l.add(
            "old".into(),
            SourceKind::StreamUrl {
                url: "https://u:p@stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
            None,
            "HLS stream URL",
        );
        l.add(
            "hdr".into(),
            SourceKind::StreamUrl {
                url: "https://stream.example.org/b.m3u8".into(),
                headers: vec![h("Cookie", "a=b"), h("Referer", "https://example.org/")],
            },
            None,
            "HLS stream URL",
        );
        l.add(
            "vid".into(),
            SourceKind::VideoEmbed {
                video_id: "bad id/..".into(),
            },
            None,
            "Add-on manifest",
        );
        assert_eq!(l.sanitize(), 2);
        assert_eq!(l.len(), 2);
        match &l.sources[1].kind {
            SourceKind::StreamUrl { headers, .. } => assert_eq!(headers.len(), 1),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn add_validate_remove() {
        let mut l = SourceList::default();
        assert!(l.add_stream_url("magnet:?xt=1", None).is_err());
        let id = l
            .add_stream_url(
                "https://stream.example.org/live/index.m3u8",
                Some("EZN 2".into()),
            )
            .unwrap()
            .id
            .clone();
        assert_eq!(l.len(), 1);
        assert_eq!(
            l.get(&id).unwrap().label,
            "HLS stream URL · stream.example.org"
        );
        assert!(l.remove(&id));
        assert!(!l.remove(&id));
    }

    #[test]
    fn channels_and_addon_streams() {
        let mut l = SourceList::default();
        let lineup =
            lineup::parse_lineup_json(include_str!("../../fixtures/tuner/lineup.json")).unwrap();
        assert_eq!(
            l.add_channel(&lineup[0]).unwrap().label,
            "Antenna tuner · ch 4.1"
        );
        assert!(
            l.add_channel(&lineup[3]).is_none(),
            "protected channel refused"
        );
        let t = addon::parse_streams(include_str!("../../fixtures/addon/streams_tv.json")).unwrap();
        let s = l
            .add_addon_stream(&t.accepted[3], "Example 2")
            .expect("playable stream");
        assert_eq!(s.label, "Provider window · Example 2");
        assert_eq!(s.detection_mode(), DetectionMode::DataOnly);
        assert_eq!(type_label(&s.kind), "Provider window");
        // Ids are unique.
        let ids: std::collections::HashSet<_> = l.sources.iter().map(|s| &s.id).collect();
        assert_eq!(ids.len(), l.len());
    }

    #[test]
    fn saved_mirrors_are_rechecked() {
        let mut l = SourceList::default();
        let id = l
            .add_stream_url("https://example.org/main.m3u8", Some("Main".into()))
            .unwrap()
            .id
            .clone();
        l.set_mirrors(
            &id,
            vec![
                SourceKind::StreamUrl {
                    url: "file:///x".into(),
                    headers: vec![],
                },
                SourceKind::StreamUrl {
                    url: "https://example.org/a.m3u8".into(),
                    headers: vec![("X-Note".into(), "a,b".into())],
                },
            ],
        );
        l.set_mirrors(
            "gone",
            vec![SourceKind::StreamUrl {
                url: "https://example.org/gone.m3u8".into(),
                headers: vec![],
            }],
        );
        assert_eq!(l.sanitize(), 2);
        let left = l.mirrors_of(&id);
        assert_eq!(left.len(), 1);
        match &left[0] {
            SourceKind::StreamUrl { url, headers } => {
                assert_eq!(url, "https://example.org/a.m3u8");
                assert!(headers.is_empty(), "a broken header is stripped");
            }
            other => panic!("expected a stream url, got {other:?}"),
        }
        assert!(l.mirrors_of("gone").is_empty());
    }
}
