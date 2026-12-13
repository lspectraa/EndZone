//! Data-feed health (backlog item 6).
//!
//! The shell executes requests and reports each failure as a [`FetchFailure`] (host and status
//! only, never a URL path, query or header). [`DataHealth`] classifies failures, backs off
//! polling (exponentially for outages, per `Retry-After` for rate limits, until the user acts
//! for a refused API key). A keyless 403 backs off and tries again. The state becomes a short
//! [`DataStatus`] for the UI: what went
//! wrong, how old the scores on screen are, when the next try is, and what the user can do.
//!
//! Pure and clock-free like the rest of the core: callers pass `now`.

use crate::model::Millis;
use serde::{Deserialize, Serialize};
use std::fmt;

/// Why a request failed, as reported by the shell's HTTP client. Holds the host only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FetchFailure {
    /// No connection: DNS failure, connection refused, network down.
    Offline { host: String },
    /// Connected (or tried to) but no answer in time.
    Timeout { host: String },
    /// HTTP 429. `retry_after_s` from the `Retry-After` header when it gave seconds.
    RateLimited {
        host: String,
        retry_after_s: Option<u64>,
    },
    /// HTTP 401/403.
    Unauthorized { host: String, status: u16 },
    /// HTTP 5xx.
    Server { host: String, status: u16 },
    /// Any other non-success status.
    Http { host: String, status: u16 },
    /// The request couldn't be built, a redirect wasn't allowed, or the body was unreadable.
    Other { host: String, why: String },
}

/// `Other::why` for a body over its cap.
pub const TOO_BIG: &str = "too big";

impl FetchFailure {
    pub fn host(&self) -> &str {
        match self {
            FetchFailure::Offline { host }
            | FetchFailure::Timeout { host }
            | FetchFailure::RateLimited { host, .. }
            | FetchFailure::Unauthorized { host, .. }
            | FetchFailure::Server { host, .. }
            | FetchFailure::Http { host, .. }
            | FetchFailure::Other { host, .. } => host,
        }
    }

    /// Failures that say something about the whole feed (not just one request).
    pub fn is_global(&self) -> bool {
        matches!(
            self,
            FetchFailure::Offline { .. }
                | FetchFailure::Timeout { .. }
                | FetchFailure::RateLimited { .. }
                | FetchFailure::Unauthorized { .. }
        )
    }
}

impl fmt::Display for FetchFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FetchFailure::Offline { host } => {
                write!(f, "Couldn't reach {host} (connection failed)")
            }
            FetchFailure::Timeout { host } => write!(f, "Couldn't reach {host} (timed out)"),
            FetchFailure::RateLimited { host, .. } => {
                write!(f, "{host} is rate limiting (429); polling will slow down")
            }
            FetchFailure::Unauthorized { host, status } => {
                write!(
                    f,
                    "{host} refused the request ({status}); check your API key"
                )
            }
            FetchFailure::Server { host, status } | FetchFailure::Http { host, status } => {
                write!(f, "{host} answered {status}")
            }
            FetchFailure::Other { host, why } => write!(f, "{host}: {why}"),
        }
    }
}

/// What kind of problem the status line describes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DataStatusKind {
    /// Can't reach the data host (or it doesn't answer).
    Offline,
    /// The data host asked us to slow down.
    RateLimited,
    /// The data host refused the API key (or the request, for keyless adapters).
    BadKey,
    /// The host answered with an error or something the adapter couldn't read.
    AdapterError,
    /// The feed works but lists no games for today.
    NoGames,
    /// Streams are playing but no data adapter is set up (no scores, no director).
    NoAdapter,
}

/// A recovery the UI offers as a button.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Recovery {
    RetryNow,
    OpenSettings,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Info,
    Warning,
    Error,
}

/// The status line for the UI. Plain words; host names only; never a key, path or query.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataStatus {
    pub kind: DataStatusKind,
    pub severity: Severity,
    /// Two or three words, e.g. "Offline".
    pub title: String,
    /// One sentence: what happened and what EndZone is doing about it.
    pub message: String,
    /// Milliseconds until the next automatic try (None: waits for the user).
    pub retry_in_ms: Option<u64>,
    /// How old the newest data on screen is (None: nothing loaded yet).
    pub data_age_ms: Option<u64>,
    pub actions: Vec<Recovery>,
}

