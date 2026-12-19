//! Headlines on disk. One JSON file, at most 500 items, rebuilt from the
//! network when it is missing or from a version this build does not know.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::config::{NewsConfig, MAX_ITEMS, RETENTION_MS};
use super::dedup;
use super::rank::{self, Ranked};
use super::schedule::{self, FeedState};
use super::NewsItem;
use crate::model::{Millis, Sport};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsQuery {
    #[serde(default)]
    pub ids: Vec<String>,
    #[serde(default)]
    pub sport: Option<Sport>,
    /// `"builtin"`, `"user"`, or a feed id.
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub team: Option<String>,
    #[serde(default)]
    pub my_teams: bool,
    /// Paging cursor: the last story already shown. Stories sort newest first, then by id,
    /// so the next page is everything after (`before`, `before_id`) in that order.
    #[serde(default)]
    pub before: Option<Millis>,
    #[serde(default)]
    pub before_id: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    30
}

impl Default for NewsQuery {
    fn default() -> Self {
        Self {
            ids: Vec::new(),
            sport: None,
            source: None,
            team: None,
            my_teams: false,
            before: None,
            before_id: None,
            limit: 30,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsCounts {
    pub stories: usize,
    pub feeds_on: usize,
    pub for_your_teams: usize,
}

/// A stored item plus the two flags the page draws.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsView {
    #[serde(flatten)]
    pub item: NewsItem,
    pub your_team: bool,
    pub on_tile: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsPage {
    pub items: Vec<NewsView>,
    pub rev: u64,
    pub counts: NewsCounts,
    pub updated_at: Option<Millis>,
    pub failing: u8,
    pub stale: bool,
}

#[derive(Debug, Clone)]
pub struct RankCtx<'a> {
    pub now: Millis,
    pub enabled: &'a [String],
    pub favourite_teams: &'a [String],
    pub live_games: &'a [String],
    pub on_tile: &'a BTreeMap<String, u8>,
    pub cfg: &'a NewsConfig,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MergeResult {
    pub added: usize,
    pub updated: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct File {
    version: u32,
    items: Vec<NewsItem>,
    feeds: BTreeMap<String, FeedState>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewsStore {
    pub rev: u64,
    pub items: Vec<NewsItem>,
    pub feeds: BTreeMap<String, FeedState>,
}

impl Default for NewsStore {
    fn default() -> Self {
        Self::empty()
    }
}

impl NewsStore {
    pub fn empty() -> Self {
        Self {
            rev: 0,
            items: Vec::new(),
            feeds: BTreeMap::new(),
        }
    }

    pub fn from_json(text: &str) -> Self {
        let Ok(file) = serde_json::from_str::<File>(text) else {
            return Self::empty();
        };
        if file.version != 1 {
            return Self::empty();
        }
        let mut feeds = file.feeds;
        feeds.values_mut().for_each(schedule::heal);
        Self {
            rev: 1,
            items: file.items,
            feeds,
        }
    }

    pub fn to_json(&self) -> String {
        let file = File {
            version: 1,
            items: self.items.clone(),
            feeds: self.feeds.clone(),
        };
        serde_json::to_string(&file)
            .unwrap_or_else(|_| "{\"version\":1,\"items\":[],\"feeds\":{}}".into())
    }

    pub fn merge(
        &mut self,
        feed_id: &str,
        incoming: Vec<NewsItem>,
        now: Millis,
        order: &[String],
    ) -> MergeResult {
        let mut added = 0;
        let mut updated = 0;
        for mut item in incoming {
            item.feed_id = feed_id.to_string();
            if let Some(existing) = self.items.iter_mut().find(|i| i.id == item.id) {
                let first = existing.first_seen;
                if !item.at_from_feed {
                    // An undated story keeps the time it was first seen; "now" on every poll
                    // kept it on top and never let it age out (Dec 10 audit E4).
                    item.at = existing.at;
                    item.at_from_feed = existing.at_from_feed;
                }
                *existing = item;
                existing.first_seen = first;
                updated += 1;
            } else {
                if item.first_seen == 0 {
                    item.first_seen = now;
                }
                self.items.push(item);
                added += 1;
            }
        }
        self.feeds.entry(feed_id.to_string()).or_default();
        self.redup(order);
        MergeResult { added, updated }
    }

    /// Drops old stories, then marks duplicates again so a copy whose winner went shows.
    /// `order` is the enabled feeds in the user's order.
    pub fn prune(&mut self, now: Millis, order: &[String]) {
        let before = self.items.len();
        let keep_after = now.saturating_sub(RETENTION_MS);
        self.items.retain(|i| i.at.max(i.first_seen) >= keep_after);
        if self.items.len() > MAX_ITEMS {
            self.items
                .sort_by_key(|i| std::cmp::Reverse(i.at.max(i.first_seen)));
            self.items.truncate(MAX_ITEMS);
        }
        if self.items.len() != before {
            self.redup(order);
        }
    }

    /// A renamed or re-tagged feed: its stored stories carry the new name (the attribution line)
    /// and, when the feed now names one, its sport, without waiting for the next fetch.
    /// Returns whether anything changed.
    pub fn retag(&mut self, id: &str, label: &str, sport: Option<Sport>) -> bool {
        let mut changed = false;
        for item in self.items.iter_mut().filter(|i| i.feed_id == id) {
            if item.source != label {
                item.source = label.to_string();
                changed = true;
            }
            if sport.is_some() && item.sport != sport {
                item.sport = sport;
                changed = true;
            }
        }
        if changed {
            self.rev = self.rev.wrapping_add(1);
        }
        changed
    }

    /// A removed feed takes its stories with it.
    pub fn remove_feed(&mut self, id: &str, order: &[String]) {
        self.feeds.remove(id);
        self.items.retain(|i| i.feed_id != id);
        self.redup(order);
    }

    /// Marks duplicates for `order` (the enabled feeds, in the user's order) and recounts each
    /// feed's visible stories. Runs when a feed is merged, pruned, removed, turned on or off,
    /// or moved.
    pub fn redup(&mut self, order: &[String]) {
        dedup::dedup(&mut self.items, order);
        for (id, state) in self.feeds.iter_mut() {
            let visible = self
                .items
                .iter()
                .filter(|i| &i.feed_id == id && i.dup_of.is_none());
            state.items = visible.clone().count() as u32;
            state.has_images = visible.clone().any(|i| i.image.is_some());
        }
        self.rev = self.rev.wrapping_add(1);
    }

    pub fn query(&self, q: &NewsQuery, ctx: &RankCtx<'_>) -> NewsPage {
        let mut rows: Vec<&NewsItem> = self
            .items
            .iter()
            .filter(|i| i.dup_of.is_none())
            .filter(|i| ctx.enabled.iter().any(|id| id == &i.feed_id))
            .filter(|i| q.ids.is_empty() || q.ids.iter().any(|id| id == &i.id))
            .filter(|i| q.sport.is_none_or(|s| i.sport == Some(s)))
            .filter(|i| match q.source.as_deref() {
                None => true,
                Some("builtin") => i.builtin,
                Some("user") => !i.builtin,
                Some(id) => i.feed_id == id,
            })
            .filter(|i| {
                q.team
                    .as_ref()
                    .is_none_or(|t| i.teams.iter().any(|id| id == t))
            })
            .filter(|i| {
                !q.my_teams
                    || i.teams
                        .iter()
                        .any(|t| ctx.favourite_teams.iter().any(|f| f == t))
            })
            .filter(|i| {
                q.before
                    .is_none_or(|b| after_cursor(i, b, q.before_id.as_deref()))
            })
            .collect();
        rows.sort_by(|a, b| b.at.cmp(&a.at).then(a.id.cmp(&b.id)));
        let limit = q.limit.clamp(1, 60);
        let stories = rows.len();
        let for_your_teams = rows
            .iter()
            .filter(|i| {
                i.teams
                    .iter()
                    .any(|t| ctx.favourite_teams.iter().any(|f| f == t))
            })
            .count();
        let items = rows.into_iter().take(limit).map(|i| view(i, ctx)).collect();
        NewsPage {
            items,
            rev: self.rev,
            counts: NewsCounts {
                stories,
                feeds_on: ctx.enabled.len(),
                for_your_teams,
            },
            updated_at: self.enabled_states(ctx).filter_map(|f| f.last_ok).max(),
            failing: self
                .enabled_states(ctx)
                .filter(|f| f.fail_count >= 3)
                .count()
                .min(u8::MAX as usize) as u8,
            stale: self.stale(ctx),
        }
    }

    /// Something a page draws changed (a feed answered, failed or started a check).
    pub fn touch(&mut self) {
        self.rev = self.rev.wrapping_add(1);
    }

    /// States of the feeds that are turned on. A paused feed never needs attention.
    fn enabled_states<'s>(
        &'s self,
        ctx: &'s RankCtx<'_>,
    ) -> impl Iterator<Item = &'s FeedState> + 's {
        ctx.enabled.iter().filter_map(|id| self.feeds.get(id))
    }

    pub fn top_cards(&self, n: usize, ctx: &RankCtx<'_>) -> Vec<NewsView> {
        let ranked: Vec<(f64, &NewsItem)> = self
            .items
            .iter()
            .filter(|i| i.dup_of.is_none())
            .filter(|i| ctx.enabled.iter().any(|id| id == &i.feed_id))
            .map(|i| {
                let order = ctx
                    .enabled
                    .iter()
                    .position(|id| id == &i.feed_id)
                    .unwrap_or(0);
                let your = i
                    .teams
                    .iter()
                    .any(|t| ctx.favourite_teams.iter().any(|f| f == t));
                let on = i
                    .game_id
                    .as_ref()
                    .and_then(|g| ctx.on_tile.get(g))
                    .is_some();
                let live = i
                    .game_id
                    .as_ref()
                    .is_some_and(|g| ctx.live_games.iter().any(|id| id == g));
                let s = rank::score(
                    ctx.now,
                    i.at,
                    your,
                    on,
                    live,
                    order,
                    ctx.enabled.len(),
                    ctx.cfg,
                );
                (s, i)
            })
            .collect();
        let mut keys: Vec<Ranked> = ranked
            .iter()
            .map(|(s, i)| Ranked {
                id: i.id.clone(),
                at: i.at,
                score: *s,
            })
            .collect();
        rank::sort_by_score(&mut keys);
        keys.truncate(n.min(super::SNAPSHOT_HEADLINES));
        keys.into_iter()
            .filter_map(|k| {
                ranked
                    .iter()
                    .find(|(_, i)| i.id == k.id)
                    .map(|(_, i)| view(i, ctx))
            })
            .collect()
    }

    /// No feed that is on has answered within three intervals. A feed that was never tried
    /// does not count, so a first run is "getting headlines", not "can't reach".
    fn stale(&self, ctx: &RankCtx<'_>) -> bool {
        let tried: Vec<&FeedState> = self
            .enabled_states(ctx)
            .filter(|f| f.last_attempt.is_some())
            .collect();
        if tried.is_empty() {
            return false;
        }
        let window = ctx.cfg.interval_ms.saturating_mul(3);
        tried.iter().all(|f| match f.last_ok {
            Some(ok) => ctx.now.saturating_sub(ok) > window,
            None => true,
        })
    }
}

fn view(item: &NewsItem, ctx: &RankCtx<'_>) -> NewsView {
    let your_team = item
        .teams
        .iter()
        .any(|t| ctx.favourite_teams.iter().any(|f| f == t));
    let on_tile = item
        .game_id
        .as_ref()
        .and_then(|g| ctx.on_tile.get(g).copied());
    NewsView {
        item: item.clone(),
        your_team,
        on_tile,
    }
}

/// True when `item` sorts after the cursor (older, or as old with a later id). Without an id
/// the cursor is a plain time and everything at that time is on the page already shown.
fn after_cursor(item: &NewsItem, before: Millis, before_id: Option<&str>) -> bool {
    item.at < before || (item.at == before && before_id.is_some_and(|id| item.id.as_str() > id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Sport;

    fn item(id: &str, feed: &str, at: Millis) -> NewsItem {
        NewsItem {
            id: id.into(),
            feed_id: feed.into(),
            source: feed.into(),
            builtin: feed.starts_with("espn") || feed.starts_with("yahoo"),
            headline: format!("Headline {id}"),
            teaser: None,
            author: None,
            categories: Vec::new(),
            via: None,
            at,
            at_from_feed: true,
            first_seen: at,
            url: None,
            image: None,
            sport: Some(Sport::CollegeFootball),
            teams: vec!["cwt".into()],
            teams_confident: Vec::new(),
            game_id: None,
            also_in: Vec::new(),
            guid: None,
            dup_of: None,
        }
    }

    fn ctx<'a>(
        enabled: &'a [String],
        fav: &'a [String],
        cfg: &'a NewsConfig,
        tiles: &'a BTreeMap<String, u8>,
    ) -> RankCtx<'a> {
        RankCtx {
            now: 1_000_000,
            enabled,
            favourite_teams: fav,
            live_games: &[],
            on_tile: tiles,
            cfg,
        }
    }

    #[test]
    fn merge_adds_and_updates_without_duplicates() {
        let mut store = NewsStore::empty();
        let order = vec!["espn".into()];
        let first = store.merge("espn", vec![item("a", "espn", 10)], 10, &order);
        assert_eq!(
            first,
            MergeResult {
                added: 1,
                updated: 0
            }
        );
        let mut again = item("a", "espn", 20);
        again.headline = "Updated".into();
        let second = store.merge("espn", vec![again], 20, &order);
        assert_eq!(
            second,
            MergeResult {
                added: 0,
                updated: 1
            }
        );
        assert_eq!(store.items.len(), 1);
        assert_eq!(store.items[0].headline, "Updated");
        assert_eq!(store.items[0].first_seen, 10);
    }

    #[test]
    fn prune_by_age_and_cap() {
        let mut store = NewsStore::empty();
        store.items.push(item("old", "espn", 1));
        store.prune(RETENTION_MS + 10_000, &[]);
        assert!(store.items.is_empty());

        let mut store = NewsStore::empty();
        let now = 1_000_000;
        for i in 0..MAX_ITEMS + 1 {
            store
                .items
                .push(item(&format!("n{i}"), "espn", now - 1_000 + i as u64));
        }
        store.prune(now, &["espn".into()]);
        assert_eq!(store.items.len(), MAX_ITEMS);
        assert!(store.items.iter().all(|i| i.id != "n0"));
    }

    #[test]
    fn disabled_feed_items_hidden_from_query() {
        let mut store = NewsStore::empty();
        let order = vec!["espn".into(), "mine".into()];
        store.merge("espn", vec![item("a", "espn", 10)], 10, &order);
        store.merge("mine", vec![item("b", "mine", 11)], 11, &order);
        let enabled = vec!["espn".into()];
        let fav = Vec::new();
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let page = store.query(&NewsQuery::default(), &ctx(&enabled, &fav, &cfg, &tiles));
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].item.feed_id, "espn");
    }

    #[test]
    fn paused_feeds_never_count_as_failing_or_stale() {
        let mut store = NewsStore::empty();
        store.merge("espn", vec![item("a", "espn", 10)], 10, &["espn".into()]);
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        // "mine" failed three times, then the user paused it.
        store.feeds.insert(
            "mine".into(),
            FeedState {
                fail_count: 3,
                last_attempt: Some(500_000),
                last_ok: Some(1),
                ..FeedState::default()
            },
        );
        store.feeds.get_mut("espn").unwrap().last_attempt = Some(990_000);
        store.feeds.get_mut("espn").unwrap().last_ok = Some(990_000);
        let only_espn = vec!["espn".to_string()];
        let page = store.query(&NewsQuery::default(), &ctx(&only_espn, &[], &cfg, &tiles));
        assert_eq!(page.failing, 0);
        assert!(!page.stale);
        assert_eq!(page.updated_at, Some(990_000));
        let both = vec!["espn".to_string(), "mine".to_string()];
        let page = store.query(&NewsQuery::default(), &ctx(&both, &[], &cfg, &tiles));
        assert_eq!(page.failing, 1);
        // Every feed off: nothing is stale, the page says the feeds are off instead.
        let none: Vec<String> = Vec::new();
        let page = store.query(&NewsQuery::default(), &ctx(&none, &[], &cfg, &tiles));
        assert!(!page.stale);
        assert_eq!(page.failing, 0);
        // A feed that was never tried is "getting headlines", not "can't reach".
        let mut fresh = NewsStore::empty();
        fresh.feeds.insert("espn".into(), FeedState::default());
        let page = fresh.query(&NewsQuery::default(), &ctx(&only_espn, &[], &cfg, &tiles));
        assert!(!page.stale);
    }

    #[test]
    fn removed_feed_takes_its_state_and_stories() {
        let mut store = NewsStore::empty();
        store.merge("espn", vec![item("a", "espn", 10)], 10, &["espn".into()]);
        store.merge("mine", vec![item("b", "mine", 11)], 11, &["mine".into()]);
        assert!(store.feeds.contains_key("mine"));
        store.remove_feed("mine", &["espn".into()]);
        assert!(!store.feeds.contains_key("mine"));
        assert_eq!(store.items.len(), 1);
        assert_eq!(store.items[0].feed_id, "espn");
    }

    #[test]
    fn a_renamed_feed_relabels_its_stored_stories() {
        let mut store = NewsStore::empty();
        let order = vec!["espn".to_string(), "mine".to_string()];
        store.merge("espn", vec![item("a", "espn", 10)], 10, &order);
        store.merge("mine", vec![item("b", "mine", 11)], 11, &order);
        let rev = store.rev;
        assert!(store.retag("mine", "Hardcourt Notes", Some(Sport::Basketball)));
        let mine = store.items.iter().find(|i| i.feed_id == "mine").unwrap();
        assert_eq!(mine.source, "Hardcourt Notes");
        assert_eq!(mine.sport, Some(Sport::Basketball));
        let espn = store.items.iter().find(|i| i.feed_id == "espn").unwrap();
        assert_eq!(espn.source, "espn", "other feeds keep their name");
        assert_ne!(store.rev, rev, "the UI refetches");
        // "Any" sport keeps what the stories already had; a no-op changes nothing.
        assert!(!store.retag("mine", "Hardcourt Notes", None));
        assert_eq!(
            store
                .items
                .iter()
                .find(|i| i.feed_id == "mine")
                .unwrap()
                .sport,
            Some(Sport::Basketball)
        );
    }

    fn shared(id: &str, feed: &str, at: Millis) -> NewsItem {
        let mut it = item(id, feed, at);
        it.url = Some("https://news.example/story/shared".into());
        it
    }

    #[test]
    fn a_story_shows_again_when_the_feed_that_won_it_is_turned_off() {
        // Dec 10 audit E3.
        let mut store = NewsStore::empty();
        let both = vec!["espn".to_string(), "yahoo".to_string()];
        store.merge("espn", vec![shared("a", "espn", 10)], 10, &both);
        store.merge("yahoo", vec![shared("b", "yahoo", 10)], 10, &both);
        assert_eq!(store.feeds["yahoo"].items, 0);
        let only_yahoo = vec!["yahoo".to_string()];
        store.merge("yahoo", vec![shared("b", "yahoo", 10)], 20, &only_yahoo);
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let page = store.query(&NewsQuery::default(), &ctx(&only_yahoo, &[], &cfg, &tiles));
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].item.id, "b");
        assert_eq!(store.feeds["yahoo"].items, 1);
    }

    #[test]
    fn pruning_the_winner_shows_the_other_copy() {
        let mut store = NewsStore::empty();
        let both = vec!["espn".to_string(), "yahoo".to_string()];
        store.merge("espn", vec![shared("a", "espn", 10)], 10, &both);
        let now = RETENTION_MS + 1_000;
        store.merge("yahoo", vec![shared("b", "yahoo", now)], now, &both);
        assert!(store.items.iter().any(|i| i.dup_of.is_some()));
        store.prune(now, &both);
        assert_eq!(store.items.len(), 1);
        assert!(store.items[0].dup_of.is_none());
        assert_eq!(store.feeds["yahoo"].items, 1);
    }

    #[test]
    fn store_round_trip_and_unknown_version_resets() {
        let mut store = NewsStore::empty();
        store.merge("espn", vec![item("a", "espn", 10)], 10, &["espn".into()]);
        let back = NewsStore::from_json(&store.to_json());
        assert_eq!(back.items, store.items);
        assert_eq!(back.feeds, store.feeds);
        let reset = NewsStore::from_json("{\"version\":9,\"items\":[{\"id\":\"x\"}],\"feeds\":{}}");
        assert!(reset.items.is_empty());
        assert!(NewsStore::from_json("not json").items.is_empty());
    }

    fn undated(body: &str, now: Millis) -> Vec<NewsItem> {
        let raw = crate::news::parse::parse(body.as_bytes()).unwrap();
        let feed = crate::news::ItemFeed {
            id: "mine",
            label: "Mine",
            feed_url: "https://news.example.org/rss",
            site_link: "",
            builtin: false,
            sport: None,
        };
        raw.items
            .iter()
            .filter_map(|r| crate::news::item_from_raw(r, &feed, now))
            .collect()
    }

    #[test]
    fn an_undated_story_keeps_its_first_time_and_its_id() {
        // Dec 10 audit E4: an undated story was re-stamped "now" on every poll, and with no
        // guid or link it was added again each time.
        for item in [
            "<item><title>Undated with a link</title><link>https://news.example.org/a</link></item>",
            "<item><title>Undated with nothing else</title></item>",
        ] {
            let body = format!("<rss><channel>{item}</channel></rss>");
            let mut store = NewsStore::empty();
            let order = vec!["mine".to_string()];
            let t = 1_000_000;
            store.merge("mine", undated(&body, t), t, &order);
            let later = t + 10 * 60 * 1000;
            store.merge("mine", undated(&body, later), later, &order);
            assert_eq!(store.items.len(), 1, "{item}");
            assert_eq!(store.items[0].at, t, "{item}");
            assert!(!store.items[0].at_from_feed);
        }
    }

    #[test]
    fn a_saved_never_due_feed_heals_on_load() {
        // Dec 10 audit E1: older builds saved `u64::MAX` for a fetch that ended backgrounded.
        let text = format!(
            "{{\"version\":1,\"items\":[],\"feeds\":{{\
             \"stuck\":{{\"lastAttempt\":1000,\"nextDue\":{max}}},\
             \"orphan\":{{\"nextDue\":{max}}},\
             \"fine\":{{\"lastAttempt\":1000,\"nextDue\":5000}}}}}}",
            max = Millis::MAX
        );
        let store = NewsStore::from_json(&text);
        assert_eq!(store.feeds["stuck"].next_due, 1_000 + 6 * 60 * 60 * 1000);
        assert_eq!(store.feeds["orphan"].next_due, 6 * 60 * 60 * 1000);
        assert_eq!(store.feeds["fine"].next_due, 5_000);
    }

    #[test]
    fn paging_keeps_stories_that_share_the_cursor_time() {
        // Dec 10 audit E5: `at < before` skipped the rest of a batch stamped with one time.
        let mut store = NewsStore::empty();
        let order = vec!["espn".to_string()];
        let batch: Vec<NewsItem> = (0..5)
            .map(|n| item(&format!("s{n}"), "espn", 100))
            .collect();
        store.merge("espn", batch, 100, &order);
        store.merge("espn", vec![item("old", "espn", 50)], 100, &order);
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let ctx = ctx(&order, &[], &cfg, &tiles);
        let mut seen = Vec::new();
        let mut q = NewsQuery {
            limit: 2,
            ..NewsQuery::default()
        };
        loop {
            let page = store.query(&q, &ctx);
            let Some(last) = page.items.last() else { break };
            q.before = Some(last.item.at);
            q.before_id = Some(last.item.id.clone());
            seen.extend(page.items.iter().map(|v| v.item.id.clone()));
        }
        assert_eq!(seen, ["s0", "s1", "s2", "s3", "s4", "old"]);
        // A plain time cursor still means "older than".
        let older = NewsQuery {
            before: Some(100),
            ..NewsQuery::default()
        };
        let page = store.query(&older, &ctx);
        assert_eq!(page.items.len(), 1);
    }

    #[test]
    fn query_filters_sport_source_team_mine() {
        let mut store = NewsStore::empty();
        let mut hoops = item("h", "espn", 30);
        hoops.sport = Some(Sport::CollegeBasketball);
        hoops.teams = vec!["iws".into()];
        let mut user = item("u", "mine", 20);
        user.builtin = false;
        user.teams = vec!["cwt".into()];
        store.merge(
            "espn",
            vec![item("a", "espn", 40), hoops],
            40,
            &["espn".into(), "mine".into()],
        );
        store.merge("mine", vec![user], 20, &["espn".into(), "mine".into()]);
        let enabled = vec!["espn".into(), "mine".into()];
        let fav = vec!["cwt".into()];
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let c = ctx(&enabled, &fav, &cfg, &tiles);
        let football = store.query(
            &NewsQuery {
                sport: Some(Sport::CollegeFootball),
                ..NewsQuery::default()
            },
            &c,
        );
        assert!(football
            .items
            .iter()
            .all(|i| i.item.sport == Some(Sport::CollegeFootball)));
        let users = store.query(
            &NewsQuery {
                source: Some("user".into()),
                ..NewsQuery::default()
            },
            &c,
        );
        assert_eq!(users.items.len(), 1);
        assert!(!users.items[0].item.builtin);
        let team = store.query(
            &NewsQuery {
                team: Some("iws".into()),
                ..NewsQuery::default()
            },
            &c,
        );
        assert_eq!(team.items.len(), 1);
        let mine = store.query(
            &NewsQuery {
                my_teams: true,
                ..NewsQuery::default()
            },
            &c,
        );
        assert!(mine.items.iter().all(|i| i.your_team));
        assert!(mine
            .items
            .iter()
            .any(|i| i.item.id == "u" || i.item.id == "a"));
    }

    #[test]
    fn query_pages_with_before() {
        let mut store = NewsStore::empty();
        let order = ["espn".into()];
        store.merge(
            "espn",
            vec![
                item("a", "espn", 10),
                item("b", "espn", 20),
                item("c", "espn", 30),
            ],
            30,
            &order,
        );
        let enabled = vec!["espn".into()];
        let fav = Vec::new();
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let page = store.query(
            &NewsQuery {
                limit: 1,
                ..NewsQuery::default()
            },
            &ctx(&enabled, &fav, &cfg, &tiles),
        );
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].item.id, "c");
        let older = store.query(
            &NewsQuery {
                before: Some(page.items[0].item.at),
                limit: 2,
                ..NewsQuery::default()
            },
            &ctx(&enabled, &fav, &cfg, &tiles),
        );
        assert_eq!(
            older
                .items
                .iter()
                .map(|i| i.item.id.as_str())
                .collect::<Vec<_>>(),
            ["b", "a"]
        );
    }

    #[test]
    fn top_cards_capped_for_the_snapshot() {
        let mut store = NewsStore::empty();
        let batch: Vec<_> = (0..40).map(|i| item(&format!("n{i}"), "espn", i)).collect();
        store.merge("espn", batch, 20, &["espn".into()]);
        let enabled = vec!["espn".into()];
        let fav = Vec::new();
        let cfg = NewsConfig::default();
        let tiles = BTreeMap::new();
        let cards = store.top_cards(40, &ctx(&enabled, &fav, &cfg, &tiles));
        assert_eq!(cards.len(), crate::news::SNAPSHOT_HEADLINES);
    }

    #[test]
    fn not_modified_keeps_items() {
        let mut store = NewsStore::empty();
        store.merge("espn", vec![item("a", "espn", 10)], 10, &["espn".into()]);
        let before = store.items.clone();
        let mut state = store.feeds.get("espn").cloned().unwrap_or_default();
        super::super::schedule::plan_not_modified(
            &mut state,
            50,
            "espn",
            super::super::schedule::SchedulePolicy::DESKTOP,
            &NewsConfig::default(),
        );
        store.feeds.insert("espn".into(), state);
        assert_eq!(store.items, before);
        assert!(store.feeds["espn"].last_ok.is_some());
    }
}
