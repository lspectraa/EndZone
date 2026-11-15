//! Executes core [`HttpRequest`] descriptors. Blocking client, used from the polling thread and
//! from `spawn_blocking` in async commands. Errors never include header values (API keys).

use endzone_core::http::HttpRequest;
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;

/// Largest body we accept (manifests, scoreboards, feeds are far smaller).
const MAX_BODY: u64 = 8 * 1024 * 1024;

fn client() -> &'static reqwest::blocking::Client {
    static C: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(12))
            .connect_timeout(Duration::from_secs(6))
            .user_agent(concat!("EndZone/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("HTTP client")
    })
}

/// Host part of a URL for messages (no path or query, which may carry ids).
fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or(rest)
}

pub fn fetch(req: &HttpRequest) -> Result<String, String> {
    let host = host_of(&req.url).to_string();
    let mut rb = client().get(&req.url);
    for h in &req.headers {
        rb = rb.header(h.name.as_str(), h.value());
    }
    let resp = rb
        .send()
        .map_err(|e| format!("Couldn't reach {host} ({})", short_reason(&e)))?;
    let status = resp.status();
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
    }
}
