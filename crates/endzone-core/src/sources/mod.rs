//! Sources the user adds. EndZone ships with none (ADR-003).
//!
//! Inputs: an HLS stream URL, an add-on manifest URL (only `url` / `ytId` / `externalUrl`
//! streams), or a local tuner lineup / M3U. Nothing here talks to the network: requests are
//! described and responses parsed.

pub mod addon;
pub mod lineup;
pub mod matching;
pub mod mpv;
pub mod url;

use crate::model::{Source, SourceKind};
use serde::{Deserialize, Serialize};

/// Shown persistently in the sources panel and on first run.
pub const AUTHORIZED_NOTICE: &str = "Only add sources you're authorized to use.";
pub const DRM_NOTICE: &str = "EndZone never bypasses DRM; protected services open in their own \
     window and the director only focuses, mutes and resizes them.";
pub const SHIPS_EMPTY: &str = "EndZone ships with no sources. Everything here was added by you.";
/// Account import is intentionally unavailable (explicit sign-in may come later).
pub const ACCOUNT_IMPORT_AVAILABLE: bool = false;
/// Maximum tiles on the stage.
pub const MAX_TILES: usize = 8;

/// The user's sources. Empty on first run.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceList {
    pub sources: Vec<Source>,
    #[serde(default)]
    next_id: u32,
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
            origin: origin.into(),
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

    /// Add a stream accepted from an add-on.
    pub fn add_addon_stream(&mut self, s: &addon::AcceptedStream, channel_name: &str) -> &Source {
        let kind_label = match s.kind {
            SourceKind::ProviderWindow { .. } => "Provider window",
            SourceKind::VideoEmbed { .. } => "Video embed",
            _ => "Add-on channel",
        };
        self.add(
            format!("{kind_label} · {channel_name}"),
            s.kind.clone(),
            Some(channel_name.to_string()),
            "Add-on manifest",
        )
    }

    /// Add a tuner/M3U channel. Copy-protected channels are refused.
    pub fn add_channel(&mut self, c: &lineup::Channel) -> Option<&Source> {
        if c.drm {
            return None;
        }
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

    pub fn remove(&mut self, id: &str) -> bool {
        let n = self.sources.len();
        self.sources.retain(|s| s.id != id);
        n != self.sources.len()
    }

    pub fn get(&self, id: &str) -> Option<&Source> {
        self.sources.iter().find(|s| s.id == id)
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
        const { assert!(!ACCOUNT_IMPORT_AVAILABLE) };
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
        let s = l.add_addon_stream(&t.accepted[3], "Example 2");
        assert_eq!(s.label, "Provider window · Example 2");
        assert_eq!(s.detection_mode(), DetectionMode::DataOnly);
        assert_eq!(type_label(&s.kind), "Provider window");
        // Ids are unique.
        let ids: std::collections::HashSet<_> = l.sources.iter().map(|s| &s.id).collect();
        assert_eq!(ids.len(), l.len());
    }
}
