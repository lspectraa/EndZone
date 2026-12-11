//! HTTP request descriptors. The core never performs I/O: adapters describe requests, the shell
//! executes them and hands the body back for parsing.

use crate::secret::Secret;
use serde::Serialize;
use std::fmt;

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Header {
    pub name: String,
    #[serde(skip)]
    value: HeaderValue,
}

#[derive(Clone, PartialEq, Eq)]
enum HeaderValue {
    Plain(String),
    Sensitive(Secret),
}

impl Header {
    pub fn plain(name: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            value: HeaderValue::Plain(value.into()),
        }
    }

    pub fn sensitive(name: impl Into<String>, value: Secret) -> Self {
        Self {
            name: name.into(),
            value: HeaderValue::Sensitive(value),
        }
    }

    /// The raw value, for the HTTP client only.
    pub fn value(&self) -> &str {
        match &self.value {
            HeaderValue::Plain(v) => v,
            HeaderValue::Sensitive(s) => s.expose(),
        }
    }

    pub fn is_sensitive(&self) -> bool {
        matches!(self.value, HeaderValue::Sensitive(_))
    }
}

impl fmt::Debug for Header {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.value {
            HeaderValue::Plain(v) => write!(f, "{}: {}", self.name, v),
            HeaderValue::Sensitive(_) => write!(f, "{}: <redacted>", self.name),
        }
    }
}

/// What kind of call this is, for the polling budget and logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CallKind {
    Scoreboard,
    Plays,
    WinProb,
    Pregame,
    Addon,
    Lineup,
    /// RSS/Atom headlines the user subscribed to.
    News,
    /// Video-platform playlist items for the clip strip.
    Clips,
    /// One game's summary stats ("The game in numbers").
    Detail,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub kind: CallKind,
    pub url: String,
    pub headers: Vec<Header>,
}

impl HttpRequest {
    pub fn get(kind: CallKind, url: impl Into<String>) -> Self {
        Self {
            kind,
            url: url.into(),
            headers: vec![Header::plain("Accept", "application/json")],
        }
    }

    pub fn with_header(mut self, h: Header) -> Self {
        self.headers.push(h);
        self
    }
}

/// Percent-encode a query value (RFC 3986 unreserved characters pass through).
pub fn encode_query(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_headers_are_redacted_in_debug() {
        let req = HttpRequest::get(CallKind::Scoreboard, "https://api.example.org/x").with_header(
            Header::sensitive("Authorization", Secret::new("Bearer abc123secret")),
        );
        let dbg = format!("{req:?}");
        assert!(dbg.contains("Authorization: <redacted>"));
        assert!(!dbg.contains("abc123secret"));
        assert_eq!(req.headers[1].value(), "Bearer abc123secret");
        // Serialized form (sent to the UI for diagnostics) never includes values.
        let json = serde_json::to_string(&req).unwrap();
        assert!(!json.contains("abc123secret"));
    }

    #[test]
    fn encodes_query_values() {
        assert_eq!(encode_query("a b&c"), "a%20b%26c");
        assert_eq!(encode_query("slate"), "slate");
    }
}
