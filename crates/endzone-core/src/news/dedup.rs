//! Same story, told twice. The feed higher in the user's order keeps its own
//! fields. The other copy stays, marked, so a source filter can still find it.

use std::collections::BTreeSet;

use super::url::canonical_key;
use super::NewsItem;
use crate::sources::matching::words;

const HOUR_MS: u64 = 60 * 60 * 1000;
const TITLE_WINDOW_MS: u64 = 36 * HOUR_MS;

const STOP: &[&str] = &[
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "at", "by", "from", "as",
    "is", "was", "be", "vs", "versus", "over", "after", "before", "into", "its", "it", "that",
    "this", "his", "her",
];

pub fn dedup(items: &mut [NewsItem], feed_order: &[String]) {
    let rank = |feed: &str| {
        feed_order
            .iter()
            .position(|id| id == feed)
            .unwrap_or(usize::MAX)
    };
    let mut order: Vec<usize> = (0..items.len()).collect();
    order.sort_by(|&a, &b| {
        rank(&items[a].feed_id)
            .cmp(&rank(&items[b].feed_id))
            .then(a.cmp(&b))
    });
    let mut loser_of = vec![None; items.len()];
    for (n, &i) in order.iter().enumerate() {
        for &j in order.iter().take(n) {
            if loser_of[j].is_some() {
                continue;
            }
            if same_story(&items[j], &items[i]) {
                loser_of[i] = Some(j);
                break;
            }
        }
    }
    for (i, winner) in loser_of.into_iter().enumerate() {
        let Some(j) = winner else { continue };
        let id = items[j].id.clone();
        let label = items[i].source.clone();
        items[i].dup_of = Some(id);
        if !label.is_empty() && !items[j].also_in.iter().any(|l| l == &label) {
            items[j].also_in.push(label);
        }
    }
}

fn same_story(winner: &NewsItem, other: &NewsItem) -> bool {
    if winner.id == other.id {
        return false;
    }
    if winner.feed_id == other.feed_id {
        if let (Some(a), Some(b)) = (&winner.guid, &other.guid) {
            if !a.is_empty() && a == b {
                return true;
            }
        }
    }
    if let (Some(a), Some(b)) = (&winner.url, &other.url) {
        if canonical_key(a) == canonical_key(b) {
            return true;
        }
    }
    title_match(winner, other)
}

fn title_match(a: &NewsItem, b: &NewsItem) -> bool {
    if a.at.abs_diff(b.at) > TITLE_WINDOW_MS {
        return false;
    }
    let ta = title_tokens(&a.headline);
    let tb = title_tokens(&b.headline);
    if ta.len() < 5 || tb.len() < 5 {
        return false;
    }
    let inter = ta.intersection(&tb).count() as f64;
    let union = ta.union(&tb).count() as f64;
    union > 0.0 && inter / union >= 0.8
}

