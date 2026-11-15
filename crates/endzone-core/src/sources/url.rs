//! Stream / manifest URL validation (no external URL crate; deliberately strict).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum UrlError {
    #[error("Enter a URL")]
    Empty,
    #[error("URLs can't contain spaces")]
    Whitespace,
    #[error("Only http:// and https:// URLs are supported here")]
    Scheme(String),
    #[error("The URL is missing a host")]
    NoHost,
    #[error("Add-on manifest URLs end in /manifest.json")]
    NotManifest,
    #[error("Local streaming servers aren't supported")]
    LocalStreamingServer,
}

/// What the URL looks like it serves.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StreamHint {
    /// `.m3u8` — HLS, built-in player.
    Hls,
    /// `.ts` — MPEG-TS (antenna tuners); needs mpv or a relay.
    MpegTs,
    /// `.mp4` / `.webm` — progressive file.
    Progressive,
    /// Unknown; the built-in player will try HLS.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedUrl {
    pub url: String,
    pub scheme: String,
    pub host: String,
    pub port: Option<u16>,
    /// Path including the leading `/` (no query/fragment).
    pub path: String,
    pub hint: StreamHint,
    /// Host is a private/loopback address (local tuner or relay).
    pub is_local: bool,
}

impl ParsedUrl {
    /// Whether the webview player can be expected to play it.
    pub fn web_playable(&self) -> bool {
        matches!(
            self.hint,
            StreamHint::Hls | StreamHint::Progressive | StreamHint::Unknown
        )
    }
}

fn is_local_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']');
    if h == "localhost" || h == "::1" || h.ends_with(".local") {
        return true;
    }
    let octets: Vec<u8> = h.split('.').filter_map(|p| p.parse().ok()).collect();
    if octets.len() == 4 && h.split('.').count() == 4 {
        return matches!(
            (octets[0], octets[1]),
            (10, _) | (127, _) | (192, 168) | (169, 254)
        ) || (octets[0] == 172 && (16..=31).contains(&octets[1]));
    }
    false
}

/// Parse and validate an http(s) URL.
pub fn parse_http_url(input: &str) -> Result<ParsedUrl, UrlError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(UrlError::Empty);
    }
    if s.chars().any(char::is_whitespace) {
        return Err(UrlError::Whitespace);
    }
    let (scheme, rest) = s
        .split_once("://")
        .ok_or_else(|| UrlError::Scheme(s.split(':').next().unwrap_or("").to_string()))?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(UrlError::Scheme(scheme));
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let tail = &rest[end..];
    // Drop userinfo if present.
    let hostport = authority.rsplit('@').next().unwrap_or("");
    let (host, port) = if let Some(stripped) = hostport.strip_prefix('[') {
        // IPv6 literal
        let close = stripped.find(']').ok_or(UrlError::NoHost)?;
        let host = &hostport[..close + 2];
        let port = hostport[close + 2..]
            .strip_prefix(':')
            .and_then(|p| p.parse().ok());
        (host.to_string(), port)
    } else {
        match hostport.rsplit_once(':') {
            Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty() => {
                (h.to_string(), p.parse().ok())
            }
            _ => (hostport.to_string(), None),
        }
    };
    if host.is_empty() || host.starts_with('.') || host.contains("..") {
        return Err(UrlError::NoHost);
    }
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = if tail[..path_end].is_empty() {
        "/".to_string()
    } else {
        tail[..path_end].to_string()
    };
    let lower = path.to_ascii_lowercase();
    let hint = if lower.ends_with(".m3u8") {
        StreamHint::Hls
    } else if lower.ends_with(".ts") || lower.contains("/auto/v") {
        StreamHint::MpegTs
    } else if lower.ends_with(".mp4") || lower.ends_with(".webm") {
        StreamHint::Progressive
    } else {
        StreamHint::Unknown
    };
    let is_local = is_local_host(&host.to_ascii_lowercase());
    Ok(ParsedUrl {
        url: s.to_string(),
        scheme,
        host: host.to_ascii_lowercase(),
        port,
        path,
        hint,
        is_local,
    })
}

