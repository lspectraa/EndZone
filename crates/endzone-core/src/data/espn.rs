//! ESPN site API adapter — **opt-in, off by default, personal use only.**
//!
//! The site API is undocumented and the provider's terms of use restrict automated access, so the
//! app never enables this adapter by itself; the user has to switch it on in Settings, where it is
//! labelled "personal use only". It is useful because the scoreboard carries an explicit red-zone
//! flag and a live win probability per game.
//!
//! - `GET {base}/scoreboard?groups=80&limit=300` — the current college week, every school in the
//!   top division. Without that division group the undated board is a short featured list. A
//!   single `dates=` day is empty on the other days of that week, so football omits it. Other
//!   sports still pass `dates=YYYYMMDD`. College basketball adds `groups=50` (NCAA Division I).
//!   Without it the day's board is a short list of games that involve a ranked team. A higher
//!   `limit` makes this host shrink the page, so it stays at 300.
//! - `GET {base}/summary?event={id}` — drives with plays, and per-play win probability. For hockey,
//!   who is on the ice ([`hockey`]).
//!
//! The host is `site.web.api.espn.com`. `site.api.espn.com` serves the same routes and then
//! answers 403 to a lot of non-browser clients.
//!
//! The same scoreboard shape covers college football, pro football, hockey, basketball, college
//! basketball, soccer and baseball. Each sport is polled on its own path and tagged, so the
//! director uses that sport's periods. A baseball scoreboard adds the inning half, outs, the count,
//! runners, the pitcher and each side's hits and errors; those are parsed only when the board is
//! tagged baseball. A soccer board's clock counts up (`status.clock` is seconds played,
//! `displayClock` is "67'" or "45'+2'"), its cards come from `competitions[].details[]` and its
//! league name from the top-level `leagues[]`. College and pro basketball and soccer boards also
//! carry per-team `statistics[]`; a short list of them becomes the game's team stats. Team marks
//! prefer `team.logoDark` (the scoreboard's dark-background logo). The scoreboard's `odds`
//! become the game's pregame favorite, which the Upset alert reads. What each board actually
//! sends, and what this parser leaves unused, is written up in `docs/ESPN_DATA.md`.
//!
//! A playoff bracket reads the standings, the college rankings or the power index, and the
//! scoreboards of the postseason ([`playoffs`]), only after the user opens it.
//!
//! The UFC and PFL boards are the exception: an event is a card with a competition for each bout.
//! They have a parser of their own ([`mma`]) and no summary.

pub(crate) mod hockey;
mod mma;
mod playoffs;
mod stats;

use super::parse::{
    classify_play_type, derive_abbr, finalize_plays, parse_clock, parse_iso8601_ms,
    placeholder_color, team_color,
};
use super::{AdapterKind, DataAdapter, DataError, PlaysUpdate, SlateQuery};
use crate::bracket::BracketSpot;
use crate::fight::Promotion;
use crate::http::{encode_query, CallKind, HttpRequest};
use crate::matchup::{self, BoardMatchup};
use crate::model::{
    BaseballState, Board, Broadcast, CatalogTeam, Game, GameStatus, InningHalf, Play, Pregame,
    Side, Situation, SoccerState, Sport, Team, TeamStat, WinProb, WinProbPoint,
};
use crate::playoffs::{PlayoffAnswer, PlayoffRead};
use serde::Deserialize;
use serde_json::value::RawValue;
use std::collections::{BTreeMap, BTreeSet};

pub const DEFAULT_BASE_URL: &str =
    "https://site.web.api.espn.com/apis/site/v2/sports/football/college-football";

/// Shown wherever the adapter can be enabled.
pub const PERSONAL_USE_NOTICE: &str =
    "Personal use only. Undocumented API; the provider's terms of use restrict automated access.";

#[derive(Debug, Clone)]
pub struct EspnAdapter {
    base_url: String,
    /// Must be explicitly enabled by the user.
    enabled: bool,
    /// Extra scoreboards the user typed. A typed path replaces that sport's built-in board.
    sport_paths: Vec<(Sport, String)>,
    /// Favorite-sport ids. Empty polls every supported board.
    favorites: Vec<String>,
    /// Tests set this so a built-in path does not hide path learning.
    #[cfg(test)]
    skip_fixed: bool,
    /// League number → relative scoreboard path, learned from the provider.
    learned: BTreeMap<u32, String>,
    discover: Discover,
    /// Teams from each league list, including ones with no game on this date.
    roster: BTreeMap<Sport, Vec<CatalogTeam>>,
    roster_state: BTreeMap<Sport, ListFetch>,
}

impl EspnAdapter {
    pub fn new(enabled: bool) -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.into(),
            enabled,
            sport_paths: Vec::new(),
            favorites: Vec::new(),
            #[cfg(test)]
            skip_fixed: false,
            learned: BTreeMap::new(),
            discover: Discover::default(),
            roster: BTreeMap::new(),
            roster_state: BTreeMap::new(),
        }
    }

    /// Sports the user turned on. Unknown ids are ignored. Empty polls every supported board.
    pub fn with_favorites(mut self, ids: impl IntoIterator<Item = impl AsRef<str>>) -> Self {
        self.favorites = ids
            .into_iter()
            .map(|id| id.as_ref().to_string())
            .filter(|id| BOARDS.iter().any(|b| b.favorite == id))
            .collect();
        self
    }

    pub fn with_base_url(mut self, base: impl Into<String>) -> Self {
        self.base_url = base.into().trim_end_matches('/').to_string();
        self
    }

    /// User-supplied relative paths for sports other than the college board.
    /// A path that is not relative, or that contains `..` or a scheme, is dropped. So is one for
    /// MMA: both of its boards are built in, and a path does not say which one it replaces.
    pub fn with_sport_paths(mut self, paths: impl IntoIterator<Item = (Sport, String)>) -> Self {
        self.sport_paths = paths
            .into_iter()
            .filter(|(sport, _)| *sport != Sport::Mma)
            .filter_map(|(sport, path)| sanitize_sport_path(&path).map(|p| (sport, p)))
            .collect();
        self
    }

    /// Site root above the college path, so extra boards can share the same host.
    fn sports_root(&self) -> String {
        let b = self.base_url.trim_end_matches('/');
        const COLLEGE: &str = "/football/college-football";
        b.strip_suffix(COLLEGE).unwrap_or(b).to_string()
    }

    fn board_request(&self, sport: Sport, path: &str, q: &SlateQuery) -> HttpRequest {
        HttpRequest::get(
            CallKind::Scoreboard,
            format!(
                "{}/{path}/scoreboard{}",
                self.sports_root(),
                scoreboard_query(sport, q.date.as_deref())
            ),
        )
    }

    /// Ignore built-in paths so a test can learn a fictional slug.
    #[cfg(test)]
    fn discovering(mut self) -> Self {
        self.skip_fixed = true;
        self
    }

    /// Typed path, then a built-in path, then one learned from the provider.
    fn path_for(&self, spec: &BoardSpec) -> Option<String> {
        if let Some((_, path)) = self
            .sport_paths
            .iter()
            .find(|(s, _)| *s == spec.board.sport)
        {
            return Some(path.clone());
        }
        #[cfg(test)]
        let skip_fixed = self.skip_fixed;
        #[cfg(not(test))]
        let skip_fixed = false;
        let fixed = if skip_fixed {
            None
        } else {
            spec.fixed.map(str::to_string)
        };
        fixed.or_else(|| self.learned.get(&spec.league_id).cloned())
    }

    /// No favorites means every supported board. A favorite list polls only those.
    fn wanted(&self, spec: &BoardSpec) -> bool {
        self.favorites.is_empty() || self.favorites.iter().any(|f| f == spec.favorite)
    }

    fn path_for_sport(&self, sport: Sport) -> Option<String> {
        if let Some(spec) = BOARDS.iter().find(|b| b.board.sport == sport) {
            if let Some(path) = self.path_for(spec) {
                return Some(path);
            }
        }
        self.sport_paths
            .iter()
            .find(|(s, _)| *s == sport)
            .map(|(_, path)| path.clone())
    }

    /// Every wanted board that already has a path, then any typed path that is not one of those.
    /// A fight board has no team list.
    fn roster_sports(&self) -> Vec<Sport> {
        let mut sports = Vec::new();
        for spec in BOARDS {
            let sport = spec.board.sport;
            if sport != Sport::Mma && self.wanted(spec) && self.path_for(spec).is_some() {
                sports.push(sport);
            }
        }
        for (sport, _) in &self.sport_paths {
            if !sports.contains(sport) {
                sports.push(*sport);
            }
        }
        sports
    }

    fn teams_request(&self, sport: Sport, path: &str) -> HttpRequest {
        let groups = if sport == Sport::CollegeFootball {
            format!("&groups={COLLEGE_DIVISION_GROUP}")
        } else if sport == Sport::CollegeBasketball {
            format!("&groups={COLLEGE_BASKETBALL_GROUP}")
        } else {
            String::new()
        };
        HttpRequest::get(
            CallKind::Scoreboard,
            format!("{}/{path}/teams?limit=1000{groups}", self.sports_root()),
        )
    }

    fn unresolved(&self) -> Vec<&'static BoardSpec> {
        BOARDS
            .iter()
            .filter(|b| self.wanted(b) && self.path_for(b).is_none())
            .collect()
    }

    fn remember_path(&mut self, league_id: u32, group: &str, slug: &str) -> bool {
        if !BOARDS.iter().any(|b| b.league_id == league_id) {
            return false;
        }
        let Some(path) = sanitize_sport_path(&format!("{group}/{slug}")) else {
            return false;
        };
        let fresh = self.learned.get(&league_id) != Some(&path);
        self.learned.insert(league_id, path);
        fresh
    }

    fn header_urls(&self) -> Vec<String> {
        let groups: BTreeSet<&str> = self.unresolved().into_iter().map(|b| b.group).collect();
        let mut urls = Vec::new();
        if groups.contains("football") || groups.contains("basketball") {
            urls.push(HEADER_URL.to_string());
        }
        if groups.contains("hockey") {
            urls.push(format!("{HEADER_URL}?sport=hockey"));
        }
        if groups.contains("baseball") {
            urls.push(format!("{HEADER_URL}?sport=baseball"));
        }
        if groups.contains("soccer") {
            urls.push(format!("{HEADER_URL}?sport=soccer"));
        }
        urls
    }

    fn take_discovery_jobs(&mut self, now: u64) -> Vec<HttpRequest> {
        if self.unresolved().is_empty() {
            return Vec::new();
        }
        if let DiscoverPhase::Cool(until) = self.discover.phase {
            if now < until {
                return Vec::new();
            }
            self.discover.phase = DiscoverPhase::Start;
            self.discover.sent.clear();
        }
        if matches!(self.discover.phase, DiscoverPhase::Wait { .. }) {
            return Vec::new();
        }
        if matches!(self.discover.phase, DiscoverPhase::Advance) {
            return self.advance_discovery(now);
        }
        self.arm(self.header_urls())
    }

    fn advance_discovery(&mut self, now: u64) -> Vec<HttpRequest> {
        if !self.discover.pending_leagues.is_empty() {
            let urls: Vec<String> = std::mem::take(&mut self.discover.pending_leagues);
            return self.arm(urls);
        }
        let urls: Vec<String> = self
            .unresolved()
            .into_iter()
            .map(|b| b.group)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(catalog_url)
            .filter(|url| !self.discover.sent.contains(url))
            .collect();
        if urls.is_empty() {
            self.discover.phase = DiscoverPhase::Cool(now.saturating_add(60_000));
            self.discover.sent.clear();
            return Vec::new();
        }
        self.arm(urls)
    }

    fn arm(&mut self, urls: Vec<String>) -> Vec<HttpRequest> {
        let urls: Vec<String> = urls
            .into_iter()
            .filter(|url| self.discover.sent.insert(url.clone()))
            .collect();
        if urls.is_empty() {
            self.discover.phase = DiscoverPhase::Advance;
            return Vec::new();
        }
        self.discover.phase = DiscoverPhase::Wait {
            expect: urls.len(),
            got: 0,
        };
        urls.into_iter()
            .map(|url| HttpRequest::get(CallKind::Scoreboard, url))
            .collect()
    }

    fn bump_discovery(&mut self) {
        let DiscoverPhase::Wait { got, expect } = &mut self.discover.phase else {
            return;
        };
        *got = got.saturating_add(1);
        if *got >= *expect {
            self.discover.phase = DiscoverPhase::Advance;
        }
    }

    fn learn_header(&mut self, body: &str) -> bool {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
            return false;
        };
        let mut found = false;
        let sports = value
            .get("sports")
            .and_then(|s| s.as_array())
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        for sport in sports {
            let group = sport.get("slug").and_then(|s| s.as_str()).unwrap_or("");
            let leagues = sport
                .get("leagues")
                .and_then(|s| s.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            for league in leagues {
                let Some(id) = json_u32(league.get("id")) else {
                    continue;
                };
                let slug = league.get("slug").and_then(|s| s.as_str()).unwrap_or("");
                found |= self.remember_path(id, group, slug);
            }
        }
        found
    }

    fn learn_index(&mut self, body: &str) {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
            return;
        };
        let Some(items) = value.get("items").and_then(|s| s.as_array()) else {
            return;
        };
        for item in items {
            let Some(refer) = item.get("$ref").and_then(|s| s.as_str()) else {
                continue;
            };
            let Some(url) = league_url(refer) else {
                continue;
            };
            if !self.discover.sent.contains(&url) && !self.discover.pending_leagues.contains(&url) {
                self.discover.pending_leagues.push(url);
            }
        }
    }

    fn learn_league(&mut self, url: &str, body: &str) -> bool {
        let Some(group) = group_of_league_url(url) else {
            return false;
        };
        let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
            return false;
        };
        let Some(id) = json_u32(value.get("id")) else {
            return false;
        };
        let Some(slug) = value.get("slug").and_then(|s| s.as_str()) else {
            return false;
        };
        self.remember_path(id, group, slug)
    }
}

const COLLEGE_PATH: &str = "football/college-football";
const PRO_FOOTBALL_PATH: &str = "football/nfl";
const PRO_BASKETBALL_PATH: &str = "basketball/nba";
const COLLEGE_BASKETBALL_PATH: &str = "basketball/mens-college-basketball";
const HOCKEY_PATH: &str = "hockey/nhl";
const BASEBALL_PATH: &str = "baseball/mlb";
/// The built-in soccer board is one league. The dot is part of that path and is not typed by
/// the user, so it does not go through [`sanitize_sport_path`].
const SOCCER_PATH: &str = "soccer/eng.1";
const UFC_PATH: &str = "mma/ufc";
const PFL_PATH: &str = "mma/pfl";
/// Division group for the college scoreboard. Without it an undated board is a short featured
/// list instead of the full top-division list for that week.
const COLLEGE_DIVISION_GROUP: &str = "80";
/// NCAA Division I for the college basketball scoreboard. Without it the undated or dated board
/// is a short list of games that involve a ranked team, not the division. Group 51 is everyone
/// outside that division and is not requested. Confirmed against the provider's group record
/// on 2026-12-06 (`docs/ESPN_DATA.md`).
const COLLEGE_BASKETBALL_GROUP: &str = "50";
const HEADER_URL: &str = "https://site.web.api.espn.com/apis/v2/scoreboard/header";
const CATALOG_HOST: &str = "sports.core.api.espn.com";

/// A scoreboard the favorites list can turn on. The league number is the provider's id.
/// Each board has a built-in path. A path the user types replaces it. Learning still covers a
/// board whose built-in path a test has turned off.
struct BoardSpec {
    favorite: &'static str,
    board: Board,
    league_id: u32,
    /// Generic sport segment: football, basketball, hockey, baseball, soccer, mma.
    group: &'static str,
    fixed: Option<&'static str>,
}

const BOARDS: &[BoardSpec] = &[
    BoardSpec {
        favorite: "college_football",
        board: Board::of(Sport::CollegeFootball),
        league_id: 23,
        group: "football",
        fixed: Some(COLLEGE_PATH),
    },
    BoardSpec {
        favorite: "pro_football",
        board: Board::of(Sport::ProFootball),
        league_id: 28,
        group: "football",
        fixed: Some(PRO_FOOTBALL_PATH),
    },
    BoardSpec {
        favorite: "pro_basketball",
        board: Board::of(Sport::Basketball),
        league_id: 46,
        group: "basketball",
        fixed: Some(PRO_BASKETBALL_PATH),
    },
    BoardSpec {
        favorite: "college_basketball",
        board: Board::of(Sport::CollegeBasketball),
        league_id: 41,
        group: "basketball",
        fixed: Some(COLLEGE_BASKETBALL_PATH),
    },
    BoardSpec {
        favorite: "hockey",
        board: Board::of(Sport::Hockey),
        league_id: 90,
        group: "hockey",
        fixed: Some(HOCKEY_PATH),
    },
    BoardSpec {
        favorite: "baseball",
        board: Board::of(Sport::Baseball),
        league_id: 10,
        group: "baseball",
        fixed: Some(BASEBALL_PATH),
    },
    // Soccer has many leagues and this table holds one per sport: the provider's club league
    // that plays through the US winter. A path the user types for soccer replaces it.
    BoardSpec {
        favorite: "soccer",
        board: Board::of(Sport::Soccer),
        league_id: 700,
        group: "soccer",
        fixed: Some(SOCCER_PATH),
    },
    BoardSpec {
        favorite: "mma",
        board: Board::fights(Promotion::Ufc),
        league_id: 3321,
        group: "mma",
        fixed: Some(UFC_PATH),
    },
    BoardSpec {
        favorite: "mma",
        board: Board::fights(Promotion::Pfl),
        league_id: 3347,
        group: "mma",
        fixed: Some(PFL_PATH),
    },
];

/// One league's team list: asked once, then left alone until a failure's wait is over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ListFetch {
    Idle,
    InFlight,
    Ready,
    /// Don't ask again until this time.
    Wait(u64),
}

#[derive(Debug, Clone)]
enum DiscoverPhase {
    Start,
    Wait { expect: usize, got: usize },
    Advance,
    Cool(u64),
}

#[derive(Debug, Clone)]
struct Discover {
    phase: DiscoverPhase,
    sent: BTreeSet<String>,
    pending_leagues: Vec<String>,
}

impl Default for Discover {
    fn default() -> Self {
        Self {
            phase: DiscoverPhase::Start,
            sent: BTreeSet::new(),
            pending_leagues: Vec::new(),
        }
    }
}