fn title_tokens(headline: &str) -> BTreeSet<String> {
    words(headline)
        .into_iter()
        .map(|w| w.to_ascii_lowercase())
        .filter(|w| !STOP.contains(&w.as_str()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(feed: &str, source: &str, headline: &str) -> NewsItem {
        NewsItem {
            id: format!("{feed}:{headline}"),
            feed_id: feed.into(),
            source: source.into(),
            builtin: false,
            headline: headline.into(),
            teaser: None,
            author: None,
            categories: Vec::new(),
            via: None,
            at: 1_000_000,
            at_from_feed: true,
            first_seen: 1_000_000,
            url: None,
            image: None,
            sport: None,
            teams: Vec::new(),
            game_id: None,
            also_in: Vec::new(),
            guid: None,
            dup_of: None,
        }
    }

    #[test]
    fn same_guid_same_feed_merges() {
        let mut a = item("espn", "ESPN", "First telling");
        let mut b = item("espn", "ESPN", "Second telling");
        a.guid = Some("g-1".into());
        b.guid = Some("g-1".into());
        let mut items = vec![a, b];
        dedup(&mut items, &["espn".into()]);
        assert!(items[1].dup_of.as_deref() == Some(items[0].id.as_str()));
        assert!(items[0].dup_of.is_none());
        assert_eq!(items[0].also_in, vec!["ESPN".to_string()]);
    }

    #[test]
    fn canonical_url_merges_across_feeds() {
        let mut a = item("espn", "ESPN", "One headline about the game");
        let mut b = item("yahoo", "Yahoo Sports", "A different headline");
        a.url = Some("https://news.example/story/shared?utm_source=x".into());
        b.url = Some("https://www.news.example/story/shared".into());
        let mut items = vec![b, a];
        dedup(&mut items, &["espn".into(), "yahoo".into()]);
        let espn = items.iter().find(|i| i.feed_id == "espn").unwrap();
        let yahoo = items.iter().find(|i| i.feed_id == "yahoo").unwrap();
        assert!(espn.dup_of.is_none());
        assert_eq!(yahoo.dup_of.as_deref(), Some(espn.id.as_str()));
        assert!(espn.also_in.iter().any(|l| l == "Yahoo Sports"));
    }

    #[test]
    fn title_jaccard_merges_only_within_36h_and_5_tokens() {
        let headline = "Fictional State edges Example Tech tonight after long overtime battle";
        let near = "Fictional State edges Example Tech tonight after long overtime classic";
        let mut a = item("espn", "ESPN", headline);
        let mut b = item("yahoo", "Yahoo Sports", near);
        a.at = 0;
        b.at = 2 * HOUR_MS;
        let mut items = vec![a.clone(), b.clone()];
        dedup(&mut items, &["espn".into(), "yahoo".into()]);
        assert!(items.iter().any(|i| i.dup_of.is_some()));

        b.at = 40 * HOUR_MS;
        let mut late = vec![a.clone(), b];
        dedup(&mut late, &["espn".into(), "yahoo".into()]);
        assert!(late.iter().all(|i| i.dup_of.is_none()));

        let mut short_a = item("espn", "ESPN", "Short title");
        let mut short_b = item("yahoo", "Yahoo Sports", "Short title");
        short_a.at = 0;
        short_b.at = 0;
        let mut shorts = vec![short_a, short_b];
        dedup(&mut shorts, &["espn".into(), "yahoo".into()]);
        assert!(shorts.iter().all(|i| i.dup_of.is_none()));
    }

    #[test]
    fn higher_feed_wins_and_loser_goes_to_also_in() {
        let mut low = item(
            "yahoo",
            "Yahoo Sports",
            "Fictional State edges Example Tech tonight",
        );
        let mut high = item("espn", "ESPN", "Fictional State edges Example Tech tonight");
        low.at = 0;
        high.at = 0;
        let mut items = vec![low, high];
        dedup(&mut items, &["espn".into(), "yahoo".into()]);
        let espn = items.iter().find(|i| i.feed_id == "espn").unwrap();
        let yahoo = items.iter().find(|i| i.feed_id == "yahoo").unwrap();
        assert!(espn.dup_of.is_none());
        assert_eq!(espn.also_in, vec!["Yahoo Sports".to_string()]);
        assert_eq!(yahoo.dup_of.as_deref(), Some(espn.id.as_str()));
        assert_eq!(espn.headline, "Fictional State edges Example Tech tonight");
    }

    #[test]
    fn loser_still_found_by_its_source_filter() {
        let mut a = item("espn", "ESPN", "Fictional State edges Example Tech tonight");
        let mut b = item(
            "yahoo",
            "Yahoo Sports",
            "Fictional State edges Example Tech tonight",
        );
        a.at = 0;
        b.at = 0;
        let mut items = vec![a, b];
        dedup(&mut items, &["espn".into(), "yahoo".into()]);
        let yahoo: Vec<_> = items.iter().filter(|i| i.feed_id == "yahoo").collect();
        assert_eq!(yahoo.len(), 1);
        assert!(yahoo[0].dup_of.is_some());
    }
}