/// Validate a stream URL for the "HLS stream URL" tab.
pub fn validate_stream_url(input: &str) -> Result<ParsedUrl, UrlError> {
    parse_http_url(input)
}

/// Port used by desktop media apps' local streaming/torrent servers. EndZone never talks to it.
const LOCAL_STREAMING_SERVER_PORT: u16 = 11470;

/// Validate an add-on manifest URL; returns the add-on base URL (without `/manifest.json`).
pub fn validate_manifest_url(input: &str) -> Result<(ParsedUrl, String), UrlError> {
    let p = parse_http_url(input)?;
    if !p.path.ends_with("/manifest.json") {
        return Err(UrlError::NotManifest);
    }
    if p.is_local && p.port == Some(LOCAL_STREAMING_SERVER_PORT) {
        return Err(UrlError::LocalStreamingServer);
    }
    let cut = p.url.find("/manifest.json").unwrap_or(p.url.len());
    let base = p.url[..cut].to_string();
    Ok((p, base))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_hls_and_detects_hints() {
        let p =
            validate_stream_url("https://stream.example.org/live/index.m3u8?token=abc").unwrap();
        assert_eq!(p.host, "stream.example.org");
        assert_eq!(p.path, "/live/index.m3u8");
        assert_eq!(p.hint, StreamHint::Hls);
        assert!(p.web_playable());
        assert!(!p.is_local);
        let ts = validate_stream_url("http://192.168.1.50:5004/auto/v4.1").unwrap();
        assert_eq!(ts.hint, StreamHint::MpegTs);
        assert_eq!(ts.port, Some(5004));
        assert!(ts.is_local);
        assert!(!ts.web_playable());
        assert_eq!(
            validate_stream_url("https://cdn.example.com/a.mp4")
                .unwrap()
                .hint,
            StreamHint::Progressive
        );
        assert!(
            validate_stream_url("http://[::1]:8080/x.m3u8")
                .unwrap()
                .is_local
        );
    }

    #[test]
    fn rejects_bad_urls() {
        assert_eq!(validate_stream_url("  "), Err(UrlError::Empty));
        assert_eq!(validate_stream_url("http://a b"), Err(UrlError::Whitespace));
        assert!(matches!(
            validate_stream_url("magnet:?xt=urn:btih:abc"),
            Err(UrlError::Scheme(_))
        ));
        assert!(matches!(
            validate_stream_url("javascript:alert(1)"),
            Err(UrlError::Scheme(_))
        ));
        assert!(matches!(
            validate_stream_url("file:///etc/passwd"),
            Err(UrlError::Scheme(_))
        ));
        assert!(matches!(
            validate_stream_url("ftp://example.org/x"),
            Err(UrlError::Scheme(_))
        ));
        assert_eq!(
            validate_stream_url("https:///nohost"),
            Err(UrlError::NoHost)
        );
        assert_eq!(
            validate_stream_url("https://..example.org/"),
            Err(UrlError::NoHost)
        );
    }

    #[test]
    fn manifest_urls() {
        let (_, base) =
            validate_manifest_url("https://addons.example.net/my-channels/manifest.json").unwrap();
        assert_eq!(base, "https://addons.example.net/my-channels");
        assert_eq!(
            validate_manifest_url("https://addons.example.net/my-channels/"),
            Err(UrlError::NotManifest)
        );
        assert_eq!(
            validate_manifest_url("http://127.0.0.1:11470/manifest.json"),
            Err(UrlError::LocalStreamingServer)
        );
    }

    #[test]
    fn private_ranges() {
        for h in [
            "10.0.0.2",
            "172.16.4.4",
            "172.31.0.1",
            "192.168.0.9",
            "localhost",
            "tuner.local",
        ] {
            assert!(is_local_host(h), "{h}");
        }
        for h in ["172.32.0.1", "8.8.8.8", "example.org", "10.example.org"] {
            assert!(!is_local_host(h), "{h}");
        }
    }
}
