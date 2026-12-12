//! Stream / manifest URL validation (no external URL crate; deliberately strict).

use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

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
    #[error("URLs can't contain control characters")]
    ControlChar,
    #[error("That URL is too long")]
    TooLong,
    #[error("Put the user name and password somewhere else; URLs with credentials aren't stored")]
    Credentials,
    #[error("The URL has an invalid port")]
    BadPort,
    #[error("The URL has an invalid host name")]
    BadHost,
}

/// Longest URL accepted (stream URLs with tokens are long, but never this long).
pub const MAX_URL_LEN: usize = 4096;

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

fn ipv4_is_local(addr: Ipv4Addr) -> bool {
    let [a, b, _, _] = addr.octets();
    addr.is_loopback()
        || addr.is_unspecified()
        || addr.is_private()
        || addr.is_link_local()
        || a == 0
        || (a == 172 && (16..=31).contains(&b))
}

/// Loopback, unspecified, unique-local, link-local, and any IPv4 form of those
/// (mapped, compatible, or dotted), including hex spellings such as `::ffff:7f00:1`.
fn ipv6_is_local(addr: Ipv6Addr) -> bool {
    if addr.is_loopback() || addr.is_unspecified() {
        return true;
    }
    if let Some(v4) = addr.to_ipv4_mapped().or_else(|| addr.to_ipv4()) {
        return ipv4_is_local(v4);
    }
    let first = addr.segments()[0];
    (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
}

fn is_local_host(host: &str) -> bool {
    let h = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return true;
    }
    if h.contains(':') {
        return h.parse::<Ipv6Addr>().is_ok_and(ipv6_is_local);
    }
    h.parse::<Ipv4Addr>().is_ok_and(ipv4_is_local)
}

/// An address a download of a feed-named picture may connect to. Rejects everything
/// [`is_local_host`] does for literals, plus shared address space (100.64/10, carrier NAT and
/// VPN overlays), benchmarking (198.18/15), the IETF block (192.0.0/24), multicast, broadcast
/// and the reserved 240/4.
///
/// IPv6 must be global unicast (2000::/3), which leaves out unique-local, link-local, the old
/// site-local range, multicast, discard-only 100::/64 and local-use NAT64 64:ff9b:1::/48.
/// Teredo (2001::/32) and documentation (2001:db8::/32) are refused. Addresses that carry an
/// IPv4 address are checked as that IPv4 address: mapped (`::ffff:a.b.c.d`), compatible
/// (`::a.b.c.d`), NAT64 (64:ff9b::/96) and 6to4 (2002::/16).
pub fn ip_is_public(ip: IpAddr) -> bool {
    fn v4(a: Ipv4Addr) -> bool {
        let [x, y, z, _] = a.octets();
        !(ipv4_is_local(a)
            || a.is_multicast()
            || a.is_broadcast()
            || (x == 100 && (64..128).contains(&y))
            || (x == 198 && (y == 18 || y == 19))
            || (x == 192 && y == 0 && z == 0)
            || x >= 240)
    }
    fn embedded(hi: u16, lo: u16) -> Ipv4Addr {
        Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8)
    }
    match ip {
        IpAddr::V4(a) => v4(a),
        IpAddr::V6(a) => {
            if a.is_loopback() || a.is_unspecified() {
                return false;
            }
            // `to_ipv4` covers both ::ffff:a.b.c.d and ::a.b.c.d.
            if let Some(m) = a.to_ipv4() {
                return v4(m);
            }
            let seg = a.segments();
            if seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return v4(embedded(seg[6], seg[7]));
            }
            if seg[0] == 0x2002 {
                return v4(embedded(seg[1], seg[2]));
            }
            if seg[0] == 0x2001 && (seg[1] == 0 || seg[1] == 0x0db8) {
                return false;
            }
            (seg[0] & 0xe000) == 0x2000
        }
    }
}

