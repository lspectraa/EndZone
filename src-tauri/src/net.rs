//! Executes core [`HttpRequest`] descriptors. Blocking client, used from the polling thread and
//! from `spawn_blocking` in async commands. Errors never include header values (API keys).
//!
//! Redirects: every hop is re-checked with the core URL rules
//! ([`endzone_core::sources::url::redirect_allowed`]): http(s) only, no credentials, never the
//! local streaming-server port, no https → http downgrade. Requests that carry an API key use
//! a second client whose redirects must stay on the same host, so a key header is never sent
//! to another server (reqwest only strips `Authorization` on its own, not `X-Goog-Api-Key`).

use endzone_core::health::FetchFailure;
use endzone_core::http::HttpRequest;
use endzone_core::sources::url::redirect_allowed;
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;

/// Largest body we accept (manifests, scoreboards, feeds are far smaller).
const MAX_BODY: u64 = 8 * 1024 * 1024;

/// Most redirects followed per request.
const MAX_REDIRECTS: usize = 5;

/// Decide one redirect hop. Pure so it can be tested without a network.
fn redirect_decision(chain: &[String], next: &str, keyed: bool) -> bool {
    chain.len() < MAX_REDIRECTS
        && chain
            .first()
            .is_some_and(|first| redirect_allowed(first, next, keyed).is_ok())
        && chain
            .last()
            .is_some_and(|prev| redirect_allowed(prev, next, keyed).is_ok())
}

fn policy(keyed: bool) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        let chain: Vec<String> = attempt.previous().iter().map(|u| u.to_string()).collect();
        if redirect_decision(&chain, attempt.url().as_str(), keyed) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

fn build(keyed: bool) -> reqwest::blocking::Client {
    let builder = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(6))
        .redirect(policy(keyed));
    tls_roots(builder).build().expect("HTTP client")
}

/// Desktop keeps rustls' platform verifier (the OS trust store).
#[cfg(not(target_os = "android"))]
pub(crate) fn tls_roots(b: reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder {
    b
}

/// Android: rustls' platform verifier panics without JNI setup, so the clients get an explicit
/// root set instead: the bundled webpki roots plus the device's CA store, which holds the system
/// CAs and the CAs the user added (Settings › Security › Encryption & credentials). That's the
/// set the WebView trusts through network_security_config.xml, so a self-hosted add-on or tuner
/// behind a private CA works in both. Read once per app start; if the store can't be read, the
/// webpki roots alone. Plain http:// (LAN tuners, local add-ons) never touches TLS.
#[cfg(target_os = "android")]
pub(crate) fn tls_roots(b: reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder {
    static ANCHORS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
    let anchors = ANCHORS.get_or_init(|| {
        let device = crate::android_ca::device_certificates().unwrap_or_default();
        trust_anchors(bundled_roots(), &device)
    });
    certs_only(b, anchors)
}

/// Update traffic (the Android APK updater, `android_update.rs`): the bundled public webpki roots
/// only, never the device store, so a CA the user, a VPN/MDM profile or an inspection proxy added
/// cannot stand in for github.com on the code-delivery path. Stream, add-on and logo traffic keep
/// [`tls_roots`] (ADR-012).
#[cfg(target_os = "android")]
pub(crate) fn tls_roots_public_only(
    b: reqwest::blocking::ClientBuilder,
) -> reqwest::blocking::ClientBuilder {
    static ANCHORS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
    certs_only(b, ANCHORS.get_or_init(public_only_anchors))
}

/// The update client's anchor set: the bundled roots, with no device certificates at all.
#[cfg(any(test, target_os = "android"))]
fn public_only_anchors() -> Vec<Vec<u8>> {
    trust_anchors(bundled_roots(), &[])
}

#[cfg(any(test, target_os = "android"))]
fn bundled_roots() -> impl Iterator<Item = &'static [u8]> {
    webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .map(|c| c.as_ref())
}

/// The bundled roots, then the device's certificates, without duplicates. Every DER is parsed as
/// a trust anchor first and dropped if rustls can't use it, so one odd certificate on a device
/// never stops the client from building (reqwest fails the whole build on a bad root).
#[cfg(any(test, target_os = "android"))]
pub(crate) fn trust_anchors<'b>(
    bundled: impl IntoIterator<Item = &'b [u8]>,
    device: &[Vec<u8>],
) -> Vec<Vec<u8>> {
    let mut out: Vec<Vec<u8>> = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    let mut take = |der: &[u8]| {
        let mut probe = rustls::RootCertStore::empty();
        if seen.insert(der.to_vec())
            && probe
                .add(rustls::pki_types::CertificateDer::from(der))
                .is_ok()
        {
            out.push(der.to_vec());
        }
    };
    bundled.into_iter().for_each(&mut take);
    device.iter().for_each(|d| take(d));
    out
}

