//! Test and Check verdicts. The shell makes one bounded request (its normal HTTP client, with
//! its timeouts and redirect rules, reading only the first bytes); this module turns what came
//! back into plain words with a next step. It never plays anything.

use crate::health::FetchFailure;
use serde::{Deserialize, Serialize};

/// How many bytes a Test reads from a stream address.
pub const PROBE_BYTES: u64 = 64 * 1024;

/// What the bounded request returned.
#[derive(Debug, Clone, PartialEq)]
pub enum ProbeOutcome {
    Answered {
        content_type: String,
        /// The first bytes of the body, lossily decoded.
        head: String,
    },
    Failed(FetchFailure),
}

/// The answer shown in the Test panel or as a source's status.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub ok: bool,
    pub reason: String,
    pub next_step: String,
}

impl Verdict {
    fn ok(reason: impl Into<String>) -> Self {
        Self {
            ok: true,
            reason: reason.into(),
            next_step: String::new(),
        }
    }

    fn bad(reason: impl Into<String>, next: impl Into<String>) -> Self {
        Self {
            ok: false,
            reason: reason.into(),
            next_step: next.into(),
        }
    }
}

/// A failed request in plain words.
pub fn failure_verdict(f: &FetchFailure) -> Verdict {
    match f {
        FetchFailure::Offline { host } => Verdict::bad(
            format!("{host} didn't answer."),
            "Check your internet connection and that the source is up, then try again.",
        ),
        FetchFailure::Timeout { host } => Verdict::bad(
            format!("{host} took too long to answer."),
            "Try again in a minute. If it keeps happening, the source may be down.",
        ),
        FetchFailure::Unauthorized { host, status } => Verdict::bad(
            format!("{host} refused the request ({status})."),
            "The link may have expired, or it may need a Referer or User-Agent. Get a fresh \
             link, or set the headers under Advanced.",
        ),
        FetchFailure::Http { host, status: 404 } => Verdict::bad(
            format!("{host} says there's nothing at that address (404)."),
            "The link may have ended. Get a fresh link from the source.",
        ),
        FetchFailure::Http { host, status } => Verdict::bad(
            format!("{host} answered with an error ({status})."),
            "Check the address, or get a fresh link from the source.",
        ),
        FetchFailure::Server { host, status } => Verdict::bad(
            format!("{host} had a problem on its side ({status})."),
            "Try again later.",
        ),
        FetchFailure::RateLimited { host, .. } => Verdict::bad(
            format!("{host} asked EndZone to slow down."),
            "Wait a minute, then try again.",
        ),
        FetchFailure::Other { host, why } => {
            Verdict::bad(format!("{host} {why}."), "Check the address and try again.")
        }
    }
}

fn looks_like_page(head: &str, content_type: &str) -> bool {
    let start = head.trim_start().to_ascii_lowercase();
    content_type.to_ascii_lowercase().contains("text/html")
        || start.starts_with("<!doctype html")
        || start.starts_with("<html")
}

/// Verdict for a stream address (Test, or Check on a stream link).
pub fn stream_verdict(outcome: &ProbeOutcome) -> Verdict {
    let (content_type, head) = match outcome {
        ProbeOutcome::Failed(f) => return failure_verdict(f),
        ProbeOutcome::Answered { content_type, head } => (content_type, head),
    };
    let ct = content_type.to_ascii_lowercase();
    if looks_like_page(head, content_type) {
        return Verdict::bad(
            "The address answers with a web page, not a stream.",
            "Open the page in a browser and copy the stream's own address (it often ends in \
             .m3u8).",
        );
    }
    if head.trim_start().starts_with("#EXTM3U") || ct.contains("mpegurl") {
        return Verdict::ok("Answers with an HLS playlist.");
    }
    if ct.starts_with("video/") || ct.contains("mp2t") || head.as_bytes().first() == Some(&0x47) {
        return Verdict::ok("Answers with video.");
    }
    if head.trim().is_empty() {
        return Verdict::bad(
            "The address answered, but sent nothing.",
            "The stream may not be live yet. Try again closer to the start.",
        );
    }
    Verdict::ok("The address answers. EndZone can't tell the stream type until it plays.")
}

/// Verdict for a playlist that was read in full (Check on a playlist with an address).
pub fn playlist_verdict(read: Result<usize, &FetchFailure>) -> Verdict {
    match read {
        Err(f) => failure_verdict(f),
        Ok(0) => Verdict::bad(
            "The playlist answered, but has no channels EndZone can play.",
            "Check the address with the source; it may need a fresh link.",
        ),
        Ok(n) => Verdict::ok(format!(
            "Playlist answers with {n} channel{}.",
            if n == 1 { "" } else { "s" }
        )),
    }
}

/// Note shown when an add-on's manifest version changed since the last check.
pub fn addon_update(old: &str, new: &str) -> Option<String> {
    let (old, new) = (old.trim(), new.trim());
    if old.is_empty() || new.is_empty() || old == new {
        return None;
    }
    Some(format!("Add-on updated: {old} → {new}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answered(ct: &str, head: &str) -> ProbeOutcome {
        ProbeOutcome::Answered {
            content_type: ct.into(),
            head: head.into(),
        }
    }

    #[test]
    fn a_stream_test_says_why_and_what_next() {
        assert!(stream_verdict(&answered("application/vnd.apple.mpegurl", "#EXTM3U\n")).ok);
        assert!(stream_verdict(&answered("video/mp2t", "G")).ok);
        let page = stream_verdict(&answered("text/html", "<!DOCTYPE html><html>"));
        assert!(!page.ok);
        assert!(page.next_step.contains(".m3u8"));
        let empty = stream_verdict(&answered("", ""));
        assert!(!empty.ok);
        let gone = stream_verdict(&ProbeOutcome::Failed(FetchFailure::Http {
            host: "live.example.com".into(),
            status: 404,
        }));
        assert!(!gone.ok);
        assert!(gone.reason.contains("404"));
        let refused = stream_verdict(&ProbeOutcome::Failed(FetchFailure::Unauthorized {
            host: "live.example.com".into(),
            status: 403,
        }));
        assert!(refused.next_step.contains("Referer"));
        let offline = stream_verdict(&ProbeOutcome::Failed(FetchFailure::Offline {
            host: "live.example.com".into(),
        }));
        assert!(offline.reason.starts_with("live.example.com"));
    }

    #[test]
    fn a_playlist_check_counts_channels() {
        assert!(playlist_verdict(Ok(3)).ok);
        assert!(!playlist_verdict(Ok(0)).ok);
        let f = FetchFailure::Timeout {
            host: "lists.example.com".into(),
        };
        assert!(!playlist_verdict(Err(&f)).ok);
    }

    #[test]
    fn an_addon_version_change_is_noted() {
        assert_eq!(
            addon_update("1.0.0", "1.1.0").as_deref(),
            Some("Add-on updated: 1.0.0 → 1.1.0")
        );
        assert_eq!(addon_update("", "1.1.0"), None);
        assert_eq!(addon_update("1.1.0", "1.1.0"), None);
    }
}