/// First retry after an outage or a server error; doubles per failed round up to the cap.
pub const BACKOFF_FIRST_MS: u64 = 15_000;
pub const BACKOFF_MAX_MS: u64 = 5 * 60_000;
/// Rate limits without a usable `Retry-After`: first wait, doubling up to the cap.
pub const RATE_LIMIT_FIRST_MS: u64 = 60_000;
pub const RATE_LIMIT_MAX_MS: u64 = 10 * 60_000;
/// `Retry-After` values are clamped to this range.
const RETRY_AFTER_MAX_S: u64 = 30 * 60;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Problem {
    kind: DataStatusKind,
    host: String,
    status: Option<u16>,
    timed_out: bool,
}

/// Health of one data adapter's feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataHealth {
    /// Short adapter name for messages, e.g. "CollegeFootballData".
    adapter: String,
    /// The adapter sends an API key (a 401/403 then means the key).
    uses_key: bool,
    last_ok: Option<Millis>,
    problem: Option<Problem>,
    /// Failed rounds in a row (one round = the requests sent before the backoff started).
    rounds: u32,
    /// No polling before this time. `Millis::MAX` waits for the user.
    retry_at: Millis,
    empty_slate: bool,
}

fn doubling(first: u64, max: u64, rounds: u32) -> u64 {
    first
        .saturating_mul(1u64 << rounds.saturating_sub(1).min(16))
        .min(max)
}

impl DataHealth {
    pub fn new(adapter: impl Into<String>, uses_key: bool) -> Self {
        Self {
            adapter: adapter.into(),
            uses_key,
            last_ok: None,
            problem: None,
            rounds: 0,
            retry_at: 0,
            empty_slate: false,
        }
    }

    /// Whether the poller may send requests now.
    pub fn can_poll(&self, now: Millis) -> bool {
        now >= self.retry_at
    }

    /// Time of the last successful response.
    pub fn last_ok(&self) -> Option<Millis> {
        self.last_ok
    }

    pub fn kind(&self) -> Option<DataStatusKind> {
        self.problem.as_ref().map(|p| p.kind)
    }

    /// A request succeeded and its body parsed.
    pub fn record_ok(&mut self, now: Millis) {
        self.last_ok = Some(now);
        self.problem = None;
        self.rounds = 0;
        self.retry_at = 0;
    }

    /// The scoreboard parsed; remember whether it listed any games.
    pub fn set_empty_slate(&mut self, empty: bool) {
        self.empty_slate = empty;
    }

    /// A request failed. `primary` is true for the scoreboard request: only that one marks the
    /// whole feed broken for server/HTTP errors (a missing play-by-play page doesn't).
    pub fn record_failure(&mut self, now: Millis, f: &FetchFailure, primary: bool) {
        if !primary && !f.is_global() {
            return;
        }
        let (kind, status, timed_out) = match f {
            FetchFailure::Offline { .. } => (DataStatusKind::Offline, None, false),
            FetchFailure::Timeout { .. } => (DataStatusKind::Offline, None, true),
            FetchFailure::RateLimited { .. } => (DataStatusKind::RateLimited, Some(429), false),
            FetchFailure::Unauthorized { status, .. } => {
                (DataStatusKind::BadKey, Some(*status), false)
            }
            FetchFailure::Server { status, .. } | FetchFailure::Http { status, .. } => {
                (DataStatusKind::AdapterError, Some(*status), false)
            }
            FetchFailure::Other { .. } => (DataStatusKind::AdapterError, None, false),
        };
        let wait = match f {
            FetchFailure::RateLimited {
                retry_after_s: Some(s),
                ..
            } => Some((*s).clamp(1, RETRY_AFTER_MAX_S) * 1000),
            _ => None,
        };
        self.fail(now, kind, f.host(), status, timed_out, wait);
    }

    /// The scoreboard answered but the adapter couldn't read it.
    pub fn record_parse_failure(&mut self, now: Millis, host: &str) {
        self.fail(now, DataStatusKind::AdapterError, host, None, false, None);
    }