/// Trust exactly these roots (no platform verifier).
#[cfg(any(test, target_os = "android"))]
fn certs_only(
    b: reqwest::blocking::ClientBuilder,
    anchors: &[Vec<u8>],
) -> reqwest::blocking::ClientBuilder {
    b.tls_certs_only(
        anchors
            .iter()
            .filter_map(|der| reqwest::tls::Certificate::from_der(der).ok()),
    )
}

/// This host answers 403 when the request names the app. A plain library UA is accepted.
fn plain_user_agent(url: &str) -> bool {
    let host = host_of(url);
    let host = host.split(':').next().unwrap_or(host);
    host.eq_ignore_ascii_case("site.api.espn.com")
        || host.eq_ignore_ascii_case("site.web.api.espn.com")
        || host.eq_ignore_ascii_case("sports.core.api.espn.com")
}

fn client(keyed: bool) -> &'static reqwest::blocking::Client {
    static PLAIN: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    static KEYED: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    if keyed {
        KEYED.get_or_init(|| build(true))
    } else {
        PLAIN.get_or_init(|| build(false))
    }
}

/// Host part of a URL for messages (no credentials, path or query, which may carry ids).
pub(crate) fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    authority.rsplit('@').next().unwrap_or(authority)
}

/// Fetch for commands that show the error as text (manifest, tuner and playlist reads).
pub fn fetch(req: &HttpRequest) -> Result<String, String> {
    fetch_classified(req).map_err(|e| e.to_string())
}

/// Fetch with the failure classified for the data-feed health (offline, rate limited, refused
/// key, server error…). Failures carry the host only.
pub fn fetch_classified(req: &HttpRequest) -> Result<String, FetchFailure> {
    let host = host_of(&req.url).to_string();
    let resp = send(req)?;
    let mut body = String::new();
    resp.take(MAX_BODY)
        .read_to_string(&mut body)
        .map_err(|e| body_read_failure(host, &e))?;
    Ok(body)
}

/// A feed body, or a 304 that says the stored items are still current.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FeedFetch {
    Body {
        bytes: Vec<u8>,
        etag: Option<String>,
        last_modified: Option<String>,
        content_type: String,
    },
    NotModified,
}

/// Read at most `cap` bytes. One more byte is a refusal, so a huge feed is never stored.
pub fn read_capped(reader: &mut impl Read, cap: usize) -> Result<Vec<u8>, ()> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    while buf.len() <= cap {
        match reader.read(&mut chunk) {
            Ok(0) => return Ok(buf),
            Ok(n) => {
                let room = cap.saturating_add(1).saturating_sub(buf.len());
                buf.extend_from_slice(&chunk[..n.min(room)]);
                if buf.len() > cap {
                    return Err(());
                }
            }
            Err(_) => return Err(()),
        }
    }
    Err(())
}

/// Fetch one news feed. The body stays bytes so the core can decode a declared Latin-1 feed.
/// Anything over the feed cap is `too big` and is not kept.
pub fn fetch_feed(req: &HttpRequest) -> Result<FeedFetch, FetchFailure> {
    let host = host_of(&req.url).to_string();
    let resp = send_raw(req)?;
    let status = resp.status();
    if status.as_u16() == 304 {
        return Ok(FeedFetch::NotModified);
    }
    if status.is_redirection() {
        return Err(FetchFailure::Other {
            host,
            why: "redirected somewhere EndZone won't follow".into(),
        });
    }
    if !status.is_success() {
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok());
        return Err(status_failure(host, status.as_u16(), retry_after));
    }
    let etag = header_token(&resp, reqwest::header::ETAG);
    let last_modified = header_token(&resp, reqwest::header::LAST_MODIFIED);
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let cap = endzone_core::news::MAX_FEED_BYTES;
    let mut body = resp.take(cap as u64 + 1);
    let bytes = read_capped(&mut body, cap).map_err(|_| FetchFailure::Other {
        host,
        why: endzone_core::health::TOO_BIG.into(),
    })?;
    Ok(FeedFetch::Body {
        bytes,
        etag,
        last_modified,
        content_type,
    })
}