fn catalog_url(group: &str) -> String {
    format!("https://{CATALOG_HOST}/v2/sports/{group}/leagues?limit=40")
}

fn json_u32(value: Option<&serde_json::Value>) -> Option<u32> {
    match value? {
        serde_json::Value::Number(n) => n.as_u64().and_then(|n| u32::try_from(n).ok()),
        serde_json::Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// `http://sports.core.api.espn.com/v2/sports/football/leagues/some-club?lang=en` → https URL, no query.
fn league_url(refer: &str) -> Option<String> {
    let rest = refer.split_once("://")?.1;
    let (host, path) = rest.split_once('/')?;
    if !host.eq_ignore_ascii_case(CATALOG_HOST) {
        return None;
    }
    let path = path.split('?').next().unwrap_or(path);
    if !path.contains("leagues/") {
        return None;
    }
    Some(format!("https://{CATALOG_HOST}/{path}"))
}

fn group_of_league_url(url: &str) -> Option<&str> {
    let rest = url.split_once("://")?.1;
    let path = rest.split_once('/')?.1;
    let mut parts = path.split('/');
    if parts.next() != Some("v2") || parts.next() != Some("sports") {
        return None;
    }
    let group = parts.next()?;
    if parts.next() != Some("leagues") {
        return None;
    }
    Some(group)
}

/// A relative scoreboard path: ascii letters, digits, `/`, `-`, `_`. No scheme, no `..`.
pub fn sanitize_sport_path(raw: &str) -> Option<String> {
    let p = raw.trim().trim_matches('/');
    if p.is_empty() || p.contains("://") {
        return None;
    }
    if p.split('/').any(|s| s.is_empty() || s == "." || s == "..") {
        return None;
    }
    if !p
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_'))
    {
        return None;
    }
    Some(p.to_string())
}

// ---------- wire types ----------

#[derive(Debug, Deserialize)]
struct Scoreboard {
    /// One bad event must not throw away the rest of the board.
    #[serde(default, deserialize_with = "skip_bad")]
    events: Vec<Event>,
    /// The league this board belongs to. A soccer board's name becomes each team's group.
    #[serde(default, deserialize_with = "skip_bad")]
    leagues: Vec<EspnLeague>,
}

#[derive(Debug, Deserialize)]
struct EspnLeague {
    #[serde(default)]
    abbreviation: String,
    #[serde(default)]
    name: String,
    /// League mark variants (`rel` tags such as `"default"` and `"dark"`). News thumbnails show
    /// it at the sport level (ez-012).
    #[serde(default, deserialize_with = "skip_bad")]
    logos: Vec<EspnLogo>,
}

/// Only the `leagues[]` of a scoreboard, for the league mark. The events are skipped unread.
#[derive(Debug, Deserialize)]
struct LeaguesOnly {
    #[serde(default, deserialize_with = "skip_bad")]
    leagues: Vec<EspnLeague>,
}

impl EspnLeague {
    /// The mark for a light background and the one for a dark background (https only). A list
    /// with only one variant fills the other.
    fn marks(&self) -> (Option<String>, Option<String>) {
        let https = crate::data::parse::https_logo;
        let tagged = |tag: &str| {
            self.logos
                .iter()
                .find(|l| l.rel.iter().any(|r| r.eq_ignore_ascii_case(tag)))
                .and_then(|l| https(Some(&l.href)))
        };
        let dark = tagged("dark");
        let light = tagged("default")
            .or_else(|| {
                self.logos
                    .iter()
                    .filter(|l| !l.rel.iter().any(|r| r.eq_ignore_ascii_case("dark")))
                    .find_map(|l| https(Some(&l.href)))
            })
            .or_else(|| dark.clone());
        let dark = dark.or_else(|| light.clone());
        (light, dark)
    }

    /// The short name, else the full one. Empty when the feed has neither.
    fn label(&self) -> &str {
        let short = self.abbreviation.trim();
        if short.is_empty() {
            self.name.trim()
        } else {
            short
        }
    }
}

#[derive(Debug, Deserialize)]
struct Event {
    id: String,
    /// Start time (ISO 8601, often with no seconds: `2026-11-14T21:03Z`).
    /// Orders the two games of a doubleheader.
    #[serde(default)]
    date: Option<String>,
    /// False when the listed start is a placeholder. Absent means the date is real.
    #[serde(default, rename = "timeValid")]
    time_valid: Option<bool>,
    /// `type`: 1 preseason, 2 regular season, 3 postseason. A bad type is unknown, not fatal.
    #[serde(default, deserialize_with = "lenient_season")]
    season: Option<EventSeason>,
    #[serde(default)]
    competitions: Vec<Competition>,
    /// The forecast, for a game with one.
    #[serde(default)]
    weather: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct EventSeason {
    #[serde(default, rename = "type", deserialize_with = "lenient_u8")]
    kind: Option<u8>,
}

impl EventSeason {
    fn season_type(&self) -> Option<crate::model::SeasonType> {
        match self.kind? {
            1 => Some(crate::model::SeasonType::Preseason),
            2 => Some(crate::model::SeasonType::Regular),
            3 => Some(crate::model::SeasonType::Postseason),
            _ => None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competition {
    /// Present when the event itself has no `date`.
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    status: Option<Status>,
    #[serde(default)]
    competitors: Vec<Competitor>,
    #[serde(default)]
    situation: Option<EspnSituation>,
    #[serde(default)]
    broadcasts: Vec<EspnBroadcast>,
    /// "Game 2" on the second game of a doubleheader, "World Series - Game 2" on a title series.
    #[serde(default)]
    notes: Vec<Note>,
    /// The tournament a playoff game belongs to.
    #[serde(default, deserialize_with = "lenient_u32")]
    tournament_id: Option<u32>,
    /// Soccer: goals and cards so far, each with the team it went to.
    #[serde(default, deserialize_with = "skip_bad")]
    details: Vec<EspnDetail>,
    /// Pregame prices. A null entry is dropped; a missing list is no odds.
    /// Kept as sent: the upset alert and the matchup page read different parts of a row.
    #[serde(default, deserialize_with = "skip_bad")]
    odds: Vec<serde_json::Value>,
    /// Read for `indoor` only.
    #[serde(default)]
    venue: Option<serde_json::Value>,
    #[serde(default)]
    neutral_site: Option<serde_json::Value>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EspnOdds {
    #[serde(default)]
    details: Option<String>,
    #[serde(default, deserialize_with = "lenient_f64_opt")]
    spread: Option<f64>,
    #[serde(default)]
    home_team_odds: Option<EspnSideOdds>,
    #[serde(default)]
    away_team_odds: Option<EspnSideOdds>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EspnSideOdds {
    #[serde(default, deserialize_with = "lenient_f64_opt")]
    money_line: Option<f64>,
    #[serde(default)]
    favorite: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EspnDetail {
    #[serde(default)]
    team: Option<TeamRef>,
    #[serde(default)]
    yellow_card: bool,
    #[serde(default)]
    red_card: bool,
}

#[derive(Debug, Deserialize)]
struct Note {
    #[serde(default)]
    headline: Option<String>,
}

/// Longest event headline kept on a game. Every saved board holds a copy; a longer one is not a
/// headline.
const NOTE_MAX_LEN: usize = 200;

impl Note {
    fn text(&self) -> Option<String> {
        let t = self.headline.as_deref()?.trim();
        (!t.is_empty() && t.len() <= NOTE_MAX_LEN).then(|| t.to_string())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    /// Seconds: left in the period on a count-down board, played on a soccer board.
    #[serde(default)]
    clock: Option<f64>,
    #[serde(default)]
    display_clock: Option<String>,
    #[serde(default)]
    period: Option<u8>,
    #[serde(rename = "type")]
    kind: StatusType,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StatusType {
    #[serde(default)]
    state: String,
    #[serde(default)]
    name: String,
    /// "End of 1st Period", "Halftime", "Final".
    #[serde(default)]
    detail: String,
    #[serde(default)]
    short_detail: String,
}

/// End-of-period stays `state: in` on the scoreboard, with the period number unchanged
/// until the next period starts. Hockey and basketball treat that gap as an intermission.
/// A football quarter break stays in progress so a commercial can end when the picture returns.
/// College basketball and soccer play halves, so the end of the 1st is the halftime.
fn status_of(kind: &StatusType, sport: Sport, period: u8) -> GameStatus {
    let name = kind.name.as_str();
    let blob = format!(
        "{} {} {}",
        name.to_ascii_lowercase(),
        kind.detail.to_ascii_lowercase(),
        kind.short_detail.to_ascii_lowercase()
    );
    if sport.is_baseball() {
        return baseball_status(kind, &blob);
    }
    if sport == Sport::Soccer {
        return soccer_status(kind, &blob, period);
    }
    if sport == Sport::CollegeBasketball && called_off(&blob) {
        return GameStatus::Postponed;
    }
    if name == "STATUS_HALFTIME" || blob.contains("halftime") {
        return GameStatus::Halftime;
    }
    if kind.state == "post" || blob.contains("final") {
        return GameStatus::Final;
    }
    let period_break = name == "STATUS_END_PERIOD"
        || blob.contains("end of")
        || blob.contains("intermission")
        || blob.contains("end period");
    if period_break {
        if sport.is_football() {
            return GameStatus::InProgress;
        }
        if sport == Sport::CollegeBasketball && period == 1 {
            return GameStatus::Halftime;
        }
        return GameStatus::Intermission;
    }
    if kind.state == "in" {
        GameStatus::InProgress
    } else {
        GameStatus::Scheduled
    }
}

/// Not played today: postponed, canceled, abandoned or suspended.
fn called_off(blob: &str) -> bool {
    ["postpone", "cancel", "abandon", "suspend"]
        .iter()
        .any(|w| blob.contains(w))
}

/// Soccer: "HT" is the halftime. The pause after 90 minutes (or after the first half of extra
/// time) before more play is an intermission. Seen on live boards (2026-12-06): first half,
/// second half, halftime, full time, overtime ("103'", period 3) and postponed (`state: post`).
/// The pause before extra time and the shootout were not on a board, so those words stay loose.
fn soccer_status(kind: &StatusType, blob: &str, period: u8) -> GameStatus {
    if called_off(blob) {
        return GameStatus::Postponed;
    }
    if kind.state == "post" || blob.contains("full_time") || blob.contains("full time") {
        return GameStatus::Final;
    }
    let ht = [&kind.detail, &kind.short_detail]
        .iter()
        .any(|t| t.trim().eq_ignore_ascii_case("HT"));
    let pause = blob.contains("end of")
        || blob.contains("end_of")
        || blob.contains("break")
        || blob.contains("intermission");
    if kind.name == "STATUS_HALFTIME" || blob.contains("halftime") || ht {
        return if period > Sport::Soccer.periods() {
            GameStatus::Intermission
        } else {
            GameStatus::Halftime
        };
    }
    if pause {
        return if period <= 1 {
            GameStatus::Halftime
        } else {
            GameStatus::Intermission
        };
    }
    if blob.contains("delay") {
        return GameStatus::Delayed;
    }
    if kind.state == "in" {
        GameStatus::InProgress
    } else {
        GameStatus::Scheduled
    }
}

/// A soccer shootout from the status words. The period number for one was not seen on a board.
fn soccer_shootout(kind: &StatusType) -> bool {
    let blob = format!(
        "{} {} {}",
        kind.name.to_ascii_lowercase(),
        kind.detail.to_ascii_lowercase(),
        kind.short_detail.to_ascii_lowercase()
    );
    blob.contains("shootout") || blob.contains("penalties")
}

/// "67'" → (67, 0), "45'+2'" → (45, 2), "90+4" → (90, 4). `None` for anything else.
fn soccer_minute(display: &str) -> Option<(u32, u32)> {
    let t = display.trim().replace('\'', "");
    let (base, plus) = match t.split_once('+') {
        Some((a, b)) => (a.trim(), Some(b.trim())),
        None => (t.trim(), None),
    };
    let minute: u32 = base.parse().ok()?;
    let added: u32 = match plus {
        Some(p) => p.parse().ok()?,
        None => 0,
    };
    (minute <= 200 && added <= 60).then_some((minute, added))
}

/// Period, seconds left in it and seconds into stoppage time for a soccer board.
/// `status.clock` is seconds played, capped at the end of the half; the display carries the
/// stoppage minute ("45'+2'"). A missing period is read off the time played.
fn soccer_clock(status: &Status) -> (u8, u32, u32) {
    let sport = Sport::Soccer;
    let shown = status.display_clock.as_deref().and_then(soccer_minute);
    let played = status
        .clock
        .filter(|c| c.is_finite() && *c >= 0.0 && *c < 1.0e6)
        .map(|c| c as u32)
        .or_else(|| shown.map(|(m, _)| m * 60))
        .unwrap_or(0);
    let mut period = status.period.unwrap_or(0);
    if period == 0 && played > 0 {
        period = (1..=4)
            .find(|p| played <= sport.period_start_secs(*p) + sport.period_len_secs(*p))
            .unwrap_or(4);
    }
    if soccer_shootout(&status.kind) {
        period = period.max(sport.periods() + 3);
    }
    if period == 0 || period > sport.periods() + 2 {
        return (period, 0, 0);
    }
    let end = sport.period_start_secs(period) + sport.period_len_secs(period);
    let left = end
        .saturating_sub(played)
        .min(sport.period_len_secs(period));
    let added = shown
        .map(|(_, a)| a * 60)
        .unwrap_or(0)
        .max(played.saturating_sub(end));
    (period, left, if left == 0 { added } else { 0 })
}

/// Stat rows a board's `statistics[]` turns into, per sport: feed name, an optional second
/// feed name shown as "made/attempted", and generic words.
type StatRow = (&'static str, Option<&'static str>, &'static str);

const BASKETBALL_STATS: &[StatRow] = &[
    ("fieldGoalPct", None, "Field goal %"),
    (
        "threePointFieldGoalsMade",
        Some("threePointFieldGoalsAttempted"),
        "3-pointers",
    ),
    ("rebounds", None, "Rebounds"),
    ("assists", None, "Assists"),
    ("freeThrowPct", None, "Free throw %"),
];

const SOCCER_STATS: &[StatRow] = &[
    ("possessionPct", None, "Possession %"),
    ("totalShots", None, "Shots"),
    ("shotsOnTarget", None, "Shots on target"),
    ("wonCorners", None, "Corners"),
    ("foulsCommitted", None, "Fouls"),
];

fn stat_value(c: &Competitor, name: &str) -> Option<String> {
    c.statistics
        .iter()
        .find(|s| s.name == name)
        .map(|s| s.display_value.trim().to_string())
        .filter(|v| !v.is_empty() && v.len() <= 12)
}

/// The sport's stat rows that both teams have. Empty for sports without a list.
fn team_stats(sport: Sport, home: &Competitor, away: &Competitor) -> Vec<TeamStat> {
    let rows = match sport {
        // The same names are on the college board and the pro board (checked 2026-12-06).
        Sport::CollegeBasketball | Sport::Basketball => BASKETBALL_STATS,
        Sport::Soccer => SOCCER_STATS,
        _ => return Vec::new(),
    };
    rows.iter()
        .filter_map(|(name, of, label)| {
            let read = |c: &Competitor| -> Option<String> {
                let v = stat_value(c, name)?;
                match of {
                    Some(o) => Some(format!("{v}/{}", stat_value(c, o)?)),
                    None => Some(v),
                }
            };
            Some(TeamStat {
                label: (*label).to_string(),
                away: read(away)?,
                home: read(home)?,
            })
        })
        .collect()
}

/// Whether a stat row uses the feed's `name`. The name comes back as the row has it.
fn shown_stat(name: &str) -> Option<&'static str> {
    BASKETBALL_STATS
        .iter()
        .chain(SOCCER_STATS)
        .flat_map(|(first, second, _)| std::iter::once(*first).chain(*second))
        .find(|shown| *shown == name)
}

/// Soccer cards from the competition's details, `[away, home]` each.
fn soccer_cards(comp: &Competition, home_id: &str, away_id: &str) -> ([u8; 2], [u8; 2]) {
    let mut yellow = [0u8; 2];
    let mut red = [0u8; 2];
    for d in &comp.details {
        let Some(team) = d.team.as_ref() else {
            continue;
        };
        let i = if team.id == away_id {
            0
        } else if team.id == home_id {
            1
        } else {
            continue;
        };
        if d.red_card {
            red[i] = red[i].saturating_add(1);
        } else if d.yellow_card {
            yellow[i] = yellow[i].saturating_add(1);
        }
    }
    (yellow, red)
}

/// Baseball has no halftime or period break. "Mid 5th" / "End 5th" stay in progress (the half
/// is read separately); a weather stop is a delay; postponed and suspended games are off today.
fn baseball_status(kind: &StatusType, blob: &str) -> GameStatus {
    if blob.contains("postpone") || blob.contains("suspend") || blob.contains("cancel") {
        return GameStatus::Postponed;
    }
    if kind.state == "post" || blob.contains("final") {
        return GameStatus::Final;
    }
    if blob.contains("delay") {
        return GameStatus::Delayed;
    }
    if kind.state == "in" {
        GameStatus::InProgress
    } else {
        GameStatus::Scheduled
    }
}

/// The inning half from the status text ("Top 5th", "Bot 5th", "Mid 5th", "End 5th").
fn inning_half(kind: &StatusType) -> InningHalf {
    for text in [&kind.short_detail, &kind.detail] {
        let t = text.trim().to_ascii_lowercase();
        if t.starts_with("top") {
            return InningHalf::Top;
        }
        if t.starts_with("bot") {
            return InningHalf::Bottom;
        }
        if t.starts_with("mid") {
            return InningHalf::Middle;
        }
        if t.starts_with("end") {
            return InningHalf::End;
        }
    }
    InningHalf::Top
}

/// Parse a list and drop elements that don't match. One bad game or play is skipped.
/// `null` is an empty list: a board with `"events": null` is no games, not an unreadable body.
///
/// Each element is read from its own piece of the body, so the fields nobody asks for are never
/// built (ez-039). Only for bodies that are read from a string.
fn skip_bad<'de, D, T>(d: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let raw = Option::<Vec<&'de RawValue>>::deserialize(d)?;
    Ok(raw
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| {
            serde_json::from_str(v.get()).ok().or_else(|| {
                // A field that is there twice is an error above. In a JSON value the last one
                // counts, so a rejected element is tried again as the value it comes to.
                let value: serde_json::Value = serde_json::from_str(v.get()).ok()?;
                serde_json::from_str(&value.to_string()).ok()
            })
        })
        .collect())
}

/// A price the feed may send as a number or a numeric string. Anything else is unknown.
fn lenient_f64_opt<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::Number(n)) => n.as_f64().filter(|f| f.is_finite()),
        Some(serde_json::Value::String(s)) => s.trim().parse().ok().filter(|f: &f64| f.is_finite()),
        _ => None,
    })
}

/// A score the feed may send as a string or a number.
fn lenient_string<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::String(s)) => Some(s),
        Some(serde_json::Value::Number(n)) => Some(n.to_string()),
        _ => None,
    })
}

/// A small count the feed may send as a number or a numeric string. Out of range is unknown.
fn lenient_u8<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u8>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    Ok(season_kind(&v))
}

