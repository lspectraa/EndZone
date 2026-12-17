//! CollegeFootballData (CFBD) adapter — the default data source.
//!
//! Endpoints used (v2 API, bearer-token auth with the user's own key):
//! - `GET /scoreboard?classification=fbs` — one call for every game (live scoreboard tier).
//! - `GET /teams` — school abbreviations and alternate names, once per session.
//! - `GET /live/plays?gameId=` — live play-by-play (paid tier; may be cached up to ~5 s).
//! - `GET /metrics/wp?gameId=` — per-play home win probability.
//! - `GET /metrics/wp/pregame?year=&week=` — pregame win probability and spread.
//!
//! Field names follow the public API docs; parsing is tolerant (unknown fields ignored, most
//! fields optional) so small shape changes degrade gracefully. Tests use synthetic fixtures with
//! fictional teams.

use super::parse::{
    classify_play_type, derive_abbr, finalize_plays, parse_clock, parse_down_distance,
    parse_iso8601_ms, placeholder_color, side_of, team_color,
};
use super::{AdapterKind, DataAdapter, DataError, PlaysUpdate, SlateQuery};
use crate::http::{encode_query, CallKind, Header, HttpRequest};
use crate::model::{
    Broadcast, CatalogTeam, Game, GameStatus, Millis, Play, Pregame, SeasonType, Side, Situation,
    Sport, Team, WinProb, WinProbPoint,
};
use crate::secret::Secret;
use serde::Deserialize;
use std::collections::BTreeMap;

pub const DEFAULT_BASE_URL: &str = "https://api.collegefootballdata.com";

/// One school from `GET /teams`: the abbreviation the scoreboard may omit, and
/// the other names a catalog might use.
#[derive(Debug, Clone, Default)]
struct RosterEntry {
    abbr: Option<String>,
    aliases: Vec<String>,
    /// "Tigers". News matching counts shared mascots.
    mascot: String,
}

#[derive(Debug, Clone, Default)]
struct Roster {
    by_id: BTreeMap<String, RosterEntry>,
    by_name: BTreeMap<String, RosterEntry>,
    /// Every school from `/teams`, including ones with no game today.
    teams: Vec<CatalogTeam>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RosterFetch {
    Idle,
    InFlight,
    Ready,
    /// Don't ask again until this time. `u64::MAX` means not again this session.
    Wait(Millis),
}

#[derive(Debug, Clone)]
pub struct CfbdAdapter {
    base_url: String,
    api_key: Secret,
    classification: String,
    roster: Roster,
    roster_fetch: RosterFetch,
}

impl CfbdAdapter {
    pub fn new(api_key: Secret) -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.into(),
            api_key,
            classification: "fbs".into(),
            roster: Roster::default(),
            roster_fetch: RosterFetch::Idle,
        }
    }

    pub fn with_base_url(mut self, base: impl Into<String>) -> Self {
        self.base_url = base.into().trim_end_matches('/').to_string();
        self
    }

    fn get(&self, kind: CallKind, path_and_query: &str) -> HttpRequest {
        let req = HttpRequest::get(kind, format!("{}{}", self.base_url, path_and_query));
        if self.api_key.is_empty() {
            req
        } else {
            req.with_header(Header::sensitive(
                "Authorization",
                Secret::new(format!("Bearer {}", self.api_key.expose())),
            ))
        }
    }
}

