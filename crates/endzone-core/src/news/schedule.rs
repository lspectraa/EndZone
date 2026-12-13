//! When each feed is due. Jitter and backoff are pure functions of the feed id
//! and the failure count, so a test can replay them.

use super::config::NewsConfig;
use crate::http::{CallKind, Header, HttpRequest};
use crate::model::Millis;
use crate::sources::url::{parse_http_url, UrlError};

const HOUR_MS: u64 = 60 * 60 * 1000;
const MAX_DELAY_MS: u64 = 6 * HOUR_MS;
const HEADER_CAP: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SchedulePolicy {
    pub metered: bool,
    pub background: bool,
}

impl SchedulePolicy {
    pub const DESKTOP: Self = Self {
        metered: false,
        background: false,
    };
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_modified: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_attempt: Option<Millis>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_ok: Option<Millis>,
    #[serde(default)]
    pub fail_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error_kind: Option<String>,
    #[serde(default)]
    pub next_due: Millis,
    #[serde(default)]
    pub items: u32,
    #[serde(default)]
    pub has_images: bool,
    #[serde(default)]
    pub title: String,
}

pub fn interval_ms(cfg: &NewsConfig, policy: SchedulePolicy) -> u64 {
    let base = cfg.interval_ms;
    if policy.metered {
        base.saturating_mul(3)
    } else {
        base
    }
}

pub fn jitter(feed_id: &str) -> f64 {
    let bucket = (fnv64(feed_id) % 21) as i64 - 10;
    bucket as f64 / 100.0
}

/// Background (the phone app is not visible) pauses every feed; the due time itself never
/// encodes it, so a fetch that finishes while backgrounded is due again on return. No stored
/// due time lies more than the 6 h backoff cap past the last attempt.
pub fn is_due(state: &FeedState, now: Millis, policy: SchedulePolicy) -> bool {
    !policy.background && now >= capped_due(state)
}

/// The due time, never later than the backoff cap after the last attempt.
fn capped_due(state: &FeedState) -> Millis {
    state
        .next_due
        .min(state.last_attempt.unwrap_or(0).saturating_add(MAX_DELAY_MS))
}

/// Brings a stored due time back under the backoff cap. Stores saved by older builds can
/// hold `Millis::MAX` from a fetch that finished in the background (Dec 10 audit E1).
pub fn heal(state: &mut FeedState) {
    state.next_due = capped_due(state);
}

pub fn plan_success(
    state: &mut FeedState,
    now: Millis,
    feed_id: &str,
    policy: SchedulePolicy,
    cfg: &NewsConfig,
) {
    state.last_attempt = Some(now);
    state.last_ok = Some(now);
    state.fail_count = 0;
    state.last_error_kind = None;
    state.next_due = next_after(now, feed_id, policy, cfg, 1);
}

pub fn plan_not_modified(
    state: &mut FeedState,
    now: Millis,
    feed_id: &str,
    policy: SchedulePolicy,
    cfg: &NewsConfig,
) {
    plan_success(state, now, feed_id, policy, cfg);
}

pub fn plan_failure(
    state: &mut FeedState,
    now: Millis,
    feed_id: &str,
    kind: &str,
    policy: SchedulePolicy,
    cfg: &NewsConfig,
) {
    state.last_attempt = Some(now);
    state.fail_count = state.fail_count.saturating_add(1);
    state.last_error_kind = Some(kind.to_string());
    let shift = state.fail_count.min(5);
    state.next_due = next_after(now, feed_id, policy, cfg, 1_u64 << shift);
}

/// The error kind [`plan_retry_after`] records.
pub const RETRY_AFTER_KIND: &str = "429";

pub fn plan_retry_after(state: &mut FeedState, now: Millis, retry_after_ms: u64) {
    state.last_attempt = Some(now);
    state.fail_count = state.fail_count.saturating_add(1);
    state.last_error_kind = Some(RETRY_AFTER_KIND.to_string());
    state.next_due = now.saturating_add(retry_after_ms.min(MAX_DELAY_MS));
}