fn season_kind(v: &serde_json::Value) -> Option<u8> {
    match v {
        serde_json::Value::Number(n) => n
            .as_u64()
            .or_else(|| {
                n.as_f64()
                    .filter(|f| f.fract() == 0.0 && (0.0..256.0).contains(f))
                    .map(|f| f as u64)
            })
            .and_then(|x| u8::try_from(x).ok()),
        serde_json::Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// A season object that does not parse is unknown. It must not drop the game.
fn lenient_season<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<EventSeason>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    let Some(v) = v else {
        return Ok(None);
    };
    let Some(obj) = v.as_object() else {
        return Ok(None);
    };
    Ok(Some(EventSeason {
        kind: obj.get("type").and_then(season_kind),
    }))
}

/// A count that the feed may send as a number or as a numeric string.
fn lenient_u16<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::Number(n)) => n.as_u64().and_then(|x| u16::try_from(x).ok()),
        Some(serde_json::Value::String(s)) => s.trim().parse().ok(),
        _ => None,
    })
}

/// An id that the feed may send as a number or as a numeric string.
fn lenient_u32<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u32>, D::Error> {
    Ok(lenient_string(d)?.and_then(|s| s.trim().parse().ok()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competitor {
    home_away: String,
    #[serde(default, deserialize_with = "lenient_string")]
    score: Option<String>,
    team: EspnTeam,
    #[serde(default)]
    curated_rank: Option<Rank>,
    /// Baseball line: hits and errors.
    #[serde(default, deserialize_with = "lenient_u16")]
    hits: Option<u16>,
    #[serde(default, deserialize_with = "lenient_u16")]
    errors: Option<u16>,
    /// Team stats (college basketball, soccer): the ones that are shown. A bad entry is skipped.
    #[serde(default, deserialize_with = "stats::shown")]
    statistics: Vec<EspnStat>,
    /// Season record: overall, at home, away.
    #[serde(default)]
    records: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq)]
struct EspnStat {
    name: &'static str,
    display_value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EspnTeam {
    id: String,
    #[serde(default)]
    abbreviation: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    short_display_name: String,
    /// Nickname ("Ridge") when `display_name` is the full name.
    #[serde(default)]
    name: String,
    /// Place name ("Ember"). News matching reads it as a longer name.
    #[serde(default)]
    location: String,
    #[serde(default)]
    color: Option<String>,
    /// Second colour. The thumbnail uses it as the edge stripe and to separate a clash.
    #[serde(default)]
    alternate_color: Option<String>,
    #[serde(default)]
    logo: Option<String>,
    /// Dark-background logo. The scoreboard sends this string; `logos[]` is often absent there
    /// and is where a summary's `rel: dark` variant lives instead.
    #[serde(default)]
    logo_dark: Option<String>,
    /// Logo variants (`rel` tags such as `"full"`, `"default"`, `"dark"`).
    #[serde(default)]
    logos: Vec<EspnLogo>,
    /// Absent on a scoreboard competitor. A team list uses it to drop retired clubs.
    #[serde(default)]
    is_active: Option<bool>,
    /// Absent on a scoreboard competitor. A team list uses it to drop all-star sides.
    #[serde(default)]
    is_all_star: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct EspnLogo {
    #[serde(default)]
    href: String,
    #[serde(default)]
    rel: Vec<String>,
}

impl EspnTeam {
    /// The team logo, preferring the variant drawn for dark backgrounds (the app is dark):
    /// `logoDark`, then a `logos[]` entry tagged dark, then the plain `logo`, then the first
    /// listed variant. Only https URLs survive.
    fn best_logo(&self) -> Option<String> {
        let https = crate::data::parse::https_logo;
        https(self.logo_dark.as_deref())
            .or_else(|| {
                self.logos
                    .iter()
                    .find(|l| l.rel.iter().any(|r| r.eq_ignore_ascii_case("dark")))
                    .and_then(|l| https(Some(&l.href)))
            })
            .or_else(|| https(self.logo.as_deref()))
            .or_else(|| self.logos.iter().find_map(|l| https(Some(&l.href))))
    }
}

#[derive(Debug, Deserialize)]
struct Rank {
    #[serde(default)]
    current: Option<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EspnSituation {
    #[serde(default)]
    down: Option<i8>,
    #[serde(default)]
    distance: Option<i16>,
    #[serde(default)]
    possession: Option<String>,
    #[serde(default)]
    is_red_zone: Option<bool>,
    #[serde(default)]
    down_distance_text: Option<String>,
    #[serde(default)]
    possession_text: Option<String>,
    #[serde(default)]
    last_play: Option<LastPlay>,
    // Baseball.
    #[serde(default)]
    balls: Option<i8>,
    #[serde(default)]
    strikes: Option<i8>,
    #[serde(default)]
    outs: Option<i8>,
    #[serde(default)]
    on_first: Option<bool>,
    #[serde(default)]
    on_second: Option<bool>,
    #[serde(default)]
    on_third: Option<bool>,
    #[serde(default)]
    pitcher: Option<AthleteSlot>,
}

#[derive(Debug, Deserialize)]
struct AthleteSlot {
    #[serde(default)]
    athlete: Option<AthleteRef>,
}

#[derive(Debug, Deserialize)]
struct AthleteRef {
    #[serde(default)]
    id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LastPlay {
    #[serde(rename = "type", default)]
    kind: Option<LastPlayKind>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    probability: Option<Probability>,
}

#[derive(Debug, Deserialize)]
struct LastPlayKind {
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Probability {
    #[serde(default)]
    home_win_percentage: Option<f32>,
}

#[derive(Debug, Deserialize)]
struct EspnBroadcast {
    #[serde(default)]
    names: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Summary {
    #[serde(default)]
    header: Option<Header>,
    #[serde(default)]
    drives: Option<Drives>,
    #[serde(default, deserialize_with = "skip_bad")]
    winprobability: Vec<SummaryWp>,
    /// Present so a summary without these keys still loads. The detail parser reads them.
    #[serde(default)]
    boxscore: Option<serde::de::IgnoredAny>,
    #[serde(default)]
    leaders: Vec<serde::de::IgnoredAny>,
    #[serde(default, rename = "scoringPlays")]
    scoring_plays: Vec<serde::de::IgnoredAny>,
    #[serde(default)]
    plays: Vec<serde::de::IgnoredAny>,
    #[serde(default, rename = "gameInfo")]
    game_info: Option<serde::de::IgnoredAny>,
}

#[derive(Debug, Deserialize)]
struct Header {
    #[serde(default)]
    competitions: Vec<HeaderComp>,
}

#[derive(Debug, Deserialize)]
struct HeaderComp {
    #[serde(default)]
    competitors: Vec<HeaderCompetitor>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeaderCompetitor {
    id: String,
    home_away: String,
}

#[derive(Debug, Deserialize)]
struct Drives {
    #[serde(default)]
    previous: Vec<Drive>,
    #[serde(default)]
    current: Option<Drive>,
}

#[derive(Debug, Deserialize)]
struct Drive {
    #[serde(default)]
    plays: Vec<SummaryPlay>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SummaryPlay {
    id: String,
    #[serde(default)]
    sequence_number: Option<String>,
    #[serde(rename = "type", default)]
    kind: Option<TypeText>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    away_score: u16,
    #[serde(default)]
    home_score: u16,
    #[serde(default)]
    period: Option<PeriodNum>,
    #[serde(default)]
    clock: Option<DisplayValue>,
    #[serde(default)]
    start: Option<PlayStart>,
    #[serde(default)]
    wallclock: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TypeText {
    #[serde(default)]
    text: String,
}

#[derive(Debug, Deserialize)]
struct PeriodNum {
    #[serde(default)]
    number: u8,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DisplayValue {
    #[serde(default)]
    display_value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlayStart {
    #[serde(default)]
    down: Option<i8>,
    #[serde(default)]
    distance: Option<i16>,
    #[serde(default)]
    yards_to_endzone: Option<i16>,
    #[serde(default)]
    team: Option<TeamRef>,
}

#[derive(Debug, Deserialize)]
struct TeamRef {
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SummaryWp {
    play_id: String,
    home_win_percentage: f32,
}

fn to_u8(v: Option<i16>) -> Option<u8> {
    v.filter(|d| (1..=99).contains(d)).map(|d| d as u8)
}

#[derive(Debug, Deserialize)]
struct TeamListBody {
    #[serde(default)]
    sports: Vec<TeamListSport>,
}

#[derive(Debug, Deserialize)]
struct TeamListSport {
    #[serde(default)]
    leagues: Vec<TeamListLeague>,
}

#[derive(Debug, Deserialize)]
struct TeamListLeague {
    #[serde(default, deserialize_with = "skip_bad")]
    teams: Vec<TeamListSlot>,
}

#[derive(Debug, Deserialize)]
struct TeamListSlot {
    team: EspnTeam,
}

/// Teams from a league list. Inactive clubs and all-star sides are left out.
fn parse_team_list(sport: Sport, body: &str) -> Result<Vec<CatalogTeam>, DataError> {
    let page: TeamListBody = serde_json::from_str(body).map_err(DataError::json("ESPN teams"))?;
    let mut teams = Vec::new();
    let mut seen = BTreeSet::new();
    for sport_row in page.sports {
        for league in sport_row.leagues {
            for slot in league.teams {
                let team = slot.team;
                if team.is_active == Some(false) || team.is_all_star == Some(true) {
                    continue;
                }
                let id = team.id.trim();
                let name = team.display_name.trim();
                if id.is_empty() || name.is_empty() || !seen.insert(id.to_string()) {
                    continue;
                }
                let abbr = {
                    let short = team.abbreviation.trim();
                    if short.is_empty() {
                        derive_abbr(name)
                    } else {
                        short.to_string()
                    }
                };
                teams.push(CatalogTeam {
                    id: id.to_string(),
                    name: name.to_string(),
                    abbr,
                    sport,
                    color: team_color(team.color.as_deref(), id),
                    logo: team.best_logo(),
                    location: team.location.trim().to_string(),
                    mascot: team.name.trim().to_string(),
                });
            }
        }
    }
    teams.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    Ok(teams)
}

/// ESPN sends a 6-digit hex, sometimes with a leading `#`.
fn feed_hex(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim().trim_start_matches('#');
    if text.len() == 6 && text.chars().all(|ch| ch.is_ascii_hexdigit()) {
        Some(format!("#{}", text.to_ascii_lowercase()))
    } else {
        None
    }
}

/// The nickname and the other names of a feed team, from its display name ("Ember Ridge
/// Rams"), short display name ("Ember Ridge"), team name ("Rams") and abbreviation. The
/// nickname is the short name when it has four letters or more, else the team name; the short
/// name is kept as another name when it is none of the others.
pub(crate) fn feed_names(
    display: &str,
    short: &str,
    name: &str,
    abbr: &str,
) -> (String, Vec<String>) {
    let full = display.trim();
    let short = short.trim();
    let name = name.trim();
    let nick = {
        let pick = if short.len() >= 4 { short } else { name };
        if pick.len() >= 4 && !pick.eq_ignore_ascii_case(full) {
            pick.to_string()
        } else {
            String::new()
        }
    };
    let mut aliases = Vec::new();
    if short.len() >= 2
        && !short.eq_ignore_ascii_case(full)
        && !short.eq_ignore_ascii_case(abbr)
        && !short.eq_ignore_ascii_case(&nick)
    {
        aliases.push(short.to_string());
    }
    (nick, aliases)
}

fn team_of(c: &Competitor) -> Team {
    team_from(&c.team, c.curated_rank.as_ref().and_then(|r| r.current))
}

fn team_from(t: &EspnTeam, rank: Option<u8>) -> Team {
    let parsed = feed_hex(t.color.as_deref());
    let color = parsed.clone().unwrap_or_else(|| placeholder_color(&t.id));
    // A ranking has the two parts of the name only.
    let full = match t.display_name.trim() {
        "" => format!("{} {}", t.location.trim(), t.name.trim()),
        name => name.to_string(),
    };
    let (nick, aliases) = feed_names(&full, &t.short_display_name, &t.name, &t.abbreviation);
    Team {
        id: t.id.clone(),
        abbr: t.abbreviation.clone(),
        name: full.trim().to_string(),
        color,
        rank: rank.filter(|r| (1..=25).contains(r)),
        short_name: nick,
        aliases,
        logo: t.best_logo(),
        // The site feed's conference is a numeric group id, not a name.
        conference: None,
        alternate_color: feed_hex(t.alternate_color.as_deref()),
        color_missing: parsed.is_none(),
        location: t.location.trim().to_string(),
        mascot: t.name.trim().to_string(),
    }
}

/// Count, outs, runners, pitcher and line from a baseball competition.
fn baseball_state(
    comp: &Competition,
    home: &Competitor,
    away: &Competitor,
    half: InningHalf,
) -> BaseballState {
    let s = comp.situation.as_ref();
    let small = |v: Option<i8>, max: i8| v.filter(|x| (0..=max).contains(x)).unwrap_or(0) as u8;
    let in_play = half.in_play();
    BaseballState {
        half,
        outs: s.map_or(0, |s| small(s.outs, 3)),
        balls: if in_play {
            s.map_or(0, |s| small(s.balls, 3))
        } else {
            0
        },
        strikes: if in_play {
            s.map_or(0, |s| small(s.strikes, 2))
        } else {
            0
        },
        on_first: in_play && s.and_then(|s| s.on_first).unwrap_or(false),
        on_second: in_play && s.and_then(|s| s.on_second).unwrap_or(false),
        on_third: in_play && s.and_then(|s| s.on_third).unwrap_or(false),
        pitcher: s
            .and_then(|s| s.pitcher.as_ref())
            .and_then(|p| p.athlete.as_ref())
            .and_then(|a| a.id.clone())
            .filter(|id| !id.trim().is_empty()),
        away_hits: away.hits.unwrap_or(0),
        home_hits: home.hits.unwrap_or(0),
        away_errors: away.errors.unwrap_or(0),
        home_errors: home.errors.unwrap_or(0),
        doubleheader_game: None,
    }
}

/// Two baseball games between the same teams on one board are a doubleheader. A "Game 2" note
/// wins; otherwise the earlier start (then feed order) is game 1.
fn number_doubleheaders(games: &mut [Game], rows: &[(usize, Option<String>, Option<String>)]) {
    let pair = |g: &Game| {
        let (a, b) = (g.home.id.clone(), g.away.id.clone());
        if a <= b {
            (a, b)
        } else {
            (b, a)
        }
    };
    let mut done: Vec<usize> = Vec::new();
    for (i, _, _) in rows {
        if done.contains(i) {
            continue;
        }
        let key = pair(&games[*i]);
        let mut same: Vec<&(usize, Option<String>, Option<String>)> = rows
            .iter()
            .filter(|(j, _, _)| pair(&games[*j]) == key)
            .collect();
        done.extend(same.iter().map(|(j, _, _)| *j));
        if same.len() < 2 {
            continue;
        }
        let noted = |note: &Option<String>| {
            let n = note.as_deref()?.to_ascii_lowercase();
            if n.contains("game 2") {
                Some(2u8)
            } else if n.contains("game 1") {
                Some(1u8)
            } else {
                None
            }
        };
        same.sort_by_key(|r| (r.1.clone(), r.0));
        let mut taken: Vec<u8> = same.iter().filter_map(|r| noted(&r.2)).collect();
        for (j, _, note) in same {
            let number = noted(note).unwrap_or_else(|| {
                let n = (1u8..).find(|n| !taken.contains(n)).unwrap_or(1);
                taken.push(n);
                n
            });
            if let Some(b) = games[*j].baseball.as_mut() {
                b.doubleheader_game = Some(number);
            }
        }
    }
}

fn logistic(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Home win probability from the home point spread (negative = home favoured).
/// Football matches [`crate::sim::pregame_wp`]. Basketball needs a larger number to be a
/// real underdog. A 1.5 puck or run line is not one.
fn spread_to_home_wp(sport: Sport, home_spread: f32) -> f32 {
    let (k, scale) = match sport {
        Sport::Basketball | Sport::CollegeBasketball => (1.0, 10.0),
        // A fight has no spread.
        Sport::Hockey | Sport::Baseball | Sport::Soccer | Sport::Mma => (1.0, 8.0),
        Sport::CollegeFootball | Sport::ProFootball => (1.6, 15.0),
    };
    logistic(k * (-home_spread) / scale).clamp(0.02, 0.98)
}

/// American odds to an implied probability. `|n| < 100` is a point spread, not a price.
fn american_implied(odds: f64) -> Option<f32> {
    if !odds.is_finite() || odds.abs() < 100.0 || odds.abs() > 100_000.0 {
        return None;
    }
    let p = if odds < 0.0 {
        (-odds) / (-odds + 100.0)
    } else {
        100.0 / (odds + 100.0)
    };
    (p > 0.01 && p < 0.99).then_some(p as f32)
}

fn devig(home: f32, away: f32) -> f32 {
    let sum = home + away;
    if sum <= 0.0 {
        return 0.5;
    }
    (home / sum).clamp(0.02, 0.98)
}

fn same_team(abbr: &str, name: &str) -> bool {
    !abbr.is_empty() && abbr.eq_ignore_ascii_case(name.trim())
}

/// "DET -6.5" or "PIT -135": the team token and the number after it.
fn details_price(details: &str) -> Option<(String, f64)> {
    let (team, num) = details.trim().rsplit_once(char::is_whitespace)?;
    let team = team.trim();
    if team.is_empty() || team.len() > 12 {
        return None;
    }
    let n: f64 = num.trim().parse().ok()?;
    n.is_finite().then_some((team.to_string(), n))
}

fn point_spread_sport(sport: Sport) -> bool {
    matches!(
        sport,
        Sport::CollegeFootball | Sport::ProFootball | Sport::Basketball | Sport::CollegeBasketball
    )
}

/// Pregame from the first odds row that has a usable price. Missing, null and unreadable
/// rows leave the game with no favorite, so the Upset alert stays quiet.
fn pregame_from_odds(
    game_id: &str,
    sport: Sport,
    home_abbr: &str,
    away_abbr: &str,
    odds: &[serde_json::Value],
) -> Option<Pregame> {
    odds.iter()
        .filter_map(|row| EspnOdds::deserialize(row).ok())
        .find_map(|row| one_odds(game_id, sport, home_abbr, away_abbr, &row))
}

/// What the board has for the game page's matchup. `None` when it has none of it.
fn matchup_info(
    comp: &Competition,
    away: &Competitor,
    home: &Competitor,
    weather: Option<&serde_json::Value>,
) -> Option<Box<BoardMatchup>> {
    let neutral = comp
        .neutral_site
        .as_ref()
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let info = BoardMatchup {
        records: [
            matchup::record_of(away.records.as_ref(), Side::Away, neutral),
            matchup::record_of(home.records.as_ref(), Side::Home, neutral),
        ],
        line: matchup::line_of(&comp.odds),
        weather: matchup::weather_of(weather),
        outdoors: matchup::is_outdoors(comp.venue.as_ref()),
    };
    (info != BoardMatchup::default()).then(|| Box::new(info))
}

fn one_odds(
    game_id: &str,
    sport: Sport,
    home_abbr: &str,
    away_abbr: &str,
    row: &EspnOdds,
) -> Option<Pregame> {
    let side = |s: &Option<EspnSideOdds>| {
        s.as_ref()
            .and_then(|o| o.money_line)
            .and_then(american_implied)
    };
    let mut home_wp = match (side(&row.home_team_odds), side(&row.away_team_odds)) {
        (Some(h), Some(a)) => Some(devig(h, a)),
        (Some(h), None) => Some(h.clamp(0.02, 0.98)),
        (None, Some(a)) => Some((1.0 - a).clamp(0.02, 0.98)),
        (None, None) => None,
    };
    let mut home_spread = row
        .spread
        .filter(|s| s.is_finite() && s.abs() < 80.0)
        .map(|s| s as f32);
    if let Some((team, n)) = row.details.as_deref().and_then(details_price) {
        if n.abs() >= 100.0 && home_wp.is_none() {
            if let Some(p) = american_implied(n) {
                if same_team(home_abbr, &team) {
                    home_wp = Some(p.clamp(0.02, 0.98));
                } else if same_team(away_abbr, &team) {
                    home_wp = Some((1.0 - p).clamp(0.02, 0.98));
                }
            }
        } else if n.abs() < 100.0 && home_spread.is_none() {
            // A negative number means that team is favoured.
            if same_team(home_abbr, &team) {
                home_spread = Some(n as f32);
            } else if same_team(away_abbr, &team) {
                home_spread = Some(-(n as f32));
            }
        }
    }
    let caption_spread = home_spread.filter(|_| point_spread_sport(sport));
    let home_wp = if let Some(wp) = home_wp {
        wp
    } else if let Some(spread) = home_spread {
        spread_to_home_wp(sport, spread)
    } else {
        let home_fav = row.home_team_odds.as_ref().and_then(|s| s.favorite);
        let away_fav = row.away_team_odds.as_ref().and_then(|s| s.favorite);
        match (home_fav, away_fav) {
            (Some(true), _) => 0.62,
            (_, Some(true)) => 0.38,
            _ => return None,
        }
    };
    Some(Pregame {
        game_id: game_id.to_string(),
        home_wp,
        spread: caption_spread,
        season_type: None,
    })
}

/// Football is a week, not a calendar day. `dates=YYYYMMDD` on a weekday inside that week
/// returns no events. Other sports are a day and still pass `dates` when we have one.
/// College football and college basketball name their division group; without that the board
/// is a short featured list. A fight board is a range of days ([`mma::card_dates`]); with no date
/// it is the next card.
fn scoreboard_query(sport: Sport, date: Option<&str>) -> String {
    if sport == Sport::Mma {
        return date
            .and_then(mma::card_dates)
            .map_or_else(String::new, |days| format!("?dates={days}"));
    }
    if sport == Sport::CollegeFootball {
        return format!("?groups={COLLEGE_DIVISION_GROUP}&limit=300");
    }
    if sport.is_football() {
        return "?limit=300".to_string();
    }
    let mut q = String::from("?");
    if sport == Sport::CollegeBasketball {
        q.push_str(&format!("groups={COLLEGE_BASKETBALL_GROUP}&"));
    }
    if let Some(d) = date.filter(|d| !d.is_empty()) {
        q.push_str(&format!("dates={}&", encode_query(d)));
    }
    q.push_str("limit=300");
    q
}

/// A game's record on the host of the league lists: only what the bracket needs.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompetitionRecord {
    #[serde(default)]
    tournament_matchup: Option<TournamentMatchup>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TournamentMatchup {
    #[serde(default, deserialize_with = "lenient_string")]
    id: Option<String>,
    #[serde(default, deserialize_with = "lenient_u8")]
    round_number: Option<u8>,
    #[serde(default, deserialize_with = "lenient_u8")]
    bracket_location: Option<u8>,
    #[serde(default, deserialize_with = "lenient_string")]
    winner_advances_to: Option<String>,
}

impl EspnAdapter {
    /// A game's record, or a part of it, on the host of the league lists. A typed path that is not
    /// `sport/league` has none there.
    fn competition_request(&self, game_id: &str, sport: Sport, part: &str) -> Option<HttpRequest> {
        record_request(&self.path_for_sport(sport)?, game_id, part)
    }
}

fn record_request(path: &str, game_id: &str, part: &str) -> Option<HttpRequest> {
    let (group, league) = path.split_once('/').filter(|(_, l)| !l.contains('/'))?;
    let id = encode_query(game_id);
    Some(HttpRequest::get(
        CallKind::Plays,
        format!(
            "https://{CATALOG_HOST}/v2/sports/{group}/leagues/{league}/events/{id}/competitions/{id}{part}"
        ),
    ))
}

impl DataAdapter for EspnAdapter {
    fn kind(&self) -> AdapterKind {
        AdapterKind::Espn
    }

    fn is_configured(&self) -> bool {
        self.enabled
    }

    fn scoreboard_request(&self, q: &SlateQuery) -> HttpRequest {
        let root = self.sports_root();
        HttpRequest::get(
            CallKind::Scoreboard,
            format!(
                "{root}/{COLLEGE_PATH}/scoreboard{}",
                scoreboard_query(Sport::CollegeFootball, q.date.as_deref())
            ),
        )
    }

    fn scoreboard_requests(&self, q: &SlateQuery) -> Vec<(Board, HttpRequest)> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        for spec in BOARDS {
            if !self.wanted(spec) {
                continue;
            }
            let Some(path) = self.path_for(spec) else {
                continue;
            };
            if seen.insert(spec.board) {
                out.push((spec.board, self.board_request(spec.board.sport, &path, q)));
            }
        }
        // A typed path for a sport that is not already on the list still goes out.
        for (sport, path) in &self.sport_paths {
            if seen.insert(Board::of(*sport)) {
                out.push((Board::of(*sport), self.board_request(*sport, path, q)));
            }
        }
        out
    }

    fn parse_scoreboard(&self, body: &str) -> Result<Vec<Game>, DataError> {
        self.parse_scoreboard_for(body, Sport::CollegeFootball)
    }

    fn parse_scoreboard_for(&self, body: &str, sport: Sport) -> Result<Vec<Game>, DataError> {
        if sport == Sport::Mma {
            return mma::parse_cards(body);
        }
        let sb: Scoreboard =
            serde_json::from_str(body).map_err(DataError::json("ESPN scoreboard"))?;
        // Every board is one league. Its short name labels the league on Home; on a soccer
        // board it is also the teams' group on the Live page.
        let board_league = sb
            .leagues
            .first()
            .map(|l| l.label().to_string())
            .filter(|l| !l.is_empty() && l.len() <= 60);
        let league = board_league.clone().filter(|_| sport == Sport::Soccer);
        let mut games = Vec::new();
        // (game index, event start, note headline) for baseball doubleheaders.
        let mut dh: Vec<(usize, Option<String>, Option<String>)> = Vec::new();
        for ev in sb.events {
            let time_valid = ev.time_valid;
            let season_type = ev.season.as_ref().and_then(EventSeason::season_type);
            let Some(comp) = ev.competitions.into_iter().next() else {
                continue;
            };
            let start = ev.date.filter(|s| !s.is_empty()).or(comp.date.clone());
            let starts_at = if time_valid == Some(false) {
                None
            } else {
                start.as_deref().and_then(super::parse::parse_iso8601_ms)
            };
            let home_c = comp.competitors.iter().find(|c| c.home_away == "home");
            let away_c = comp.competitors.iter().find(|c| c.home_away == "away");
            let (Some(hc), Some(ac)) = (home_c, away_c) else {
                continue;
            };
            let mut home = team_of(hc);
            let mut away = team_of(ac);
            if let Some(l) = &league {
                home.conference = Some(l.clone());
                away.conference = Some(l.clone());
            }
            let mut added_secs = 0;
            let (period, clock_secs, status) = match &comp.status {
                Some(s) if sport == Sport::Soccer => {
                    let (period, left, added) = soccer_clock(s);
                    added_secs = added;
                    (period, left, status_of(&s.kind, sport, period))
                }
                Some(s) => {
                    let period = s.period.unwrap_or(0);
                    // Under a minute a basketball board shows "45.3"; the number is the clock.
                    let clock = s
                        .display_clock
                        .as_deref()
                        .and_then(parse_clock)
                        .or_else(|| {
                            s.clock
                                .filter(|c| c.is_finite() && (0.0..86_400.0).contains(c))
                                .map(|c| c as u32)
                        })
                        .unwrap_or(0);
                    let status = status_of(&s.kind, sport, period);
                    (period, clock, status)
                }
                None => (0, 0, GameStatus::Scheduled),
            };
            let soccer = (sport == Sport::Soccer).then(|| {
                let (yellow, red) = soccer_cards(&comp, &home.id, &away.id);
                SoccerState {
                    added_secs: if status == GameStatus::InProgress {
                        added_secs
                    } else {
                        0
                    },
                    yellow,
                    red,
                }
            });
            // Scheduled and postponed rows carry season totals or zeros, not a box score.
            let mut stats = if matches!(status, GameStatus::Scheduled | GameStatus::Postponed) {
                Vec::new()
            } else {
                team_stats(sport, hc, ac)
            };
            // The cards are in the details list, not the stats. Shown beside them.
            if let (Some(s), false) = (&soccer, stats.is_empty()) {
                stats.push(TeamStat {
                    label: "Yellow cards".into(),
                    away: s.yellow[0].to_string(),
                    home: s.yellow[1].to_string(),
                });
            }
            let mut situation = Situation::default();
            let mut win_prob = None;
            let mut last_play_text = None;
            let baseball = sport.is_baseball().then(|| {
                let half = comp
                    .status
                    .as_ref()
                    .map_or(InningHalf::Top, |s| inning_half(&s.kind));
                baseball_state(&comp, hc, ac, half)
            });
            if let Some(b) = &baseball {
                if status == GameStatus::InProgress {
                    situation.possession = b.half.batting();
                }
                if let Some(lp) = comp.situation.as_ref().and_then(|s| s.last_play.as_ref()) {
                    last_play_text = lp.text.clone();
                    win_prob = lp
                        .probability
                        .as_ref()
                        .and_then(|p| p.home_win_percentage)
                        .map(WinProb::new);
                }
                dh.push((
                    games.len(),
                    start,
                    comp.notes.iter().find_map(|n| n.headline.clone()),
                ));
            } else if let Some(s) = &comp.situation {
                situation.possession = s.possession.as_deref().and_then(|p| {
                    if p == home.id {
                        Some(Side::Home)
                    } else if p == away.id {
                        Some(Side::Away)
                    } else {
                        None
                    }
                });
                situation.down = s.down.filter(|d| (1..=4).contains(d)).map(|d| d as u8);
                situation.distance = to_u8(s.distance);
                situation.is_red_zone = s.is_red_zone.unwrap_or(false);
                let off_abbr = situation.possession.map(|side| match side {
                    Side::Home => home.abbr.as_str(),
                    Side::Away => away.abbr.as_str(),
                });
                if let Some(dd) = s
                    .down_distance_text
                    .as_deref()
                    .and_then(|t| super::parse::parse_down_distance(t, off_abbr))
                {
                    situation.goal_to_go = dd.goal_to_go;
                    situation.yards_to_goal = dd.yards_to_goal;
                } else if let Some(pt) = s.possession_text.as_deref() {
                    situation.yards_to_goal = super::parse::spot_to_yards_to_goal(pt, off_abbr);
                }
                if let Some(lp) = &s.last_play {
                    last_play_text = lp.text.clone();
                    situation.play_stopped = lp
                        .kind
                        .as_ref()
                        .and_then(|k| k.text.as_deref())
                        .and_then(|kind| super::parse::play_stopped(sport, kind));
                    win_prob = lp
                        .probability
                        .as_ref()
                        .and_then(|p| p.home_win_percentage)
                        .map(WinProb::new);
                }
            }
            let pregame = pregame_from_odds(&ev.id, sport, &home.abbr, &away.abbr, &comp.odds);
            let matchup_info = matchup_info(&comp, ac, hc, ev.weather.as_ref());
            let note = comp.notes.iter().find_map(Note::text);
            games.push(Game {
                id: ev.id,
                sport,
                home_score: hc
                    .score
                    .as_deref()
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0),
                away_score: ac
                    .score
                    .as_deref()
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0),
                home,
                away,
                status,
                period,
                clock_secs,
                situation,
                win_prob,
                pregame,
                broadcasts: comp
                    .broadcasts
                    .iter()
                    .flat_map(|b| b.names.iter().cloned())
                    .map(|name| Broadcast { name })
                    .collect(),
                last_play_text,
                starts_at,
                baseball,
                season_type,
                note,
                tournament_id: comp.tournament_id,
                soccer,
                team_stats: stats,
                league: board_league.clone(),
                matchup_info,
                fight_card: None,
            });
        }
        number_doubleheaders(&mut games, &dh);
        Ok(games)
    }

    fn plays_request(&self, game_id: &str) -> Option<HttpRequest> {
        self.plays_request_for(game_id, Sport::CollegeFootball)
    }

    fn plays_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        if !sport.is_football() && sport != Sport::Hockey {
            return None;
        }
        let path = self.path_for_sport(sport)?;
        Some(HttpRequest::get(
            CallKind::Plays,
            format!(
                "{}/{path}/summary?event={}",
                self.sports_root(),
                encode_query(game_id)
            ),
        ))
    }

    fn detail_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        // The host has no summary for a card (404). All there is to show is on its board.
        if sport == Sport::Mma {
            return None;
        }
        let path = self.path_for_sport(sport)?;
        Some(HttpRequest::get(
            CallKind::Detail,
            format!(
                "{}/{path}/summary?event={}",
                self.sports_root(),
                encode_query(game_id)
            ),
        ))
    }

    fn parse_plays(&self, game_id: &str, body: &str) -> Result<PlaysUpdate, DataError> {
        // Without a sport it is football's.
        self.parse_plays_for(game_id, Sport::CollegeFootball, body)
    }

    /// The sport comes from the game the caller polled, never from the body: a football box
    /// score can carry basketball-looking keys (Dec 10 audit E2).
    fn parse_plays_for(
        &self,
        game_id: &str,
        sport: Sport,
        body: &str,
    ) -> Result<PlaysUpdate, DataError> {
        let s: Summary = serde_json::from_str(body).map_err(DataError::json("ESPN summary"))?;
        let comps = s
            .header
            .as_ref()
            .and_then(|h| h.competitions.first())
            .map(|c| c.competitors.as_slice())
            .unwrap_or(&[]);
        let side_of_id = |id: &str| {
            comps.iter().find(|c| c.id == id).map(|c| {
                if c.home_away == "home" {
                    Side::Home
                } else {
                    Side::Away
                }
            })
        };
        let drives = s.drives.map(|d| {
            let mut v = d.previous;
            v.extend(d.current);
            v
        });
        let mut plays = Vec::new();
        let mut n = 0u32;
        for d in drives.unwrap_or_default() {
            for p in d.plays {
                n += 1;
                let seq = p
                    .sequence_number
                    .as_deref()
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(n);
                let label = p.kind.as_ref().map(|t| t.text.clone()).unwrap_or_default();
                let start = p.start.as_ref();
                plays.push(Play {
                    id: p.id,
                    game_id: game_id.to_string(),
                    seq,
                    period: p.period.map(|x| x.number).unwrap_or(0),
                    clock_secs: p
                        .clock
                        .as_ref()
                        .and_then(|c| parse_clock(&c.display_value))
                        .unwrap_or(0),
                    play_type: classify_play_type(&label),
                    offense: start
                        .and_then(|st| st.team.as_ref())
                        .and_then(|t| side_of_id(&t.id)),
                    down: start
                        .and_then(|st| st.down)
                        .filter(|d| (1..=4).contains(d))
                        .map(|d| d as u8),
                    distance: to_u8(start.and_then(|st| st.distance)),
                    yards_to_goal: to_u8(start.and_then(|st| st.yards_to_endzone)),
                    home_score: p.home_score,
                    away_score: p.away_score,
                    text: p.text.unwrap_or(label),
                    wallclock: p.wallclock.as_deref().and_then(parse_iso8601_ms),
                    change_of_possession: false,
                });
            }
        }
        finalize_plays(&mut plays);
        let order: std::collections::HashMap<&str, u32> =
            plays.iter().map(|p| (p.id.as_str(), p.seq)).collect();
        let mut win_probs: Vec<WinProbPoint> = s
            .winprobability
            .iter()
            .enumerate()
            .map(|(i, w)| WinProbPoint {
                game_id: game_id.to_string(),
                play_id: w.play_id.clone(),
                play_number: order
                    .get(w.play_id.as_str())
                    .copied()
                    .unwrap_or(i as u32 + 1),
                home: WinProb::new(w.home_win_percentage).home,
            })
            .collect();
        win_probs.sort_by_key(|w| w.play_number);
        let _stats_present = s.boxscore.is_some()
            || s.game_info.is_some()
            || !s.leaders.is_empty()
            || !s.scoring_plays.is_empty()
            || !s.plays.is_empty();
        let detail = _stats_present
            .then(|| crate::detail::parse_game_detail(game_id, sport, 0, body))
            .flatten();
        Ok(PlaysUpdate {
            plays,
            win_probs,
            situation: None,
            skaters: (sport == Sport::Hockey)
                .then(|| hockey::skaters(body))
                .flatten(),
            detail,
        })
    }

    fn power_play_request(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        if sport != Sport::Hockey {
            return None;
        }
        self.competition_request(game_id, sport, "/situation")
    }

    fn parse_power_play(&self, body: &str) -> Option<bool> {
        hockey::power_play(body)
    }

    /// The game's own record, which has its place in the bracket. The board does not.
    /// ADR-020, see docs/adrs/020-playoff-bracket.md.
    fn bracket_request(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        self.competition_request(game_id, sport, "")
    }

    fn parse_bracket_spot(&self, body: &str) -> Option<BracketSpot> {
        let m = serde_json::from_str::<CompetitionRecord>(body)
            .ok()?
            .tournament_matchup?;
        Some(BracketSpot {
            id: m.id?,
            round: m.round_number?,
            location: m.bracket_location?,
            next: m.winner_advances_to,
        })
    }

    fn playoff_request(&self, sport: Sport, read: &PlayoffRead) -> Option<HttpRequest> {
        if let PlayoffRead::Place(game) = read {
            return record_request(playoffs::league_path(sport)?, game, "");
        }
        let url = playoffs::address(&self.sports_root(), sport, read)?;
        Some(HttpRequest::get(CallKind::Scoreboard, url))
    }

    fn parse_playoffs(
        &self,
        sport: Sport,
        read: &PlayoffRead,
        body: &str,
    ) -> Result<PlayoffAnswer, DataError> {
        Ok(match read {
            PlayoffRead::Seeds(_) => PlayoffAnswer::Seeds(playoffs::seeds(sport, body)?),
            PlayoffRead::Place(_) => {
                let spot = self.parse_bracket_spot(body);
                PlayoffAnswer::Place(
                    spot.ok_or_else(|| DataError::Shape("no place in a bracket".into()))?,
                )
            }
            PlayoffRead::Week { .. } | PlayoffRead::Day(..) | PlayoffRead::Month(..) => {
                PlayoffAnswer::Games(self.parse_scoreboard_for(body, sport)?)
            }
        })
    }

    fn win_prob_request(&self, _game_id: &str) -> Option<HttpRequest> {
        None // included in the summary
    }

    fn parse_win_prob(&self, game_id: &str, body: &str) -> Result<Vec<WinProbPoint>, DataError> {
        Ok(self.parse_plays(game_id, body)?.win_probs)
    }

    fn pregame_request(&self, _q: &SlateQuery) -> Option<HttpRequest> {
        None
    }

    fn parse_pregame(&self, _body: &str) -> Result<Vec<Pregame>, DataError> {
        Ok(vec![])
    }

    fn take_discovery(&mut self, now: crate::model::Millis) -> Vec<HttpRequest> {
        self.take_discovery_jobs(now)
    }

    fn learn_discovery(&mut self, url: &str, body: &str) -> bool {
        let found = if url.contains("scoreboard/header") {
            self.learn_header(body)
        } else if url.contains("/leagues?") {
            self.learn_index(body);
            false
        } else {
            self.learn_league(url, body)
        };
        self.bump_discovery();
        found
    }

    fn discovery_failed(&mut self, _now: crate::model::Millis) {
        self.bump_discovery();
    }

    fn take_roster(&mut self, now: crate::model::Millis) -> Vec<(Sport, HttpRequest)> {
        if !self.enabled {
            return Vec::new();
        }
        let mut jobs = Vec::new();
        for sport in self.roster_sports() {
            let due = match self
                .roster_state
                .get(&sport)
                .copied()
                .unwrap_or(ListFetch::Idle)
            {
                ListFetch::Idle => true,
                ListFetch::Wait(at) => now >= at,
                ListFetch::InFlight | ListFetch::Ready => false,
            };
            if !due {
                continue;
            }
            let Some(path) = self.path_for_sport(sport) else {
                continue;
            };
            self.roster_state.insert(sport, ListFetch::InFlight);
            jobs.push((sport, self.teams_request(sport, &path)));
        }
        jobs
    }

    fn learn_roster(&mut self, sport: Sport, body: &str) -> bool {
        let Ok(teams) = parse_team_list(sport, body) else {
            return false;
        };
        self.roster.insert(sport, teams);
        self.roster_state.insert(sport, ListFetch::Ready);
        true
    }

    fn roster_failed(&mut self, sport: Sport, now: crate::model::Millis) {
        if self.roster_state.get(&sport).copied() == Some(ListFetch::InFlight) {
            self.roster_state
                .insert(sport, ListFetch::Wait(now.saturating_add(600_000)));
        }
    }

    fn catalog(&self) -> Vec<CatalogTeam> {
        let mut teams = Vec::new();
        for list in self.roster.values() {
            teams.extend(list.iter().cloned());
        }
        teams.sort_by(|a, b| {
            a.sport
                .cmp(&b.sport)
                .then(a.name.cmp(&b.name))
                .then(a.id.cmp(&b.id))
        });
        teams
    }

    fn catalog_len(&self) -> usize {
        self.roster.values().map(Vec::len).sum()
    }

    fn parse_league_mark(&self, body: &str, sport: Sport) -> Option<crate::model::LeagueMark> {
        let board: LeaguesOnly = serde_json::from_str(body).ok()?;
        let league = board.leagues.first()?;
        let (logo, logo_dark) = league.marks();
        logo.as_ref()?;
        let clip = |s: &str| s.chars().take(60).collect::<String>();
        Some(crate::model::LeagueMark {
            sport,
            label: clip(league.label()),
            name: clip(league.name.trim()),
            logo,
            logo_dark,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::PlayType;

    const SCOREBOARD: &str = include_str!("../../fixtures/espn/scoreboard.json");
    const SUMMARY: &str = include_str!("../../fixtures/espn/summary.json");

    #[test]
    fn off_by_default_and_no_auth() {
        let a = EspnAdapter::new(false);
        assert!(!a.is_configured());
        let r = a.scoreboard_request(&SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261114".into()),
        });
        assert!(r.url.starts_with("https://site.web.api.espn.com/"));
        assert!(r.url.ends_with("/scoreboard?groups=80&limit=300"));
        assert!(!r.url.contains("dates="));
        assert!(r.headers.iter().all(|h| !h.is_sensitive()));
        assert!(a.win_prob_request("1").is_none());
        assert!(PERSONAL_USE_NOTICE.contains("Personal use only"));
    }

    #[test]
    fn a_null_events_list_is_an_empty_board() {
        let games = EspnAdapter::new(true)
            .parse_scoreboard(r#"{"events":null,"leagues":null}"#)
            .expect("null lists are no games");
        assert!(games.is_empty());
    }

    #[test]
    fn a_field_that_is_there_twice_counts_as_the_last_one() {
        let adapter = EspnAdapter::new(true);
        let read = |body: &str| adapter.parse_scoreboard(body).unwrap();
        let plain = read(SCOREBOARD);
        let twice = SCOREBOARD
            .replace(
                "\"competitions\":",
                "\"competitions\": [], \"competitions\":",
            )
            .replace("\"homeAway\":", "\"homeAway\": \"x\", \"homeAway\":");
        assert_ne!(twice, SCOREBOARD);
        assert!(!plain.is_empty());
        assert_eq!(read(&twice), plain);
    }

    #[test]
    fn a_bad_season_type_keeps_the_game() {
        let a = EspnAdapter::new(true);
        let body = |season: &str| {
            format!(
                r#"{{"events":[{{"id":"1","season":{season},"competitions":[{{"status":{{"type":{{"state":"in"}}}},"competitors":[
                    {{"homeAway":"home","score":"7","team":{{"id":"1","abbreviation":"IWS","displayName":"Ironwood State"}}}},
                    {{"homeAway":"away","score":"3","team":{{"id":"2","abbreviation":"CWT","displayName":"Coldwater Tech"}}}}
                ]}}]}}]}}"#
            )
        };
        let kind = |season: &str| {
            let games = a.parse_scoreboard(&body(season)).expect(season);
            assert_eq!(games.len(), 1, "{season}");
            games[0].season_type
        };
        use crate::model::SeasonType;
        assert_eq!(kind(r#"{"type":"3"}"#), Some(SeasonType::Postseason));
        assert_eq!(kind(r#"{"type":3.0}"#), Some(SeasonType::Postseason));
        assert_eq!(kind(r#"{"type":2}"#), Some(SeasonType::Regular));
        assert_eq!(kind(r#"{"type":1}"#), Some(SeasonType::Preseason));
        assert_eq!(kind(r#"{"type":999}"#), None);
        assert_eq!(kind(r#"{"type":null}"#), None);
    }

    #[test]
    fn alternate_color_is_kept_and_a_missing_color_is_flagged() {
        let a = EspnAdapter::new(true);
        let body = r#"{"events":[{"id":"1","competitions":[{"status":{"type":{"state":"in"}},"competitors":[
            {"homeAway":"home","score":"7","team":{"id":"10","abbreviation":"KC","displayName":"Kansas City","color":"002244","alternateColor":"A5ACAF"}},
            {"homeAway":"away","score":"3","team":{"id":"20","abbreviation":"DEN","displayName":"Denver","alternateColor":"FB4F14"}}
        ]}]}]}"#;
        let games = a.parse_scoreboard(body).expect("scoreboard");
        let home = &games[0].home;
        assert_eq!(home.color, "#002244");
        assert_eq!(home.alternate_color.as_deref(), Some("#a5acaf"));
        assert!(!home.color_missing);
        let away = &games[0].away;
        assert!(away.color_missing);
        assert_ne!(away.color, "#2a2d33");
        assert!(away.color.starts_with('#') && away.color.len() == 7);
        assert_eq!(away.alternate_color.as_deref(), Some("#fb4f14"));
        let saved = serde_json::to_string(home).unwrap();
        assert!(!saved.contains("colorMissing"));
        assert!(saved.contains("alternateColor"));
        let old: crate::model::Team = serde_json::from_str(
            r##"{"id":"1","abbr":"CWT","name":"Coldwater","color":"#112233","rank":null}"##,
        )
        .unwrap();
        assert!(!old.color_missing);
        assert!(old.alternate_color.is_none());
    }

    fn odds_game(body: &str, sport: Sport) -> Game {
        EspnAdapter::new(true)
            .parse_scoreboard_for(body, sport)
            .expect("scoreboard")
            .into_iter()
            .next()
            .expect("one game")
    }

    #[test]
    fn a_board_carries_records_the_line_and_an_outdoor_forecast() {
        let games = EspnAdapter::new(true)
            .parse_scoreboard_for(
                include_str!("../../fixtures/espn/scoreboard-pregame.json"),
                Sport::CollegeFootball,
            )
            .unwrap();
        assert_eq!(games.len(), 3);
        let p1 = games[0].matchup_info.as_ref().unwrap();
        let away = p1.records[0].as_ref().unwrap();
        assert_eq!(
            (&*away.overall, away.split.as_deref()),
            ("9-1", Some("4-1 away"))
        );
        let line = p1.line.as_ref().unwrap();
        assert_eq!((line.spread, line.total), (Some(6.5), Some(48.5)));
        assert_eq!((line.away_price, line.home_price), (Some(-240), Some(198)));
        assert!(p1.outdoors);
        let sky = p1.weather.as_ref().unwrap().sky.as_deref();
        assert_eq!(sky, Some("Mostly cloudy"));
        // The upset alert still reads the same row its own way.
        assert_eq!(games[0].pregame.as_ref().unwrap().spread, Some(6.5));
        // A dome on a neutral field: no home record, and the page drops the forecast.
        let p2 = games[1].matchup_info.as_ref().unwrap();
        assert_eq!(p2.records[1].as_ref().unwrap().split, None);
        assert!(!p2.outdoors);
        let page = crate::detail::GameDetail::from_board(&games[1], 0).unwrap();
        assert_eq!(page.matchup.unwrap().weather, None);
        // Every field malformed: the game is still on the board, with no matchup.
        assert_eq!(games[2].matchup_info, None);
        assert_eq!(games[2].pregame, None);
    }

    #[test]
    fn scoreboard_odds_are_the_pregame_favorite_for_the_upset_alert() {
        let cfg = crate::director::DirectorConfig::default();
        let dog = odds_game(
            r#"{"events":[{"id":"u1","competitions":[{"status":{"period":4,"displayClock":"8:00","type":{"state":"in","name":"STATUS_IN_PROGRESS"}},"competitors":[
                {"homeAway":"home","score":"17","team":{"id":"1","abbreviation":"DOG","displayName":"Dogs"}},
                {"homeAway":"away","score":"10","team":{"id":"2","abbreviation":"FAV","displayName":"Favorites"}}
            ],"odds":[{"details":"FAV -14","spread":14.0}]}]}]}"#,
            Sport::ProFootball,
        );
        let line = dog.pregame.as_ref().unwrap();
        assert_eq!(line.spread, Some(14.0));
        assert!(line.home_wp < 0.35, "{}", line.home_wp);
        assert!(crate::director::situations::upset_in_progress(
            &dog, None, &cfg
        ));

        assert!(odds_game(
            r#"{"events":[{"id":"m1","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ]}]}]}"#,
            Sport::ProFootball,
        )
        .pregame
        .is_none());
        assert!(odds_game(
            r#"{"events":[{"id":"n1","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ],"odds":[null]}]}]}"#,
            Sport::Hockey,
        )
        .pregame
        .is_none());

        let ml = odds_game(
            r#"{"events":[{"id":"ml","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"HOM","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"AWY","displayName":"Away"}}
            ],"odds":[{"details":"HOM -250","spread":-7.5}]}]}]}"#,
            Sport::ProFootball,
        );
        let priced = ml.pregame.as_ref().unwrap();
        assert!(
            (priced.home_wp - 250.0 / 350.0).abs() < 0.02,
            "{}",
            priced.home_wp
        );
        assert_eq!(priced.spread, Some(-7.5));
        assert_eq!(
            crate::director::inputs::underdog(&ml).map(|u| u.0),
            Some(Side::Away)
        );

        let pick = odds_game(
            r#"{"events":[{"id":"pk","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ],"odds":[{"spread":0}]}]}]}"#,
            Sport::CollegeFootball,
        );
        assert!((pick.pregame.as_ref().unwrap().home_wp - 0.5).abs() < 1e-4);
        assert!(crate::director::inputs::underdog(&pick).is_none());

        let fav = odds_game(
            r#"{"events":[{"id":"fo","competitions":[{"status":{"period":4,"displayClock":"2:00","type":{"state":"in"}},"competitors":[
                {"homeAway":"home","score":"90","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"100","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ],"odds":[{"homeTeamOdds":{"favorite":true},"awayTeamOdds":{"favorite":false}}]}]}]}"#,
            Sport::Basketball,
        );
        assert!((fav.pregame.as_ref().unwrap().home_wp - 0.62).abs() < 1e-4);
        assert!(
            !crate::director::situations::upset_in_progress(&fav, None, &cfg),
            "a favorite flag with no price is not a big enough dog"
        );

        let cbb = odds_game(
            r#"{"events":[{"id":"cbb","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ],"odds":[{"spread":6.5}]}]}]}"#,
            Sport::CollegeBasketball,
        );
        let cbb_wp = cbb.pregame.as_ref().unwrap().home_wp;
        assert!(
            cbb_wp < 0.35,
            "a 6.5-point basketball dog qualifies: {cbb_wp}"
        );
        let mild = odds_game(
            r#"{"events":[{"id":"mild","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"H","displayName":"Home"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"A","displayName":"Away"}}
            ],"odds":[{"spread":5.5}]}]}]}"#,
            Sport::CollegeBasketball,
        );
        assert!(mild.pregame.as_ref().unwrap().home_wp > 0.35);

        let puck = odds_game(
            r#"{"events":[{"id":"hk","competitions":[{"competitors":[
                {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"PIT","displayName":"Pittsburgh"}},
                {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"SJ","displayName":"San Jose"}}
            ],"odds":[{"details":"PIT -135","spread":-1.5}]}]}]}"#,
            Sport::Hockey,
        );
        let puck_line = puck.pregame.as_ref().unwrap();
        assert!(
            puck_line.spread.is_none(),
            "a puck line is not a point spread"
        );
        assert!(
            puck_line.home_wp > 0.55 && puck_line.home_wp < 0.65,
            "{}",
            puck_line.home_wp
        );
    }

    #[test]
    fn extra_scoreboards_use_the_paths_the_user_supplied() {
        let bare = EspnAdapter::new(true);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261115".into()),
        };
        let only = bare.scoreboard_requests(&q);
        assert_eq!(only.len(), 9, "no favorites polls every supported board");
        assert!(only[0]
            .1
            .url
            .ends_with("/football/college-football/scoreboard?groups=80&limit=300"));
        assert!(!only[0].1.url.contains("dates="));
        let built_in: Vec<&str> = only.iter().map(|(_, r)| r.url.as_str()).collect();
        assert!(built_in
            .iter()
            .any(|u| u.contains("/football/nfl/scoreboard")));
        assert!(built_in
            .iter()
            .any(|u| u.contains("/basketball/nba/scoreboard?dates=20261115")));
        assert!(built_in.iter().any(|u| {
            u.contains("/basketball/mens-college-basketball/scoreboard?groups=50&dates=20261115")
        }));
        assert!(built_in
            .iter()
            .any(|u| u.contains("/hockey/nhl/scoreboard?dates=20261115")));
        assert!(built_in
            .iter()
            .any(|u| u.contains("/baseball/mlb/scoreboard?dates=20261115")));
        assert!(built_in
            .iter()
            .any(|u| u.contains("/soccer/eng.1/scoreboard?dates=20261115")));
        let a = EspnAdapter::new(true).with_sport_paths([
            (Sport::ProFootball, "gridiron/pro".into()),
            (Sport::Hockey, "ice/club".into()),
            (Sport::Basketball, "../secret".into()),
            (Sport::Basketball, "https://example.com/x".into()),
            (Sport::Basketball, "court/pro".into()),
        ]);
        let urls: Vec<String> = a
            .scoreboard_requests(&q)
            .into_iter()
            .map(|(_, r)| r.url)
            .collect();
        assert_eq!(
            urls.len(),
            9,
            "a typed path replaces that board, it does not add one"
        );
        assert!(urls
            .iter()
            .any(|u| u.contains("/gridiron/pro/scoreboard?limit=300") && !u.contains("dates=")));
        assert!(urls
            .iter()
            .any(|u| u.contains("/ice/club/scoreboard?dates=20261115&limit=300")));
        assert!(urls
            .iter()
            .any(|u| u.contains("/court/pro/scoreboard?dates=20261115&limit=300")));
        assert!(urls
            .iter()
            .all(|u| !u.contains("secret") && !u.contains("://example")));
        let ice = a.plays_request_for("h1", Sport::Hockey).unwrap();
        assert!(ice.url.contains("/ice/club/summary?event=h1"));
        assert!(a.plays_request_for("b1", Sport::Basketball).is_none());
        let pf = a.plays_request_for("p1", Sport::ProFootball).unwrap();
        assert!(pf.url.contains("/gridiron/pro/summary?event=p1"));
        let built_in = EspnAdapter::new(true)
            .plays_request_for("p1", Sport::ProFootball)
            .unwrap();
        assert!(built_in.url.contains("/football/nfl/summary?event=p1"));
    }

    #[test]
    fn the_two_fight_boards_are_one_favorite_and_only_a_scoreboard() {
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20270101".into()),
        };
        let fights = |a: &EspnAdapter| -> Vec<(Board, String)> {
            let mut all = a.scoreboard_requests(&q);
            all.retain(|(board, _)| board.sport == Sport::Mma);
            all.into_iter().map(|(b, r)| (b, r.url)).collect()
        };
        // From the day before, over New Year, to five weeks out.
        let want = |promotion: Promotion, path: &str| {
            (
                Board::fights(promotion),
                format!(
                    "https://site.web.api.espn.com/apis/site/v2/sports/{path}/scoreboard?dates=20261231-20270205"
                ),
            )
        };
        let both = [
            want(Promotion::Ufc, "mma/ufc"),
            want(Promotion::Pfl, "mma/pfl"),
        ];
        assert_eq!(fights(&EspnAdapter::new(true)), both);
        let mut mma = EspnAdapter::new(true).with_favorites(["mma"]);
        assert_eq!(mma.scoreboard_requests(&q).len(), 2);
        assert_eq!(fights(&mma), both);
        assert!(fights(&EspnAdapter::new(true).with_favorites(["hockey"])).is_empty());
        // There is no team list, no plays and no summary for a card.
        assert!(mma.take_roster(0).is_empty());
        assert!(mma.plays_request_for("600062421", Sport::Mma).is_none());
        assert!(mma.detail_request_for("600062421", Sport::Mma).is_none());
        // One typed path cannot stand for two boards.
        let typed = EspnAdapter::new(true).with_sport_paths([(Sport::Mma, "ring/other".into())]);
        assert_eq!(fights(&typed), both);
    }

    #[test]
    fn parses_scoreboard_with_red_zone_and_wp() {
        let games = EspnAdapter::new(true).parse_scoreboard(SCOREBOARD).unwrap();
        assert_eq!(games.len(), 3);
        let g = &games[0];
        assert_eq!(g.matchup(), "CWT–IWS");
        assert_eq!(g.away.rank, Some(9));
        assert_eq!(g.home.rank, None, "rank 99 means unranked");
        assert_eq!(g.home.color, "#c9473f");
        assert_eq!(g.situation.possession, Some(Side::Away));
        assert!(g.situation.is_red_zone);
        assert!(g.situation.goal_to_go);
        assert_eq!(g.situation.yards_to_goal, Some(4));
        assert!((g.win_prob.unwrap().home - 0.35).abs() < 1e-6);
        assert_eq!(g.broadcasts[0].name, "Ch 4.1");
        assert_eq!(games[1].status, GameStatus::Halftime);
        assert_eq!(games[2].status, GameStatus::Scheduled);
        assert_eq!(
            games[2].starts_at,
            parse_iso8601_ms("2026-11-14T23:30Z"),
            "a scoreboard start with no seconds is still a kickoff"
        );
    }

    #[test]
    fn end_of_period_is_an_intermission() {
        let body = r#"{
          "events": [{
            "id": "h1",
            "competitions": [{
              "status": {
                "displayClock": "0:00",
                "period": 1,
                "type": {
                  "state": "in",
                  "name": "STATUS_END_PERIOD",
                  "detail": "End of 1st Period",
                  "shortDetail": "End 1st"
                }
              },
              "competitors": [
                { "homeAway": "home", "score": "0", "team": { "id": "1", "abbreviation": "LKS", "displayName": "Lakeshire" } },
                { "homeAway": "away", "score": "0", "team": { "id": "2", "abbreviation": "ERU", "displayName": "Ember Ridge" } }
              ]
            }]
          }]
        }"#;
        let games = EspnAdapter::new(true)
            .parse_scoreboard_for(body, Sport::Hockey)
            .unwrap();
        assert_eq!(games[0].status, GameStatus::Intermission);
        assert_eq!(games[0].sport, Sport::Hockey);
        assert_eq!(games[0].period, 1);
        assert_eq!(games[0].clock_secs, 0);
        let football = body.replace("Period", "Quarter");
        let fb = EspnAdapter::new(true)
            .parse_scoreboard_for(&football, Sport::CollegeFootball)
            .unwrap();
        assert_eq!(fb[0].status, GameStatus::InProgress);
    }

    #[test]
    fn an_event_missing_a_team_is_skipped() {
        let body = r#"{
          "events": [
            { "id": "bad", "competitions": [{ "competitors": [
              { "homeAway": "home", "score": "0", "team": { "id": "1", "abbreviation": "LKS", "displayName": "Lakeshire" } }
            ] }] },
            { "id": "ok", "competitions": [{ "competitors": [
              { "homeAway": "home", "score": "1", "team": { "id": "1", "abbreviation": "LKS", "displayName": "Lakeshire", "logo": "https://cdn.example.org/a.png" } },
              { "homeAway": "away", "score": "2", "team": { "id": "2", "abbreviation": "ERU", "displayName": "Ember Ridge" } }
            ] }] }
          ]
        }"#;
        let games = EspnAdapter::new(true).parse_scoreboard(body).unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].id, "ok");
        assert_eq!(
            games[0].home.logo.as_deref(),
            Some("https://cdn.example.org/a.png")
        );
        assert!(games[0].away.logo.is_none());
    }

    #[test]
    fn prefers_the_dark_logo_variant() {
        let body = r#"{
          "events": [
            { "id": "g", "competitions": [{ "competitors": [
              { "homeAway": "home", "score": "7", "team": { "id": "1", "abbreviation": "LKS", "displayName": "Lakeshire",
                "logo": "https://cdn.example.org/lks/500/1.png",
                "logos": [
                  { "href": "https://cdn.example.org/lks/500/1.png", "rel": ["full", "default"] },
                  { "href": "https://cdn.example.org/lks/500-dark/1.png", "rel": ["full", "dark"] }
                ] } },
              { "homeAway": "away", "score": "3", "team": { "id": "2", "abbreviation": "ERU", "displayName": "Ember Ridge",
                "logos": [
                  { "href": "http://cdn.example.org/eru/dark.png", "rel": ["full", "dark"] },
                  { "href": "https://cdn.example.org/eru/500/2.png", "rel": ["full", "default"] }
                ] } }
            ] }] }
          ]
        }"#;
        let games = EspnAdapter::new(true).parse_scoreboard(body).unwrap();
        assert_eq!(
            games[0].home.logo.as_deref(),
            Some("https://cdn.example.org/lks/500-dark/1.png")
        );
        // An http dark variant is dropped; the next https variant is used instead.
        assert_eq!(
            games[0].away.logo.as_deref(),
            Some("https://cdn.example.org/eru/500/2.png")
        );
    }

    const BASEBALL: &str = include_str!("../../fixtures/espn/baseball-scoreboard.json");

    fn baseball_board() -> Vec<Game> {
        EspnAdapter::new(true)
            .parse_scoreboard_for(BASEBALL, Sport::Baseball)
            .unwrap()
    }

    #[test]
    fn parses_a_baseball_board_with_count_runners_and_line() {
        let games = baseball_board();
        assert_eq!(games.len(), 6);
        let g = &games[0];
        assert_eq!(g.sport, Sport::Baseball);
        assert_eq!(g.matchup(), "ERU–LKS");
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!(g.period, 8);
        let b = g.diamond().unwrap();
        assert_eq!(b.half, InningHalf::Bottom);
        assert_eq!((b.balls, b.strikes, b.outs), (2, 1, 1));
        assert!(!b.on_first && b.on_second && b.on_third);
        assert!(b.risp());
        assert_eq!(b.pitcher.as_deref(), Some("p-401"));
        assert_eq!((b.away_hits, b.home_hits), (9, 7), "hits may be a string");
        assert_eq!((b.away_errors, b.home_errors), (1, 0));
        assert_eq!(
            g.situation.possession,
            Some(Side::Home),
            "bottom half: home bats"
        );
        assert!((g.win_prob.unwrap().home - 0.46).abs() < 1e-6);
        assert_eq!(g.situation.yards_to_goal, None);
        assert!(!g.situation.in_red_zone());
        assert_eq!(g.broadcasts[0].name, "Ch 7.1");
    }

    #[test]
    fn between_halves_nobody_bats_and_the_bases_are_clear() {
        let games = baseball_board();
        let mid = &games[1];
        assert_eq!(
            mid.status,
            GameStatus::InProgress,
            "Mid 5th is not an intermission"
        );
        let b = mid.diamond().unwrap();
        assert_eq!(b.half, InningHalf::Middle);
        assert_eq!(b.outs, 3);
        assert_eq!(b.runners_on(), 0);
        assert_eq!(mid.situation.possession, None);
        assert_eq!(b.home_hits, 0);
    }

    #[test]
    fn delays_postponements_and_doubleheaders() {
        let games = baseball_board();
        let by_id = |id: &str| games.iter().find(|g| g.id == id).unwrap();
        assert_eq!(by_id("b3").status, GameStatus::Final);
        assert_eq!(by_id("b4").status, GameStatus::Scheduled);
        assert_eq!(by_id("b4").starts_at, parse_iso8601_ms("2026-07-04T22:40Z"));
        assert_eq!(by_id("b5").status, GameStatus::Delayed);
        assert!(
            by_id("b5").status.is_live(),
            "a delayed game is still polled"
        );
        assert_eq!(by_id("b6").status, GameStatus::Postponed);
        assert_eq!(by_id("b6").situation.possession, None);
        let dh = |id: &str| by_id(id).diamond().unwrap().doubleheader_game;
        assert_eq!(dh("b4"), Some(2), "the note names game 2");
        assert_eq!(dh("b3"), Some(1));
        assert_eq!(dh("b1"), None);
        // Without notes, the earlier start is game 1.
        let bare = BASEBALL.replace("\"headline\": \"Game 2\"", "\"headline\": \"\"");
        let games = EspnAdapter::new(true)
            .parse_scoreboard_for(&bare, Sport::Baseball)
            .unwrap();
        let num = |id: &str| {
            games
                .iter()
                .find(|g| g.id == id)
                .and_then(|g| g.diamond())
                .and_then(|b| b.doubleheader_game)
        };
        assert_eq!((num("b3"), num("b4")), (Some(1), Some(2)));
    }

    #[test]
    fn the_same_board_tagged_football_ignores_baseball_fields() {
        let games = EspnAdapter::new(true)
            .parse_scoreboard_for(BASEBALL, Sport::CollegeFootball)
            .unwrap();
        assert!(games.iter().all(|g| g.baseball.is_none()));
        // A baseball delay word does not change a football board.
        assert_ne!(games[4].status, GameStatus::Delayed);
    }

    #[test]
    fn a_baseball_path_is_polled_without_play_by_play() {
        let a = EspnAdapter::new(true).with_sport_paths([(Sport::Baseball, "diamond/pro".into())]);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20260704".into()),
        };
        let reqs = a.scoreboard_requests(&q);
        assert_eq!(
            reqs.len(),
            9,
            "the typed baseball path replaces the built-in board"
        );
        let baseball = reqs
            .iter()
            .find(|(board, _)| board.sport == Sport::Baseball)
            .expect("baseball board");
        assert!(baseball
            .1
            .url
            .ends_with("/diamond/pro/scoreboard?dates=20260704&limit=300"));
        assert!(reqs.iter().all(|(_, r)| !r.url.contains("/baseball/mlb/")));
        assert!(a.plays_request_for("b1", Sport::Baseball).is_none());
    }

    #[test]
    fn a_bad_event_and_a_numeric_score_do_not_drop_the_board() {
        let body = r#"{
          "events": [
            { "id": 1, "competitions": "nope" },
            {
              "id": "801",
              "date": "2026-11-16T20:00:00Z",
              "competitions": [{
                "status": { "displayClock": "5:00", "period": 2, "type": { "state": "in", "name": "STATUS_IN_PROGRESS" } },
                "competitors": [
                  { "homeAway": "home", "score": 20, "team": { "id": "2001", "abbreviation": "IWS", "displayName": "Ironwood State" } },
                  { "homeAway": "away", "score": "17", "team": { "id": "2002", "abbreviation": "CWT", "displayName": "Coldwater Tech" } }
                ]
              }]
            }
          ]
        }"#;
        let games = EspnAdapter::new(true).parse_scoreboard(body).unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].home_score, 20);
        assert_eq!(games[0].away_score, 17);
        assert!(games[0].starts_at.is_some());
    }

    #[test]
    fn a_playoff_game_says_its_tournament_and_its_record_says_where_it_is() {
        let a = EspnAdapter::new(true);
        let board = |id: &str| {
            let body = format!(
                r#"{{"events":[{{"id":"1","season":{{"type":3}},"competitions":[{{"tournamentId":{id},"competitors":[
                    {{"homeAway":"home","team":{{"id":"2001","abbreviation":"IWS"}}}},
                    {{"homeAway":"away","team":{{"id":"2002","abbreviation":"CWT"}}}}]}}]}}]}}"#
            );
            a.parse_scoreboard(&body).unwrap().remove(0).tournament_id
        };
        assert_eq!((board("98"), board("\"98\"")), (Some(98), Some(98)));
        for odd in ["null", "-1", "{}", "\"x\""] {
            assert_eq!(board(odd), None, "{odd}");
        }

        let url = |a: &EspnAdapter| {
            let r = a.bracket_request("401 1", Sport::CollegeFootball);
            r.map(|r| r.url)
        };
        assert_eq!(
            url(&a).unwrap(),
            "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/401%201/competitions/401%201"
        );

        let spot = |m: &str| a.parse_bracket_spot(&format!(r#"{{"tournamentMatchup":{m}}}"#));
        let last = spot(r#"{"id":105,"roundNumber":"4","bracketLocation":1}"#).unwrap();
        assert_eq!(
            last,
            BracketSpot {
                id: "105".into(),
                round: 4,
                location: 1,
                next: None
            }
        );
        for odd in [
            "null",
            "{}",
            r#"{"id":"1"}"#,
            r#"{"id":"1","roundNumber":900,"bracketLocation":1}"#,
        ] {
            assert_eq!(spot(odd), None, "{odd}");
        }
        assert_eq!(a.parse_bracket_spot("<html>"), None);
    }

    #[test]
    fn the_last_plays_type_says_whether_play_is_stopped() {
        // The shape of a live college board on 2026-12-29, with placeholder teams.
        let board = |kind: &str| {
            format!(
                r#"{{"events":[{{"id":"1","competitions":[{{
                  "status":{{"displayClock":"10:33","period":1,"type":{{"state":"in","name":"STATUS_IN_PROGRESS"}}}},
                  "competitors":[
                    {{"homeAway":"home","score":"9","team":{{"id":"2001","abbreviation":"IWS","displayName":"Ironwood State"}}}},
                    {{"homeAway":"away","score":"25","team":{{"id":"2002","abbreviation":"CWT","displayName":"Coldwater Tech"}}}}],
                  "situation":{{"lastPlay":{{"id":"9","type":{kind},"text":"Foul on R. Vale.","scoreValue":0}}}}
                }}]}}]}}"#
            )
        };
        let read = |kind: &str, sport| {
            let games = EspnAdapter::new(true)
                .parse_scoreboard_for(&board(kind), sport)
                .unwrap();
            assert_eq!(games[0].last_play_text.as_deref(), Some("Foul on R. Vale."));
            games[0].situation.play_stopped
        };
        let foul = r#"{"id":"519","text":"PersonalFoul"}"#;
        let steal = r#"{"id":"607","text":"Steal"}"#;
        assert_eq!(read(foul, Sport::CollegeBasketball), Some(true));
        assert_eq!(read(steal, Sport::CollegeBasketball), Some(false));
        assert_eq!(read(r#"{"id":"1"}"#, Sport::CollegeBasketball), None);
        assert_eq!(read("null", Sport::CollegeBasketball), None);
        assert_eq!(read(foul, Sport::ProFootball), None);
    }

    #[test]
    fn a_hockey_summary_tells_who_is_on_the_ice_and_a_football_one_does_not() {
        let body = hockey::test_support::summary((5, true), (3, true));
        let a = EspnAdapter::new(true);
        let up = a.parse_plays_for("1", Sport::Hockey, &body).unwrap();
        assert_eq!(up.skaters.unwrap().advantage(), Some((Side::Away, 2)));
        assert!(
            up.plays.is_empty(),
            "football's play types mean nothing here"
        );
        let up = a.parse_plays_for("1", Sport::ProFootball, &body).unwrap();
        assert_eq!(up.skaters, None);
        let up = a.parse_plays_for("1", Sport::Hockey, "{}").unwrap();
        assert_eq!(up.skaters, None);
    }

    #[test]
    fn a_hockey_games_situation_is_a_small_request_of_its_own() {
        let url = |a: &EspnAdapter, sport| a.power_play_request("401", sport).map(|r| r.url);
        let a = EspnAdapter::new(true);
        assert_eq!(
            url(&a, Sport::Hockey).as_deref(),
            Some("https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/401/competitions/401/situation")
        );
        assert_eq!(url(&a, Sport::ProFootball), None);
        let typed = |path: &str| {
            EspnAdapter::new(true).with_sport_paths([(Sport::Hockey, path.to_string())])
        };
        assert!(url(&typed("ice/club"), Sport::Hockey)
            .unwrap()
            .contains("/v2/sports/ice/leagues/club/events/401/"));
        assert_eq!(url(&typed("ice"), Sport::Hockey), None);
        assert_eq!(url(&typed("ice/club/two"), Sport::Hockey), None);
    }

    #[test]
    fn a_start_on_the_competition_counts_and_an_invalid_time_does_not() {
        let body = r#"{
          "events": [
            {
              "id": "804",
              "timeValid": false,
              "date": "2026-11-14T23:30Z",
              "competitions": [{
                "competitors": [
                  { "homeAway": "home", "team": { "id": "1", "abbreviation": "LKS", "displayName": "Lakeshire" } },
                  { "homeAway": "away", "team": { "id": "2", "abbreviation": "CWT", "displayName": "Coldwater Tech" } }
                ]
              }]
            },
            {
              "id": "805",
              "competitions": [{
                "date": "2026-11-15T01:00Z",
                "competitors": [
                  { "homeAway": "home", "team": { "id": "3", "abbreviation": "IWS", "displayName": "Ironwood State" } },
                  { "homeAway": "away", "team": { "id": "4", "abbreviation": "ERU", "displayName": "Ember Ridge" } }
                ]
              }]
            }
          ]
        }"#;
        let games = EspnAdapter::new(true).parse_scoreboard(body).unwrap();
        assert_eq!(games[0].status, GameStatus::Scheduled);
        assert!(
            games[0].starts_at.is_none(),
            "timeValid false is not a kickoff"
        );
        assert_eq!(games[1].starts_at, parse_iso8601_ms("2026-11-15T01:00Z"));
    }

    const COLLEGE_BASKETBALL: &str =
        include_str!("../../fixtures/espn/college-basketball-scoreboard.json");
    const SOCCER: &str = include_str!("../../fixtures/espn/soccer-scoreboard.json");

    fn board(body: &str, sport: Sport) -> Vec<Game> {
        EspnAdapter::new(true)
            .parse_scoreboard_for(body, sport)
            .unwrap()
    }

    #[test]
    fn parses_a_college_basketball_board_with_halves_and_team_stats() {
        let games = board(COLLEGE_BASKETBALL, Sport::CollegeBasketball);
        assert_eq!(games.len(), 6);
        let g = &games[0];
        assert_eq!(g.sport, Sport::CollegeBasketball);
        assert_eq!(g.matchup(), "ERU–LKS");
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!((g.period, g.clock_secs), (2, 800));
        assert_eq!(crate::engine::clock_label(g), "2nd half 13:20");
        assert_eq!(g.home.rank, Some(12));
        assert_eq!(g.away.rank, None, "99 is unranked");
        assert_eq!(
            g.home.logo.as_deref(),
            Some("https://img.example.org/hoops/lks.png")
        );
        assert_eq!(
            g.home.conference, None,
            "the board has a number, not a name"
        );
        assert_eq!(g.situation.possession, Some(Side::Away));
        assert!((g.win_prob.unwrap().home - 0.64).abs() < 1e-6);
        assert_eq!(g.broadcasts[0].name, "Ch 9.2");
        assert!(g.soccer.is_none());
        let rows: Vec<_> = g
            .team_stats
            .iter()
            .map(|t| (t.label.as_str(), t.away.as_str(), t.home.as_str()))
            .collect();
        assert_eq!(
            rows,
            vec![
                ("Field goal %", "41.9", "45.5"),
                ("3-pointers", "7/18", "6/15"),
                ("Rebounds", "21", "24"),
                ("Assists", "9", "11"),
                ("Free throw %", "80.0", "71.4"),
            ],
            "season averages are not game stats"
        );
    }

    #[test]
    fn college_basketball_clock_under_a_minute_halftime_overtime_and_off_days() {
        let games = board(COLLEGE_BASKETBALL, Sport::CollegeBasketball);
        let by_id = |id: &str| games.iter().find(|g| g.id == id).unwrap();
        let late = by_id("cb2");
        assert_eq!(late.clock_secs, 45, "a 45.3 board clock is 45 seconds");
        assert_eq!(crate::engine::clock_label(late), "2nd half 0:45");
        assert!(late.team_stats.is_empty(), "no stats on the board, no rows");
        assert_eq!(by_id("cb3").status, GameStatus::Halftime);
        let ot = by_id("cb4");
        assert_eq!((ot.status, ot.period), (GameStatus::Final, 3));
        assert_eq!(ot.sport.period_label(ot.period), "OT");
        let pre = by_id("cb5");
        assert_eq!(pre.status, GameStatus::Scheduled);
        assert!(
            pre.team_stats.is_empty(),
            "season numbers before tip-off are not shown"
        );
        assert_eq!(by_id("cb6").status, GameStatus::Postponed);
    }

    #[test]
    fn parses_a_soccer_board_with_the_minute_cards_and_league() {
        let games = board(SOCCER, Sport::Soccer);
        assert_eq!(games.len(), 6);
        let g = &games[0];
        assert_eq!(g.sport, Sport::Soccer);
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!(g.period, 1);
        assert_eq!(g.clock_secs, 2700 - 1320, "seconds left in the half");
        assert_eq!(g.match_secs(), 1320);
        assert_eq!(crate::engine::clock_label(g), "22'");
        assert_eq!((g.home_score, g.away_score), (1, 0));
        assert_eq!(g.home.conference.as_deref(), Some("Harbor League"));
        assert_eq!(g.away.conference.as_deref(), Some("Harbor League"));
        assert_eq!(g.home.color, "#1f6fb2");
        assert_eq!(
            g.home.logo.as_deref(),
            Some("https://img.example.org/pitch/hbr.png")
        );
        let s = g.pitch().unwrap();
        assert_eq!(s.yellow, [2, 0], "[away, home]");
        assert_eq!(s.red, [0, 0]);
        assert_eq!(s.added_secs, 0);
        let rows: Vec<_> = g
            .team_stats
            .iter()
            .map(|t| (t.label.as_str(), t.away.as_str(), t.home.as_str()))
            .collect();
        assert_eq!(
            rows,
            vec![
                ("Possession %", "47.7", "52.3"),
                ("Shots", "3", "6"),
                ("Shots on target", "0", "2"),
                ("Corners", "1", "3"),
                ("Fouls", "6", "4"),
                ("Yellow cards", "2", "0"),
            ]
        );
        assert_eq!(g.broadcasts[0].name, "Ch 4.1");
    }

    #[test]
    fn soccer_stoppage_time_halftime_full_time_and_off_days() {
        let games = board(SOCCER, Sport::Soccer);
        let by_id = |id: &str| games.iter().find(|g| g.id == id).unwrap();
        let late = by_id("s2");
        assert_eq!(late.status, GameStatus::InProgress);
        assert_eq!((late.period, late.clock_secs), (2, 0));
        assert_eq!(late.added_secs(), 180);
        assert!(late.in_stoppage());
        assert_eq!(crate::engine::clock_label(late), "90+3'");
        assert_eq!(late.pitch().unwrap().red, [1, 0]);
        assert!(late.team_stats.is_empty());
        let ht = by_id("s3");
        assert_eq!(ht.status, GameStatus::Halftime);
        assert_eq!(crate::engine::clock_label(ht), "HALF");
        let ft = by_id("s4");
        assert_eq!(ft.status, GameStatus::Final);
        assert_eq!(
            ft.added_secs(),
            0,
            "stoppage is only counted while it is played"
        );
        let pre = by_id("s5");
        assert_eq!((pre.status, pre.period), (GameStatus::Scheduled, 0));
        assert!(pre.team_stats.is_empty());
        assert_eq!(by_id("s6").status, GameStatus::Postponed);
    }

    #[test]
    fn soccer_status_words_for_the_breaks_not_seen_on_a_board() {
        let kind = |state: &str, name: &str, detail: &str| StatusType {
            state: state.into(),
            name: name.into(),
            detail: detail.into(),
            short_detail: detail.into(),
        };
        let soccer = |k: &StatusType, period| status_of(k, Sport::Soccer, period);
        assert_eq!(
            soccer(
                &kind("in", "STATUS_END_OF_REGULATION", "End of Regular Time"),
                2
            ),
            GameStatus::Intermission,
            "the pause before extra time"
        );
        assert_eq!(
            soccer(&kind("in", "STATUS_HALFTIME_ET", "Halftime"), 3),
            GameStatus::Intermission,
            "the pause inside extra time"
        );
        assert_eq!(
            soccer(&kind("in", "STATUS_SHOOTOUT", "Penalties"), 4),
            GameStatus::InProgress
        );
        assert_eq!(
            soccer(&kind("post", "STATUS_ABANDONED", "Abandoned"), 2),
            GameStatus::Postponed
        );
        assert_eq!(
            soccer(&kind("in", "STATUS_DELAYED", "Delayed"), 1),
            GameStatus::Delayed
        );
        let shoot = Status {
            clock: Some(7200.0),
            display_clock: Some("120'".into()),
            period: Some(4),
            kind: kind("in", "STATUS_SHOOTOUT", "Penalties"),
        };
        let (period, left, added) = soccer_clock(&shoot);
        assert_eq!((period, left, added), (5, 0, 0));
        let et = Status {
            clock: Some(5400.0 + 600.0),
            display_clock: Some("100'".into()),
            period: None,
            kind: kind("in", "STATUS_FIRST_HALF_EXTRA_TIME", "100'"),
        };
        assert_eq!(
            soccer_clock(&et),
            (3, 300, 0),
            "the period is read off the time played"
        );
        assert_eq!(soccer_minute("45'+2'"), Some((45, 2)));
        assert_eq!(soccer_minute("90+4"), Some((90, 4)));
        assert_eq!(soccer_minute("HT"), None);
    }

    #[test]
    fn college_basketball_end_of_the_first_half_is_halftime() {
        let kind = StatusType {
            state: "in".into(),
            name: "STATUS_END_PERIOD".into(),
            detail: "End of 1st Half".into(),
            short_detail: "End of 1st Half".into(),
        };
        assert_eq!(
            status_of(&kind, Sport::CollegeBasketball, 1),
            GameStatus::Halftime
        );
        assert_eq!(
            status_of(&kind, Sport::CollegeBasketball, 2),
            GameStatus::Intermission,
            "the end of regulation before overtime"
        );
    }

    #[test]
    fn favorited_sports_learn_a_scoreboard_path_without_a_typed_one() {
        let mut a = EspnAdapter::new(true).discovering().with_favorites([
            "pro_football",
            "hockey",
            "womens_soccer",
        ]);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261116".into()),
        };
        assert!(a.scoreboard_requests(&q).is_empty(), "no path yet");
        let jobs = a.take_discovery(0);
        assert_eq!(jobs.len(), 2, "the shared header and the hockey header");
        assert!(jobs.iter().any(|r| r.url.ends_with("/scoreboard/header")));
        assert!(jobs.iter().any(|r| r.url.contains("sport=hockey")));
        assert!(a.take_discovery(1).is_empty(), "wait for both headers");
        let header = jobs
            .iter()
            .find(|r| r.url.ends_with("/scoreboard/header"))
            .unwrap();
        assert!(a.learn_discovery(
            &header.url,
            r#"{"sports":[{"slug":"football","leagues":[{"id":"28","slug":"gridiron-pro"}]}]}"#,
        ));
        let hockey = jobs
            .iter()
            .find(|r| r.url.contains("sport=hockey"))
            .unwrap();
        assert!(a.learn_discovery(
            &hockey.url,
            r#"{"sports":[{"slug":"hockey","leagues":[{"id":90,"slug":"ice-club"}]}]}"#,
        ));
        let urls: Vec<_> = a
            .scoreboard_requests(&q)
            .into_iter()
            .map(|(_, r)| r.url)
            .collect();
        assert!(urls
            .iter()
            .any(|u| u.contains("/football/gridiron-pro/scoreboard?limit=300")));
        assert!(urls
            .iter()
            .any(|u| u.contains("/hockey/ice-club/scoreboard?dates=20261116")));
        assert!(a.plays_request_for("g1", Sport::ProFootball).is_some());
    }

    #[test]
    fn soccer_and_college_basketball_learn_their_boards_from_the_headers() {
        let mut a = EspnAdapter::new(true)
            .discovering()
            .with_favorites(["soccer", "college_basketball"]);
        let jobs = a.take_discovery(0);
        assert_eq!(jobs.len(), 2, "the shared header and the soccer header");
        let shared = jobs
            .iter()
            .find(|r| r.url.ends_with("/scoreboard/header"))
            .unwrap();
        let soccer = jobs
            .iter()
            .find(|r| r.url.contains("sport=soccer"))
            .unwrap();
        assert!(a.learn_discovery(
            &shared.url,
            r#"{"sports":[{"slug":"basketball","leagues":[{"id":"41","slug":"hoops-college"}]}]}"#,
        ));
        assert!(a.learn_discovery(
            &soccer.url,
            r#"{"sports":[{"slug":"soccer","leagues":[{"id":"700","slug":"pitch-one"}]}]}"#,
        ));
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261206".into()),
        };
        let boards: Vec<_> = a
            .scoreboard_requests(&q)
            .into_iter()
            .map(|(s, r)| (s, r.url))
            .collect();
        assert!(boards
            .iter()
            .any(|(b, u)| b.sport == Sport::CollegeBasketball
                && u.contains(
                    "/basketball/hoops-college/scoreboard?groups=50&dates=20261206&limit=300"
                )));
        assert!(boards.iter().any(|(b, u)| b.sport == Sport::Soccer
            && u.contains("/soccer/pitch-one/scoreboard?dates=20261206")));
        assert!(
            a.plays_request_for("g1", Sport::Soccer).is_none(),
            "scoreboard only for soccer"
        );
        assert!(a
            .plays_request_for("g1", Sport::CollegeBasketball)
            .is_none());
    }

    #[test]
    fn a_typed_soccer_path_replaces_the_built_in_league() {
        let a = EspnAdapter::new(true)
            .with_favorites(["soccer"])
            .with_sport_paths([(Sport::Soccer, "soccer/my-league".to_string())]);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261206".into()),
        };
        let urls: Vec<_> = a
            .scoreboard_requests(&q)
            .into_iter()
            .filter(|(b, _)| b.sport == Sport::Soccer)
            .map(|(_, r)| r.url)
            .collect();
        assert_eq!(urls.len(), 1, "one soccer board: {urls:?}");
        assert!(urls[0].contains("/soccer/my-league/scoreboard"));
    }

    #[test]
    fn a_missing_header_league_is_read_from_the_catalog() {
        let mut a = EspnAdapter::new(true)
            .discovering()
            .with_favorites(["baseball"]);
        let jobs = a.take_discovery(0);
        assert_eq!(jobs.len(), 1);
        assert!(jobs[0].url.contains("sport=baseball"));
        assert!(!a.learn_discovery(
            &jobs[0].url,
            r#"{"sports":[{"slug":"baseball","leagues":[]}]}"#
        ));
        let next = a.take_discovery(1);
        assert_eq!(next.len(), 1);
        assert!(next[0].url.contains("/sports/baseball/leagues?"));
        assert!(!a.learn_discovery(
            &next[0].url,
            r#"{"items":[{"$ref":"http://sports.core.api.espn.com/v2/sports/baseball/leagues/diamond-pro?lang=en"}]}"#,
        ));
        let league = a.take_discovery(2);
        assert_eq!(league.len(), 1);
        assert_eq!(
            league[0].url,
            "https://sports.core.api.espn.com/v2/sports/baseball/leagues/diamond-pro"
        );
        assert!(a.learn_discovery(&league[0].url, r#"{"id":10,"slug":"diamond-pro"}"#));
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261116".into()),
        };
        let urls: Vec<_> = a
            .scoreboard_requests(&q)
            .into_iter()
            .map(|(_, r)| r.url)
            .collect();
        assert!(urls
            .iter()
            .any(|u| u.contains("/baseball/diamond-pro/scoreboard?dates=20261116")));
    }

    #[test]
    fn parses_summary_plays_and_wp() {
        let up = EspnAdapter::new(true).parse_plays("801", SUMMARY).unwrap();
        assert_eq!(up.plays.len(), 4);
        assert_eq!(up.plays[0].offense, Some(Side::Away));
        assert_eq!(up.plays[2].play_type, PlayType::Touchdown);
        assert_eq!(up.plays[3].play_type, PlayType::Kickoff);
        assert_eq!(up.win_probs.len(), 3);
        assert!((up.win_probs[2].home - 0.12).abs() < 1e-6);
    }

    #[test]
    fn plays_update_is_unchanged_for_the_director() {
        let up = EspnAdapter::new(true).parse_plays("801", SUMMARY).unwrap();
        assert_eq!(up.plays.len(), 4);
        assert!(!up.plays[0].id.is_empty());
        assert_eq!(up.win_probs.len(), 3);
        assert!(up.situation.is_none());
        assert!((up.win_probs[2].home - 0.12).abs() < 1e-6);
    }

    #[test]
    fn detail_request_uses_the_summary_url() {
        let a =
            EspnAdapter::new(true).with_sport_paths([(Sport::Basketball, "basketball/pro".into())]);
        let req = a
            .detail_request_for("401909452", Sport::Basketball)
            .unwrap();
        assert_eq!(req.kind, CallKind::Detail);
        assert!(req.url.contains("/basketball/pro/summary?event=401909452"));
        let mlb = a.detail_request_for("x", Sport::Baseball).unwrap();
        assert!(mlb.url.contains("/baseball/mlb/summary?event=x"));
    }

    const REC_CBB: &str = include_str!("../../fixtures/espn/recorded/college-basketball.json");
    const REC_EPL: &str = include_str!("../../fixtures/espn/recorded/soccer-premier.json");
    const REC_SOCCER_1H: &str = include_str!("../../fixtures/espn/recorded/soccer-first-half.json");
    const REC_SOCCER_2H: &str =
        include_str!("../../fixtures/espn/recorded/soccer-second-half.json");
    const REC_SOCCER_OT: &str = include_str!("../../fixtures/espn/recorded/soccer-overtime.json");
    const REC_SOCCER_PPD: &str = include_str!("../../fixtures/espn/recorded/soccer-postponed.json");
    const REC_CFB: &str = include_str!("../../fixtures/espn/recorded/college-football.json");
    const REC_NFL: &str = include_str!("../../fixtures/espn/recorded/pro-football.json");
    const REC_NBA: &str = include_str!("../../fixtures/espn/recorded/pro-basketball.json");
    const REC_NHL: &str = include_str!("../../fixtures/espn/recorded/hockey.json");
    const REC_MLB: &str = include_str!("../../fixtures/espn/recorded/baseball.json");
    const REC_SUMMARY: &str =
        include_str!("../../fixtures/espn/recorded/college-football-summary.json");

    fn gid<'a>(games: &'a [Game], id: &str) -> &'a Game {
        games
            .iter()
            .find(|g| g.id == id)
            .unwrap_or_else(|| panic!("missing {id}"))
    }

    fn rows(g: &Game) -> Vec<(&str, &str, &str)> {
        g.team_stats
            .iter()
            .map(|t| (t.label.as_str(), t.away.as_str(), t.home.as_str()))
            .collect()
    }

    #[test]
    fn college_basketball_asks_for_every_division_one_game() {
        assert_eq!(
            scoreboard_query(Sport::CollegeBasketball, Some("20261206")),
            "?groups=50&dates=20261206&limit=300"
        );
        assert_eq!(
            scoreboard_query(Sport::CollegeBasketball, None),
            "?groups=50&limit=300"
        );
        assert_eq!(
            scoreboard_query(Sport::Soccer, Some("20261206")),
            "?dates=20261206&limit=300"
        );
    }

    #[test]
    fn recorded_college_basketball_scoreboard_matches_the_live_board() {
        let games = board(REC_CBB, Sport::CollegeBasketball);
        assert_eq!(games.len(), 3);
        let live = gid(&games, "401906776");
        assert_eq!(live.status, GameStatus::InProgress);
        assert_eq!((live.period, live.clock_secs), (1, 609));
        assert_eq!(crate::engine::clock_label(live), "1st half 10:09");
        assert_eq!(live.home.rank, Some(3));
        assert_eq!(live.away.rank, None, "99 is unranked");
        assert_eq!(
            live.home.conference, None,
            "conferenceId is a number, not a name"
        );
        assert!(
            live.home
                .logo
                .as_deref()
                .unwrap()
                .contains("/500-dark/57.png"),
            "logoDark, not the light logo: {:?}",
            live.home.logo
        );
        assert!(
            live.situation.possession.is_none(),
            "the live board has no possession"
        );
        assert!((live.win_prob.unwrap().home - 0.996).abs() < 1e-3);
        assert_eq!(live.broadcasts[0].name, "SEC Network");
        assert_eq!(live.season_type, Some(crate::model::SeasonType::Regular));
        assert_eq!(
            rows(live),
            vec![
                ("Field goal %", "42.9", "53.8"),
                ("3-pointers", "1/6", "4/8"),
                ("Rebounds", "6", "8"),
                ("Assists", "3", "4"),
                ("Free throw %", "0.0", "71.4"),
            ]
        );
        let pre = gid(&games, "401909791");
        assert_eq!(pre.status, GameStatus::Scheduled);
        assert!(
            pre.team_stats.is_empty(),
            "season totals before tip are not a box score"
        );
        assert_eq!(pre.away.rank, Some(10));
        let ot = gid(&games, "401926138");
        assert_eq!((ot.status, ot.period), (GameStatus::Final, 3));
        assert_eq!(crate::engine::clock_label(ot), "FINAL");
        assert!(rows(ot).contains(&("Rebounds", "37", "38")));
    }

    #[test]
    fn recorded_soccer_boards_match_live_status_names_and_clocks() {
        let epl = board(REC_EPL, Sport::Soccer);
        let ht = gid(&epl, "401879209");
        assert_eq!(ht.status, GameStatus::Halftime);
        assert_eq!(crate::engine::clock_label(ht), "HALF");
        assert_eq!(
            ht.added_secs(),
            0,
            "stoppage on the HT display is not still being played"
        );
        assert_eq!(ht.home.conference.as_deref(), Some("Premier League"));
        assert_eq!(
            ht.season_type, None,
            "the soccer season id is not 1, 2 or 3"
        );
        assert_eq!(ht.pitch().unwrap().yellow, [1, 2]);
        assert!(rows(ht).contains(&("Yellow cards", "1", "2")));
        let ft = gid(&epl, "401878748");
        assert_eq!(ft.status, GameStatus::Final);
        assert_eq!(ft.added_secs(), 0);
        assert_eq!(ft.pitch().unwrap().yellow, [3, 2]);
        assert_eq!(ft.pitch().unwrap().red, [0, 1]);

        let first = &board(REC_SOCCER_1H, Sport::Soccer)[0];
        assert_eq!(first.status, GameStatus::InProgress);
        assert_eq!((first.period, first.clock_secs), (1, 2700 - 1080));
        assert_eq!(crate::engine::clock_label(first), "18'");
        assert_eq!(first.home.conference.as_deref(), Some("MLS"));
        assert_eq!(first.pitch().unwrap().yellow, [1, 0]);

        let second = &board(REC_SOCCER_2H, Sport::Soccer)[0];
        assert_eq!((second.period, second.clock_secs), (2, 5400 - 3420));
        assert_eq!(crate::engine::clock_label(second), "57'");
        assert_eq!(second.home.conference.as_deref(), Some("Ligue 1"));

        let extra = &board(REC_SOCCER_OT, Sport::Soccer)[0];
        assert_eq!(extra.status, GameStatus::InProgress);
        assert_eq!((extra.period, extra.clock_secs), (3, 120));
        assert_eq!(crate::engine::clock_label(extra), "103'");
        assert_eq!(extra.pitch().unwrap().yellow, [2, 4]);
        assert_eq!(extra.pitch().unwrap().red, [1, 0]);
        assert_eq!(extra.home.conference.as_deref(), Some("English FA Cup"));

        let off = &board(REC_SOCCER_PPD, Sport::Soccer)[0];
        assert_eq!(
            off.status,
            GameStatus::Postponed,
            "state post must not win over postponed"
        );
        assert_eq!(crate::engine::clock_label(off), "PPD");
        assert!(off.team_stats.is_empty());
        assert!(off.pregame.is_none(), "a null odds entry is not a line");
    }

    #[test]
    fn recorded_other_sports_keep_the_fields_the_live_boards_send() {
        let cfb = board(REC_CFB, Sport::CollegeFootball);
        assert_eq!(
            (gid(&cfb, "401869533").status, gid(&cfb, "401869533").period),
            (GameStatus::Final, 4)
        );
        let ot = gid(&cfb, "401869532");
        assert_eq!((ot.status, ot.period), (GameStatus::Final, 5));
        assert!(ot.home.logo.as_deref().unwrap().contains("/500-dark/"));
        assert!(
            ot.situation.possession.is_none(),
            "a final clears the down and distance"
        );

        let nfl = board(REC_NFL, Sport::ProFootball);
        let pre = gid(&nfl, "401873098");
        assert_eq!(pre.status, GameStatus::Scheduled);
        assert_eq!(pre.broadcasts[0].name, "CBS");
        assert!(pre.home.logo.as_deref().unwrap().contains("/500-dark/"));
        let odds = pre
            .pregame
            .as_ref()
            .expect("the recorded line is the pregame");
        assert_eq!(odds.spread, Some(6.5));
        assert!(
            odds.home_wp < 0.5,
            "home is the dog on a positive home spread: {}",
            odds.home_wp
        );
        assert_eq!(
            crate::director::inputs::underdog(pre).map(|u| u.0),
            Some(Side::Home)
        );
        assert_eq!(gid(&nfl, "401873096").status, GameStatus::Final);

        let nba = board(REC_NBA, Sport::Basketball);
        let hou = gid(&nba, "401937096");
        let hou_line = hou.pregame.as_ref().expect("recorded NBA line");
        assert_eq!(hou_line.spread, Some(-9.5));
        assert!(hou_line.home_wp > 0.5, "{}", hou_line.home_wp);
        let done = gid(&nba, "401909452");
        assert_eq!(done.status, GameStatus::Final);
        let got = rows(done);
        assert!(got.contains(&("Field goal %", "53.6", "46.0")));
        assert!(got.contains(&("3-pointers", "11/29", "13/33")));
        assert!(got.contains(&("Rebounds", "46", "31")));
        assert!(got.iter().all(|r| r.0 != "Points" && !r.0.contains("avg")));
        assert!(gid(&nba, "401937096").team_stats.is_empty());

        let nhl = board(REC_NHL, Sport::Hockey);
        let ot = gid(&nhl, "401892865");
        assert_eq!((ot.status, ot.period), (GameStatus::Final, 4));
        assert!(
            ot.team_stats.is_empty(),
            "goalie and season lines are not a game box"
        );
        assert_eq!(gid(&nhl, "401892871").status, GameStatus::Scheduled);

        let mlb = &board(REC_MLB, Sport::Baseball)[0];
        assert_eq!(mlb.status, GameStatus::Final);
        assert_eq!((mlb.away_score, mlb.home_score), (4, 5));
        let d = mlb.diamond().unwrap();
        assert_eq!(
            (d.away_hits, d.home_hits, d.away_errors, d.home_errors),
            (7, 11, 1, 1)
        );
        assert_eq!(
            d.doubleheader_game, None,
            "a series note on one game is not a doubleheader"
        );
    }

    #[test]
    fn a_board_note_and_season_type_stay_on_the_game() {
        use crate::model::SeasonType;
        let mlb = &board(REC_MLB, Sport::Baseball)[0];
        assert_eq!(mlb.note.as_deref(), Some("World Series - Game 2"));
        assert_eq!(mlb.season_type, Some(SeasonType::Postseason));
        // A conference title game is still the regular season on this feed.
        let cfb = board(REC_CFB, Sport::CollegeFootball);
        let title = gid(&cfb, "401869533");
        assert_eq!(
            title.note.as_deref(),
            Some("Edward Jones Big 12 Championship")
        );
        assert_eq!(title.season_type, Some(SeasonType::Regular));

        let note = |headline: &str| {
            let body = format!(
                r#"{{"events":[{{"id":"1","competitions":[{{"notes":[{{}},{{"headline":"{headline}"}}],"competitors":[
                    {{"homeAway":"home","score":"0","team":{{"id":"1","abbreviation":"LKS","displayName":"Lakeshire"}}}},
                    {{"homeAway":"away","score":"0","team":{{"id":"2","abbreviation":"ERU","displayName":"Ember Ridge"}}}}
                ]}}]}}]}}"#
            );
            board(&body, Sport::Hockey)[0].note.clone()
        };
        assert_eq!(
            note(" Round 1 - Game 7 ").as_deref(),
            Some("Round 1 - Game 7")
        );
        assert_eq!(note("  "), None);
        assert_eq!(note(&"x".repeat(NOTE_MAX_LEN + 1)), None);
    }

    #[test]
    fn each_board_names_its_league_from_the_feed() {
        // Home labels a league with the short name the board itself sends, not a name in code.
        for (body, sport, want) in [
            (REC_CFB, Sport::CollegeFootball, "NCAAF"),
            (REC_NFL, Sport::ProFootball, "NFL"),
            (REC_NBA, Sport::Basketball, "NBA"),
            (REC_NHL, Sport::Hockey, "NHL"),
            (REC_MLB, Sport::Baseball, "MLB"),
            (REC_SOCCER_1H, Sport::Soccer, "MLS"),
        ] {
            let games = board(body, sport);
            assert!(!games.is_empty());
            assert!(
                games.iter().all(|g| g.league.as_deref() == Some(want)),
                "{sport:?} board"
            );
        }
        // Only soccer uses it as the teams' group.
        let nfl = board(REC_NFL, Sport::ProFootball);
        assert!(nfl.iter().all(|g| g.home.conference.is_none()));
        // A board without a league block leaves it unset.
        let bare = r#"{"events":[{"id":"1","date":"2026-12-12T18:00Z","competitions":[{"competitors":[
            {"homeAway":"home","score":"0","team":{"id":"1","abbreviation":"LKS","displayName":"Lakeshire"}},
            {"homeAway":"away","score":"0","team":{"id":"2","abbreviation":"ERU","displayName":"Ember Ridge"}}
        ]}]}]}"#;
        assert!(board(bare, Sport::Hockey)
            .iter()
            .all(|g| g.league.is_none()));
    }

    #[test]
    fn recorded_college_football_summary_parses_drives_and_win_probability() {
        let up = EspnAdapter::new(true)
            .parse_plays("401869533", REC_SUMMARY)
            .unwrap();
        assert_eq!(up.plays.len(), 2);
        assert_eq!(up.plays[0].play_type, PlayType::Kickoff);
        assert_eq!(up.plays[0].offense, Some(Side::Home));
        assert_eq!(up.plays[0].period, 1);
        assert_eq!(up.plays[0].clock_secs, 15 * 60);
        let wp = up
            .win_probs
            .iter()
            .find(|w| w.play_id == "4018695333")
            .unwrap();
        assert!((wp.home - 0.5221).abs() < 1e-4);
    }

    #[test]
    fn a_football_summary_keeps_its_sport_whatever_keys_it_carries() {
        // Dec 10 audit E2: a basketball-looking key used to turn football into Basketball.
        const CFB: &str =
            include_str!("../../fixtures/espn/recorded/summary-detail-college-football.json");
        let body = CFB.replacen('{', "{\"fieldGoalPct\":\"1\",\"shotsTotal\":\"2\",", 1);
        let a = EspnAdapter::new(true);
        let college = a.parse_plays("401869533", &body).unwrap().detail.unwrap();
        assert_eq!(college.sport, Sport::CollegeFootball);
        let pro = a
            .parse_plays_for("401869533", Sport::ProFootball, &body)
            .unwrap()
            .detail
            .unwrap();
        assert_eq!(pro.sport, Sport::ProFootball);
    }

    #[test]
    fn the_team_list_keeps_a_club_that_is_not_on_today_board() {
        let mut a =
            EspnAdapter::new(true).with_sport_paths([(Sport::Hockey, "hockey/ice-club".into())]);
        let jobs = a.take_roster(0);
        assert!(jobs.iter().any(|(sport, req)| {
            *sport == Sport::CollegeFootball
                && req
                    .url
                    .contains("/football/college-football/teams?limit=1000&groups=80")
        }));
        assert!(jobs.iter().any(|(sport, req)| {
            *sport == Sport::Hockey && req.url.contains("/hockey/ice-club/teams?limit=1000")
        }));
        assert!(
            a.take_roster(1).is_empty(),
            "a list in flight is not asked twice"
        );
        let body = r#"{"sports":[{"leagues":[{"teams":[
            {"team":{"id":"99","abbreviation":"RMC","displayName":"Red Mesa","color":"8d3b2f","isActive":true,"logos":[{"href":"https://cdn.example.org/rmc.png","rel":["full"]}]}},
            {"team":{"id":"7","abbreviation":"ALL","displayName":"All Stars","isAllStar":true,"isActive":true}},
            {"team":{"id":"8","abbreviation":"OLD","displayName":"Old Club","isActive":false}}
        ]}]}]}"#;
        assert!(a.learn_roster(Sport::CollegeFootball, body));
        let catalog = a.catalog();
        assert_eq!(catalog.len(), 1);
        assert_eq!(catalog[0].name, "Red Mesa");
        assert_eq!(catalog[0].abbr, "RMC");
        assert_eq!(catalog[0].sport, Sport::CollegeFootball);
        assert_eq!(catalog[0].color, "#8d3b2f");
        assert_eq!(
            catalog[0].logo.as_deref(),
            Some("https://cdn.example.org/rmc.png")
        );
        assert!(
            a.take_roster(2).is_empty(),
            "a stored list is not fetched again"
        );

        let mut failed = EspnAdapter::new(true);
        let _ = failed.take_roster(0);
        assert!(!failed.learn_roster(Sport::CollegeFootball, "not json"));
        failed.roster_failed(Sport::CollegeFootball, 0);
        assert!(
            failed
                .take_roster(1)
                .iter()
                .all(|(sport, _)| *sport != Sport::CollegeFootball),
            "a bad list waits before it is asked again"
        );
        assert!(failed
            .take_roster(600_000)
            .iter()
            .any(|(sport, _)| *sport == Sport::CollegeFootball));
    }

    #[test]
    fn a_scoreboard_league_mark_is_learned_with_both_variants() {
        let a = EspnAdapter::new(true);
        let body = r#"{"leagues":[{"abbreviation":"GPL","name":"Gridiron Pro League","logos":[
            {"href":"https://cdn.example.org/leagues/500/gpl.png","rel":["full","default"]},
            {"href":"https://cdn.example.org/leagues/500-dark/gpl.png","rel":["full","dark"]}]}],
            "events":[]}"#;
        let mark = a
            .parse_league_mark(body, Sport::ProFootball)
            .expect("a mark");
        assert_eq!(mark.sport, Sport::ProFootball);
        assert_eq!(mark.label, "GPL");
        assert_eq!(mark.name, "Gridiron Pro League");
        assert_eq!(
            mark.logo.as_deref(),
            Some("https://cdn.example.org/leagues/500/gpl.png")
        );
        assert_eq!(
            mark.logo_dark.as_deref(),
            Some("https://cdn.example.org/leagues/500-dark/gpl.png")
        );
    }

    #[test]
    fn a_league_mark_needs_an_https_logo() {
        let a = EspnAdapter::new(true);
        let one = r#"{"leagues":[{"name":"Ice Club","logos":[{"href":"https://cdn.example.org/ice.png","rel":["full"]}]}]}"#;
        let mark = a.parse_league_mark(one, Sport::Hockey).expect("a mark");
        assert_eq!(mark.label, "Ice Club", "no short name: the full one");
        assert_eq!(mark.logo, mark.logo_dark, "one variant fills both");
        for body in [
            r#"{"leagues":[{"abbreviation":"X","logos":[{"href":"http://cdn.example.org/x.png"}]}]}"#,
            r#"{"leagues":[{"abbreviation":"X","logos":[]}]}"#,
            r#"{"leagues":[{"abbreviation":"X"}]}"#,
            r#"{"leagues":[]}"#,
            r#"{"events":[]}"#,
            "not json",
        ] {
            assert!(a.parse_league_mark(body, Sport::Hockey).is_none(), "{body}");
        }
    }

    #[test]
    fn the_scoreboard_still_parses_with_league_marks() {
        let a = EspnAdapter::new(true);
        let mut v: serde_json::Value = serde_json::from_str(SCOREBOARD).unwrap();
        v["leagues"] = serde_json::json!([{
            "abbreviation": "GPL",
            "logos": [{"href": "https://cdn.example.org/l.png", "rel": ["default"]}, {"bad": 1}]
        }]);
        let with_marks = v.to_string();
        let plain = a.parse_scoreboard(SCOREBOARD).unwrap();
        let marked = a.parse_scoreboard(&with_marks).unwrap();
        assert_eq!(plain.len(), marked.len());
        assert!(!marked.is_empty());
        let mark = a
            .parse_league_mark(&with_marks, Sport::CollegeFootball)
            .unwrap();
        assert_eq!(mark.logo.as_deref(), Some("https://cdn.example.org/l.png"));
    }
}
