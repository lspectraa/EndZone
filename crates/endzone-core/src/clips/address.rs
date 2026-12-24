//! What the user can paste to add a clip channel or playlist: a YouTube link, an `@handle`, or
//! an id. The result is an id, or the one YouTube page that names it. Every address that is
//! fetched is built here on `www.youtube.com`; pasted text never picks the host.

use crate::http::{encode_query, CallKind, Header, HttpRequest};
use crate::sources::addon::video_id_ok;

const SITE: &str = "https://www.youtube.com";
const HOSTS: [&str; 4] = [
    "www.youtube.com",
    "youtube.com",
    "m.youtube.com",
    "music.youtube.com",
];
/// `UC` and 22 more characters.
const CHANNEL_ID_LEN: usize = 24;
/// How a playlist id starts: made by a user, uploads, favorites, an album.
const PLAYLIST_STARTS: [&str; 4] = ["PL", "UU", "FL", "OLAK5uy_"];
const MIN_PLAYLIST_LEN: usize = 13;
const MAX_HANDLE_CHARS: usize = 60;

const NOT_YOUTUBE: &str =
    "That isn't a YouTube link. Paste a channel or playlist link from youtube.com.";
const ONE_VIDEO: &str =
    "That link is one video. Paste the link of its channel, or of a playlist, instead.";
const NOT_A_SOURCE: &str = "That link isn't a channel or a playlist. Open the channel on YouTube \
                            and copy its address.";
const NOTHING: &str = "Paste a YouTube channel or playlist link.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClipAddress {
    /// A channel or playlist id, ready to read.
    Source(String),
    /// A channel page that has to be read for its id.
    Page(String),
}

fn channel_id_ok(id: &str) -> bool {
    id.len() == CHANNEL_ID_LEN && id.starts_with("UC") && video_id_ok(id)
}

/// One id per source: a channel's uploads playlist (`UU…`) is the channel.
pub fn source_id(id: &str) -> String {
    match id.strip_prefix("UU") {
        Some(rest) if id.len() == CHANNEL_ID_LEN => format!("UC{rest}"),
        _ => id.to_string(),
    }
}

fn bare_id(text: &str) -> Option<String> {
    let playlist = text.len() >= MIN_PLAYLIST_LEN
        && PLAYLIST_STARTS.iter().any(|p| text.starts_with(p))
        && video_id_ok(text);
    (channel_id_ok(text) || playlist).then(|| source_id(text))
}

fn page(kind: &str, name: &str) -> Result<ClipAddress, String> {
    let ok = !name.is_empty()
        && name.chars().count() <= MAX_HANDLE_CHARS
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '·'));
    if !ok {
        return Err(NOT_A_SOURCE.into());
    }
    Ok(ClipAddress::Page(format!(
        "{SITE}/{kind}{}",
        encode_query(name)
    )))
}

/// Percent-decoding for a handle copied from the address bar.
fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| s.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn param<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, v)| *k == name && !v.is_empty())
        .map(|(_, v)| v)
}

/// Read what the user typed or pasted.
pub fn read_address(text: &str) -> Result<ClipAddress, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(NOTHING.into());
    }
    if let Some(id) = bare_id(text) {
        return Ok(ClipAddress::Source(id));
    }
    if let Some(handle) = text.strip_prefix('@') {
        return page("@", handle);
    }
    let lower = text.to_ascii_lowercase();
    let rest = match (
        lower.strip_prefix("https://"),
        lower.strip_prefix("http://"),
    ) {
        (Some(r), _) | (_, Some(r)) => &text[text.len() - r.len()..],
        _ if text.contains("://") => return Err(NOT_YOUTUBE.into()),
        // A plain word is a handle without its @.
        _ if !text.contains(['/', '.', ' ']) => return page("@", text),
        _ => text,
    };
    let rest = rest.split('#').next().unwrap_or(rest);
    let (before, query) = rest.split_once('?').unwrap_or((rest, ""));
    let (host, path) = before.split_once('/').unwrap_or((before, ""));
    let host = host.to_ascii_lowercase();
    if host == "youtu.be" {
        return match param(query, "list").and_then(bare_id) {
            Some(id) => Ok(ClipAddress::Source(id)),
            None => Err(ONE_VIDEO.into()),
        };
    }
    if !HOSTS.contains(&host.as_str()) {
        return Err(NOT_YOUTUBE.into());
    }
    // A feed address, a playlist page, or a video opened from a playlist.
    let named = ["channel_id", "playlist_id", "list"]
        .iter()
        .find_map(|k| param(query, k).and_then(bare_id));
    if let Some(id) = named {
        return Ok(ClipAddress::Source(id));
    }
    let mut parts = path.split('/').filter(|p| !p.is_empty());
    let first = parts.next().unwrap_or("");
    let second = parts.next().unwrap_or("");
    match first {
        "channel" if channel_id_ok(second) => Ok(ClipAddress::Source(second.to_string())),
        "c" | "user" => page(&format!("{first}/"), &decode(second)),
        "watch" | "shorts" | "live" | "embed" => Err(ONE_VIDEO.into()),
        _ => match decode(first).strip_prefix('@') {
            Some(handle) => page("@", handle),
            None => Err(NOT_A_SOURCE.into()),
        },
    }
}

/// The request for a [`ClipAddress::Page`].
pub fn page_request(url: &str) -> HttpRequest {
    HttpRequest {
        kind: CallKind::Clips,
        url: url.to_string(),
        headers: vec![Header::plain("Accept", "text/html")],
    }
}

/// The channel a YouTube page belongs to: from the feed link it advertises to feed readers, else
/// from its canonical address.
pub fn channel_in_page(html: &str) -> Option<String> {
    let after = |tag: &str, key: &str| {
        let id = tag.split_once(key)?.1.get(..CHANNEL_ID_LEN)?;
        channel_id_ok(id).then(|| id.to_string())
    };
    let tags = || {
        html.split("<link ")
            .skip(1)
            .map(|t| t.split_once('>').map_or(t, |(tag, _)| tag))
    };
    tags()
        .filter(|t| t.contains("application/rss+xml"))
        .find_map(|t| after(t, "channel_id="))
        .or_else(|| {
            tags()
                .filter(|t| t.contains("rel=\"canonical\""))
                .find_map(|t| after(t, "youtube.com/channel/"))
        })
}