// ---------- wire types ----------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SbGame {
    id: serde_json::Value,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    period: Option<u8>,
    #[serde(default)]
    clock: Option<String>,
    #[serde(default)]
    situation: Option<String>,
    #[serde(default)]
    possession: Option<String>,
    #[serde(default)]
    last_play: Option<String>,
    #[serde(default)]
    tv: Option<String>,
    /// Kickoff, when the feed has one. Ignored when `start_time_tbd` is set.
    #[serde(default)]
    start_date: Option<String>,
    /// The feed spells the acronym in capitals: `startTimeTBD`.
    #[serde(default, rename = "startTimeTBD", alias = "startTimeTbd")]
    start_time_tbd: Option<bool>,
    home_team: SbTeam,
    away_team: SbTeam,
    #[serde(default)]
    betting: Option<SbBetting>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SbTeam {
    #[serde(default)]
    id: Option<serde_json::Value>,
    name: String,
    #[serde(default)]
    abbreviation: Option<String>,
    #[serde(default)]
    points: Option<u16>,
    #[serde(default, alias = "rank")]
    ranking: Option<u8>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    logo: Option<String>,
    #[serde(default)]
    logos: Vec<String>,
    #[serde(default)]
    conference: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfbdTeamRow {
    #[serde(default)]
    id: Option<serde_json::Value>,
    #[serde(default)]
    school: String,
    #[serde(default)]
    abbreviation: Option<String>,
    #[serde(default)]
    alternate_names: Vec<String>,
    #[serde(default)]
    mascot: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    logos: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SbBetting {
    #[serde(default)]
    spread: Option<f32>,
    #[serde(default)]
    home_win_probability: Option<f32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LiveGame {
    #[serde(default)]
    possession: Option<String>,
    #[serde(default)]
    down: Option<u8>,
    #[serde(default)]
    distance: Option<u8>,
    #[serde(default)]
    yards_to_goal: Option<u8>,
    #[serde(default)]
    teams: Vec<LiveTeam>,
    #[serde(default)]
    drives: Vec<LiveDrive>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LiveTeam {
    #[serde(default)]
    team_id: Option<serde_json::Value>,
    #[serde(default)]
    team: Option<String>,
    home_away: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LiveDrive {
    #[serde(default)]
    plays: Vec<LivePlay>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LivePlay {
    id: serde_json::Value,
    #[serde(default)]
    home_score: u16,
    #[serde(default)]
    away_score: u16,
    #[serde(default)]
    period: u8,
    #[serde(default)]
    clock: Option<String>,
    #[serde(default)]
    wall_clock: Option<String>,
    #[serde(default)]
    team_id: Option<serde_json::Value>,
    #[serde(default)]
    team: Option<String>,
    #[serde(default)]
    down: Option<u8>,
    #[serde(default)]
    distance: Option<u8>,
    #[serde(default)]
    yards_to_goal: Option<u8>,
    #[serde(default)]
    play_type: Option<String>,
    #[serde(default)]
    play_text: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WpRow {
    #[serde(default)]
    play_id: Option<serde_json::Value>,
    #[serde(default)]
    play_number: Option<u32>,
    home_win_probability: f32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PregameRow {
    game_id: serde_json::Value,
    #[serde(default)]
    spread: Option<f32>,
    home_win_probability: f32,
    /// "regular" or "postseason".
    #[serde(default)]
    season_type: Option<String>,
}

fn id_string(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn team_from(t: &SbTeam) -> Team {
    let id =
        t.id.as_ref()
            .map(id_string)
            .unwrap_or_else(|| t.name.clone());
    let given = t.color.clone().filter(|c| c.starts_with('#'));
    Team {
        abbr: t
            .abbreviation
            .clone()
            .filter(|a| !a.is_empty())
            .unwrap_or_else(|| derive_abbr(&t.name)),
        color: given.clone().unwrap_or_else(|| placeholder_color(&id)),
        name: t.name.clone(),
        rank: t.ranking.filter(|r| (1..=25).contains(r)),
        short_name: String::new(),
        aliases: Vec::new(),
        logo: cfbd_logo(t),
        id,
        conference: t.conference.clone().filter(|c| !c.is_empty()),
        alternate_color: None,
        color_missing: given.is_none(),
        // The school is the name; `/teams` adds the mascot (`apply_roster`).
        location: String::new(),
        mascot: String::new(),
    }
}

fn apply_roster(team: &mut Team, roster: &Roster) {
    let entry = roster
        .by_id
        .get(&team.id)
        .or_else(|| roster.by_name.get(&team.name.to_lowercase()));
    let Some(entry) = entry else {
        return;
    };
    if let Some(abbr) = entry.abbr.as_deref().filter(|a| !a.is_empty()) {
        let derived = derive_abbr(&team.name);
        if team.abbr.is_empty() || team.abbr.eq_ignore_ascii_case(&derived) {
            team.abbr = abbr.to_string();
        }
    }
    if team.mascot.is_empty() {
        team.mascot = entry.mascot.clone();
    }
    team.aliases = entry
        .aliases
        .iter()
        .map(|a| a.trim().to_string())
        .filter(|a| {
            !a.is_empty()
                && !a.eq_ignore_ascii_case(&team.name)
                && !a.eq_ignore_ascii_case(&team.abbr)
                && !a.eq_ignore_ascii_case(&team.short_name)
        })
        .collect();
}

fn roster_from(body: &str) -> Result<Roster, DataError> {
    let rows: Vec<CfbdTeamRow> =
        serde_json::from_str(body).map_err(DataError::json("CFBD teams"))?;
    let mut roster = Roster::default();
    for row in rows {
        let school = row.school.trim();
        if school.is_empty() && row.id.is_none() {
            continue;
        }
        let mascot = row.mascot.unwrap_or_default();
        let abbr = row.abbreviation.filter(|a| !a.trim().is_empty());
        let aliases = row
            .alternate_names
            .into_iter()
            .map(|a| a.trim().to_string())
            .filter(|a| {
                let same_abbr = abbr.as_deref().is_some_and(|b| a.eq_ignore_ascii_case(b));
                !a.is_empty()
                    && !a.eq_ignore_ascii_case(school)
                    && !same_abbr
                    && !a.eq_ignore_ascii_case(mascot.trim())
            })
            .collect();
        let entry = RosterEntry {
            abbr,
            aliases,
            mascot: mascot.trim().to_string(),
        };
        if let Some(id) = row.id.as_ref() {
            let key = id_string(id);
            if !key.is_empty() {
                roster.by_id.insert(key.clone(), entry.clone());
                if !school.is_empty() && !roster.teams.iter().any(|t| t.id == key) {
                    let abbr = entry
                        .abbr
                        .clone()
                        .filter(|a| !a.is_empty())
                        .unwrap_or_else(|| derive_abbr(school));
                    roster.teams.push(CatalogTeam {
                        id: key,
                        name: school.to_string(),
                        abbr,
                        sport: Sport::CollegeFootball,
                        color: team_color(row.color.as_deref(), school),
                        logo: catalog_logo(&row.logos),
                        location: school.to_string(),
                        mascot: entry.mascot.clone(),
                    });
                }
            }
        }
        if !school.is_empty() {
            roster.by_name.insert(school.to_lowercase(), entry);
        }
    }
    roster
        .teams
        .sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    Ok(roster)
}

/// Dark-background logo when one is listed, else the first https logo.
fn catalog_logo(logos: &[String]) -> Option<String> {
    let https = |u: &str| crate::data::parse::https_logo(Some(u));
    logos
        .iter()
        .filter(|u| u.to_ascii_lowercase().contains("dark"))
        .find_map(|u| https(u))
        .or_else(|| logos.iter().find_map(|u| https(u)))
}

/// The team logo when the response carries one: a `logos` entry drawn for dark backgrounds
/// (CFBD lists `[light, dark]`), else `logo`, else the first https entry.
fn cfbd_logo(t: &SbTeam) -> Option<String> {
    let https = |u: &str| crate::data::parse::https_logo(Some(u));
    t.logos
        .iter()
        .filter(|u| u.to_ascii_lowercase().contains("dark"))
        .find_map(|u| https(u))
        .or_else(|| t.logo.as_deref().and_then(https))
        .or_else(|| t.logos.iter().find_map(|u| https(u)))
}

fn status_from(s: Option<&str>, period: u8, clock: u32) -> GameStatus {
    match s.unwrap_or("").to_ascii_lowercase().as_str() {
        "completed" | "final" | "post" => GameStatus::Final,
        "halftime" => GameStatus::Halftime,
        "in_progress" | "inprogress" | "live" | "in" => {
            if period == 2 && clock == 0 {
                GameStatus::Halftime
            } else {
                GameStatus::InProgress
            }
        }
        _ => GameStatus::Scheduled,
    }
}

fn possession_side(p: Option<&str>, home: &Team, away: &Team) -> Option<Side> {
    let p = p?.trim();
    match p.to_ascii_lowercase().as_str() {
        "home" => Some(Side::Home),
        "away" => Some(Side::Away),
        _ => side_of(
            p,
            &[&home.id, &home.name, &home.abbr],
            &[&away.id, &away.name, &away.abbr],
        ),
    }
}

impl DataAdapter for CfbdAdapter {
    fn kind(&self) -> AdapterKind {
        AdapterKind::Cfbd
    }

    fn is_configured(&self) -> bool {
        !self.api_key.is_empty()
    }

    fn scoreboard_request(&self, _q: &SlateQuery) -> HttpRequest {
        self.get(
            CallKind::Scoreboard,
            &format!(
                "/scoreboard?classification={}",
                encode_query(&self.classification)
            ),
        )
    }

    fn parse_scoreboard(&self, body: &str) -> Result<Vec<Game>, DataError> {
        let rows: Vec<SbGame> =
            serde_json::from_str(body).map_err(DataError::json("CFBD scoreboard"))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let mut home = team_from(&r.home_team);
                let mut away = team_from(&r.away_team);
                apply_roster(&mut home, &self.roster);
                apply_roster(&mut away, &self.roster);
                let period = r.period.unwrap_or(0);
                let clock_secs = r.clock.as_deref().and_then(parse_clock).unwrap_or(0);
                let status = status_from(r.status.as_deref(), period, clock_secs);
                let possession = possession_side(r.possession.as_deref(), &home, &away);
                let off_abbr = possession.map(|s| match s {
                    Side::Home => home.abbr.as_str(),
                    Side::Away => away.abbr.as_str(),
                });
                let mut situation = Situation {
                    possession,
                    ..Default::default()
                };
                if let Some(dd) = r
                    .situation
                    .as_deref()
                    .and_then(|t| parse_down_distance(t, off_abbr))
                {
                    situation.down = Some(dd.down);
                    situation.distance = dd.distance;
                    situation.goal_to_go = dd.goal_to_go;
                    situation.yards_to_goal = dd.yards_to_goal;
                }
                let pregame = r.betting.as_ref().and_then(|b| {
                    b.home_win_probability.map(|wp| Pregame {
                        game_id: id_string(&r.id),
                        home_wp: wp,
                        spread: b.spread,
                        season_type: None,
                    })
                });
                Game {
                    id: id_string(&r.id),
                    sport: Sport::CollegeFootball,
                    home_score: r.home_team.points.unwrap_or(0),
                    away_score: r.away_team.points.unwrap_or(0),
                    home,
                    away,
                    status,
                    period,
                    clock_secs,
                    situation,
                    win_prob: None,
                    pregame,
                    broadcasts: r
                        .tv
                        .filter(|t| !t.trim().is_empty())
                        .map(|name| vec![Broadcast { name }])
                        .unwrap_or_default(),
                    last_play_text: r.last_play,
                    starts_at: if r.start_time_tbd == Some(true) {
                        None
                    } else {
                        r.start_date.as_deref().and_then(parse_iso8601_ms)
                    },
                    baseball: None,
                    season_type: None,
                    soccer: None,
                    team_stats: Vec::new(),
                    league: None,
                }
            })
            .collect())
    }

    fn plays_request(&self, game_id: &str) -> Option<HttpRequest> {
        Some(self.get(
            CallKind::Plays,
            &format!("/live/plays?gameId={}", encode_query(game_id)),
        ))
    }

    fn parse_plays(&self, game_id: &str, body: &str) -> Result<PlaysUpdate, DataError> {
        let live: LiveGame =
            serde_json::from_str(body).map_err(DataError::json("CFBD live plays"))?;
        let ids = |side: &str| -> Vec<String> {
            live.teams
                .iter()
                .filter(|t| t.home_away.eq_ignore_ascii_case(side))
                .flat_map(|t| {
                    [
                        t.team_id.as_ref().map(id_string).unwrap_or_default(),
                        t.team.clone().unwrap_or_default(),
                    ]
                })
                .collect()
        };
        let home_ids = ids("home");
        let away_ids = ids("away");
        let h: Vec<&str> = home_ids.iter().map(String::as_str).collect();
        let a: Vec<&str> = away_ids.iter().map(String::as_str).collect();
        let side = |team_id: &Option<serde_json::Value>, team: &Option<String>| {
            team_id
                .as_ref()
                .map(id_string)
                .and_then(|t| side_of(&t, &h, &a))
                .or_else(|| team.as_deref().and_then(|t| side_of(t, &h, &a)))
        };

        let mut plays = Vec::new();
        let mut seq = 0u32;
        for d in &live.drives {
            for p in &d.plays {
                seq += 1;
                let label = p.play_type.clone().unwrap_or_default();
                plays.push(Play {
                    id: id_string(&p.id),
                    game_id: game_id.to_string(),
                    seq,
                    period: p.period,
                    clock_secs: p.clock.as_deref().and_then(parse_clock).unwrap_or(0),
                    play_type: classify_play_type(&label),
                    offense: side(&p.team_id, &p.team),
                    down: p.down.filter(|d| (1..=4).contains(d)),
                    distance: p.distance,
                    yards_to_goal: p.yards_to_goal,
                    home_score: p.home_score,
                    away_score: p.away_score,
                    text: p.play_text.clone().unwrap_or(label),
                    wallclock: p.wall_clock.as_deref().and_then(parse_iso8601_ms),
                    change_of_possession: false,
                });
            }
        }
        finalize_plays(&mut plays);

        let possession = live.possession.as_deref().and_then(|p| match p {
            "home" => Some(Side::Home),
            "away" => Some(Side::Away),
            other => side_of(other, &h, &a),
        });
        let situation = Some(Situation {
            possession,
            down: live.down.filter(|d| (1..=4).contains(d)),
            distance: live.distance,
            goal_to_go: matches!((live.distance, live.yards_to_goal), (Some(d), Some(y)) if d >= y),
            yards_to_goal: live.yards_to_goal,
            is_red_zone: false,
            is_try: false,
        });
        Ok(PlaysUpdate {
            plays,
            win_probs: vec![],
            situation,
            detail: None,
        })
    }

    fn win_prob_request(&self, game_id: &str) -> Option<HttpRequest> {
        Some(self.get(
            CallKind::WinProb,
            &format!("/metrics/wp?gameId={}", encode_query(game_id)),
        ))
    }

    fn parse_win_prob(&self, game_id: &str, body: &str) -> Result<Vec<WinProbPoint>, DataError> {
        let rows: Vec<WpRow> = serde_json::from_str(body).map_err(DataError::json("CFBD wp"))?;
        let mut out: Vec<WinProbPoint> = rows
            .into_iter()
            .enumerate()
            .map(|(i, r)| WinProbPoint {
                game_id: game_id.to_string(),
                play_id: r.play_id.as_ref().map(id_string).unwrap_or_default(),
                play_number: r.play_number.unwrap_or(i as u32 + 1),
                home: WinProb::new(r.home_win_probability).home,
            })
            .collect();
        out.sort_by_key(|p| p.play_number);
        Ok(out)
    }

    fn take_discovery(&mut self, now: Millis) -> Vec<HttpRequest> {
        if !self.is_configured() {
            return Vec::new();
        }
        let due = match self.roster_fetch {
            RosterFetch::Idle => true,
            RosterFetch::Wait(at) => now >= at,
            RosterFetch::InFlight | RosterFetch::Ready => false,
        };
        if !due {
            return Vec::new();
        }
        self.roster_fetch = RosterFetch::InFlight;
        vec![self.get(CallKind::Scoreboard, "/teams")]
    }

    fn learn_discovery(&mut self, url: &str, body: &str) -> bool {
        let path = url.trim_end_matches('/');
        if !path.ends_with("/teams") {
            return false;
        }
        match roster_from(body) {
            Ok(roster) => {
                self.roster = roster;
                self.roster_fetch = RosterFetch::Ready;
                true
            }
            Err(_) => {
                self.roster_fetch = RosterFetch::Wait(u64::MAX);
                false
            }
        }
    }

    fn discovery_failed(&mut self, now: Millis) {
        if self.roster_fetch == RosterFetch::InFlight {
            self.roster_fetch = RosterFetch::Wait(now.saturating_add(600_000));
        }
    }

    fn catalog(&self) -> Vec<CatalogTeam> {
        self.roster.teams.clone()
    }

    fn catalog_len(&self) -> usize {
        self.roster.teams.len()
    }

    fn pregame_request(&self, q: &SlateQuery) -> Option<HttpRequest> {
        let mut path = format!("/metrics/wp/pregame?year={}", q.year);
        if let Some(w) = q.week {
            path.push_str(&format!("&week={w}"));
        }
        Some(self.get(CallKind::Pregame, &path))
    }

    fn parse_pregame(&self, body: &str) -> Result<Vec<Pregame>, DataError> {
        let rows: Vec<PregameRow> =
            serde_json::from_str(body).map_err(DataError::json("CFBD pregame wp"))?;
        Ok(rows
            .into_iter()
            .map(|r| Pregame {
                game_id: id_string(&r.game_id),
                home_wp: WinProb::new(r.home_win_probability).home,
                spread: r.spread,
                season_type: r.season_type.as_deref().and_then(SeasonType::from_label),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::PlayType;

    const SCOREBOARD: &str = include_str!("../../fixtures/cfbd/scoreboard.json");
    const LIVE_PLAYS: &str = include_str!("../../fixtures/cfbd/live_plays.json");
    const WP: &str = include_str!("../../fixtures/cfbd/wp.json");
    const PREGAME: &str = include_str!("../../fixtures/cfbd/pregame_wp.json");

    fn adapter() -> CfbdAdapter {
        CfbdAdapter::new(Secret::new("test-key-not-real"))
    }

    #[test]
    fn requests_carry_redacted_auth() {
        let a = adapter();
        let q = SlateQuery {
            year: 2026,
            week: Some(12),
            date: None,
        };
        let r = a.scoreboard_request(&q);
        assert_eq!(
            r.url,
            "https://api.collegefootballdata.com/scoreboard?classification=fbs"
        );
        let auth = r
            .headers
            .iter()
            .find(|h| h.name == "Authorization")
            .unwrap();
        assert!(auth.is_sensitive());
        assert_eq!(auth.value(), "Bearer test-key-not-real");
        assert!(!format!("{r:?}").contains("test-key-not-real"));
        assert!(a
            .plays_request("901")
            .unwrap()
            .url
            .ends_with("/live/plays?gameId=901"));
        assert!(a
            .win_prob_request("901")
            .unwrap()
            .url
            .ends_with("/metrics/wp?gameId=901"));
        assert!(a
            .pregame_request(&q)
            .unwrap()
            .url
            .ends_with("/metrics/wp/pregame?year=2026&week=12"));
        assert!(a.is_configured());
        assert!(!CfbdAdapter::new(Secret::default()).is_configured());
    }

    #[test]
    fn parses_scoreboard() {
        let games = adapter().parse_scoreboard(SCOREBOARD).unwrap();
        assert_eq!(games.len(), 6);
        let g = games.iter().find(|g| g.id == "901").unwrap();
        assert_eq!(g.away.abbr, "CWT");
        assert_eq!(g.home.abbr, "IWS");
        assert_eq!(g.away.rank, Some(9));
        assert_eq!((g.away_score, g.home_score), (17, 20));
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!((g.period, g.clock_secs), (4, 131));
        assert_eq!(g.situation.possession, Some(Side::Away));
        assert_eq!(g.situation.down, Some(1));
        assert!(g.situation.goal_to_go);
        assert_eq!(g.situation.yards_to_goal, Some(4));
        assert!(g.situation.in_red_zone());
        assert_eq!(g.broadcasts[0].name, "Ch 4.1");
        assert_eq!(g.home.conference.as_deref(), Some("Lakes Conference"));
        assert_eq!(g.away.conference.as_deref(), Some("Ridge Conference"));
        assert_eq!(g.starts_at, parse_iso8601_ms("2026-11-14T21:30:00.000Z"));
        assert!(games
            .iter()
            .find(|g| g.id == "902")
            .unwrap()
            .starts_at
            .is_none());

        let half = games.iter().find(|g| g.id == "905").unwrap();
        assert_eq!(half.status, GameStatus::Halftime);
        let fin = games.iter().find(|g| g.id == "906").unwrap();
        assert_eq!(fin.status, GameStatus::Final);
        // Missing abbreviation falls back to a derived one.
        let upset = games.iter().find(|g| g.id == "903").unwrap();
        assert_eq!(upset.home.abbr, "LAK");
        let pg = upset.pregame.as_ref().unwrap();
        assert!((pg.home_wp - 0.09).abs() < 1e-6);
        assert_eq!(pg.spread, Some(24.0));
    }

    #[test]
    fn a_tbd_kickoff_is_not_a_time() {
        let body = r#"[{
          "id": 1, "status": "scheduled", "startDate": "2026-11-14T21:30:00.000Z",
          "startTimeTBD": true,
          "homeTeam": { "name": "Lakeshire", "abbreviation": "LKS" },
          "awayTeam": { "name": "Coldwater Tech", "abbreviation": "CWT" }
        }]"#;
        let games = adapter().parse_scoreboard(body).unwrap();
        assert_eq!(games[0].status, GameStatus::Scheduled);
        assert!(games[0].starts_at.is_none());
    }

    #[test]
    fn parse_scoreboard_reads_team_conference() {
        let body = r#"[{
          "id": 1, "status": "in_progress", "period": 2, "clock": "05:00",
          "homeTeam": { "name": "Lakeshire", "abbreviation": "LKS", "conference": "Lakes Conference" },
          "awayTeam": { "name": "Coldwater Tech", "abbreviation": "CWT" }
        }]"#;
        let games = adapter().parse_scoreboard(body).unwrap();
        assert_eq!(
            games[0].home.conference.as_deref(),
            Some("Lakes Conference")
        );
        assert_eq!(games[0].away.conference, None);
    }

    #[test]
    fn an_https_logo_is_kept_and_a_local_one_is_dropped() {
        let body = r#"[
          { "id": 1, "status": "final", "period": 4, "clock": "00:00",
            "homeTeam": { "id": 1, "name": "Lakeshire", "abbreviation": "LKS", "points": 24,
              "logos": ["http://cdn.example.org/no.png", "https://cdn.example.org/lks.png"] },
            "awayTeam": { "id": 2, "name": "Coldwater Tech", "abbreviation": "CWT", "points": 17,
              "logo": "https://127.0.0.1/cwt.png" } }
        ]"#;
        let games = adapter().parse_scoreboard(body).unwrap();
        assert_eq!(
            games[0].home.logo.as_deref(),
            Some("https://cdn.example.org/lks.png")
        );
        assert!(games[0].away.logo.is_none());
    }

    #[test]
    fn prefers_the_dark_logo_when_listed() {
        let body = r#"[
          { "id": 1, "status": "in_progress", "period": 2, "clock": "05:00",
            "homeTeam": { "id": 1, "name": "Lakeshire", "abbreviation": "LKS", "points": 7,
              "logos": ["https://cdn.example.org/lks/1.png", "https://cdn.example.org/lks/1-dark.png"] },
            "awayTeam": { "id": 2, "name": "Coldwater Tech", "abbreviation": "CWT", "points": 3 } }
        ]"#;
        let games = adapter().parse_scoreboard(body).unwrap();
        assert_eq!(
            games[0].home.logo.as_deref(),
            Some("https://cdn.example.org/lks/1-dark.png")
        );
        assert!(games[0].away.logo.is_none());
    }

    #[test]
    fn the_teams_list_supplies_an_abbreviation_and_alternate_names() {
        let mut a = adapter();
        let jobs = a.take_discovery(0);
        assert_eq!(jobs.len(), 1);
        assert!(jobs[0].url.ends_with("/teams"));
        assert!(a.take_discovery(1).is_empty(), "one roster fetch at a time");
        let teams = r#"[
            {"id":30,"school":"USC","abbreviation":"USC","mascot":"Trojans","alternateNames":["Southern California","Southern Cal","USC","Trojans"]},
            {"id":9,"school":"Lakeshire","abbreviation":"LAK","alternateNames":[]}
        ]"#;
        assert!(a.learn_discovery(&jobs[0].url, teams));
        assert!(
            a.take_discovery(2).is_empty(),
            "a learned roster is not fetched again"
        );
        let catalog = a.catalog();
        assert_eq!(
            catalog.len(),
            2,
            "both schools, whether or not they play today"
        );
        assert!(catalog
            .iter()
            .any(|t| t.id == "30" && t.name == "USC" && t.abbr == "USC"));
        assert!(catalog.iter().any(|t| t.id == "9" && t.name == "Lakeshire"));
        let board = r#"[{
            "id":1,"status":"in_progress","period":1,"clock":"12:00",
            "homeTeam":{"id":9,"name":"Lakeshire","points":0},
            "awayTeam":{"id":30,"name":"USC","points":0}
        }]"#;
        let games = a.parse_scoreboard(board).unwrap();
        assert_eq!(games[0].away.abbr, "USC");
        assert_eq!(
            games[0].away.aliases,
            vec![
                "Southern California".to_string(),
                "Southern Cal".to_string()
            ]
        );
        assert_eq!(games[0].home.abbr, "LAK");
        assert!(games[0].home.aliases.is_empty());

        let named = r#"[{
            "id":2,"status":"in_progress","period":2,"clock":"10:00",
            "homeTeam":{"id":9,"name":"Lakeshire","abbreviation":"LAK","points":7},
            "awayTeam":{"id":30,"name":"Southern California","points":3}
        }]"#;
        let games = a.parse_scoreboard(named).unwrap();
        assert_eq!(games[0].away.abbr, "USC");
        assert!(games[0].away.aliases.iter().any(|s| s == "Southern Cal"));
    }

    #[test]
    fn parses_live_plays() {
        let up = adapter().parse_plays("901", LIVE_PLAYS).unwrap();
        assert_eq!(up.plays.len(), 6);
        let first = &up.plays[0];
        assert_eq!(first.play_type, PlayType::Rush);
        assert_eq!(first.offense, Some(Side::Away));
        assert_eq!(first.yards_to_goal, Some(31));
        assert_eq!(
            first.wallclock,
            parse_iso8601_ms("2026-11-14T23:41:05.000Z")
        );
        let td = up
            .plays
            .iter()
            .find(|p| p.play_type == PlayType::Touchdown)
            .unwrap();
        assert_eq!((td.away_score, td.home_score), (23, 20));
        assert!(
            td.change_of_possession,
            "a touchdown is followed by the other team's possession"
        );
        let sit = up.situation.unwrap();
        assert_eq!(sit.possession, Some(Side::Home));
        assert_eq!(sit.yards_to_goal, Some(75));
    }

    #[test]
    fn parses_win_probability() {
        let wp = adapter().parse_win_prob("901", WP).unwrap();
        assert_eq!(wp.len(), 4);
        assert!(wp.windows(2).all(|w| w[0].play_number < w[1].play_number));
        assert!((wp[3].home - 0.12).abs() < 1e-6);
    }

    #[test]
    fn parses_pregame() {
        let pg = adapter().parse_pregame(PREGAME).unwrap();
        assert_eq!(pg.len(), 2);
        assert_eq!(pg[0].game_id, "903");
        assert_eq!(pg[0].spread, Some(24.0));
    }

    #[test]
    fn bad_json_is_an_error_not_a_panic() {
        let e = adapter().parse_scoreboard("{not json").unwrap_err();
        assert!(e.to_string().contains("CFBD scoreboard"));
    }
}