    fn fail(
        &mut self,
        now: Millis,
        kind: DataStatusKind,
        host: &str,
        status: Option<u16>,
        timed_out: bool,
        wait: Option<u64>,
    ) {
        // Requests sent in the same round fail together; only the first one escalates. A worse
        // kind (a refused key, a rate limit) still replaces a milder one.
        let backing_off = now < self.retry_at;
        let rank = |k: DataStatusKind| match k {
            DataStatusKind::BadKey => 3,
            DataStatusKind::RateLimited => 2,
            _ => 1,
        };
        let worse = self
            .problem
            .as_ref()
            .is_none_or(|p| rank(kind) > rank(p.kind));
        if backing_off && !worse {
            return;
        }
        if !backing_off {
            self.rounds = self.rounds.saturating_add(1);
        }
        self.problem = Some(Problem {
            kind,
            host: host.to_string(),
            status,
            timed_out,
        });
        let delay = match kind {
            // A refused key will not start working on its own. A keyless 403 is often a
            // transient block, so that one backs off and tries again.
            DataStatusKind::BadKey if self.uses_key => {
                self.retry_at = Millis::MAX;
                return;
            }
            DataStatusKind::BadKey => doubling(BACKOFF_FIRST_MS, BACKOFF_MAX_MS, self.rounds),
            DataStatusKind::RateLimited => wait
                .unwrap_or_else(|| doubling(RATE_LIMIT_FIRST_MS, RATE_LIMIT_MAX_MS, self.rounds)),
            _ => doubling(BACKOFF_FIRST_MS, BACKOFF_MAX_MS, self.rounds),
        };
        self.retry_at = now.saturating_add(delay);
    }

    /// "Retry now" (or a new key): poll on the next tick.
    pub fn retry_now(&mut self) {
        self.retry_at = 0;
    }

    /// The status line, or None when everything is fine.
    pub fn status(&self, now: Millis) -> Option<DataStatus> {
        let data_age_ms = self.last_ok.map(|t| now.saturating_sub(t));
        let retry_in_ms = (self.retry_at != Millis::MAX).then(|| self.retry_at.saturating_sub(now));
        let a = &self.adapter;
        let Some(p) = &self.problem else {
            return self.empty_slate.then(|| DataStatus {
                kind: DataStatusKind::NoGames,
                severity: Severity::Info,
                title: "No games today".into(),
                message: format!(
                    "{a} lists no games on today's slate. EndZone keeps checking; your streams still play."
                ),
                retry_in_ms: None,
                data_age_ms,
                actions: vec![],
            });
        };
        let h = &p.host;
        let shown = if self.last_ok.is_some() {
            "Scores on screen are from the last good update."
        } else {
            "No scores yet."
        };
        let (severity, title, message, actions) = match p.kind {
            DataStatusKind::Offline if p.timed_out => (
                Severity::Warning,
                "Offline",
                format!("{h} isn't answering. {shown} Check your connection."),
                vec![Recovery::RetryNow],
            ),
            DataStatusKind::Offline => (
                Severity::Warning,
                "Offline",
                format!("Can't reach {h}. {shown} Check your connection."),
                vec![Recovery::RetryNow],
            ),
            DataStatusKind::RateLimited => (
                Severity::Warning,
                "Rate limited",
                format!("{h} asked EndZone to slow down, so polling is paused. {shown}"),
                vec![Recovery::RetryNow],
            ),
            DataStatusKind::BadKey if self.uses_key => (
                Severity::Error,
                "API key refused",
                format!(
                    "{h} refused your {a} API key ({}). Check or replace it in Settings.",
                    p.status.unwrap_or(401)
                ),
                vec![Recovery::OpenSettings, Recovery::RetryNow],
            ),
            DataStatusKind::BadKey => (
                Severity::Error,
                "Request refused",
                format!(
                    "{h} refused the request ({}). Try again later or pick another data adapter in Settings.",
                    p.status.unwrap_or(403)
                ),
                vec![Recovery::OpenSettings, Recovery::RetryNow],
            ),
            _ => (
                Severity::Warning,
                "Data error",
                match p.status {
                    Some(s) => format!("{h} answered {s}. {shown} EndZone will retry."),
                    None => format!(
                        "{a} sent something EndZone couldn't read. {shown} EndZone will retry."
                    ),
                },
                vec![Recovery::RetryNow],
            ),
        };
        Some(DataStatus {
            kind: p.kind,
            severity,
            title: title.into(),
            message,
            retry_in_ms,
            data_age_ms,
            actions,
        })
    }
}

