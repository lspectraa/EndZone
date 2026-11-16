//! ESPN site API adapter — **opt-in, off by default, personal use only.**
//!
//! The site API is undocumented and the provider's terms of use restrict automated access, so the
//! app never enables this adapter by itself; the user has to switch it on in Settings, where it is
//! labelled "personal use only". It is useful because the scoreboard carries an explicit red-zone
//! flag and a live win probability per game.
//!
//! - `GET {base}/scoreboard?dates=YYYYMMDD` — every game, with `situation` and win probability.
//! - `GET {base}/summary?event={id}` — drives with plays, and per-play win probability.
//!
//! The same scoreboard shape covers college football, pro football, hockey, and basketball.
//! Each sport is polled on its own path and tagged, so the director uses that sport's periods.

use super::parse::{
    classify_play_type, finalize_plays, parse_clock, parse_iso8601_ms, placeholder_color,
};
use super::{AdapterKind, DataAdapter, DataError, PlaysUpdate, SlateQuery};
use crate::http::{encode_query, CallKind, HttpRequest};
use crate::model::{
    Broadcast, Game, GameStatus, Play, Pregame, Side, Situation, Sport, Team, WinProb, WinProbPoint,
};
use serde::Deserialize;

pub const DEFAULT_BASE_URL: &str =
    "https://site.api.espn.com/apis/site/v2/sports/football/college-football";

/// Shown wherever the adapter can be enabled.
pub const PERSONAL_USE_NOTICE: &str =
    "Personal use only. Undocumented API; the provider's terms of use restrict automated access.";

#[derive(Debug, Clone)]
pub struct EspnAdapter {
    base_url: String,
    /// Must be explicitly enabled by the user.
    enabled: bool,
}

impl EspnAdapter {
    pub fn new(enabled: bool) -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.into(),
            enabled,
        }
    }

    pub fn with_base_url(mut self, base: impl Into<String>) -> Self {
        self.base_url = base.into().trim_end_matches('/').to_string();
        self
    }

    /// Site root above the sport path, so one adapter can request every sport.
    fn sports_root(&self) -> String {
        let b = self.base_url.trim_end_matches('/');
        for suffix in [
            "/football/college-football",
            "/football/nfl",
            "/hockey/nhl",
            "/basketball/nba",
        ] {
            if let Some(root) = b.strip_suffix(suffix) {
                return root.to_string();
            }
        }
        b.to_string()
    }
}

fn board_path(sport: Sport) -> &'static str {
    match sport {
        Sport::CollegeFootball => "football/college-football",
        Sport::ProFootball => "football/nfl",
        Sport::Hockey => "hockey/nhl",
        Sport::Basketball => "basketball/nba",
    }
}

// ---------- wire types ----------

#[derive(Debug, Deserialize)]
struct Scoreboard {
    #[serde(default)]
    events: Vec<Event>,
}

#[derive(Debug, Deserialize)]
struct Event {
    id: String,
    #[serde(default)]
    competitions: Vec<Competition>,
}

