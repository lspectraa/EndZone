//! A channel's or playlist's public Atom feed, read with the news parser (same size, depth and
//! doctype limits). Each entry's id is `yt:video:<video id>`; YouTube sends the newest 15.

use crate::http::{encode_query, CallKind, Header, HttpRequest};
use crate::media::{feed_picture, link_clip_games, video_picture, Clip};
use crate::model::{Game, Millis};
use crate::news::parse::{parse_with_refs, ImgHint};
use crate::news::{date, sanitize::to_plain, RawItem};
use crate::sources::addon::video_id_ok;

const FEED: &str = "https://www.youtube.com/feeds/videos.xml";
const ENTRY_ID: &str = "yt:video:";
const TITLE_CHARS: usize = 200;
const NAME_CHARS: usize = 80;

#[derive(Debug, Clone, PartialEq)]
pub struct ClipFeed {
    pub title: String,
    pub clips: Vec<Clip>,
}

/// The public feed of a channel (`UC…`) or a playlist. No key, no account.
pub fn feed_request(id: &str) -> HttpRequest {
    let what = if id.starts_with("UC") {
        "channel_id"
    } else {
        "playlist_id"
    };
    HttpRequest {
        kind: CallKind::Clips,
        url: format!("{FEED}?{what}={}", encode_query(id)),
        headers: vec![Header::plain(
            "Accept",
            "application/atom+xml, application/xml;q=0.9, text/xml;q=0.9",
        )],
    }
}

fn clip(item: &RawItem, at: Millis) -> Option<Clip> {
    let vid = item
        .guid
        .strip_prefix(ENTRY_ID)
        .filter(|v| video_id_ok(v))?;
    // The entry's `media:thumbnail`, else the picture every video has.
    let image = item
        .image_urls
        .iter()
        .filter(|(_, hint)| *hint == ImgHint::Thumbnail)
        .find_map(|(url, _)| feed_picture(url, vid))
        .or_else(|| video_picture(vid));
    Some(Clip {
        id: vid.to_string(),
        title: to_plain(&item.title, TITLE_CHARS),
        duration_secs: 0,
        // Linked once today's board is known (`link_games`).
        game_id: None,
        channel: to_plain(&item.author, NAME_CHARS),
        url: Some(format!("https://www.youtube.com/watch?v={vid}")),
        video_id: Some(vid.to_string()),
        image,
        at: date::resolve(&item.published_raw, at).unwrap_or(at),
    })
}

/// Clips in feed order, or `None` when the body is not a feed. `at` is the poll time, used for
/// an entry with no usable date. Shorts (upright clips) are left out while the feed has full
/// videos too: leagues post them all day, and they would push out everything else.
pub fn parse_feed(body: &[u8], at: Millis) -> Option<ClipFeed> {
    let raw = parse_with_refs(body).ok()?;
    let is_short = |i: &RawItem| i.link.contains("/shorts/");
    let has_full = raw.items.iter().any(|i| !is_short(i));
    Some(ClipFeed {
        title: to_plain(&raw.title, NAME_CHARS),
        clips: raw
            .items
            .iter()
            .filter(|i| !(has_full && is_short(i)))
            .filter_map(|i| clip(i, at))
            .collect(),
    })
}

/// Match clip titles to today's games (ez-060). The feed itself has no board.
pub fn link_games(clips: &mut [Clip], games: &[Game], now: Millis) {
    link_clip_games(clips, games, now);
}
