//! When each clip source is read next, how its last read went, and which clips show.

use super::{feed_request, read_feed, ClipSourcePref, ClipSourceStatus};
use crate::engine::MAX_CLIPS;
use crate::health::FetchFailure;
use crate::http::HttpRequest;
use crate::media::{self, Clip};
use crate::model::Millis;
use crate::news::FeedRun;
use crate::secret::Secret;
use std::collections::{BTreeMap, BTreeSet};

/// Every source is read this often.
pub const CLIPS_EVERY_MS: u64 = 15 * 60_000;
/// First retry after a failed read; doubles up to [`CLIPS_EVERY_MS`]. So an app opened before the
/// network is up has clips a minute later, not fifteen.
const RETRY_FIRST_MS: u64 = 60_000;
/// Longest wait a `Retry-After` can ask for.
const RETRY_AFTER_MAX_MS: u64 = 60 * 60_000;
/// Reads started in one pass. The rest go out on the next one, a second later.
const MAX_AT_ONCE: usize = 4;
/// Clips one source shows while the others still have some, so a channel that posts all day
/// can't fill the row.
pub const MAX_PER_SOURCE: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipJob {
    pub source_id: String,
    /// Asked through the Data API with the user's key.
    pub keyed: bool,
    pub request: HttpRequest,
}

#[derive(Debug, Clone, Default)]
struct Row {
    next_due: Millis,
    fails: u32,
    /// The API turned the last keyed request down: read the public feed this time.
    skip_key: bool,
    title: String,
    checked: bool,
    reason: Option<String>,
    last_ok: Option<Millis>,
    clips: Vec<Clip>,
}

/// The sources that are on, by id. One that is turned off or removed leaves with its clips.
#[derive(Debug, Clone, Default)]
pub struct ClipBook {
    rows: BTreeMap<String, Row>,
}

impl ClipBook {
    /// Follow the saved list. A new source is due at once; the others keep their clips and times.
    pub fn sync(&mut self, sources: &[ClipSourcePref]) {
        let on: BTreeSet<&str> = sources
            .iter()
            .filter(|s| s.enabled)
            .map(|s| s.id.as_str())
            .collect();
        self.rows.retain(|id, _| on.contains(id.as_str()));
        for id in on {
            self.rows.entry(id.to_string()).or_default();
        }
    }

    /// Read every source again on the next pass (the key changed).
    pub fn refetch(&mut self) {
        for row in self.rows.values_mut() {
            row.next_due = 0;
            row.skip_key = false;
        }
    }

    /// Requests due now, through the API when there is a key.
    pub fn due(&mut self, now: Millis, key: &Secret) -> Vec<ClipJob> {
        self.rows
            .iter_mut()
            .filter(|(_, row)| now >= row.next_due)
            .take(MAX_AT_ONCE)
            .map(|(id, row)| {
                row.next_due = now.saturating_add(CLIPS_EVERY_MS);
                let keyed = !key.is_empty() && !row.skip_key;
                ClipJob {
                    source_id: id.clone(),
                    keyed,
                    request: if keyed {
                        let list = media::uploads_playlist_id(id).unwrap_or_else(|| id.clone());
                        media::playlist_request(&list, key)
                    } else {
                        feed_request(id)
                    },
                }
            })
            .collect()
    }

    /// Take one answer. `Err` is a problem with the user's key or the API, worth telling: the
    /// public feed is read next. A feed that can't be read only shows on its row in Settings.
    /// An answer for a source that has left the list is dropped.
    pub fn ingest(
        &mut self,
        now: Millis,
        source_id: &str,
        keyed: bool,
        body: Result<&str, &FetchFailure>,
    ) -> Result<(), String> {
        let Some(row) = self.rows.get_mut(source_id) else {
            return Ok(());
        };
        let read = if keyed {
            match body {
                Ok(text) => media::parse_playlist_items(text, now)
                    .map(|clips| (String::new(), clips))
                    .map_err(|_| "The video API sent something unreadable".to_string()),
                Err(e) => Err(e.to_string()),
            }
        } else {
            read_feed(body, now).map(|feed| (feed.title, feed.clips))
        };
        match read {
            Ok((title, clips)) => {
                if !title.is_empty() {
                    row.title = title;
                }
                row.clips = clips;
                row.checked = true;
                row.reason = None;
                row.last_ok = Some(now);
                row.fails = 0;
                row.skip_key = false;
                Ok(())
            }
            // No connection: the public feed would not answer either.
            Err(why) if keyed && !is_offline(body) => {
                row.skip_key = true;
                row.next_due = now;
                Err(format!("{why}. Using YouTube's public feed instead."))
            }
            Err(why) => {
                row.checked = true;
                row.reason = Some(why);
                row.skip_key = false;
                let wait = RETRY_FIRST_MS
                    .saturating_mul(1 << row.fails.min(8))
                    .min(CLIPS_EVERY_MS);
                row.fails = row.fails.saturating_add(1);
                row.next_due = now.saturating_add(wait.max(asked_wait(body)));
                Ok(())
            }
        }
    }

    /// The clips to show, newest first: up to [`MAX_PER_SOURCE`] from each source, then the
    /// newest of what is left while there is room. A video in two sources shows once.
    pub fn clips(&self) -> Vec<Clip> {
        let mut seen = BTreeSet::new();
        let mut all: Vec<(&str, &Clip)> = self
            .rows
            .iter()
            .flat_map(|(id, row)| row.clips.iter().map(move |c| (id.as_str(), c)))
            .filter(|(_, c)| seen.insert(c.id.as_str()))
            .collect();
        all.sort_by_key(|(_, c)| std::cmp::Reverse(c.at));
        let mut from: BTreeMap<&str, usize> = BTreeMap::new();
        let (mut show, over): (Vec<_>, Vec<_>) = all.into_iter().partition(|(id, _)| {
            let n = from.entry(id).or_default();
            *n += 1;
            *n <= MAX_PER_SOURCE
        });
        show.truncate(MAX_CLIPS);
        let room = MAX_CLIPS - show.len();
        show.extend(over.into_iter().take(room));
        show.sort_by_key(|(_, c)| std::cmp::Reverse(c.at));
        show.into_iter().map(|(_, c)| c.clone()).collect()
    }

    /// One row per saved source, in the user's order.
    pub fn statuses(&self, sources: &[ClipSourcePref]) -> Vec<ClipSourceStatus> {
        sources
            .iter()
            .map(|s| {
                let row = self.rows.get(&s.id);
                let title = row.map(|r| r.title.clone()).unwrap_or_default();
                ClipSourceStatus {
                    id: s.id.clone(),
                    title,
                    state: match row {
                        _ if !s.enabled => FeedRun::Paused,
                        Some(r) if r.reason.is_some() => FeedRun::Failing,
                        Some(r) if r.checked => FeedRun::Working,
                        _ => FeedRun::New,
                    },
                    reason: row.and_then(|r| r.reason.clone()),
                    last_ok_at: row.and_then(|r| r.last_ok),
                    clips: row.map_or(0, |r| r.clips.len() as u32),
                }
            })
            .collect()
    }
}

fn is_offline(body: Result<&str, &FetchFailure>) -> bool {
    matches!(
        body,
        Err(FetchFailure::Offline { .. } | FetchFailure::Timeout { .. })
    )
}

fn asked_wait(body: Result<&str, &FetchFailure>) -> u64 {
    match body {
        Err(FetchFailure::RateLimited {
            retry_after_s: Some(s),
            ..
        }) => s.saturating_mul(1_000).min(RETRY_AFTER_MAX_MS),
        _ => 0,
    }
}