#[derive(Debug, Deserialize)]
struct Competition {
    #[serde(default)]
    status: Option<Status>,
    #[serde(default)]
    competitors: Vec<Competitor>,
    #[serde(default)]
    situation: Option<EspnSituation>,
    #[serde(default)]
    broadcasts: Vec<EspnBroadcast>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Status {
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
/// until the next period starts. That gap is an intermission, not a live period.
fn status_of(kind: &StatusType) -> GameStatus {
    let name = kind.name.as_str();
    let blob = format!(
        "{} {} {}",
        name.to_ascii_lowercase(),
        kind.detail.to_ascii_lowercase(),
        kind.short_detail.to_ascii_lowercase()
    );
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
        return GameStatus::Intermission;
    }
    if kind.state == "in" {
        GameStatus::InProgress
    } else {
        GameStatus::Scheduled
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competitor {
    home_away: String,
    #[serde(default)]
    score: Option<String>,
    team: EspnTeam,
    #[serde(default)]
    curated_rank: Option<Rank>,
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
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    logo: Option<String>,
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
}

#[derive(Debug, Deserialize)]
struct LastPlay {
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    probability: Option<Probability>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Probability {
    home_win_percentage: f32,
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
    #[serde(default)]
    winprobability: Vec<SummaryWp>,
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

fn team_of(c: &Competitor) -> Team {
    let color = c
        .team
        .color
        .as_deref()
        .filter(|c| c.len() == 6 && c.chars().all(|ch| ch.is_ascii_hexdigit()))
        .map(|c| format!("#{}", c.to_ascii_lowercase()))
        .unwrap_or_else(|| placeholder_color(&c.team.id));
    let full = c.team.display_name.trim();
    let nick = {
        let short = c.team.short_display_name.trim();
        let name = c.team.name.trim();
        let pick = if short.len() >= 4 { short } else { name };
        if pick.len() >= 4 && !pick.eq_ignore_ascii_case(full) {
            pick.to_string()
        } else {
            String::new()
        }
    };
    Team {
        id: c.team.id.clone(),
        abbr: c.team.abbreviation.clone(),
        name: c.team.display_name.clone(),
        color,
        rank: c
            .curated_rank
            .as_ref()
            .and_then(|r| r.current)
            .filter(|r| (1..=25).contains(r)),
        short_name: nick,
        logo: https_logo(c.team.logo.as_deref()),
    }
}

fn https_logo(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.starts_with("https://") && s.len() < 300 && !s.chars().any(char::is_whitespace) {
        Some(s.to_string())
    } else {
        None
    }
}

impl DataAdapter for EspnAdapter {
    fn kind(&self) -> AdapterKind {
        AdapterKind::Espn
    }

    fn is_configured(&self) -> bool {
        self.enabled
    }

    fn scoreboard_request(&self, q: &SlateQuery) -> HttpRequest {
        let mut url = format!("{}/scoreboard", self.base_url);
        if let Some(d) = &q.date {
            url.push_str(&format!("?dates={}", encode_query(d)));
        }
        HttpRequest::get(CallKind::Scoreboard, url)
    }

    fn scoreboard_requests(&self, q: &SlateQuery) -> Vec<(Sport, HttpRequest)> {
        let date = q
            .date
            .as_deref()
            .map(|d| format!("?dates={}", encode_query(d)))
            .unwrap_or_default();
        let root = self.sports_root();
        [
            Sport::CollegeFootball,
            Sport::ProFootball,
            Sport::Hockey,
            Sport::Basketball,
        ]
        .into_iter()
        .map(|sport| {
            let url = format!("{}/{}/scoreboard{date}", root, board_path(sport));
            (sport, HttpRequest::get(CallKind::Scoreboard, url))
        })
        .collect()
    }

    fn parse_scoreboard(&self, body: &str) -> Result<Vec<Game>, DataError> {
        let sb: Scoreboard =
            serde_json::from_str(body).map_err(DataError::json("ESPN scoreboard"))?;
        let mut games = Vec::new();
        for ev in sb.events {
            let Some(comp) = ev.competitions.into_iter().next() else {
                continue;
            };
            let home_c = comp.competitors.iter().find(|c| c.home_away == "home");
            let away_c = comp.competitors.iter().find(|c| c.home_away == "away");
            let (Some(hc), Some(ac)) = (home_c, away_c) else {
                return Err(DataError::Shape(format!("event {} lacks home/away", ev.id)));
            };
            let home = team_of(hc);
            let away = team_of(ac);
            let (period, clock_secs, status) = match &comp.status {
                Some(s) => {
                    let period = s.period.unwrap_or(0);
                    let clock = s
                        .display_clock
                        .as_deref()
                        .and_then(parse_clock)
                        .unwrap_or(0);
                    let status = status_of(&s.kind);
                    (period, clock, status)
                }
                None => (0, 0, GameStatus::Scheduled),
            };
            let mut situation = Situation::default();
            let mut win_prob = None;
            let mut last_play_text = None;
            if let Some(s) = &comp.situation {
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
                    win_prob = lp
                        .probability
                        .as_ref()
                        .map(|p| WinProb::new(p.home_win_percentage));
                }
            }
            games.push(Game {
                id: ev.id,
                sport: Sport::CollegeFootball,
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
                pregame: None,
                broadcasts: comp
                    .broadcasts
                    .iter()
                    .flat_map(|b| b.names.iter().cloned())
                    .map(|name| Broadcast { name })
                    .collect(),
                last_play_text,
            });
        }
        Ok(games)
    }

    fn plays_request(&self, game_id: &str) -> Option<HttpRequest> {
        self.plays_request_for(game_id, Sport::CollegeFootball)
    }

    fn plays_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        if !sport.is_football() {
            return None;
        }
        Some(HttpRequest::get(
            CallKind::Plays,
            format!(
                "{}/{}/summary?event={}",
                self.sports_root(),
                board_path(sport),
                encode_query(game_id)
            ),
        ))
    }

    fn parse_plays(&self, game_id: &str, body: &str) -> Result<PlaysUpdate, DataError> {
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
        Ok(PlaysUpdate {
            plays,
            win_probs,
            situation: None,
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
        assert!(r.url.ends_with("/scoreboard?dates=20261114"));
        assert!(r.headers.iter().all(|h| !h.is_sensitive()));
        assert!(a.win_prob_request("1").is_none());
        assert!(PERSONAL_USE_NOTICE.contains("Personal use only"));
    }

    #[test]
    fn scoreboards_cover_pro_football_hockey_and_basketball() {
        let a = EspnAdapter::new(true);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261115".into()),
        };
        let reqs = a.scoreboard_requests(&q);
        let urls: Vec<&str> = reqs.iter().map(|(_, r)| r.url.as_str()).collect();
        assert_eq!(reqs.len(), 4);
        assert!(urls
            .iter()
            .any(|u| u.ends_with("/football/college-football/scoreboard?dates=20261115")));
        assert!(urls
            .iter()
            .any(|u| u.ends_with("/football/nfl/scoreboard?dates=20261115")));
        assert!(urls
            .iter()
            .any(|u| u.ends_with("/hockey/nhl/scoreboard?dates=20261115")));
        assert!(urls
            .iter()
            .any(|u| u.ends_with("/basketball/nba/scoreboard?dates=20261115")));
        assert!(a.plays_request_for("h1", Sport::Hockey).is_none());
        assert!(a.plays_request_for("b1", Sport::Basketball).is_none());
        let pf = a.plays_request_for("p1", Sport::ProFootball).unwrap();
        assert!(pf.url.contains("/football/nfl/summary?event=p1"));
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
        let games = EspnAdapter::new(true).parse_scoreboard(body).unwrap();
        assert_eq!(games[0].status, GameStatus::Intermission);
        assert_eq!(games[0].period, 1);
        assert_eq!(games[0].clock_secs, 0);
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
}
