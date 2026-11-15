//! News headlines and highlight clips. Link-out only: headlines (never article bodies) and
//! embedded-player clip ids (never downloaded or rehosted).

use crate::http::{CallKind, Header, HttpRequest};
use crate::model::{GameId, Millis};
use crate::secret::Secret;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub id: String,
    pub headline: String,
    /// Feed label the user gave (or "placeholder" in demo mode).
    pub source: String,
    pub at: Millis,
    /// Link-out URL (opened in the system browser).
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub title: String,
    pub duration_secs: u32,
    pub game_id: Option<GameId>,
    /// Channel label ("Placeholder channel" in demo mode).
    pub channel: String,
    /// Embedded-player video id, if any.
    pub video_id: Option<String>,
    /// Link-out URL.
    pub url: Option<String>,
    pub at: Millis,
}

fn between<'a>(s: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let a = s.find(open)? + open.len();
    let b = s[a..].find(close)? + a;
    Some(&s[a..b])
}

fn tag<'a>(item: &'a str, name: &str) -> Option<&'a str> {
    // Accept <name> and <name attr="..">.
    let open_plain = format!("<{name}>");
    let open_attr = format!("<{name} ");
    let close = format!("</{name}>");
    let start = item
        .find(&open_plain)
        .map(|i| i + open_plain.len())
        .or_else(|| {
            let i = item.find(&open_attr)?;
            Some(i + item[i..].find('>')? + 1)
        })?;
    let end = item[start..].find(&close)? + start;
    Some(&item[start..end])
}

fn unescape(s: &str) -> String {
    let s = s.trim();
    let s = s
        .strip_prefix("<![CDATA[")
        .and_then(|x| x.strip_suffix("]]>"))
        .unwrap_or(s);
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .trim()
        .to_string()
}