fn header_token(
    resp: &reqwest::blocking::Response,
    name: reqwest::header::HeaderName,
) -> Option<String> {
    let value = resp.headers().get(name)?.to_str().ok()?.trim();
    if value.is_empty() || value.len() > 256 || value.chars().any(|c| c.is_control()) {
        None
    } else {
        Some(value.to_string())
    }
}

/// A bounded GET for Test and Check: the same client, timeouts and redirect rules as
/// [`fetch`], but it stops after `limit` bytes. Returns the content type and those bytes
/// (lossily decoded). Nothing is played.
pub fn probe(req: &HttpRequest, limit: u64) -> Result<(String, String), FetchFailure> {
    let host = host_of(&req.url).to_string();
    let resp = send(req)?;
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mut bytes = Vec::new();
    resp.take(limit.min(MAX_BODY))
        .read_to_end(&mut bytes)
        .map_err(|_| FetchFailure::Other {
            host,
            why: "sent an unreadable response".into(),
        })?;
    Ok((content_type, String::from_utf8_lossy(&bytes).into_owned()))
}

/// Send the request; a redirect the policy refused or a non-success status is a failure.
fn send(req: &HttpRequest) -> Result<reqwest::blocking::Response, FetchFailure> {
    let host = host_of(&req.url).to_string();
    let resp = send_raw(req)?;
    let status = resp.status();
    if status.is_redirection() {
        return Err(FetchFailure::Other {
            host,
            why: "redirected somewhere EndZone won't follow".into(),
        });
    }
    if !status.is_success() {
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok());
        return Err(status_failure(host, status.as_u16(), retry_after));
    }
    Ok(resp)
}

/// Send the request and return the response, including 304. Redirects the policy refused
/// still arrive as a 3xx here; callers decide.
fn send_raw(req: &HttpRequest) -> Result<reqwest::blocking::Response, FetchFailure> {
    let host = host_of(&req.url).to_string();
    let keyed = req.headers.iter().any(|h| h.is_sensitive());
    let mut rb = client(keyed).get(&req.url);
    let own_agent = req
        .headers
        .iter()
        .any(|h| h.name.eq_ignore_ascii_case("user-agent"));
    if own_agent {
        // A stream's own User-Agent (set under Advanced) is sent as it is.
    } else if plain_user_agent(&req.url) {
        rb = rb.header(reqwest::header::USER_AGENT, "reqwest/0.13");
    } else {
        rb = rb.header(
            reqwest::header::USER_AGENT,
            concat!("EndZone/", env!("CARGO_PKG_VERSION")),
        );
    }
    for h in &req.headers {
        let mut value =
            reqwest::header::HeaderValue::from_str(h.value()).map_err(|_| FetchFailure::Other {
                host: host.clone(),
                why: "couldn't build the request".into(),
            })?;
        // Keeps the value out of reqwest's own Debug output.
        value.set_sensitive(h.is_sensitive());
        rb = rb.header(h.name.as_str(), value);
    }
    rb.send().map_err(|e| send_failure(&host, &e))
}

/// Classify a non-success status. Pure so it can be tested without a network.
fn status_failure(host: String, status: u16, retry_after: Option<&str>) -> FetchFailure {
    match status {
        401 | 403 => FetchFailure::Unauthorized { host, status },
        429 => FetchFailure::RateLimited {
            host,
            // Seconds only; an HTTP date falls back to the default wait.
            retry_after_s: retry_after.and_then(|v| v.trim().parse().ok()),
        },
        500..=599 => FetchFailure::Server { host, status },
        _ => FetchFailure::Http { host, status },
    }
}

/// A body that never finished arriving is a connection problem. Calling it unreadable makes a
/// dropped scoreboard look like the feed sent a document EndZone could not parse.
fn body_read_failure(host: String, e: &std::io::Error) -> FetchFailure {
    match e.kind() {
        std::io::ErrorKind::TimedOut => FetchFailure::Timeout { host },
        std::io::ErrorKind::Interrupted
        | std::io::ErrorKind::UnexpectedEof
        | std::io::ErrorKind::ConnectionReset
        | std::io::ErrorKind::ConnectionAborted
        | std::io::ErrorKind::BrokenPipe
        | std::io::ErrorKind::NotConnected => FetchFailure::Offline { host },
        _ => FetchFailure::Other {
            host,
            why: "sent an unreadable response".into(),
        },
    }
}

