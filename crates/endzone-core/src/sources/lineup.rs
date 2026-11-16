//! Local tuner lineups (research §2.5): antenna-tuner HTTP API (`discover.json`,
//! `lineup.json`) and extended M3U playlists the user supplies.

use super::url::{parse_http_url, UrlError};
use super::{clean_headers, clean_label, MAX_LABEL};
use crate::http::{CallKind, HttpRequest};
use serde::{Deserialize, Serialize};

/// One channel from a tuner lineup or an M3U playlist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    /// Channel number ("4.1") when known.
    pub number: Option<String>,
    pub name: String,
    pub url: String,
    pub hd: bool,
    /// Copy-protected channel: not playable, listed but disabled.
    pub drm: bool,
    pub group: Option<String>,
    /// Extra request headers (M3U `#EXTVLCOPT:http-referrer` / `http-user-agent`).
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct LineupRow {
    #[serde(default)]
    guide_number: Option<String>,
    #[serde(default)]
    guide_name: Option<String>,
    #[serde(default, rename = "URL")]
    url: Option<String>,
    #[serde(default, rename = "HD")]
    hd: Option<u8>,
    #[serde(default, rename = "DRM")]
    drm: Option<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Discover {
    #[serde(default, rename = "LineupURL")]
    lineup_url: Option<String>,
    #[serde(default)]
    friendly_name: Option<String>,
}

/// `http://{host}/discover.json` for a tuner the user points at.
pub fn discover_request(host: &str) -> Result<HttpRequest, UrlError> {
    let host = host.trim().trim_end_matches('/');
    let base = if host.starts_with("http://") || host.starts_with("https://") {
        host.to_string()
    } else {
        format!("http://{host}")
    };
    let url = format!("{base}/discover.json");
    parse_http_url(&url)?;
    Ok(HttpRequest::get(CallKind::Lineup, url))
}

/// Lineup URL and friendly name from `discover.json`.
pub fn parse_discover(body: &str) -> Result<(String, String), serde_json::Error> {
    let d: Discover = serde_json::from_str(body)?;
    Ok((
        d.lineup_url.unwrap_or_default(),
        d.friendly_name.unwrap_or_else(|| "Antenna tuner".into()),
    ))
}

pub fn lineup_request(lineup_url: &str) -> HttpRequest {
    HttpRequest::get(CallKind::Lineup, lineup_url.to_string())
}

/// Parse a tuner `lineup.json`. Rows without a valid http URL are skipped.
pub fn parse_lineup_json(body: &str) -> Result<Vec<Channel>, serde_json::Error> {
    let rows: Vec<LineupRow> = serde_json::from_str(body)?;
    Ok(rows
        .into_iter()
        .filter_map(|r| {
            let url = r.url?;
            let url = parse_http_url(&url).ok()?.url;
            let number = r
                .guide_number
                .map(|n| clean_label(&n, 16))
                .filter(|n| !n.is_empty());
            let name = r
                .guide_name
                .map(|n| clean_label(&n, MAX_LABEL))
                .filter(|n| !n.is_empty())
                .or_else(|| number.as_ref().map(|n| format!("Ch {n}")))
                .unwrap_or_else(|| "Channel".into());
            Some(Channel {
                number,
                name,
                url,
                hd: r.hd.unwrap_or(0) == 1,
                drm: r.drm.unwrap_or(0) == 1,
                group: Some("Antenna tuner".into()),
                headers: vec![],
            })
        })
        .collect())
}

/// Parsed M3U plus how many entries were skipped (non-http URLs etc.).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct M3u {
    pub channels: Vec<Channel>,
    pub skipped: usize,
}

fn attr(line: &str, key: &str) -> Option<String> {
    let pat = format!("{key}=\"");
    let start = line.find(&pat)? + pat.len();
    let end = line[start..].find('"')? + start;
    Some(line[start..end].to_string()).filter(|s| !s.is_empty())
}

