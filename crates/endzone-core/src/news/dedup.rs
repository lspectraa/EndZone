//! Same story, told twice. The feed higher in the user's order keeps its own
//! fields. The other copy stays, marked, so a source filter can still find it.

use std::collections::{BTreeSet, HashMap};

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

/// Marks every copy of a story but one. Only feeds in `feed_order` (the enabled feeds, in
/// the user's order) take part: a paused or removed feed's copy can never hide another.
/// Marks from an earlier run are cleared first, so a story comes back when its winner goes.
pub fn dedup(items: &mut [NewsItem], feed_order: &[String]) {
    for item in items.iter_mut() {
        item.dup_of = None;
        item.also_in.clear();
    }
    let rank: HashMap<&str, usize> = feed_order
        .iter()
        .enumerate()
        .rev()
        .map(|(n, id)| (id.as_str(), n))
        .collect();
    let mut order: Vec<(usize, usize)> = items
        .iter()
        .enumerate()
        .filter_map(|(i, item)| rank.get(item.feed_id.as_str()).map(|&r| (r, i)))
        .collect();
    order.sort_unstable();
    let keys: Vec<Keys> = items.iter().map(Keys::of).collect();

    // Each map keeps the first winner (in feed order) that carries the key.
    let mut by_guid: HashMap<(&str, &str), usize> = HashMap::new();
    let mut by_url: HashMap<&str, usize> = HashMap::new();
    let mut titled: Vec<usize> = Vec::new();
    let mut pos_of = vec![usize::MAX; items.len()];
    let mut loser_of: Vec<Option<usize>> = vec![None; items.len()];
    for (pos, &(_, i)) in order.iter().enumerate() {
        pos_of[i] = pos;
        let item = &items[i];
        let k = &keys[i];
        let mut best: Option<usize> = None;
        let mut offer = |j: usize| {
            if items[j].id != item.id && best.is_none_or(|b| pos_of[j] < pos_of[b]) {
                best = Some(j);
            }
        };
        if let Some(guid) = k.guid {
            if let Some(&j) = by_guid.get(&(item.feed_id.as_str(), guid)) {
                offer(j);
            }
        }
        if let Some(url) = k.url.as_deref() {
            if let Some(&j) = by_url.get(url) {
                offer(j);
            }
        }
        if k.title.len() >= MIN_TITLE_TOKENS {
            if let Some(&j) = titled.iter().find(|&&j| {
                items[j].id != item.id
                    && items[j].at.abs_diff(item.at) <= TITLE_WINDOW_MS
                    && jaccard_match(&keys[j].title, &k.title)
            }) {
                offer(j);
            }
        }
        if let Some(j) = best {
            loser_of[i] = Some(j);
            continue;
        }
        if let Some(guid) = k.guid {
            by_guid.entry((item.feed_id.as_str(), guid)).or_insert(i);
        }
        if let Some(url) = k.url.as_deref() {
            by_url.entry(url).or_insert(i);
        }
        if k.title.len() >= MIN_TITLE_TOKENS {
            titled.push(i);
        }
    }
    drop(by_guid);
    drop(by_url);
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

const MIN_TITLE_TOKENS: usize = 5;

/// What one item is compared by, worked out once per run.
struct Keys<'a> {
    guid: Option<&'a str>,
    url: Option<String>,
    title: BTreeSet<String>,
}

impl<'a> Keys<'a> {
    fn of(item: &'a NewsItem) -> Self {
        Self {
            guid: item.guid.as_deref().filter(|g| !g.is_empty()),
            url: item.url.as_deref().map(canonical_key),
            title: title_tokens(&item.headline),
        }
    }
}

