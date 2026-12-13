//! What "Add feed" shows before anything is saved. The shell probes the URL;
//! this function only classifies the bytes it already has.

use serde::{Deserialize, Serialize};

use super::parse::{self, FeedKind, ParseError, MAX_FEED_BYTES};
use super::url::clean_link;
use super::{item_from_raw, ItemFeed, NewsItem};
use crate::health::{FetchFailure, TOO_BIG};
use crate::model::{Millis, Sport};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetectedKind {
    Rss,
    Atom,
    Html,
    Json,
    Empty,
    Refused,
    TooBig,
    /// The server answered with an error status (404, 403, 429, 5xx…).
    HttpError,
    Unreachable,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedCheck {
    pub kind: DetectedKind,
    pub title: String,
    pub items: usize,
    pub newest_at: Option<Millis>,
    pub with_images: usize,
    pub without_link: usize,
    pub inferred_sport: Option<Sport>,
    pub preview: Vec<NewsItem>,
    pub alternates: Vec<String>,
}

impl FeedCheck {
    fn bare(kind: DetectedKind) -> Self {
        Self {
            kind,
            title: String::new(),
            items: 0,
            newest_at: None,
            with_images: 0,
            without_link: 0,
            inferred_sport: None,
            preview: Vec::new(),
            alternates: Vec::new(),
        }
    }
}

/// What "Add feed" shows when the probe itself failed. Only a failure to connect is
/// "unreachable"; a body over the cap and an error status say so (Dec 10 audit E15).
pub fn failed_check(failure: &FetchFailure) -> FeedCheck {
    FeedCheck::bare(match failure {
        FetchFailure::Other { why, .. } if why == TOO_BIG => DetectedKind::TooBig,
        FetchFailure::RateLimited { .. }
        | FetchFailure::Unauthorized { .. }
        | FetchFailure::Server { .. }
        | FetchFailure::Http { .. } => DetectedKind::HttpError,
        FetchFailure::Offline { .. }
        | FetchFailure::Timeout { .. }
        | FetchFailure::Other { .. } => DetectedKind::Unreachable,
    })
}

pub fn detect(url: &str, content_type: &str, body: &[u8], now: Millis) -> FeedCheck {
    if content_type.eq_ignore_ascii_case("unreachable") {
        return FeedCheck::bare(DetectedKind::Unreachable);
    }
    if body.len() > MAX_FEED_BYTES {
        return FeedCheck::bare(DetectedKind::TooBig);
    }
    let sniff = String::from_utf8_lossy(body);
    let trimmed = sniff.trim_start();
    let ctype = content_type.to_ascii_lowercase();
    if ctype.contains("json") || trimmed.starts_with('{') || trimmed.starts_with('[') {
        return FeedCheck::bare(DetectedKind::Json);
    }
    match parse::parse(body) {
        Ok(feed) if feed.items.is_empty() => {
            let mut check = FeedCheck::bare(DetectedKind::Empty);
            check.title = feed.title;
            check
        }
        Ok(feed) => {
            let kind = match feed.kind {
                FeedKind::Atom => DetectedKind::Atom,
                FeedKind::Rss2 | FeedKind::Rss1 => DetectedKind::Rss,
            };
            let site = if feed.site_link.is_empty() {
                url
            } else {
                feed.site_link.as_str()
            };
            let spec = ItemFeed {
                id: "check",
                label: if feed.title.is_empty() {
                    "Feed"
                } else {
                    feed.title.as_str()
                },
                feed_url: url,
                site_link: site,
                builtin: false,
                sport: None,
            };
            let built: Vec<NewsItem> = feed
                .items
                .iter()
                .filter_map(|raw| item_from_raw(raw, &spec, now))
                .collect();
            let mut check = FeedCheck::bare(kind);
            check.title = feed.title;
            check.items = built.len();
            check.with_images = built.iter().filter(|i| i.image.is_some()).count();
            check.without_link = built.iter().filter(|i| i.url.is_none()).count();
            check.newest_at = built.iter().map(|i| i.at).max();
            check.preview = built.into_iter().take(3).collect();
            check
        }
        Err(ParseError::Doctype) if looks_html(&sniff, &ctype) => html_check(&sniff, url),
        Err(_) if looks_html(&sniff, &ctype) => html_check(&sniff, url),
        Err(_) => FeedCheck::bare(DetectedKind::Refused),
    }
}

fn looks_html(body: &str, ctype: &str) -> bool {
    ctype.contains("html")
        || body.to_ascii_lowercase().contains("<html")
        || body.to_ascii_lowercase().contains("<link")
}

fn html_check(body: &str, base: &str) -> FeedCheck {
    let mut check = FeedCheck::bare(DetectedKind::Html);
    check.alternates = alternates(body, base);
    check
}

fn alternates(html: &str, base: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut offset = 0;
    while offset < lower.len() {
        let Some(rel) = lower[offset..].find("<link") else {
            break;
        };
        let abs = offset + rel;
        let end = html[abs..]
            .find('>')
            .map(|n| abs + n + 1)
            .unwrap_or(html.len());
        let tag = &html[abs..end.min(html.len())];
        let tag_l = tag.to_ascii_lowercase();
        let alternate = tag_l.contains("alternate");
        let feed = tag_l.contains("application/rss+xml") || tag_l.contains("application/atom+xml");
        if alternate && feed {
            if let Some(href) = href_of(tag) {
                if let Some(clean) = clean_link(&href, base) {
                    if !out.contains(&clean) {
                        out.push(clean);
                    }
                }
            }
        }
        if out.len() == 3 {
            break;
        }
        offset = end.max(abs + 1);
    }
    out
}

fn href_of(tag: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let at = lower.find("href=")?;
    let rest = &tag[at + 5..];
    let quote = rest.chars().next()?;
    if quote == '"' || quote == '\'' {
        let rest = &rest[1..];
        let end = rest.find(quote)?;
        Some(rest[..end].to_string())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_probe_says_why() {
        // Dec 10 audit E15: every failure used to read "didn't answer".
        let host = || "news.example.org".to_string();
        let kind = |f: FetchFailure| failed_check(&f).kind;
        assert_eq!(
            kind(FetchFailure::Other {
                host: host(),
                why: TOO_BIG.into()
            }),
            DetectedKind::TooBig
        );
        for f in [
            FetchFailure::Http {
                host: host(),
                status: 404,
            },
            FetchFailure::Unauthorized {
                host: host(),
                status: 403,
            },
            FetchFailure::Server {
                host: host(),
                status: 503,
            },
            FetchFailure::RateLimited {
                host: host(),
                retry_after_s: None,
            },
        ] {
            assert_eq!(kind(f), DetectedKind::HttpError);
        }
        for f in [
            FetchFailure::Offline { host: host() },
            FetchFailure::Timeout { host: host() },
            FetchFailure::Other {
                host: host(),
                why: "redirect".into(),
            },
        ] {
            assert_eq!(kind(f), DetectedKind::Unreachable);
        }
        let wire = serde_json::to_value(DetectedKind::HttpError).unwrap();
        assert_eq!(wire, "http_error");
    }

    fn fix(name: &str) -> Vec<u8> {
        let mut p = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        p.push("fixtures/news");
        p.push(name);
        std::fs::read(&p).unwrap()
    }

    #[test]
    fn detect_kinds_from_fixtures() {
        let now = 1_764_000_000_000;
        let base = "https://news.example/home";
        let rss = detect(base, "application/rss+xml", &fix("rss2-espn-like.xml"), now);
        assert_eq!(rss.kind, DetectedKind::Rss);
        assert_eq!(rss.title, "Example desk");
        assert_eq!(rss.items, 1);
        assert_eq!(rss.preview.len(), 1);
        assert!(rss.with_images >= 1);

        let atom = detect(
            base,
            "application/atom+xml",
            &fix("atom-sbnation-like.xml"),
            now,
        );
        assert_eq!(atom.kind, DetectedKind::Atom);
        assert_eq!(atom.items, 2);
        assert!(atom.preview.iter().all(|i| i.url.is_some()));

        let html = detect(base, "text/html", &fix("not-a-feed.html"), now);
        assert_eq!(html.kind, DetectedKind::Html);
        assert_eq!(html.alternates.len(), 2);
        assert!(html
            .alternates
            .iter()
            .any(|u| *u == format!("https://news.example{}", "/rss")));
        assert!(html
            .alternates
            .iter()
            .any(|u| u.contains("feeds.example.org")));

        let json = detect(base, "application/json", &fix("not-a-feed.json"), now);
        assert_eq!(json.kind, DetectedKind::Json);

        let empty = detect(base, "application/rss+xml", &fix("rss2-empty.xml"), now);
        assert_eq!(empty.kind, DetectedKind::Empty);
        assert_eq!(empty.items, 0);

        let mut big = vec![b' '; MAX_FEED_BYTES + 1];
        big[0] = b'<';
        assert_eq!(
            detect(base, "text/xml", &big, now).kind,
            DetectedKind::TooBig
        );

        let refused = detect(base, "text/xml", &fix("doctype-bomb.xml"), now);
        assert_eq!(refused.kind, DetectedKind::Refused);

        assert_eq!(
            detect(base, "unreachable", b"", now).kind,
            DetectedKind::Unreachable
        );
    }

    #[test]
    fn alternates_are_validated_and_capped_at_3() {
        let mut html = String::from("<html><head>");
        for i in 0..5 {
            html.push_str(&format!(
                "<link rel=\"alternate\" type=\"application/rss+xml\" href=\"/feed/{i}\">"
            ));
        }
        html.push_str(
            "<link rel=\"alternate\" type=\"application/rss+xml\" href=\"javascript:alert(1)\">",
        );
        html.push_str("</head></html>");
        let check = detect("https://news.example/home", "text/html", html.as_bytes(), 0);
        assert_eq!(check.kind, DetectedKind::Html);
        assert_eq!(check.alternates.len(), 3);
        assert!(check.alternates.iter().all(|u| u.starts_with("https://")));
    }
}