fn fnv1a(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// Parse RSS 2.0 `<item>` or Atom `<entry>` elements into headlines + links.
/// Descriptions and article bodies are intentionally ignored.
pub fn parse_feed(xml: &str, source: &str, at: Millis, max: usize) -> Vec<NewsItem> {
    let (open, close) = if xml.contains("<item") {
        ("<item", "</item>")
    } else {
        ("<entry", "</entry>")
    };
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find(open) {
        let after = &rest[i..];
        let Some(end) = after.find(close) else { break };
        let item = &after[..end];
        rest = &after[end + close.len()..];
        let Some(title) = tag(item, "title").map(unescape).filter(|t| !t.is_empty()) else {
            continue;
        };
        let link = tag(item, "link")
            .map(unescape)
            .filter(|l| !l.is_empty())
            .or_else(|| between(item, "<link href=\"", "\"").map(unescape));
        let url = link.filter(|l| l.starts_with("https://") || l.starts_with("http://"));
        out.push(NewsItem {
            // Stable across refreshes so re-polling a feed doesn't duplicate headlines.
            id: format!("{source}:{:016x}", fnv1a(url.as_deref().unwrap_or(&title))),
            headline: title,
            source: source.to_string(),
            at,
            url,
        });
        if out.len() >= max {
            break;
        }
    }
    out
}

#[derive(Debug, Deserialize)]
struct PlaylistItems {
    #[serde(default)]
    items: Vec<PlaylistItem>,
}

#[derive(Debug, Deserialize)]
struct PlaylistItem {
    snippet: Snippet,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snippet {
    title: String,
    #[serde(default)]
    channel_title: Option<String>,
    resource_id: ResourceId,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResourceId {
    #[serde(default)]
    video_id: Option<String>,
}

/// Request for a user-supplied RSS/Atom feed (validated http/https URL).
pub fn feed_request(url: &str) -> Result<HttpRequest, crate::sources::url::UrlError> {
    let p = crate::sources::url::parse_http_url(url)?;
    let mut r = HttpRequest::get(CallKind::News, p.url);
    r.headers = vec![Header::plain(
        "Accept",
        "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5",
    )];
    Ok(r)
}

/// Video-platform base URL for playlist polling (one quota unit per call).
pub const PLAYLIST_API: &str = "https://www.googleapis.com/youtube/v3/playlistItems";

/// Request for the newest items in a user-supplied playlist. The API key travels in a
/// sensitive header (never in the URL, so it can't leak into logs).
pub fn playlist_request(playlist_id: &str, api_key: &Secret) -> HttpRequest {
    let url = format!(
        "{PLAYLIST_API}?part=snippet&maxResults=10&playlistId={}",
        crate::http::encode_query(playlist_id)
    );
    HttpRequest::get(CallKind::Clips, url)
        .with_header(Header::sensitive("X-Goog-Api-Key", api_key.clone()))
}

/// Uploads playlist id for a channel id (`UC…` → `UU…`), the 1-unit polling route.
pub fn uploads_playlist_id(channel_id: &str) -> Option<String> {
    channel_id
        .strip_prefix("UC")
        .map(|rest| format!("UU{rest}"))
}

/// Parse a video-platform `playlistItems` response into clips (embed + link-out only).
pub fn parse_playlist_items(body: &str, at: Millis) -> Result<Vec<Clip>, serde_json::Error> {
    let p: PlaylistItems = serde_json::from_str(body)?;
    Ok(p.items
        .into_iter()
        .filter_map(|it| {
            let vid = it.snippet.resource_id.video_id?;
            Some(Clip {
                id: vid.clone(),
                title: it.snippet.title,
                duration_secs: 0,
                game_id: None,
                channel: it.snippet.channel_title.unwrap_or_default(),
                url: Some(format!("https://www.youtube.com/watch?v={vid}")),
                video_id: Some(vid),
                at,
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_builders_validate_and_keep_keys_out_of_urls() {
        assert!(feed_request("https://news.example.org/rss.xml").is_ok());
        assert!(feed_request("file:///etc/hosts").is_err());
        let r = playlist_request("UUabc", &Secret::new("yt-key-not-real"));
        assert!(!r.url.contains("yt-key-not-real"));
        assert!(r.headers.iter().any(|h| h.is_sensitive()));
        assert!(!format!("{r:?}").contains("yt-key-not-real"));
    }

    #[test]
    fn rss_headlines_only() {
        let xml = r#"<rss><channel><title>Feed</title>
<item><title>Ember Ridge&#39;s walk-on QB has three total TDs</title><link>https://news.example.org/a</link>
<description>Long body text that must not be shown</description></item>
<item><title><![CDATA[Lakeshire & Tamarack: notes]]></title><link>javascript:alert(1)</link></item>
<item><title></title><link>https://news.example.org/c</link></item>
</channel></rss>"#;
        let items = parse_feed(xml, "My feed", 5, 10);
        assert_eq!(items.len(), 2);
        assert_eq!(
            items[0].headline,
            "Ember Ridge's walk-on QB has three total TDs"
        );
        assert_eq!(items[0].url.as_deref(), Some("https://news.example.org/a"));
        assert_eq!(items[1].headline, "Lakeshire & Tamarack: notes");
        assert_eq!(items[1].url, None, "non-http links dropped");
        assert!(!format!("{items:?}").contains("Long body"));
    }

    #[test]
    fn atom_entries() {
        let xml = r#"<feed><entry><title type="text">Quarry Hill wins</title><link href="https://news.example.org/q"/></entry></feed>"#;
        let items = parse_feed(xml, "Atom", 0, 10);
        assert_eq!(items[0].headline, "Quarry Hill wins");
        assert_eq!(items[0].url.as_deref(), Some("https://news.example.org/q"));
    }

    #[test]
    fn playlist_items() {
        assert_eq!(uploads_playlist_id("UCabc").as_deref(), Some("UUabc"));
        assert_eq!(uploads_playlist_id("PLx"), None);
        let body = r#"{"items":[{"snippet":{"title":"Fictional clip","channelTitle":"Placeholder channel","resourceId":{"videoId":"abcDEF12345"}}},{"snippet":{"title":"No id","resourceId":{}}}]}"#;
        let clips = parse_playlist_items(body, 0).unwrap();
        assert_eq!(clips.len(), 1);
        assert_eq!(clips[0].video_id.as_deref(), Some("abcDEF12345"));
    }
}
