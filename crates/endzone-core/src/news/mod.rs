//! News feeds (ADR-015). The built-in table is the only place a publisher
//! feed URL is written down.

mod builtin;
pub mod config;
pub mod date;
pub mod dedup;
pub mod detect;
pub mod parse;
pub mod rank;
pub mod relevance;
pub mod sanitize;
pub mod schedule;
pub mod store;
pub mod url;

pub use builtin::{by_id, feed_key, user_feed_id, BuiltinFeed, BUILTIN_FEEDS};
pub use detect::{detect, failed_check, DetectedKind, FeedCheck};
pub use parse::{parse, ParseError, RawFeed, RawItem, MAX_FEED_BYTES, MAX_ITEMS_PER_FEED};

use parse::RawItem as Parsed;
use sanitize::to_plain;
use serde::{Deserialize, Serialize};
use url::{canonical_key, clean_image, clean_link};

use crate::model::{Millis, Sport};

/// Headlines kept on the live snapshot. Spare panels take as many as their height holds.
pub const SNAPSHOT_HEADLINES: usize = 24;

/// One headline, stored and returned by `get_news`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub id: String,
    pub feed_id: String,
    pub source: String,
    pub builtin: bool,
    pub headline: String,
    pub teaser: Option<String>,
    pub author: Option<String>,
    pub categories: Vec<String>,
    pub via: Option<String>,
    pub at: Millis,
    pub at_from_feed: bool,
    pub first_seen: Millis,
    pub url: Option<String>,
    pub image: Option<String>,
    pub sport: Option<Sport>,
    pub teams: Vec<String>,
    /// The part of `teams` the confidence rule kept (`relevance`, ez-012), in the same order.
    /// Only these draw a team logo on the generated thumbnail. Empty on older saves until the
    /// next annotate.
    #[serde(default)]
    pub teams_confident: Vec<String>,
    pub game_id: Option<String>,
    pub also_in: Vec<String>,
    /// Publisher guid, when the feed had one. Dedup uses it inside one feed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guid: Option<String>,
    /// Set when a higher feed already carries this story. The item stays in the
    /// store so a source filter can still find it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dup_of: Option<String>,
}

/// What the one-hertz snapshot carries. No teaser, author or categories: the summary
/// card loads those with `get_news`. `image` is a local `ezimg:` URL or absent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsCard {
    pub id: String,
    pub source: String,
    pub builtin: bool,
    pub headline: String,
    pub at: Millis,
    pub image: Option<String>,
    pub sport: Option<Sport>,
    pub teams: Vec<String>,
    /// Confident teams (see [`NewsItem::teams_confident`]).
    #[serde(default)]
    pub teams_confident: Vec<String>,
    pub game_id: Option<String>,
    pub your_team: bool,
    pub on_tile: Option<u8>,
    pub also_in: u8,
}

/// How a feed looks on Manage feeds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FeedRun {
    Working,
    Failing,
    Paused,
    Checking,
    New,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedStatusView {
    pub id: String,
    pub label: String,
    pub host: String,
    pub builtin: bool,
    pub enabled: bool,
    pub sport: Option<Sport>,
    pub team: Option<String>,
    pub order: u16,
    pub state: FeedRun,
    pub reason: Option<String>,
    pub last_ok_at: Option<Millis>,
    pub items: u32,
    pub has_images: bool,
}

impl NewsCard {
    pub fn from_item(
        item: &NewsItem,
        image: Option<String>,
        your_team: bool,
        on_tile: Option<u8>,
    ) -> Self {
        Self {
            id: item.id.clone(),
            source: item.source.clone(),
            builtin: item.builtin,
            headline: item.headline.clone(),
            at: item.at,
            image,
            sport: item.sport,
            teams: item.teams.clone(),
            teams_confident: item.teams_confident.clone(),
            game_id: item.game_id.clone(),
            your_team,
            on_tile,
            also_in: item.also_in.len().min(255) as u8,
        }
    }
}

/// The feed a raw item belongs to. The label is the attribution line.
pub struct ItemFeed<'a> {
    pub id: &'a str,
    pub label: &'a str,
    pub feed_url: &'a str,
    pub site_link: &'a str,
    pub builtin: bool,
    pub sport: Option<Sport>,
}

pub fn item_from_raw(raw: &Parsed, feed: &ItemFeed<'_>, now: Millis) -> Option<NewsItem> {
    let headline = to_plain(&raw.title, 200);
    if headline.is_empty() {
        return None;
    }
    // Relative links resolve against the feed's site link; a missing or relative one falls
    // back to the feed URL.
    let base = if crate::sources::url::parse_http_url(feed.site_link).is_ok() {
        feed.site_link
    } else {
        feed.feed_url
    };
    let url = clean_link(&raw.link, base);
    let image = raw
        .image_urls
        .iter()
        .find_map(|(u, _)| clean_image(u, base));
    let (at, at_from_feed) = match date::resolve(&raw.published_raw, now) {
        Some(ms) => (ms, true),
        None => (now, false),
    };
    let material = if !raw.guid.trim().is_empty() {
        format!("{}\n{}", feed.id, raw.guid.trim())
    } else if let Some(link) = &url {
        format!("{}\n{}", feed.id, canonical_key(link))
    } else if at_from_feed {
        format!("{}\n{headline}\n{at}", feed.id)
    } else {
        // No guid, link or date: the headline alone, so the next poll finds the same story
        // instead of adding a copy stamped with its own "now" (Dec 10 audit E4).
        format!("{}\n{headline}", feed.id)
    };
    let categories = raw
        .categories
        .iter()
        .filter_map(|c| {
            let t = to_plain(c, 40);
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        })
        .take(8)
        .collect();
    Some(NewsItem {
        id: format!("{:032x}", fnv128(&material)),
        feed_id: feed.id.to_string(),
        source: feed.label.to_string(),
        builtin: feed.builtin,
        teaser: sanitize::teaser(&raw.description_html, &headline),
        author: optional_plain(&raw.author, 80),
        categories,
        via: via_label(raw, feed.label),
        headline,
        at,
        at_from_feed,
        first_seen: now,
        url,
        image,
        sport: feed.sport,
        teams: Vec::new(),
        teams_confident: Vec::new(),
        game_id: None,
        also_in: Vec::new(),
        guid: {
            let g = raw.guid.trim();
            if g.is_empty() {
                None
            } else {
                Some(g.to_string())
            }
        },
        dup_of: None,
    })
}

fn optional_plain(s: &str, cap: usize) -> Option<String> {
    let t = to_plain(s, cap);
    if t.is_empty() {
        None
    } else {
        Some(t)
    }
}

fn via_label(raw: &Parsed, label: &str) -> Option<String> {
    let pick = if differs(&raw.source_name, label) {
        raw.source_name.as_str()
    } else if differs(&raw.publisher, label) {
        raw.publisher.as_str()
    } else {
        return None;
    };
    optional_plain(pick, 80)
}

fn differs(value: &str, label: &str) -> bool {
    !value.trim().is_empty() && !value.trim().eq_ignore_ascii_case(label.trim())
}

fn fnv128(data: &str) -> u128 {
    let mut hash = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58d_u128;
    for b in data.bytes() {
        hash ^= u128::from(b);
        hash = hash.wrapping_mul(0x0000_0000_0100_0000_0000_0000_0000_013B);
    }
    hash
}