/// "Check" / "Check all": due now, unless the server asked us to wait (Dec 10 audit E12).
pub fn plan_check_now(state: &mut FeedState) {
    if state.last_error_kind.as_deref() != Some(RETRY_AFTER_KIND) {
        state.next_due = 0;
    }
}

fn next_after(
    now: Millis,
    feed_id: &str,
    policy: SchedulePolicy,
    cfg: &NewsConfig,
    factor: u64,
) -> Millis {
    let base = interval_ms(cfg, policy).saturating_mul(factor);
    let scaled = (base as f64 * (1.0 + jitter(feed_id))).round() as u64;
    now.saturating_add(scaled.min(MAX_DELAY_MS))
}

pub fn feed_request(url: &str, state: &FeedState) -> Result<HttpRequest, UrlError> {
    let parsed = parse_http_url(url)?;
    let mut headers = vec![Header::plain(
        "Accept",
        "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
    )];
    if let Some(etag) = state.etag.as_deref().and_then(clean_header) {
        headers.push(Header::plain("If-None-Match", etag));
    }
    if let Some(lm) = state.last_modified.as_deref().and_then(clean_header) {
        headers.push(Header::plain("If-Modified-Since", lm));
    }
    Ok(HttpRequest {
        kind: CallKind::News,
        url: parsed.url,
        headers,
    })
}

fn clean_header(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || value.len() > HEADER_CAP || value.chars().any(|c| c.is_control()) {
        None
    } else {
        Some(value.to_string())
    }
}