fn jaccard_match(ta: &BTreeSet<String>, tb: &BTreeSet<String>) -> bool {
    let inter = ta.intersection(tb).count();
    let union = ta.len() + tb.len() - inter;
    union > 0 && inter as f64 / union as f64 >= 0.8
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
            teams_confident: Vec::new(),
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

    fn shared(feed: &str, source: &str) -> NewsItem {
        let mut it = item(feed, source, "Story");
        it.url = Some("https://news.example/story/shared".into());
        it
    }

    #[test]
    fn marks_from_an_earlier_run_clear_when_the_winner_goes() {
        // Dec 10 audit E3: a loser stayed hidden after its winner was pruned or removed.
        let mut items = vec![shared("espn", "ESPN"), shared("yahoo", "Yahoo Sports")];
        let order = ["espn".to_string(), "yahoo".to_string()];
        dedup(&mut items, &order);
        assert!(items[1].dup_of.is_some());
        items.remove(0);
        dedup(&mut items, &order);
        assert!(items[0].dup_of.is_none());
        assert!(items[0].also_in.is_empty());
    }

    #[test]
    fn a_paused_feed_never_hides_a_story() {
        let mut items = vec![shared("espn", "ESPN"), shared("yahoo", "Yahoo Sports")];
        dedup(&mut items, &["espn".into(), "yahoo".into()]);
        assert!(items[1].dup_of.is_some());
        // ESPN turned off: only Yahoo is in the enabled order now.
        dedup(&mut items, &["yahoo".into()]);
        assert!(items.iter().all(|i| i.dup_of.is_none()));
        assert!(items.iter().all(|i| i.also_in.is_empty()));
    }

    /// The pairwise algorithm this module used before keys were precomputed (Dec 10 audit
    /// E11), with the E3 rules (marks cleared, only ordered feeds take part).
    fn reference(items: &mut [NewsItem], feed_order: &[String]) {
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
            if winner.at.abs_diff(other.at) > TITLE_WINDOW_MS {
                return false;
            }
            let ta = title_tokens(&winner.headline);
            let tb = title_tokens(&other.headline);
            if ta.len() < 5 || tb.len() < 5 {
                return false;
            }
            let inter = ta.intersection(&tb).count() as f64;
            let union = ta.union(&tb).count() as f64;
            union > 0.0 && inter / union >= 0.8
        }
        for it in items.iter_mut() {
            it.dup_of = None;
            it.also_in.clear();
        }
        let rank = |feed: &str| feed_order.iter().position(|id| id == feed);
        let mut order: Vec<usize> = (0..items.len())
            .filter(|&i| rank(&items[i].feed_id).is_some())
            .collect();
        order.sort_by_key(|&i| (rank(&items[i].feed_id), i));
        let mut loser_of = vec![None; items.len()];
        for (n, &i) in order.iter().enumerate() {
            for &j in order.iter().take(n) {
                if loser_of[j].is_none() && same_story(&items[j], &items[i]) {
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

    #[test]
    fn keyed_dedup_matches_the_pairwise_reference() {
        let mut seed: u64 = 0x5eed;
        let mut next = |n: u64| {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % n
        };
        let feeds = ["espn", "yahoo", "mine", "paused"];
        let words = [
            "Fictional",
            "State",
            "edges",
            "Example",
            "Tech",
            "tonight",
            "overtime",
            "coach",
            "returns",
            "injury",
            "update",
            "rivalry",
            "week",
            "preview",
        ];
        let mut items = Vec::new();
        for n in 0..500 {
            let feed = feeds[next(4) as usize];
            let len = 3 + next(5) as usize;
            let start = next(4) as usize;
            let headline: Vec<&str> = (0..len).map(|w| words[(start + w) % words.len()]).collect();
            let mut it = item(feed, &feed.to_uppercase(), &headline.join(" "));
            it.id = format!("{feed}-{n}");
            it.at = next(72) * HOUR_MS;
            it.guid = (next(3) == 0).then(|| format!("g{}", next(20)));
            it.url = match next(4) {
                0 => None,
                1 => Some(format!(
                    "https://www.news.example/s/{}?utm_source=x",
                    next(40)
                )),
                _ => Some(format!("https://news.example/s/{}", next(40))),
            };
            items.push(it);
        }
        let order: Vec<String> = ["mine", "espn", "yahoo"].map(String::from).to_vec();
        let mut want = items.clone();
        reference(&mut want, &order);
        dedup(&mut items, &order);
        assert!(want.iter().filter(|i| i.dup_of.is_some()).count() > 50);
        for (got, want) in items.iter().zip(&want) {
            assert_eq!(got.dup_of, want.dup_of, "{}", got.id);
            assert_eq!(got.also_in, want.also_in, "{}", got.id);
        }
    }
}