/// Status for live mode with streams but no data adapter.
pub fn no_adapter_status() -> DataStatus {
    DataStatus {
        kind: DataStatusKind::NoAdapter,
        severity: Severity::Info,
        title: "Streams only".into(),
        message: "No data adapter is set up, so there are no scores and the director is idle. \
                  Add your CollegeFootballData key in Settings."
            .into(),
        retry_in_ms: None,
        data_age_ms: None,
        actions: vec![Recovery::OpenSettings],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: &str = "api.example.org";

    fn off() -> FetchFailure {
        FetchFailure::Offline { host: H.into() }
    }

    #[test]
    fn healthy_feed_has_no_status_and_polls() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        assert!(h.can_poll(0));
        assert_eq!(h.status(0), None);
        h.record_ok(1_000);
        assert_eq!(h.status(5_000), None);
        assert_eq!(h.last_ok(), Some(1_000));
    }

    #[test]
    fn offline_backs_off_exponentially_and_recovers() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_ok(0);
        h.record_failure(10_000, &off(), true);
        // Other requests from the same round don't escalate.
        h.record_failure(10_100, &off(), false);
        assert!(!h.can_poll(24_999));
        assert!(h.can_poll(25_000));
        let s = h.status(20_000).unwrap();
        assert_eq!(s.kind, DataStatusKind::Offline);
        assert_eq!(s.title, "Offline");
        assert_eq!(s.retry_in_ms, Some(5_000));
        assert_eq!(s.data_age_ms, Some(20_000));
        assert!(s.message.contains(H) && s.message.contains("last good update"));
        assert_eq!(s.actions, vec![Recovery::RetryNow]);
        // Next rounds: 30 s, 60 s, … capped at 5 min.
        h.record_failure(25_000, &off(), true);
        assert!(!h.can_poll(54_999) && h.can_poll(55_000));
        let mut t = 55_000;
        for _ in 0..10 {
            h.record_failure(t, &off(), true);
            t += BACKOFF_MAX_MS;
        }
        assert_eq!(
            h.status(t - BACKOFF_MAX_MS).unwrap().retry_in_ms,
            Some(BACKOFF_MAX_MS)
        );
        // Retry now, then a good answer clears everything.
        h.retry_now();
        assert!(h.can_poll(t - BACKOFF_MAX_MS));
        h.record_ok(t);
        assert_eq!(h.status(t), None);
        h.record_failure(t + 1, &off(), true);
        assert_eq!(h.status(t + 1).unwrap().retry_in_ms, Some(BACKOFF_FIRST_MS));
    }

    #[test]
    fn timeout_reads_as_offline_with_its_own_words() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_failure(0, &FetchFailure::Timeout { host: H.into() }, false);
        let s = h.status(0).unwrap();
        assert_eq!(s.kind, DataStatusKind::Offline);
        assert!(s.message.contains("isn't answering"));
        assert!(s.message.contains("No scores yet"));
        assert_eq!(s.data_age_ms, None);
    }

    #[test]
    fn rate_limit_honours_retry_after_or_waits_a_minute() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        let rl = |s| FetchFailure::RateLimited {
            host: H.into(),
            retry_after_s: s,
        };
        h.record_failure(0, &rl(Some(120)), false);
        assert!(!h.can_poll(119_999) && h.can_poll(120_000));
        let s = h.status(0).unwrap();
        assert_eq!(
            (s.kind, s.title.as_str()),
            (DataStatusKind::RateLimited, "Rate limited")
        );
        assert!(s.message.contains("slow down"));
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_failure(0, &rl(None), true);
        assert_eq!(h.status(0).unwrap().retry_in_ms, Some(RATE_LIMIT_FIRST_MS));
        h.record_failure(RATE_LIMIT_FIRST_MS, &rl(None), true);
        assert_eq!(
            h.status(RATE_LIMIT_FIRST_MS).unwrap().retry_in_ms,
            Some(2 * RATE_LIMIT_FIRST_MS)
        );
        // Absurd Retry-After values are clamped.
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_failure(0, &rl(Some(u64::MAX)), true);
        assert_eq!(
            h.status(0).unwrap().retry_in_ms,
            Some(RETRY_AFTER_MAX_S * 1000)
        );
    }

    #[test]
    fn refused_key_stops_polling_until_the_user_acts() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_failure(
            0,
            &FetchFailure::Unauthorized {
                host: H.into(),
                status: 401,
            },
            false,
        );
        assert!(!h.can_poll(u64::MAX / 2));
        let s = h.status(10_000).unwrap();
        assert_eq!(s.kind, DataStatusKind::BadKey);
        assert_eq!(s.severity, Severity::Error);
        assert_eq!(s.retry_in_ms, None, "waits for the user");
        assert!(s.message.contains("API key (401)") && s.message.contains("Settings"));
        assert_eq!(s.actions, vec![Recovery::OpenSettings, Recovery::RetryNow]);
        // A later offline blip from an in-flight request doesn't hide the key problem.
        h.record_failure(11_000, &off(), true);
        assert_eq!(h.kind(), Some(DataStatusKind::BadKey));
        h.retry_now();
        assert!(h.can_poll(12_000));
        // Keyless adapters word it differently.
        let mut k = DataHealth::new("ESPN site API", false);
        k.record_failure(
            0,
            &FetchFailure::Unauthorized {
                host: H.into(),
                status: 403,
            },
            true,
        );
        let s = k.status(0).unwrap();
        assert_eq!(s.title, "Request refused");
        assert!(!s.message.contains("key"));
        assert!(!k.can_poll(0));
        assert!(
            k.can_poll(BACKOFF_FIRST_MS),
            "a keyless refusal retries instead of waiting for a new key"
        );
    }

    #[test]
    fn server_and_parse_errors_only_count_for_the_scoreboard() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        let five = FetchFailure::Server {
            host: H.into(),
            status: 503,
        };
        h.record_failure(0, &five, false);
        assert_eq!(
            h.status(0),
            None,
            "a play-by-play page failing isn't a feed outage"
        );
        h.record_failure(0, &five, true);
        let s = h.status(0).unwrap();
        assert_eq!(s.kind, DataStatusKind::AdapterError);
        assert!(s.message.contains("answered 503"));
        let mut p = DataHealth::new("CollegeFootballData", true);
        p.record_parse_failure(0, H);
        let s = p.status(0).unwrap();
        assert_eq!(s.title, "Data error");
        assert!(s.message.contains("couldn't read"));
        assert_eq!(s.retry_in_ms, Some(BACKOFF_FIRST_MS));
    }

    #[test]
    fn empty_slate_is_an_info_line_and_no_adapter_points_to_settings() {
        let mut h = DataHealth::new("CollegeFootballData", true);
        h.record_ok(0);
        h.set_empty_slate(true);
        let s = h.status(1_000).unwrap();
        assert_eq!(
            (s.kind, s.severity),
            (DataStatusKind::NoGames, Severity::Info)
        );
        assert!(s.actions.is_empty());
        // Errors take precedence over the empty-slate note.
        h.record_failure(2_000, &off(), true);
        assert_eq!(h.kind(), Some(DataStatusKind::Offline));
        let n = no_adapter_status();
        assert_eq!(n.actions, vec![Recovery::OpenSettings]);
        assert!(n.message.contains("Settings"));
    }

    #[test]
    fn messages_hold_hosts_only() {
        let fs = [
            off(),
            FetchFailure::Timeout { host: H.into() },
            FetchFailure::RateLimited {
                host: H.into(),
                retry_after_s: None,
            },
            FetchFailure::Unauthorized {
                host: H.into(),
                status: 401,
            },
            FetchFailure::Server {
                host: H.into(),
                status: 500,
            },
            FetchFailure::Http {
                host: H.into(),
                status: 404,
            },
            FetchFailure::Other {
                host: H.into(),
                why: "sent an unreadable response".into(),
            },
        ];
        for f in &fs {
            let mut h = DataHealth::new("CollegeFootballData", true);
            h.record_failure(0, f, true);
            let s = h.status(0).unwrap();
            let all = format!("{f} {} {}", s.title, s.message);
            assert!(!all.contains('/') && !all.contains('?'), "{all}");
            assert!(serde_json::to_string(&s).unwrap().contains("\"retryInMs\""));
        }
    }
}