fn fnv64(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> NewsConfig {
        NewsConfig::default()
    }

    #[test]
    fn schedule_backoff_and_jitter_are_deterministic() {
        let mut a = FeedState::default();
        let mut b = FeedState::default();
        plan_success(&mut a, 1_000, "espn-ncf", SchedulePolicy::DESKTOP, &cfg());
        plan_success(&mut b, 1_000, "espn-ncf", SchedulePolicy::DESKTOP, &cfg());
        assert_eq!(a.next_due, b.next_due);
        let gap = a.next_due - 1_000;
        let base = cfg().interval_ms as f64;
        assert!(gap as f64 >= base * 0.9 && gap as f64 <= base * 1.1);

        let mut failed = FeedState::default();
        plan_failure(
            &mut failed,
            0,
            "espn-ncf",
            "timeout",
            SchedulePolicy::DESKTOP,
            &cfg(),
        );
        assert_eq!(failed.fail_count, 1);
        let once = failed.next_due;
        plan_failure(
            &mut failed,
            0,
            "espn-ncf",
            "timeout",
            SchedulePolicy::DESKTOP,
            &cfg(),
        );
        assert!(failed.next_due > once);
        let mut deep = FeedState {
            fail_count: 8,
            ..FeedState::default()
        };
        plan_failure(
            &mut deep,
            0,
            "espn-ncf",
            "timeout",
            SchedulePolicy::DESKTOP,
            &cfg(),
        );
        assert!(deep.next_due <= MAX_DELAY_MS);
    }

    #[test]
    fn retry_after_is_capped_at_6h() {
        let mut state = FeedState::default();
        plan_retry_after(&mut state, 5_000, 10 * HOUR_MS);
        assert_eq!(state.next_due, 5_000 + MAX_DELAY_MS);
    }

    #[test]
    fn a_check_keeps_a_servers_retry_after_but_skips_backoff() {
        let mut told = FeedState::default();
        plan_retry_after(&mut told, 5_000, HOUR_MS);
        plan_check_now(&mut told);
        assert_eq!(told.next_due, 5_000 + HOUR_MS);
        let mut failed = FeedState::default();
        plan_failure(
            &mut failed,
            5_000,
            "f",
            "http",
            SchedulePolicy::DESKTOP,
            &cfg(),
        );
        plan_check_now(&mut failed);
        assert_eq!(failed.next_due, 0);
    }

    #[test]
    fn metered_triples_interval() {
        let mut desk = FeedState::default();
        let mut cell = FeedState::default();
        let policy = SchedulePolicy {
            metered: true,
            background: false,
        };
        plan_success(&mut desk, 0, "yahoo-cfb", SchedulePolicy::DESKTOP, &cfg());
        plan_success(&mut cell, 0, "yahoo-cfb", policy, &cfg());
        let ratio = cell.next_due as f64 / desk.next_due as f64;
        assert!((ratio - 3.0).abs() < 0.05, "{ratio}");
    }

    #[test]
    fn background_pauses_news() {
        let state = FeedState {
            next_due: 0,
            ..FeedState::default()
        };
        let paused = SchedulePolicy {
            metered: false,
            background: true,
        };
        assert!(!is_due(&state, 1_000_000, paused));
        assert!(is_due(&state, 1_000_000, SchedulePolicy::DESKTOP));
        // A fetch that finishes while the app is in the background still gets a normal due
        // time, so polling resumes on return instead of never.
        let mut planned = state.clone();
        plan_success(&mut planned, 10, "espn-ncf", paused, &cfg());
        assert!(planned.next_due < 10 + 2 * cfg().interval_ms);
        assert!(!is_due(&planned, planned.next_due, paused));
        assert!(is_due(&planned, planned.next_due, SchedulePolicy::DESKTOP));
    }

    #[test]
    fn a_stored_due_time_past_the_backoff_cap_still_comes_due() {
        // Stores written before this fix could hold `Millis::MAX` after a background fetch.
        let stuck = FeedState {
            last_attempt: Some(1_000),
            next_due: Millis::MAX,
            ..FeedState::default()
        };
        assert!(!is_due(
            &stuck,
            1_000 + MAX_DELAY_MS - 1,
            SchedulePolicy::DESKTOP
        ));
        assert!(is_due(
            &stuck,
            1_000 + MAX_DELAY_MS,
            SchedulePolicy::DESKTOP
        ));
        let fresh = FeedState::default();
        assert!(is_due(&fresh, 0, SchedulePolicy::DESKTOP));
    }

    #[test]
    fn not_modified_plans_like_success() {
        let mut ok = FeedState {
            fail_count: 2,
            ..FeedState::default()
        };
        let mut same = ok.clone();
        plan_success(&mut ok, 5_000, "espn-ncb", SchedulePolicy::DESKTOP, &cfg());
        plan_not_modified(
            &mut same,
            5_000,
            "espn-ncb",
            SchedulePolicy::DESKTOP,
            &cfg(),
        );
        assert_eq!(ok, same);
        assert_eq!(same.fail_count, 0);
    }

    #[test]
    fn conditional_headers_are_clean() {
        let state = FeedState {
            etag: Some("\"abc\"\r\nX-Injected: 1".into()),
            last_modified: Some("Wed, 11 Dec 2026 00:00:00 GMT".into()),
            ..FeedState::default()
        };
        let req = feed_request("https://news.example/desk", &state).unwrap();
        assert!(req
            .headers
            .iter()
            .all(|h| !h.value().contains('\r') && !h.value().contains('\n')));
        assert!(req.headers.iter().all(|h| h.value().len() <= HEADER_CAP));
        assert!(req.headers.iter().any(|h| h.name == "If-Modified-Since"));
        assert!(req.headers.iter().all(|h| h.name != "If-None-Match"));

        let long = FeedState {
            etag: Some("e".repeat(300)),
            last_modified: None,
            ..FeedState::default()
        };
        let req = feed_request("https://news.example/desk", &long).unwrap();
        assert!(req.headers.iter().all(|h| h.name != "If-None-Match"));
    }
}
