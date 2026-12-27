//! Where highlight clips come from (ez-028): YouTube channels and playlists, read through their
//! public Atom feeds, so no key is needed. With the user's own Data API key the same sources are
//! asked for through the API ([`crate::media`]), and a refusal there falls back to the feed.
//!
//! Playback stays in the official embed; a feed only gives ids, titles, dates and links.

mod address;
mod book;
mod feed;
mod presets;

pub use address::{channel_in_page, page_request, read_address, source_id, ClipAddress};
pub use book::{ClipBook, ClipJob, CLIPS_EVERY_MS, MAX_PER_SOURCE};
pub use feed::{feed_request, link_games, parse_feed, ClipFeed};
pub use presets::{preset, ClipPreset, CLIP_PRESETS};

use crate::health::FetchFailure;
use crate::model::Millis;
use crate::news::FeedRun;
use serde::{Deserialize, Serialize};

/// One channel or playlist in Settings › News & clips.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ClipSourcePref {
    /// Channel id (`UC…`) or playlist id.
    pub id: String,
    /// The user's name for it. Empty shows the feed's own title.
    pub label: String,
    pub enabled: bool,
}

impl Default for ClipSourcePref {
    fn default() -> Self {
        Self {
            id: String::new(),
            label: String::new(),
            enabled: true,
        }
    }
}

impl ClipSourcePref {
    /// A source known by its id alone. A preset brings its name.
    pub fn from_id(id: &str) -> Self {
        let id = source_id(id);
        Self {
            label: preset(&id).map(|p| p.label.to_string()).unwrap_or_default(),
            id,
            enabled: true,
        }
    }
}

/// The list a new install starts with.
pub fn default_sources() -> Vec<ClipSourcePref> {
    CLIP_PRESETS
        .iter()
        .filter(|p| p.starts_on)
        .map(|p| ClipSourcePref::from_id(p.id))
        .collect()
}

/// How a source's last read went, for its row in Settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipSourceStatus {
    pub id: String,
    /// The channel's or playlist's own title, once a read gave one.
    pub title: String,
    pub state: FeedRun,
    /// Plain words, when the last read failed.
    pub reason: Option<String>,
    pub last_ok_at: Option<Millis>,
    /// Playable clips the last good read had.
    pub clips: u32,
}

/// What an address the user typed turned out to be. Nothing is saved by looking.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipSourceCheck {
    /// The id to save. Missing when the address leads to no channel or playlist.
    pub id: Option<String>,
    pub title: String,
    pub clips: u32,
    /// Why it can't be used, or can't be read right now.
    pub problem: Option<String>,
}

impl ClipSourceCheck {
    pub fn problem(id: Option<String>, why: impl Into<String>) -> Self {
        Self {
            id,
            title: String::new(),
            clips: 0,
            problem: Some(why.into()),
        }
    }

    /// The feed's answer for an id that was read from the address.
    pub fn of_feed(id: String, body: Result<&str, &FetchFailure>, now: Millis) -> Self {
        match read_feed(body, now) {
            Ok(feed) => Self {
                id: Some(id),
                title: feed.title,
                clips: feed.clips.len() as u32,
                problem: None,
            },
            Err(why) => Self::problem(Some(id), why),
        }
    }
}

/// A feed body or its failure, in words for the user.
fn read_feed(body: Result<&str, &FetchFailure>, now: Millis) -> Result<ClipFeed, String> {
    match body {
        Ok(text) => {
            parse_feed(text.as_bytes(), now).ok_or_else(|| "YouTube didn't send a feed".to_string())
        }
        Err(FetchFailure::Http { status: 404, .. }) => {
            Err("YouTube has no public feed for this channel or playlist".into())
        }
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests;