fn send_failure(host: &str, e: &reqwest::Error) -> FetchFailure {
    let host = host.to_string();
    if e.is_timeout() {
        FetchFailure::Timeout { host }
    } else if e.is_connect() {
        FetchFailure::Offline { host }
    } else if e.is_redirect() {
        FetchFailure::Other {
            host,
            why: "too many redirects".into(),
        }
    } else {
        // DNS failures and dropped connections surface here on some platforms.
        FetchFailure::Offline { host }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- Android trust anchors (net::trust_anchors; the JNI read itself needs a device) ----

    /// A public CA certificate made for these tests (no key kept), standing in for a CA the user
    /// added on the phone.
    const USER_CA: &[u8] = include_bytes!("testdata/user-ca.der");

    #[test]
    fn android_roots_keep_the_bundled_set_and_build_a_client() {
        let anchors = trust_anchors(bundled_roots(), &[]);
        assert!(anchors.len() > 100, "{}", anchors.len());
        assert_eq!(
            anchors.len(),
            bundled_roots().count(),
            "no bundled root dropped"
        );
        let client = certs_only(reqwest::blocking::Client::builder(), &anchors).build();
        assert!(client.is_ok(), "{:?}", client.err());
    }

    #[test]
    fn android_roots_add_user_cas_and_drop_duplicates_and_garbage() {
        let bundled: Vec<&[u8]> = bundled_roots().collect();
        let device = vec![
            USER_CA.to_vec(),
            bundled[0].to_vec(), // a system CA the device also lists
            USER_CA.to_vec(),    // listed twice
            b"not a certificate".to_vec(),
            Vec::new(),
            USER_CA[..USER_CA.len() / 2].to_vec(), // truncated DER
        ];
        let anchors = trust_anchors(bundled.iter().copied(), &device);
        assert_eq!(anchors.len(), bundled.len() + 1);
        assert_eq!(anchors.last().map(Vec::as_slice), Some(USER_CA));
        assert_eq!(
            anchors.iter().filter(|a| a.as_slice() == USER_CA).count(),
            1
        );
        // Garbage never reaches reqwest, which would fail the whole client build on it.
        let client = certs_only(reqwest::blocking::Client::builder(), &anchors).build();
        assert!(client.is_ok(), "{:?}", client.err());
        let raw = reqwest::blocking::Client::builder()
            .tls_certs_only(reqwest::tls::Certificate::from_der(b"not a certificate"))
            .build();
        assert!(raw.is_err(), "reqwest rejects a bad root, hence the filter");
    }

    #[test]
    fn read_capped_refuses_over_cap() {
        let mut ok = std::io::Cursor::new(vec![1u8, 2, 3, 4]);
        assert_eq!(read_capped(&mut ok, 4).unwrap(), vec![1, 2, 3, 4]);
        let mut over = std::io::Cursor::new(vec![1u8, 2, 3, 4, 5]);
        assert!(read_capped(&mut over, 4).is_err());
        let mut empty = std::io::Cursor::new(Vec::<u8>::new());
        assert_eq!(read_capped(&mut empty, 4).unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn the_update_client_trusts_only_the_bundled_public_roots() {
        let anchors = public_only_anchors();
        let bundled: Vec<&[u8]> = bundled_roots().collect();
        assert_eq!(anchors.len(), bundled.len());
        assert!(bundled
            .iter()
            .zip(&anchors)
            .all(|(b, a)| *b == a.as_slice()));
        assert!(
            !anchors.iter().any(|a| a.as_slice() == USER_CA),
            "a user-added CA never reaches the update client"
        );
        // The stream/add-on set does take it, so the two really differ.
        let streams = trust_anchors(bundled_roots(), &[USER_CA.to_vec()]);
        assert!(streams.iter().any(|a| a.as_slice() == USER_CA));
        let client = certs_only(reqwest::blocking::Client::builder(), &anchors).build();
        assert!(client.is_ok(), "{:?}", client.err());
    }

    #[test]
    fn android_roots_without_a_device_store_are_the_webpki_set() {
        // device_certificates() failing (no JNI context) leaves the bundled roots only.
        let device: Vec<Vec<u8>> = Vec::new();
        let anchors = trust_anchors(bundled_roots(), &device);
        assert!(bundled_roots()
            .zip(&anchors)
            .all(|(b, a)| b == a.as_slice()));
    }

    #[test]
    fn the_scoreboard_host_does_not_get_the_app_user_agent() {
        assert!(plain_user_agent(
            "https://site.web.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard"
        ));
        assert!(plain_user_agent("https://site.api.espn.com/scoreboard"));
        assert!(plain_user_agent(
            "https://sports.core.api.espn.com/v2/sports/hockey/leagues"
        ));
        assert!(!plain_user_agent("https://api.example.org/scoreboard"));
    }

    #[test]
    fn host_only_in_messages() {
        assert_eq!(
            host_of("https://api.example.org/a/b?key=x"),
            "api.example.org"
        );
        assert_eq!(
            host_of("http://192.168.1.50:5004/lineup.json"),
            "192.168.1.50:5004"
        );
        assert_eq!(
            host_of("https://user:secret@api.example.org/x"),
            "api.example.org"
        );
    }

    fn chain(xs: &[&str]) -> Vec<String> {
        xs.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn redirect_hops_are_checked() {
        let start = chain(&["https://api.example.org/v1/games"]);
        assert!(redirect_decision(
            &start,
            "https://api.example.org/v2/games",
            true
        ));
        assert!(redirect_decision(
            &start,
            "https://cdn.example.net/a.json",
            false
        ));
        // A keyed request never follows a redirect to another host.
        assert!(!redirect_decision(
            &start,
            "https://cdn.example.net/a.json",
            true
        ));
        // No downgrade, no local streaming server, no odd schemes, no credentials.
        assert!(!redirect_decision(
            &start,
            "http://api.example.org/v1/games",
            false
        ));
        assert!(!redirect_decision(
            &chain(&["http://addons.example.net/manifest.json"]),
            "http://127.0.0.1:11470/stream",
            false
        ));
        assert!(!redirect_decision(&start, "file:///etc/hosts", false));
        assert!(!redirect_decision(
            &start,
            "https://u:p@cdn.example.net/",
            false
        ));
        // Hop limit.
        let long = chain(&["https://a.example.org/"; MAX_REDIRECTS]);
        assert!(!redirect_decision(&long, "https://a.example.org/x", false));
        // Keyed chains are checked against the first URL, not just the last hop.
        let hopped = chain(&["https://api.example.org/", "https://api.example.org/b"]);
        assert!(!redirect_decision(
            &hopped,
            "https://other.example.org/",
            true
        ));
    }

    #[test]
    fn statuses_are_classified_for_the_feed_health() {
        let h = || "api.example.org".to_string();
        assert_eq!(
            status_failure(h(), 401, None),
            FetchFailure::Unauthorized {
                host: h(),
                status: 401
            }
        );
        assert!(matches!(
            status_failure(h(), 403, None),
            FetchFailure::Unauthorized { status: 403, .. }
        ));
        assert_eq!(
            status_failure(h(), 429, Some(" 90 ")),
            FetchFailure::RateLimited {
                host: h(),
                retry_after_s: Some(90)
            }
        );
        assert_eq!(
            status_failure(h(), 429, Some("Wed, 21 Oct 2026 07:28:00 GMT")),
            FetchFailure::RateLimited {
                host: h(),
                retry_after_s: None
            }
        );
        assert!(matches!(
            status_failure(h(), 503, None),
            FetchFailure::Server { status: 503, .. }
        ));
        assert!(matches!(
            status_failure(h(), 404, None),
            FetchFailure::Http { status: 404, .. }
        ));
        // Text messages keep the pass 1 wording.
        assert_eq!(
            status_failure(h(), 401, None).to_string(),
            "api.example.org refused the request (401)"
        );
    }

    #[test]
    fn invalid_header_values_fail_without_echoing_them() {
        use endzone_core::http::{CallKind, Header};
        use endzone_core::secret::Secret;
        let req = HttpRequest::get(CallKind::Addon, "https://api.example.org/x")
            .with_header(Header::sensitive("X-Key", Secret::new("bad\nsecretvalue")));
        let err = fetch(&req).unwrap_err();
        assert!(!err.contains("secretvalue"), "{err}");
        assert!(err.contains("api.example.org"));
    }
}
