//! The reviewed built-in feed table (ADR-015, §11.2). Prefs store an id, whether it is on,
//! and the user's order. The URL always comes from this table.

use crate::model::Sport;
use crate::sources::url::parse_http_url;

pub struct BuiltinFeed {
    pub id: &'static str,
    pub publisher: &'static str,
    pub label: &'static str,
    pub url: &'static str,
    pub sport: Sport,
    pub default_enabled: bool,
    pub terms_url: &'static str,
}

const ESPN_TERMS: &str = "https://www.espn.com/espn/news/story?page=rssinfo";
const YAHOO_TERMS: &str = "https://legal.yahoo.com/xw/en/yahoo/terms/otos/index.html";

/// ESPN and Yahoo Sports, Tier 1, one pair for every sport the app follows.
/// Order is the default duplicate preference (top wins).
pub const BUILTIN_FEEDS: &[BuiltinFeed] = &[
    BuiltinFeed {
        id: "espn-ncf",
        publisher: "ESPN",
        label: "ESPN College Football",
        url: "https://www.espn.com/espn/rss/ncf/news",
        sport: Sport::CollegeFootball,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-cfb",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports College Football",
        url: "https://sports.yahoo.com/college-football/rss/",
        sport: Sport::CollegeFootball,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-pro-football",
        publisher: "ESPN",
        label: "ESPN Pro Football",
        url: "https://www.espn.com/espn/rss/nfl/news",
        sport: Sport::ProFootball,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-pro-football",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports Pro Football",
        url: "https://sports.yahoo.com/nfl/rss/",
        sport: Sport::ProFootball,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-ncb",
        publisher: "ESPN",
        label: "ESPN College Basketball",
        url: "https://www.espn.com/espn/rss/ncb/news",
        sport: Sport::CollegeBasketball,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-cbb",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports College Basketball",
        url: "https://sports.yahoo.com/college-basketball/rss/",
        sport: Sport::CollegeBasketball,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-pro-basketball",
        publisher: "ESPN",
        label: "ESPN Pro Basketball",
        url: "https://www.espn.com/espn/rss/nba/news",
        sport: Sport::Basketball,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-pro-basketball",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports Pro Basketball",
        url: "https://sports.yahoo.com/nba/rss/",
        sport: Sport::Basketball,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-hockey",
        publisher: "ESPN",
        label: "ESPN Hockey",
        url: "https://www.espn.com/espn/rss/nhl/news",
        sport: Sport::Hockey,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-hockey",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports Hockey",
        url: "https://sports.yahoo.com/nhl/rss/",
        sport: Sport::Hockey,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-soccer",
        publisher: "ESPN",
        label: "ESPN Soccer",
        url: "https://www.espn.com/espn/rss/soccer/news",
        sport: Sport::Soccer,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-soccer",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports Soccer",
        url: "https://sports.yahoo.com/soccer/rss/",
        sport: Sport::Soccer,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
    BuiltinFeed {
        id: "espn-baseball",
        publisher: "ESPN",
        label: "ESPN Baseball",
        url: "https://www.espn.com/espn/rss/mlb/news",
        sport: Sport::Baseball,
        default_enabled: true,
        terms_url: ESPN_TERMS,
    },
    BuiltinFeed {
        id: "yahoo-baseball",
        publisher: "Yahoo Sports",
        label: "Yahoo Sports Baseball",
        url: "https://sports.yahoo.com/mlb/rss/",
        sport: Sport::Baseball,
        default_enabled: true,
        terms_url: YAHOO_TERMS,
    },
];

pub fn by_id(id: &str) -> Option<&'static BuiltinFeed> {
    BUILTIN_FEEDS.iter().find(|f| f.id == id)
}

/// Host and path, close enough to treat Yahoo's old `rss.xml` as the table's `/rss/`.
pub fn feed_key(url: &str) -> Option<String> {
    let parsed = parse_http_url(url).ok()?;
    let mut host = parsed.host.to_ascii_lowercase();
    if let Some(rest) = host.strip_prefix("www.") {
        host = rest.to_string();
    }
    let mut path = parsed.path.trim_end_matches('/').to_string();
    if let Some(stem) = path.strip_suffix(".xml") {
        path = stem.to_string();
    }
    if path.is_empty() {
        path = "/".into();
    }
    Some(format!("{host}{path}"))
}

/// `u-` plus 12 hex digits of FNV-1a over the feed URL.
pub fn user_feed_id(url: &str) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for b in url.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("u-{:012x}", hash & 0x0000_ffff_ffff_ffff)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_table_ids_are_unique_and_urls_valid() {
        let mut ids = Vec::new();
        for f in BUILTIN_FEEDS {
            assert!(
                f.id.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
                    && !f.id.starts_with('-')
                    && !f.id.ends_with('-')
                    && !f.id.contains("--"),
                "{}",
                f.id
            );
            assert!(!ids.contains(&f.id), "duplicate {}", f.id);
            ids.push(f.id);
            assert!(f.url.starts_with("https://"), "{}", f.url);
            parse_http_url(f.url).unwrap_or_else(|e| panic!("{}: {e}", f.url));
            assert!(!f.terms_url.is_empty() && f.terms_url.starts_with("https://"));
            assert!(!f.publisher.is_empty() && !f.label.is_empty());
            assert!(feed_key(f.url).is_some());
        }
        assert_eq!(ids.len(), 14);
        for sport in [
            Sport::CollegeFootball,
            Sport::ProFootball,
            Sport::CollegeBasketball,
            Sport::Basketball,
            Sport::Hockey,
            Sport::Soccer,
            Sport::Baseball,
        ] {
            assert!(
                BUILTIN_FEEDS
                    .iter()
                    .any(|f| f.sport == sport && f.default_enabled),
                "{sport:?} needs an enabled feed"
            );
        }
        let yahoo = "https://sports.yahoo.com/college-football/rss.xml";
        assert_eq!(feed_key(yahoo), feed_key(BUILTIN_FEEDS[1].url));
    }
}
