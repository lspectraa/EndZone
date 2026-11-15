//! Executes core [`HttpRequest`] descriptors. Blocking client, used from the polling thread and
//! from `spawn_blocking` in async commands. Errors never include header values (API keys).
//!
//! Redirects: every hop is re-checked with the core URL rules
//! ([`endzone_core::sources::url::redirect_allowed`]): http(s) only, no credentials, never the
//! local streaming-server port, no https → http downgrade. Requests that carry an API key use
//! a second client whose redirects must stay on the same host, so a key header is never sent
//! to another server (reqwest only strips `Authorization` on its own, not `X-Goog-Api-Key`).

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
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(6))
        .user_agent(concat!("EndZone/", env!("CARGO_PKG_VERSION")))
        .redirect(policy(keyed))
        .build()
        .expect("HTTP client")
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
fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    authority.rsplit('@').next().unwrap_or(authority)
}

pub fn fetch(req: &HttpRequest) -> Result<String, String> {
    let host = host_of(&req.url).to_string();
    let keyed = req.headers.iter().any(|h| h.is_sensitive());
    let mut rb = client(keyed).get(&req.url);
    for h in &req.headers {
        let mut value = reqwest::header::HeaderValue::from_str(h.value())
            .map_err(|_| format!("Couldn't build the request to {host}"))?;
        // Keeps the value out of reqwest's own Debug output.
        value.set_sensitive(h.is_sensitive());
        rb = rb.header(h.name.as_str(), value);
    }
    let resp = rb
        .send()
        .map_err(|e| format!("Couldn't reach {host} ({})", short_reason(&e)))?;
    let status = resp.status();
    if status.is_redirection() {
        // The policy stopped at a hop it didn't allow.
        return Err(format!("{host} redirected somewhere EndZone won't follow"));
    }
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => format!("{host} refused the request ({status}); check your API key"),
            429 => format!("{host} is rate limiting ({status}); polling will slow down"),
            _ => format!("{host} answered {status}"),
        });
    }
    let mut body = String::new();
    resp.take(MAX_BODY)
        .read_to_string(&mut body)
        .map_err(|_| format!("{host} sent an unreadable response"))?;
    Ok(body)
}

fn short_reason(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timed out"
    } else if e.is_connect() {
        "connection failed"
    } else if e.is_redirect() {
        "too many redirects"
    } else {
        "request failed"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
