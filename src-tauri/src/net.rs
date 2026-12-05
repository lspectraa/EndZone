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

/// Android: the platform verifier panics without JNI setup, so trust the webpki roots instead.
/// Plain http:// (LAN tuners, local add-ons) never touches TLS and works the same as desktop.
#[cfg(target_os = "android")]
pub(crate) fn tls_roots(b: reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder {
    let roots = webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|der| reqwest::tls::Certificate::from_der(der.as_ref()).ok());
    b.tls_certs_only(roots)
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
    let keyed = req.headers.iter().any(|h| h.is_sensitive());
    let mut rb = client(keyed).get(&req.url);
    if plain_user_agent(&req.url) {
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
    let resp = rb.send().map_err(|e| send_failure(&host, &e))?;
    let status = resp.status();
    if status.is_redirection() {
        // The policy stopped at a hop it didn't allow.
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
    let mut body = String::new();
    resp.take(MAX_BODY)
        .read_to_string(&mut body)
        .map_err(|_| FetchFailure::Other {
            host,
            why: "sent an unreadable response".into(),
        })?;
    Ok(body)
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
            "api.example.org refused the request (401); check your API key"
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
