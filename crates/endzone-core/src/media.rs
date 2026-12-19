//! Highlight clips. Link-out and embedded-player ids only (never downloaded or rehosted).
//! Headlines live in `news`.

use crate::http::{CallKind, Header, HttpRequest};
use crate::model::{GameId, Millis};
use crate::secret::Secret;
use serde::{Deserialize, Serialize};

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
        let r = playlist_request("UUabc", &Secret::new("yt-key-not-real"));
        assert!(!r.url.contains("yt-key-not-real"));
        assert!(r.headers.iter().any(|h| h.is_sensitive()));
        assert!(!format!("{r:?}").contains("yt-key-not-real"));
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