/// Parse an extended M3U playlist (`#EXTINF` + URL lines, `#EXTVLCOPT` headers).
pub fn parse_m3u(text: &str) -> M3u {
    let mut out = M3u::default();
    let mut pending: Option<(String, Option<String>, Option<String>)> = None;
    let mut headers: Vec<(String, String)> = vec![];
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("#EXTM3U") {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            // Name is after the last comma that's outside quotes.
            let mut in_q = false;
            let mut comma = None;
            for (i, c) in rest.char_indices() {
                match c {
                    '"' => in_q = !in_q,
                    ',' if !in_q => comma = Some(i),
                    _ => {}
                }
            }
            let name = comma
                .map(|i| rest[i + 1..].trim().to_string())
                .filter(|n| !n.is_empty())
                .or_else(|| attr(rest, "tvg-name"))
                .unwrap_or_else(|| "Channel".into());
            pending = Some((name, attr(rest, "group-title"), attr(rest, "tvg-chno")));
            headers.clear();
            continue;
        }
        if let Some(opt) = line.strip_prefix("#EXTVLCOPT:") {
            if let Some(v) = opt.strip_prefix("http-referrer=") {
                headers.push(("Referer".into(), v.to_string()));
            } else if let Some(v) = opt.strip_prefix("http-user-agent=") {
                headers.push(("User-Agent".into(), v.to_string()));
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        let (name, group, number) = pending.take().unwrap_or(("Channel".into(), None, None));
        if parse_http_url(line).is_ok() {
            let name = clean_label(&name, MAX_LABEL);
            out.channels.push(Channel {
                number: number
                    .map(|n| clean_label(&n, 16))
                    .filter(|n| !n.is_empty()),
                name: if name.is_empty() {
                    "Channel".into()
                } else {
                    name
                },
                url: line.to_string(),
                hd: false,
                drm: false,
                group: group
                    .map(|g| clean_label(&g, MAX_LABEL))
                    .filter(|g| !g.is_empty()),
                headers: clean_headers(&std::mem::take(&mut headers)),
            });
        } else {
            out.skipped += 1;
            headers.clear();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tuner_discover_and_lineup() {
        assert_eq!(
            discover_request("192.168.1.50").unwrap().url,
            "http://192.168.1.50/discover.json"
        );
        assert!(discover_request("127.0.0.1:11470").is_err());
        let (lineup, name) =
            parse_discover(include_str!("../../fixtures/tuner/discover.json")).unwrap();
        assert_eq!(lineup, "http://192.168.1.50:80/lineup.json");
        assert_eq!(name, "Antenna tuner");
        let ch = parse_lineup_json(include_str!("../../fixtures/tuner/lineup.json")).unwrap();
        assert_eq!(ch.len(), 4);
        assert_eq!(ch[0].number.as_deref(), Some("4.1"));
        assert!(ch[0].hd);
        assert!(!ch[2].hd);
        assert!(ch[3].drm, "protected channels are flagged");
    }

    #[test]
    fn m3u_entries_headers_and_skips() {
        let m = parse_m3u(include_str!("../../fixtures/m3u/sample.m3u"));
        assert_eq!(m.channels.len(), 3);
        assert_eq!(m.skipped, 1);
        assert_eq!(m.channels[0].name, "Ch 4.1");
        assert_eq!(m.channels[0].group.as_deref(), Some("Local"));
        assert_eq!(m.channels[1].name, "EZN 2");
        assert_eq!(
            m.channels[1].headers,
            vec![
                ("Referer".to_string(), "https://example.org/".to_string()),
                ("User-Agent".to_string(), "EndZoneTest/1.0".to_string())
            ]
        );
        assert_eq!(m.channels[2].name, "No comma name");
    }

    #[test]
    fn m3u_commas_inside_quotes() {
        let m = parse_m3u(
            "#EXTM3U\n#EXTINF:-1 group-title=\"A, B\",Real Name\nhttp://x.example.org/a.m3u8\n",
        );
        assert_eq!(m.channels[0].name, "Real Name");
        assert_eq!(m.channels[0].group.as_deref(), Some("A, B"));
    }
}
