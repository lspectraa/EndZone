//! A string secret (API keys) that never prints its value.
//!
//! `Debug` and `Display` are redacted so a key can't leak through logs, panics or error
//! messages. Serialization writes the plain value because the only place it is serialized is the
//! local settings file in the OS app-config directory.

use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Secret(value.into().trim().to_string())
    }

    /// The raw value. Only call this where the value is sent to its service.
    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// A safe hint for the UI, e.g. "set (…7f2a)". Never more than the last 4 chars.
    pub fn hint(&self) -> String {
        if self.0.is_empty() {
            return "not set".into();
        }
        let n = self.0.chars().count();
        if n < 12 {
            return "set".into();
        }
        let tail: String = self.0.chars().skip(n - 4).collect();
        format!("set (…{tail})")
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

impl fmt::Display for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("<redacted>")
    }
}

/// Replace every occurrence of `secret` in `text` (for scrubbing error bodies before logging).
pub fn scrub(text: &str, secret: &Secret) -> String {
    if secret.is_empty() {
        return text.to_string();
    }
    text.replace(secret.expose(), "<redacted>")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_and_display_are_redacted() {
        let s = Secret::new("sk-test-not-a-real-key-123456");
        assert_eq!(format!("{s:?}"), "Secret(<redacted>)");
        assert_eq!(format!("{s}"), "<redacted>");
        assert!(!format!("{s:?} {s}").contains("not-a-real"));
    }

    #[test]
    fn hint_shows_at_most_four_chars() {
        assert_eq!(Secret::default().hint(), "not set");
        assert_eq!(Secret::new("short").hint(), "set");
        assert_eq!(Secret::new("abcdefghijkl7f2a").hint(), "set (…7f2a)");
    }

    #[test]
    fn scrub_removes_value() {
        let s = Secret::new("topsecretvalue");
        assert_eq!(scrub("bad key topsecretvalue!", &s), "bad key <redacted>!");
    }

    #[test]
    fn trims_whitespace_on_input() {
        assert_eq!(Secret::new("  abc \n").expose(), "abc");
    }
}