/// For a host that is an IP literal (`93.184.216.34`, `[2001:4860::8888]`, `[::ffff:10.0.0.1]`),
/// whether [`ip_is_public`] accepts it; `None` for a host name.
///
/// The HTTP client connects to a literal address straight away, without asking its resolver,
/// so a resolver-level check never sees these (2026-12-11 audit E1).
pub fn ip_literal_is_public(host: &str) -> Option<bool> {
    let h = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    let h = h.strip_suffix('.').unwrap_or(h);
    h.parse::<IpAddr>().ok().map(ip_is_public)
}

/// A name that only means something on a local network: a single label (`router`) or one of
/// the private-use suffixes. IP literals are left to [`ip_is_public`].
pub fn host_is_intranet(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    if h.starts_with('[') || h.parse::<Ipv4Addr>().is_ok() {
        return false;
    }
    !h.contains('.')
        || [
            ".lan",
            ".internal",
            ".intranet",
            ".home.arpa",
            ".localdomain",
        ]
        .iter()
        .any(|s| h.ends_with(s))
}

/// A host name or IP literal we're willing to connect to. Rejects odd forms that URL parsers
/// resolve differently (`2130706433`, `0x7f.1`, `127.1`), non-ASCII names (use punycode) and
/// anything with characters that don't belong in a host.
fn host_ok(host: &str) -> bool {
    if let Some(inner) = host.strip_prefix('[') {
        let Some(inner) = inner.strip_suffix(']') else {
            return false;
        };
        return inner.parse::<Ipv6Addr>().is_ok();
    }
    let h = host.strip_suffix('.').unwrap_or(host);
    if h.is_empty() || h.len() > 253 {
        return false;
    }
    let labels: Vec<&str> = h.split('.').collect();
    let label_ok = |l: &&str| {
        !l.is_empty()
            && l.len() <= 63
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    if !labels.iter().all(label_ok) {
        return false;
    }
    // A numeric last label means an IP address: then it must be a plain dotted quad.
    let last = labels[labels.len() - 1].to_ascii_lowercase();
    let numeric = last.chars().all(|c| c.is_ascii_digit()) || last.starts_with("0x");
    if numeric {
        return labels.len() == 4
            && labels.iter().all(|l| {
                l.chars().all(|c| c.is_ascii_digit())
                    && (l.len() == 1 || !l.starts_with('0'))
                    && l.parse::<u8>().is_ok()
            });
    }
    true
}

/// Parse and validate an http(s) URL.
pub fn parse_http_url(input: &str) -> Result<ParsedUrl, UrlError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(UrlError::Empty);
    }
    if s.len() > MAX_URL_LEN {
        return Err(UrlError::TooLong);
    }
    if s.chars().any(char::is_whitespace) {
        return Err(UrlError::Whitespace);
    }
    if s.chars().any(char::is_control) {
        return Err(UrlError::ControlChar);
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
    // Credentials in a URL would be stored in plain text and shown in the sources list.
    if authority.contains('@') {
        return Err(UrlError::Credentials);
    }
    let hostport = authority;
    let (host, port) = if let Some(stripped) = hostport.strip_prefix('[') {
        // IPv6 literal
        let close = stripped.find(']').ok_or(UrlError::NoHost)?;
        let host = &hostport[..close + 2];
        let port = match &hostport[close + 2..] {
            "" => None,
            rest => Some(parse_port(
                rest.strip_prefix(':').ok_or(UrlError::BadPort)?,
            )?),
        };
        (host.to_string(), port)
    } else {
        match hostport.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), Some(parse_port(p)?)),
            None => (hostport.to_string(), None),
        }
    };
    if host.is_empty() || host.starts_with('.') || host.contains("..") {
        return Err(UrlError::NoHost);
    }
    if !host_ok(&host) {
        return Err(UrlError::BadHost);
    }
    let is_local = is_local_host(&host);
    // Port 11470 is the local streaming-server port. Refuse it on every host: a name
    // the core cannot resolve, or an IPv6 spelling of loopback, must not get through.
    if port == Some(LOCAL_STREAMING_SERVER_PORT) {
        return Err(UrlError::LocalStreamingServer);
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

fn parse_port(p: &str) -> Result<u16, UrlError> {
    if p.is_empty() || p.len() > 5 || !p.chars().all(|c| c.is_ascii_digit()) {
        return Err(UrlError::BadPort);
    }
    match p.parse::<u16>() {
        Ok(0) | Err(_) => Err(UrlError::BadPort),
        Ok(n) => Ok(n),
    }
}

/// Whether the HTTP client may follow a redirect from `from` to `to`.
///
/// Every hop has to pass the same rules as a URL the user typed (http/https, a sane host, no
/// credentials, never the local streaming-server port). An https page may not redirect to
/// plain http. When the request carries an API key (`keyed`), the redirect must stay on the
/// same host so the key is never sent anywhere else.
pub fn redirect_allowed(from: &str, to: &str, keyed: bool) -> Result<(), UrlError> {
    let t = parse_http_url(to)?;
    let f = parse_http_url(from)?;
    if f.scheme == "https" && t.scheme != "https" {
        return Err(UrlError::Scheme(t.scheme));
    }
    if keyed && (f.host != t.host || f.port != t.port) {
        return Err(UrlError::BadHost);
    }
    Ok(())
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
        for h in [
            "0.0.0.0",
            "[fd00::1]",
            "[fe80::1]",
            "[::ffff:127.0.0.1]",
            "localhost.",
            "app.localhost",
        ] {
            assert!(is_local_host(h), "{h}");
        }
        assert!(!is_local_host("[2001:db8::1]"));
    }

    #[test]
    fn public_addresses_for_picture_downloads() {
        for ip in [
            "10.0.0.5",
            "127.0.0.1",
            "169.254.1.1",
            "172.20.0.1",
            "192.168.1.1",
            "100.64.0.1",
            "100.127.255.255",
            "198.18.0.1",
            "198.19.255.1",
            "192.0.0.8",
            "224.0.0.1",
            "255.255.255.255",
            "240.0.0.1",
            "0.0.0.0",
            "::1",
            "::",
            "fd00::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
            "::ffff:10.0.0.5",
            "64:ff9b::a00:5",
            // Cloud metadata services.
            "169.254.169.254",
            "fd00:ec2::254",
            // IPv4 inside IPv6: compatible, mapped CGNAT, 6to4 of private space.
            "::10.0.0.1",
            "::100.64.0.1",
            "::ffff:100.64.0.1",
            "::ffff:169.254.169.254",
            "2002:a00:1::1",
            "2002:6440:1::1",
            // Local-use NAT64, Teredo, documentation, discard-only, outside 2000::/3.
            "64:ff9b:1::a00:5",
            "64:ff9b:1::808:808",
            "2001::1",
            "2001:0:4136:e378::1",
            "2001:db8::1",
            "100::1",
            "5f00::1",
            "ff0e::1",
        ] {
            assert!(!ip_is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "8.8.8.8",
            "93.184.216.34",
            "100.63.0.1",
            "100.128.0.1",
            "198.20.0.1",
            "2001:4860::8888",
            "2606:4700::1111",
            "64:ff9b::808:808",
            "::ffff:8.8.8.8",
            "2002:808:808::1",
        ] {
            assert!(ip_is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn ip_literal_hosts_are_checked_like_resolved_addresses() {
        // 2026-12-11 audit E1: the client never asks its resolver about a literal address.
        for host in [
            "100.100.100.100",
            "169.254.169.254",
            "[fd00:ec2::254]",
            "[64:ff9b::a00:5]",
            "[::ffff:10.0.0.1]",
            "[::ffff:7f00:1]",
            "[::10.0.0.1]",
            "[fec0::1]",
            "[ff02::1]",
            "224.0.0.1",
            "10.0.0.5.",
        ] {
            assert_eq!(ip_literal_is_public(host), Some(false), "{host}");
        }
        for host in ["93.184.216.34", "[2001:4860::8888]", "[::ffff:8.8.8.8]"] {
            assert_eq!(ip_literal_is_public(host), Some(true), "{host}");
        }
        for host in ["img.example.org", "router", "[", "1.2.3", ""] {
            assert_eq!(ip_literal_is_public(host), None, "{host}");
        }
    }

    #[test]
    fn intranet_names() {
        for h in [
            "router",
            "nas.lan",
            "wiki.corp.internal",
            "printer.home.arpa",
            "files.intranet",
            "box.localdomain",
            "ROUTER.",
        ] {
            assert!(host_is_intranet(h), "{h}");
        }
        for h in [
            "img.example.org",
            "8.8.8.8",
            "[2001:db8::1]",
            "a.lan.example.com",
        ] {
            assert!(!host_is_intranet(h), "{h}");
        }
    }

    #[test]
    fn rejects_credentials_control_chars_ports_and_odd_hosts() {
        use UrlError::*;
        let cases = [
            ("https://user:pw@example.org/a.m3u8", Credentials),
            ("https://@example.org/", Credentials),
            ("https://example.org/a\u{0}b", ControlChar),
            ("https://example.org/\u{7f}", ControlChar),
            ("https://example.org:0/", BadPort),
            ("https://example.org:99999/", BadPort),
            ("https://example.org:/", BadPort),
            ("https://example.org:8a/", BadPort),
            ("http://[::1]x/", BadPort),
            ("http://2130706433/", BadHost),
            ("http://0x7f000001/", BadHost),
            ("http://127.1/", BadHost),
            ("http://127.000.000.001/", BadHost),
            ("http://256.1.1.1/", BadHost),
            ("http://exa_mple.org/", BadHost),
            ("http://exa<mple.org/", BadHost),
            ("http://-example.org/", BadHost),
            ("http://ex\u{e4}mple.org/", BadHost),
            ("http://[zz::1]/", BadHost),
            ("http://localhost:11470/x.m3u8", LocalStreamingServer),
            ("http://[::1]:11470/", LocalStreamingServer),
            ("http://[::ffff:7f00:1]:11470/x", LocalStreamingServer),
            ("http://[0:0:0:0:0:0:0:1]:11470/", LocalStreamingServer),
            ("http://[0::1]:11470/", LocalStreamingServer),
            ("http://[::ffff:127.0.0.1]:11470/", LocalStreamingServer),
            (
                "https://stream.example.org:11470/remote-port-is-blocked.m3u8",
                LocalStreamingServer,
            ),
        ];
        for (u, want) in cases {
            assert_eq!(parse_http_url(u), Err(want), "{u}");
        }
        let long = format!("https://example.org/{}", "a".repeat(MAX_URL_LEN));
        assert_eq!(parse_http_url(&long), Err(TooLong));
        // Still fine:
        for u in [
            "http://192.168.1.50:5004/auto/v4.1",
            "https://cdn.example.com:443/live/a.m3u8?t=1&x=%20",
            "http://[2001:db8::1]:8080/x.m3u8",
            "https://example.org./x",
            "https://xn--exmple-cua.example.net/a.m3u8",
            "https://stream.example.org:8443/live.m3u8",
        ] {
            assert!(parse_http_url(u).is_ok(), "{u}");
        }
    }

    #[test]
    fn redirects_follow_the_same_rules() {
        let a = "https://api.example.org/v1/games";
        assert!(redirect_allowed(a, "https://api.example.org/v2/games", true).is_ok());
        assert!(redirect_allowed(a, "https://cdn.example.net/x", false).is_ok());
        // Keyed requests stay on the same host.
        assert!(redirect_allowed(a, "https://cdn.example.net/x", true).is_err());
        assert!(redirect_allowed(a, "https://api.example.org:8443/x", true).is_err());
        // No https -> http downgrade, no local streaming server, no odd schemes.
        assert!(redirect_allowed(a, "http://api.example.org/v1/games", false).is_err());
        assert!(redirect_allowed(
            "http://addons.example.net/manifest.json",
            "http://127.0.0.1:11470/stream",
            false
        )
        .is_err());
        assert!(redirect_allowed(
            "http://addons.example.net/manifest.json",
            "http://[::ffff:7f00:1]:11470/s",
            false
        )
        .is_err());
        assert!(redirect_allowed(a, "file:///etc/hosts", false).is_err());
        assert!(redirect_allowed(a, "https://u:p@example.org/", false).is_err());
    }
}
