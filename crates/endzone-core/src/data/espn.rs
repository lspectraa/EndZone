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
//! The same scoreboard shape covers college football, pro football, hockey, basketball and
//! baseball. Each sport is polled on its own path and tagged, so the director uses that sport's
//! periods. A baseball scoreboard adds the inning half, outs, the count, runners, the pitcher and
//! each side's hits and errors; those are parsed only when the board is tagged baseball.

use super::parse::{
    classify_play_type, finalize_plays, parse_clock, parse_iso8601_ms, placeholder_color,
};
use super::{AdapterKind, DataAdapter, DataError, PlaysUpdate, SlateQuery};
use crate::http::{encode_query, CallKind, HttpRequest};
use crate::model::{
    BaseballState, Broadcast, Game, GameStatus, InningHalf, Play, Pregame, Side, Situation, Sport,
    Team, WinProb, WinProbPoint,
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
    /// Extra scoreboards the user typed. The college board is the only built-in path.
    sport_paths: Vec<(Sport, String)>,
}

impl EspnAdapter {
    pub fn new(enabled: bool) -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.into(),
            enabled,
            sport_paths: Vec::new(),
        }
    }

    pub fn with_base_url(mut self, base: impl Into<String>) -> Self {
        self.base_url = base.into().trim_end_matches('/').to_string();
        self
    }

    /// User-supplied relative paths for sports other than the college board.
    /// A path that is not relative, or that contains `..` or a scheme, is dropped.
    pub fn with_sport_paths(mut self, paths: impl IntoIterator<Item = (Sport, String)>) -> Self {
        self.sport_paths = paths
            .into_iter()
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
}

const COLLEGE_PATH: &str = "football/college-football";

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
    #[serde(default)]
    events: Vec<Event>,
}

#[derive(Debug, Deserialize)]
struct Event {
    id: String,
    /// Start time (ISO 8601). Orders the two games of a doubleheader.
    #[serde(default)]
    date: Option<String>,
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
    /// "Game 2" on the second game of a doubleheader.
    #[serde(default)]
    notes: Vec<Note>,
}

#[derive(Debug, Deserialize)]
struct Note {
    #[serde(default)]
    headline: Option<String>,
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
/// until the next period starts. Hockey and basketball treat that gap as an intermission.
/// A football quarter break stays in progress so a commercial can end when the picture returns.
fn status_of(kind: &StatusType, sport: Sport) -> GameStatus {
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
        return GameStatus::Intermission;
    }
    if kind.state == "in" {
        GameStatus::InProgress
    } else {
        GameStatus::Scheduled
    }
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

/// A count that the feed may send as a number or as a numeric string.
fn lenient_u16<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::Number(n)) => n.as_u64().and_then(|x| u16::try_from(x).ok()),
        Some(serde_json::Value::String(s)) => s.trim().parse().ok(),
        _ => None,
    })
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
    /// Baseball line: hits and errors.
    #[serde(default, deserialize_with = "lenient_u16")]
    hits: Option<u16>,
    #[serde(default, deserialize_with = "lenient_u16")]
    errors: Option<u16>,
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
        // Remote marks are not loaded. The UI draws a letter tile.
        logo: None,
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
        let mut out = vec![(
            Sport::CollegeFootball,
            HttpRequest::get(
                CallKind::Scoreboard,
                format!("{root}/{COLLEGE_PATH}/scoreboard{date}"),
            ),
        )];
        for (sport, path) in &self.sport_paths {
            if *sport == Sport::CollegeFootball {
                continue;
            }
            out.push((
                *sport,
                HttpRequest::get(
                    CallKind::Scoreboard,
                    format!("{root}/{path}/scoreboard{date}"),
                ),
            ));
        }
        out
    }

    fn parse_scoreboard(&self, body: &str) -> Result<Vec<Game>, DataError> {
        self.parse_scoreboard_for(body, Sport::CollegeFootball)
    }

    fn parse_scoreboard_for(&self, body: &str, sport: Sport) -> Result<Vec<Game>, DataError> {
        let sb: Scoreboard =
            serde_json::from_str(body).map_err(DataError::json("ESPN scoreboard"))?;
        let mut games = Vec::new();
        // (game index, event start, note headline) for baseball doubleheaders.
        let mut dh: Vec<(usize, Option<String>, Option<String>)> = Vec::new();
        for ev in sb.events {
            let start = ev.date.clone();
            let Some(comp) = ev.competitions.into_iter().next() else {
                continue;
            };
            let home_c = comp.competitors.iter().find(|c| c.home_away == "home");
            let away_c = comp.competitors.iter().find(|c| c.home_away == "away");
            let (Some(hc), Some(ac)) = (home_c, away_c) else {
                continue;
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
                    let status = status_of(&s.kind, sport);
                    (period, clock, status)
                }
                None => (0, 0, GameStatus::Scheduled),
            };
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
                        .map(|p| WinProb::new(p.home_win_percentage));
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
                    win_prob = lp
                        .probability
                        .as_ref()
                        .map(|p| WinProb::new(p.home_win_percentage));
                }
            }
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
                pregame: None,
                broadcasts: comp
                    .broadcasts
                    .iter()
                    .flat_map(|b| b.names.iter().cloned())
                    .map(|name| Broadcast { name })
                    .collect(),
                last_play_text,
                baseball,
            });
        }
        number_doubleheaders(&mut games, &dh);
        Ok(games)
    }

    fn plays_request(&self, game_id: &str) -> Option<HttpRequest> {
        self.plays_request_for(game_id, Sport::CollegeFootball)
    }

    fn plays_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        if !sport.is_football() {
            return None;
        }
        let path = if sport == Sport::CollegeFootball {
            COLLEGE_PATH.to_string()
        } else {
            self.sport_paths
                .iter()
                .find(|(s, _)| *s == sport)
                .map(|(_, p)| p.clone())?
        };
        Some(HttpRequest::get(
            CallKind::Plays,
            format!(
                "{}/{path}/summary?event={}",
                self.sports_root(),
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
    fn extra_scoreboards_use_the_paths_the_user_supplied() {
        let bare = EspnAdapter::new(true);
        let q = SlateQuery {
            year: 2026,
            week: None,
            date: Some("20261115".into()),
        };
        let only = bare.scoreboard_requests(&q);
        assert_eq!(only.len(), 1);
        assert!(only[0]
            .1
            .url
            .ends_with("/football/college-football/scoreboard?dates=20261115"));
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
        assert_eq!(urls.len(), 4);
        assert!(urls.iter().any(|u| u.contains("/gridiron/pro/scoreboard")));
        assert!(urls.iter().any(|u| u.contains("/ice/club/scoreboard")));
        assert!(urls.iter().any(|u| u.contains("/court/pro/scoreboard")));
        assert!(urls
            .iter()
            .all(|u| !u.contains("secret") && !u.contains("://example")));
        assert!(a.plays_request_for("h1", Sport::Hockey).is_none());
        let pf = a.plays_request_for("p1", Sport::ProFootball).unwrap();
        assert!(pf.url.contains("/gridiron/pro/summary?event=p1"));
        assert!(EspnAdapter::new(true)
            .plays_request_for("p1", Sport::ProFootball)
            .is_none());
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
        assert!(games[0].home.logo.is_none());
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
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[1].0, Sport::Baseball);
        assert!(reqs[1]
            .1
            .url
            .ends_with("/diamond/pro/scoreboard?dates=20260704"));
        assert!(a.plays_request_for("b1", Sport::Baseball).is_none());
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
