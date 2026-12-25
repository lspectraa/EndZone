//! ESPN summary stats for "The game in numbers", and the pregame matchup (`matchup.rs`).
//!
//! Parsed from the same summary body as play-by-play. Nothing here is an input to the
//! director, the break detector, or captions. Tests read trimmed fixtures only.

use crate::data::parse::parse_iso8601_ms;
use crate::matchup::{self, Matchup};
use crate::model::{Game, Millis, Side, Sport};
use serde::Deserialize;
use serde::Serialize;
use serde_json::Value;
use std::borrow::Cow;

/// A run counts once a team has scored this many points in the stretch.
pub const RUN_MIN_POINTS: u16 = 8;
/// The other team may score this many during that stretch.
pub const RUN_MAX_AGAINST: u16 = 2;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameDetail {
    pub game_id: String,
    pub sport: Sport,
    pub fetched_at: Millis,
    #[serde(rename = "final")]
    pub final_: bool,
    pub period_labels: Vec<String>,
    /// Away, then home.
    pub linescore: [LineRow; 2],
    pub team_stats: Vec<StatRow>,
    pub leaders: Vec<LeaderRow>,
    pub timeline: Timeline,
    pub venue: Option<VenueLine>,
    /// Records, recent results, season stats, injuries, the line and the weather (ez-023).
    /// `None` when the feed has none of it.
    pub matchup: Option<Matchup>,
    /// The summary says the game has not started, so its numbers are season numbers.
    #[serde(skip)]
    pub pre: bool,
}

impl GameDetail {
    /// A page for a game whose summary has not arrived, or can't: only what its board carries.
    /// `None` when that is nothing.
    pub fn from_board(game: &Game, now: Millis) -> Option<GameDetail> {
        let row = |t: &crate::model::Team| LineRow {
            team_id: t.id.clone(),
            abbr: t.abbr.clone(),
            periods: vec![],
            total: String::new(),
        };
        let detail = GameDetail {
            game_id: game.id.clone(),
            sport: game.sport,
            fetched_at: now,
            final_: false,
            period_labels: vec![],
            linescore: [row(&game.away), row(&game.home)],
            team_stats: vec![],
            leaders: vec![],
            timeline: Timeline::None,
            venue: None,
            matchup: None,
            pre: false,
        }
        .with_board(game);
        detail.matchup.is_some().then_some(detail)
    }

    /// Fill the matchup's gaps from the game's scoreboard row.
    pub fn with_board(mut self, game: &Game) -> GameDetail {
        let filled = self
            .matchup
            .take()
            .unwrap_or_default()
            .with_board(game.matchup_info.as_deref());
        self.matchup = (!filled.is_empty()).then_some(filled);
        self
    }

    /// Keep what only an earlier, pregame summary had (`Matchup::keep_from`).
    pub fn keep_pregame(&mut self, before: &GameDetail) {
        let Some(old) = &before.matchup else {
            return;
        };
        if self.pre {
            return;
        }
        let mut mine = self.matchup.take().unwrap_or_default();
        mine.keep_from(old);
        self.matchup = (!mine.is_empty()).then_some(mine);
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineRow {
    pub team_id: String,
    pub abbr: String,
    pub periods: Vec<String>,
    pub total: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatRow {
    pub key: &'static str,
    pub label: &'static str,
    pub away: String,
    pub home: String,
    pub away_v: Option<f32>,
    pub home_v: Option<f32>,
    pub lower_is_better: bool,
}

impl StatRow {
    pub(crate) fn new(
        key: &'static str,
        label: &'static str,
        away: String,
        home: String,
        lower_is_better: bool,
    ) -> StatRow {
        StatRow {
            key,
            label,
            away_v: first_number(&away),
            home_v: first_number(&home),
            away,
            home,
            lower_is_better,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderRow {
    pub key: &'static str,
    pub label: &'static str,
    pub away: Option<Leader>,
    pub home: Option<Leader>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Leader {
    pub name: String,
    pub pos: Option<String>,
    pub line: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Timeline {
    ScoringPlays {
        plays: Vec<ScoringPlay>,
    },
    Runs {
        runs: Vec<Run>,
        lead_changes: u16,
        ties: u16,
    },
    Goals {
        goals: Vec<Goal>,
    },
    None,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoringPlay {
    pub period: String,
    pub clock: String,
    pub team_id: String,
    pub kind: String,
    pub text: String,
    pub away: u16,
    pub home: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub team_id: String,
    pub points_for: u16,
    pub points_against: u16,
    pub start_period: String,
    pub start_clock: String,
    pub end_period: String,
    pub end_clock: String,
    pub away: u16,
    pub home: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    pub period: String,
    pub clock: String,
    pub team_id: String,
    pub text: String,
    pub strength: String,
    pub away: u16,
    pub home: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VenueLine {
    pub name: String,
    pub place: String,
    pub attendance: Option<u32>,
}

#[derive(Debug, Clone)]
struct Event {
    period: String,
    clock: String,
    team_id: String,
    points: u16,
    away: u16,
    home: u16,
    text: String,
    kind: String,
    strength: Option<String>,
}

/// Build a detail from one summary body. `None` when the body is not JSON.
pub fn parse_game_detail(
    game_id: &str,
    sport: Sport,
    fetched_at: Millis,
    body: &str,
) -> Option<GameDetail> {
    let raw: Raw = serde_json::from_str(body).ok()?;
    Some(assemble(game_id, sport, fetched_at, &raw))
}

/// Add a percent sign when the feed omitted one.
pub fn pct_text(raw: &str) -> String {
    let t = raw.trim();
    if t.is_empty() || t.contains('%') {
        t.to_string()
    } else {
        format!("{t}%")
    }
}

fn assemble(game_id: &str, sport: Sport, fetched_at: Millis, raw: &Raw) -> GameDetail {
    let comp = raw.header.as_ref().and_then(|h| h.competitions.first());
    let status = comp.and_then(|c| c.status.as_ref()).map(|s| &s.kind);
    let final_ = status.is_some_and(|s| {
        s.completed.unwrap_or(false)
            || s.state.as_deref() == Some("post")
            || s.description
                .as_deref()
                .is_some_and(|d| d.to_ascii_lowercase().contains("final"))
    });
    let hint = status
        .map(|s| {
            format!(
                "{} {}",
                s.short_detail.as_deref().unwrap_or(""),
                s.alt_detail.as_deref().unwrap_or("")
            )
        })
        .unwrap_or_default();
    let away_c = comp.and_then(|c| find_side(&c.competitors, "away"));
    let home_c = comp.and_then(|c| find_side(&c.competitors, "home"));
    let mut away_row = line_row(away_c);
    let mut home_row = line_row(home_c);
    // Before the start the same keys hold season numbers. They are not this game's.
    // A postponed game never got any.
    let off = |d: &str| {
        let d = d.to_ascii_lowercase();
        d.contains("postpone") || d.contains("cancel")
    };
    let pre = status.is_some_and(|s| {
        s.state.as_deref() == Some("pre") || s.description.as_deref().is_some_and(off)
    });
    let n = away_row.periods.len().max(home_row.periods.len());
    // A home team that is ahead does not bat in the last inning, so its row is one short.
    away_row.periods.resize(n, String::new());
    home_row.periods.resize(n, String::new());
    let period_labels = period_labels(sport, n, &hint);
    let away_id = away_c.map(|c| c.id.clone()).unwrap_or_default();
    let home_id = home_c.map(|c| c.id.clone()).unwrap_or_default();
    let matchup = matchup_of(sport, raw, comp, &away_id, &home_id, pre, fetched_at);
    if pre {
        return GameDetail {
            game_id: game_id.to_string(),
            sport,
            fetched_at,
            final_: false,
            period_labels: vec![],
            linescore: [away_row, home_row],
            team_stats: vec![],
            leaders: vec![],
            timeline: Timeline::None,
            venue: venue_of(raw),
            matchup,
            pre,
        };
    }
    let stats = stat_rows(sport, raw, &away_id, &home_id);
    let mut leaders = leader_rows(raw, game_leaders(sport), &away_id, &home_id);
    if sport == Sport::Hockey {
        if let Some(saves) = goalie_saves(raw, &away_id, &home_id) {
            leaders.push(saves);
        }
    }
    let mut events = events_of(sport, raw);
    if sport == Sport::Soccer && !count_goals(&mut events, &away_row, &home_row, final_) {
        events.clear();
    }
    let timeline = timeline_of(sport, &events, box_lead_changes(raw));
    let venue = venue_of(raw);
    GameDetail {
        game_id: game_id.to_string(),
        sport,
        fetched_at,
        final_,
        period_labels,
        linescore: [away_row, home_row],
        team_stats: stats,
        leaders,
        timeline,
        venue,
        matchup,
        pre,
    }
}

fn matchup_of(
    sport: Sport,
    raw: &Raw,
    comp: Option<&RawHeaderComp>,
    away_id: &str,
    home_id: &str,
    pre: bool,
    fetched_at: Millis,
) -> Option<Matchup> {
    let neutral = comp
        .and_then(|c| c.neutral_site.as_ref())
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let record = |side, name| {
        let c = find_side(comp.map_or(&[][..], |c| &c.competitors), name)?;
        matchup::record_of(c.record.as_ref(), side, neutral)
    };
    let start = comp
        .and_then(|c| c.date.as_ref())
        .and_then(Value::as_str)
        .and_then(parse_iso8601_ms)
        .or((fetched_at > 0).then_some(fetched_at));
    let (season_stats, season_leaders) = if pre {
        let away = stat_map(raw, away_id, "away");
        let home = stat_map(raw, home_id, "home");
        let stats = matchup::season_rows(sport, |side, key| match side {
            Side::Away => lookup(&away, key),
            Side::Home => lookup(&home, key),
        });
        let leaders = leader_rows(raw, season_leaders(sport), away_id, home_id);
        (stats, leaders)
    } else {
        (vec![], vec![])
    };
    let rows = |v: &Option<Value>| v.as_ref().and_then(Value::as_array).cloned();
    let form = rows(&raw.last_five_games).unwrap_or_default();
    let found = Matchup {
        records: [record(Side::Away, "away"), record(Side::Home, "home")],
        form: [
            matchup::form_of(&form, away_id, start),
            matchup::form_of(&form, home_id, start),
        ],
        season_stats,
        season_leaders,
        injuries: rows(&raw.injuries).and_then(|r| matchup::injuries_of(&r, away_id, home_id)),
        line: rows(&raw.pickcenter).and_then(|r| matchup::line_of(&r)),
        weather: matchup::weather_of(raw.game_info.as_ref().and_then(|i| i.weather.as_ref())),
        series: rows(&raw.season_series).and_then(|r| matchup::series_of(&r)),
        note: raw
            .header
            .as_ref()
            .and_then(|h| h.game_note.as_ref())
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|n| !n.is_empty() && n.len() <= 120)
            .map(String::from),
    };
    (!found.is_empty()).then_some(found)
}

fn find_side<'a>(rows: &'a [RawComp], side: &str) -> Option<&'a RawComp> {
    rows.iter()
        .find(|c| c.home_away.eq_ignore_ascii_case(side))
        .or_else(|| {
            if side == "away" {
                rows.first()
            } else {
                rows.get(1)
            }
        })
}

fn line_row(c: Option<&RawComp>) -> LineRow {
    let Some(c) = c else {
        return LineRow {
            team_id: String::new(),
            abbr: String::new(),
            periods: vec![],
            total: String::new(),
        };
    };
    LineRow {
        team_id: c.id.clone(),
        abbr: c
            .team
            .as_ref()
            .and_then(|t| t.abbreviation.clone())
            .unwrap_or_default(),
        periods: c
            .linescores
            .iter()
            // An unreadable cell stays blank, so the later ones keep their period.
            .map(|l| l.get("displayValue").and_then(Value::as_str))
            .map(|v| v.unwrap_or_default().to_string())
            .collect(),
        total: c.score.clone().unwrap_or_default(),
    }
}

fn period_labels(sport: Sport, n: usize, hint: &str) -> Vec<String> {
    let shootout = hint.to_ascii_lowercase().contains("so");
    (1..=n)
        .map(|i| {
            if sport == Sport::Hockey {
                if i <= 3 {
                    i.to_string()
                } else if i == n && shootout {
                    "SO".into()
                } else if i == 4 {
                    "OT".into()
                } else {
                    format!("{}OT", i - 3)
                }
            } else if sport == Sport::Baseball {
                i.to_string()
            } else if sport == Sport::Soccer {
                // Halves, extra time, then the shootout.
                ["1st", "2nd", "ET1", "ET2", "Pens"]
                    .get(i - 1)
                    .map_or_else(|| i.to_string(), |l| (*l).into())
            } else {
                let regulation = if sport == Sport::CollegeBasketball {
                    2
                } else {
                    4
                };
                if i <= regulation {
                    i.to_string()
                } else if i == regulation + 1 {
                    "OT".into()
                } else {
                    format!("{}OT", i - regulation)
                }
            }
        })
        .collect()
}

struct Spec {
    key: &'static str,
    label: &'static str,
    lower: bool,
    pct: bool,
}

fn table(sport: Sport) -> &'static [Spec] {
    if sport.is_football() {
        &[
            Spec {
                key: "totalYards",
                label: "Total yards",
                lower: false,
                pct: false,
            },
            Spec {
                key: "netPassingYards",
                label: "Passing",
                lower: false,
                pct: false,
            },
            Spec {
                key: "rushingYards",
                label: "Rushing",
                lower: false,
                pct: false,
            },
            Spec {
                key: "firstDowns",
                label: "First downs",
                lower: false,
                pct: false,
            },
            Spec {
                key: "thirdDownEff",
                label: "3rd down",
                lower: false,
                pct: false,
            },
            Spec {
                key: "fourthDownEff",
                label: "4th down",
                lower: false,
                pct: false,
            },
            Spec {
                key: "turnovers",
                label: "Turnovers",
                lower: true,
                pct: false,
            },
            Spec {
                key: "totalPenaltiesYards",
                label: "Penalties",
                lower: true,
                pct: false,
            },
            Spec {
                key: "possessionTime",
                label: "Possession",
                lower: false,
                pct: false,
            },
        ]
    } else if sport.is_basketball() {
        &[
            Spec {
                key: "fieldGoalPct",
                label: "FG%",
                lower: false,
                pct: true,
            },
            Spec {
                key: "threePointFieldGoalsMade-threePointFieldGoalsAttempted",
                label: "3PT",
                lower: false,
                pct: false,
            },
            Spec {
                key: "freeThrowsMade-freeThrowsAttempted",
                label: "FT",
                lower: false,
                pct: false,
            },
            Spec {
                key: "totalRebounds",
                label: "Rebounds",
                lower: false,
                pct: false,
            },
            Spec {
                key: "assists",
                label: "Assists",
                lower: false,
                pct: false,
            },
            Spec {
                key: "turnovers",
                label: "Turnovers",
                lower: true,
                pct: false,
            },
            Spec {
                key: "steals",
                label: "Steals",
                lower: false,
                pct: false,
            },
            Spec {
                key: "blocks",
                label: "Blocks",
                lower: false,
                pct: false,
            },
            Spec {
                key: "pointsInPaint",
                label: "In the paint",
                lower: false,
                pct: false,
            },
            Spec {
                key: "fastBreakPoints",
                label: "Fast break",
                lower: false,
                pct: false,
            },
        ]
    } else if sport == Sport::Hockey {
        &[
            Spec {
                key: "shotsTotal",
                label: "Shots",
                lower: false,
                pct: false,
            },
            Spec {
                key: "faceoffPercent",
                label: "Faceoffs",
                lower: false,
                pct: true,
            },
            Spec {
                key: "hits",
                label: "Hits",
                lower: false,
                pct: false,
            },
            Spec {
                key: "blockedShots",
                label: "Blocked",
                lower: false,
                pct: false,
            },
            Spec {
                key: "giveaways",
                label: "Giveaways",
                lower: true,
                pct: false,
            },
            Spec {
                key: "takeaways",
                label: "Takeaways",
                lower: false,
                pct: false,
            },
        ]
    } else if sport == Sport::Soccer {
        &[
            Spec {
                key: "possessionPct",
                label: "Possession",
                lower: false,
                pct: true,
            },
            Spec {
                key: "totalShots",
                label: "Shots",
                lower: false,
                pct: false,
            },
            Spec {
                key: "shotsOnTarget",
                label: "On target",
                lower: false,
                pct: false,
            },
            Spec {
                key: "wonCorners",
                label: "Corners",
                lower: false,
                pct: false,
            },
            Spec {
                key: "saves",
                label: "Saves",
                lower: false,
                pct: false,
            },
            Spec {
                key: "foulsCommitted",
                label: "Fouls",
                lower: true,
                pct: false,
            },
            Spec {
                key: "offsides",
                label: "Offsides",
                lower: true,
                pct: false,
            },
            Spec {
                key: "yellowCards",
                label: "Yellow cards",
                lower: true,
                pct: false,
            },
            Spec {
                key: "redCards",
                label: "Red cards",
                lower: true,
                pct: false,
            },
        ]
    } else {
        // Baseball's rows sit in groups: "hits" is in batting and in pitching.
        &[
            Spec {
                key: "batting.hits",
                label: "Hits",
                lower: false,
                pct: false,
            },
            Spec {
                key: "batting.homeRuns",
                label: "Home runs",
                lower: false,
                pct: false,
            },
            Spec {
                key: "batting.walks",
                label: "Walks",
                lower: false,
                pct: false,
            },
            Spec {
                key: "batting.strikeouts",
                label: "Strikeouts",
                lower: true,
                pct: false,
            },
            Spec {
                key: "batting.stolenBases",
                label: "Stolen bases",
                lower: false,
                pct: false,
            },
            Spec {
                key: "fielding.errors",
                label: "Errors",
                lower: true,
                pct: false,
            },
        ]
    }
}

/// A side's box score rows by name. A row inside a group is "group.name".
fn stat_map<'a>(raw: &'a Raw, side_id: &str, side: &str) -> Vec<(Cow<'a, str>, &'a str)> {
    let teams = raw
        .boxscore
        .as_ref()
        .map(|b| b.teams.as_slice())
        .unwrap_or(&[]);
    let team = teams.iter().find(|t| {
        t.home_away.eq_ignore_ascii_case(side)
            || t.team.as_ref().and_then(|x| x.id.as_deref()) == Some(side_id)
    });
    team.map(|t| {
        t.statistics
            .iter()
            .filter_map(|s| s.name.as_deref().map(|name| (name, s)))
            .flat_map(|(name, s)| {
                let own = (
                    Cow::Borrowed(name),
                    s.display_value.as_deref().unwrap_or(""),
                );
                let inside = s.stats.iter().filter_map(move |r| {
                    let key = format!("{name}.{}", r.name.as_deref()?);
                    Some((Cow::Owned(key), r.display_value.as_deref().unwrap_or("")))
                });
                std::iter::once(own).chain(inside)
            })
            .collect()
    })
    .unwrap_or_default()
}

fn lookup<'a>(pairs: &[(Cow<'a, str>, &'a str)], key: &str) -> Option<&'a str> {
    pairs.iter().find(|(k, _)| k == key).map(|(_, v)| *v)
}

fn stat_rows(sport: Sport, raw: &Raw, away_id: &str, home_id: &str) -> Vec<StatRow> {
    let away = stat_map(raw, away_id, "away");
    let home = stat_map(raw, home_id, "home");
    let mut rows = Vec::new();
    for spec in table(sport) {
        let a = lookup(&away, spec.key).unwrap_or("");
        let h = lookup(&home, spec.key).unwrap_or("");
        if a.is_empty() && h.is_empty() {
            continue;
        }
        let (away_s, home_s) = if spec.pct {
            (pct_text(a), pct_text(h))
        } else {
            (a.to_string(), h.to_string())
        };
        rows.push(StatRow::new(
            spec.key, spec.label, away_s, home_s, spec.lower,
        ));
    }
    if sport == Sport::Hockey {
        rows.extend(power_play_row(&away, &home));
        rows.sort_by_key(|r| hockey_order(r.key));
    }
    rows
}

fn hockey_order(key: &str) -> u8 {
    match key {
        "shotsTotal" => 0,
        "powerPlay" => 1,
        "faceoffPercent" => 2,
        "hits" => 3,
        "blockedShots" => 4,
        "giveaways" => 5,
        "takeaways" => 6,
        _ => 9,
    }
}

/// "1/2": goals of chances. `None` when the box score has neither number for either team.
fn power_play_row(away: &[(Cow<'_, str>, &str)], home: &[(Cow<'_, str>, &str)]) -> Option<StatRow> {
    let cell = |pairs: &[(Cow<'_, str>, &str)]| {
        let read = |key| lookup(pairs, key).filter(|v| !v.is_empty());
        let (g, o) = (read("powerPlayGoals"), read("powerPlayOpportunities"));
        if g.is_none() && o.is_none() {
            String::new()
        } else {
            format!("{}/{}", g.unwrap_or("0"), o.unwrap_or("0"))
        }
    };
    let (away, home) = (cell(away), cell(home));
    (!away.is_empty() || !home.is_empty())
        .then(|| StatRow::new("powerPlay", "Power play", away, home, false))
}

type LeaderSpec = (&'static str, &'static str);

/// Leaders in this game.
fn game_leaders(sport: Sport) -> &'static [LeaderSpec] {
    match sport {
        Sport::CollegeFootball | Sport::ProFootball => FOOTBALL_LEADERS,
        Sport::Basketball | Sport::CollegeBasketball => &[
            ("points", "Points"),
            ("rebounds", "Rebounds"),
            ("assists", "Assists"),
        ],
        Sport::Hockey => HOCKEY_LEADERS,
        Sport::Soccer => &[
            ("totalShots", "Shots"),
            ("accuratePasses", "Accurate passes"),
            ("saves", "Saves"),
        ],
        Sport::Baseball | Sport::Mma => &[],
    }
}

/// Season leaders, which the summary lists until the game starts.
fn season_leaders(sport: Sport) -> &'static [LeaderSpec] {
    match sport {
        Sport::CollegeFootball | Sport::ProFootball => FOOTBALL_LEADERS,
        Sport::Basketball | Sport::CollegeBasketball => &[
            ("pointsPerGame", "Points per game"),
            ("reboundsPerGame", "Rebounds per game"),
            ("assistsPerGame", "Assists per game"),
        ],
        Sport::Hockey => HOCKEY_LEADERS,
        Sport::Soccer => &[("goalsLeaders", "Goals"), ("assistsLeaders", "Assists")],
        Sport::Baseball | Sport::Mma => &[],
    }
}

const FOOTBALL_LEADERS: &[LeaderSpec] = &[
    ("passingYards", "Passing"),
    ("rushingYards", "Rushing"),
    ("receivingYards", "Receiving"),
];
const HOCKEY_LEADERS: &[LeaderSpec] = &[
    ("points", "Points"),
    ("goals", "Goals"),
    ("assists", "Assists"),
];

fn leader_rows(raw: &Raw, wanted: &[LeaderSpec], away_id: &str, home_id: &str) -> Vec<LeaderRow> {
    wanted
        .iter()
        .filter_map(|(key, label)| {
            let away = leader_on(raw, away_id, key);
            let home = leader_on(raw, home_id, key);
            if away.is_none() && home.is_none() {
                None
            } else {
                Some(LeaderRow {
                    key,
                    label,
                    away,
                    home,
                })
            }
        })
        .collect()
}

fn leader_on(raw: &Raw, team_id: &str, key: &str) -> Option<Leader> {
    let side = raw
        .leaders
        .iter()
        .find(|s| s.team.as_ref().and_then(|t| t.id.as_deref()) == Some(team_id))?;
    let cat = side
        .leaders
        .iter()
        .find(|c| c.name.as_deref() == Some(key))?;
    let one = cat.leaders.first()?;
    let name = one
        .athlete
        .as_ref()
        .and_then(|a| a.display_name.clone())
        .unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    let pos = one
        .athlete
        .as_ref()
        .and_then(|a| a.position.as_ref())
        .and_then(|p| p.abbreviation.clone())
        .filter(|p| !p.is_empty());
    // Soccer's season line reads "Matches: 15, Goals: 9"; its main number is the 9.
    let main = one
        .main_stat
        .as_ref()
        .and_then(|m| m.get("value"))
        .and_then(Value::as_str)
        .filter(|_| key.ends_with("Leaders"))
        .map(String::from);
    Some(Leader {
        name,
        pos,
        line: main
            .or_else(|| one.display_value.clone())
            .unwrap_or_default(),
    })
}

fn goalie_saves(raw: &Raw, away_id: &str, home_id: &str) -> Option<LeaderRow> {
    let away = goalie_on(raw, away_id);
    let home = goalie_on(raw, home_id);
    if away.is_none() && home.is_none() {
        None
    } else {
        Some(LeaderRow {
            key: "saves",
            label: "Saves",
            away,
            home,
        })
    }
}

fn goalie_on(raw: &Raw, team_id: &str) -> Option<Leader> {
    let group = raw
        .boxscore
        .as_ref()?
        .players
        .iter()
        .find(|g| g.team.as_ref().and_then(|t| t.id.as_deref()) == Some(team_id))?;
    let mut best: Option<Leader> = None;
    for block in &group.statistics {
        if block.name.as_deref() != Some("goalies") {
            continue;
        }
        for ath in &block.athletes {
            let name = ath
                .athlete
                .as_ref()
                .and_then(|a| a.display_name.clone())
                .unwrap_or_default();
            // Named, or a row of numbers in the order of the block's keys.
            let column = block.keys.iter().position(|k| k == "saves");
            let line = ath
                .saves
                .clone()
                .or_else(|| ath.stats.get(column?)?.as_str().map(String::from))
                .unwrap_or_default();
            if name.is_empty() || line.is_empty() {
                continue;
            }
            let saves: u16 = line.parse().unwrap_or(0);
            let better = best
                .as_ref()
                .map(|b| saves > b.line.parse().unwrap_or(0))
                .unwrap_or(true);
            if better {
                best = Some(Leader {
                    name,
                    pos: Some("G".into()),
                    line,
                });
            }
        }
    }
    best
}

fn events_of(sport: Sport, raw: &Raw) -> Vec<Event> {
    let src = if !raw.scoring_plays.is_empty() {
        &raw.scoring_plays
    } else if sport == Sport::Soccer {
        &raw.key_events
    } else {
        &raw.plays
    };
    let scoring_list = !raw.scoring_plays.is_empty();
    src.iter()
        .filter(|p| scoring_list || p.scoring_play == Some(true))
        // A shootout kick is not a goal in the match.
        .filter(|p| p.shootout != Some(true))
        .map(|p| Event {
            period: period_of(sport, p.period.as_ref()),
            clock: p
                .clock
                .as_ref()
                .and_then(|c| c.display_value.clone())
                .unwrap_or_default(),
            team_id: p
                .team
                .as_ref()
                .and_then(|t| t.id.clone())
                .unwrap_or_default(),
            points: p.score_value.unwrap_or(0),
            away: p.away_score.unwrap_or(0),
            home: p.home_score.unwrap_or(0),
            text: p
                .short_text
                .clone()
                .filter(|_| sport == Sport::Soccer)
                .or_else(|| p.text.clone())
                .unwrap_or_default(),
            kind: p
                .scoring_type
                .as_ref()
                .and_then(|t| t.display_name.clone().or_else(|| t.name.clone()))
                .or_else(|| p.kind.as_ref().and_then(|t| t.text.clone()))
                .unwrap_or_default(),
            strength: p.strength.as_ref().and_then(|s| s.text.clone()),
        })
        .collect()
}

/// Soccer's events have no score, so count it. `false` when the count can't be right for the
/// score on the page: a goal is missing, or an own goal is under the other team.
fn count_goals(events: &mut [Event], away: &LineRow, home: &LineRow, final_: bool) -> bool {
    let (mut a, mut h) = (0u16, 0u16);
    for e in events.iter_mut() {
        if !e.team_id.is_empty() && e.team_id == away.team_id {
            a += 1;
        } else if !e.team_id.is_empty() && e.team_id == home.team_id {
            h += 1;
        } else {
            return false;
        }
        (e.away, e.home) = (a, h);
    }
    let (Ok(away), Ok(home)) = (away.total.parse::<u16>(), home.total.parse::<u16>()) else {
        return false;
    };
    // The score can reach the header before the goal reaches the list.
    a <= away && h <= home && (!final_ || (a, h) == (away, home))
}

/// "2nd", or "Top 3rd" in baseball. Soccer's clock already says which half.
fn period_of(sport: Sport, period: Option<&RawPeriod>) -> String {
    let Some(p) = period.filter(|_| sport != Sport::Soccer) else {
        return String::new();
    };
    let name = p
        .display_value
        .clone()
        .or_else(|| p.number.map(|n| n.to_string()))
        .unwrap_or_default();
    if sport != Sport::Baseball {
        return name;
    }
    let inning = name.trim_end_matches(" Inning");
    match p.kind.as_deref() {
        Some(half @ ("Top" | "Bottom")) => format!("{half} {inning}"),
        _ => inning.to_string(),
    }
}

fn timeline_of(sport: Sport, events: &[Event], box_leads: Option<u16>) -> Timeline {
    if sport.is_football() || sport == Sport::Baseball {
        Timeline::ScoringPlays {
            plays: events
                .iter()
                .map(|e| ScoringPlay {
                    period: e.period.clone(),
                    clock: e.clock.clone(),
                    team_id: e.team_id.clone(),
                    kind: e.kind.clone(),
                    text: e.text.clone(),
                    away: e.away,
                    home: e.home,
                })
                .collect(),
        }
    } else if sport.is_basketball() {
        let (derived, ties) = lead_and_ties(events);
        let runs = runs_of(events);
        Timeline::Runs {
            runs,
            lead_changes: box_leads.unwrap_or(derived),
            ties,
        }
    } else if sport == Sport::Hockey {
        Timeline::Goals {
            goals: events
                .iter()
                .map(|e| Goal {
                    period: e.period.clone(),
                    clock: e.clock.clone(),
                    team_id: e.team_id.clone(),
                    text: e.text.clone(),
                    strength: strength_label(e.strength.as_deref().unwrap_or("")),
                    away: e.away,
                    home: e.home,
                })
                .collect(),
        }
    } else {
        Timeline::Goals {
            goals: events
                .iter()
                .map(|e| Goal {
                    period: e.period.clone(),
                    clock: e.clock.clone(),
                    team_id: e.team_id.clone(),
                    text: e.text.clone(),
                    strength: soccer_goal_kind(&e.kind),
                    away: e.away,
                    home: e.home,
                })
                .collect(),
        }
    }
}

/// "Penalty - Scored" and "Own Goal" are worth a mark. A header or a volley is a goal.
fn soccer_goal_kind(kind: &str) -> String {
    let k = kind.to_ascii_lowercase();
    if k.contains("own goal") {
        "OG".into()
    } else if k.contains("penalty") {
        "Pen".into()
    } else {
        String::new()
    }
}

fn strength_label(text: &str) -> String {
    let t = text.to_ascii_lowercase();
    if t.contains("short") {
        "SH".into()
    } else if t.contains("power") {
        "PP".into()
    } else {
        "Even".into()
    }
}

/// Sign changes of `home - away`, ignoring zeros. Ties are later arrivals at a tied score.
fn lead_and_ties(events: &[Event]) -> (u16, u16) {
    let mut changes = 0u16;
    let mut ties = 0u16;
    let mut prev = 0i8;
    let mut scored = false;
    for e in events {
        let margin = e.home as i32 - e.away as i32;
        if margin == 0 {
            if scored {
                ties = ties.saturating_add(1);
            }
            scored = true;
            continue;
        }
        scored = true;
        let sign = if margin > 0 { 1 } else { -1 };
        if prev != 0 && sign != prev {
            changes = changes.saturating_add(1);
        }
        prev = sign;
    }
    (changes, ties)
}

fn runs_of(events: &[Event]) -> Vec<Run> {
    let mut found = Vec::new();
    let mut i = 0;
    while i < events.len() {
        let team = events[i].team_id.as_str();
        let mut last = None;
        let mut j = i;
        let mut for_pts = 0u16;
        let mut against = 0u16;
        while j < events.len() {
            let p = &events[j];
            if p.team_id == team {
                for_pts = for_pts.saturating_add(p.points);
            } else if against.saturating_add(p.points) > RUN_MAX_AGAINST {
                break;
            } else {
                against = against.saturating_add(p.points);
            }
            if for_pts >= RUN_MIN_POINTS && against <= RUN_MAX_AGAINST {
                last = Some((j, for_pts, against));
            }
            j += 1;
        }
        if let Some((end, points_for, points_against)) = last {
            let start = &events[i];
            let finish = &events[end];
            found.push((
                i,
                Run {
                    team_id: team.to_string(),
                    points_for,
                    points_against,
                    start_period: start.period.clone(),
                    start_clock: start.clock.clone(),
                    end_period: finish.period.clone(),
                    end_clock: finish.clock.clone(),
                    away: finish.away,
                    home: finish.home,
                },
            ));
            i = end + 1;
        } else {
            i += 1;
        }
    }
    let margin = |r: &Run| i32::from(r.points_for) - i32::from(r.points_against);
    found.sort_by_key(|(_, r)| std::cmp::Reverse(margin(r)));
    found.truncate(4);
    // Game order is the order of the events a run starts at. Clock strings count down and
    // compare as text ("2:00" < "8:00", "2OT" < "OT"), so they cannot order runs (E14).
    found.sort_by_key(|(start, _)| *start);
    found.into_iter().map(|(_, r)| r).collect()
}

fn box_lead_changes(raw: &Raw) -> Option<u16> {
    let teams = raw.boxscore.as_ref()?;
    for t in &teams.teams {
        for s in &t.statistics {
            if s.name.as_deref() == Some("leadChanges") {
                return s.display_value.as_deref().and_then(|v| v.parse().ok());
            }
        }
    }
    None
}

fn venue_of(raw: &Raw) -> Option<VenueLine> {
    let info = raw.game_info.as_ref()?;
    let venue = info.venue.as_ref()?;
    let name = venue.full_name.clone().unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    let city = venue
        .address
        .as_ref()
        .and_then(|a| a.city.clone())
        .unwrap_or_default();
    let state = venue
        .address
        .as_ref()
        .and_then(|a| a.state.clone())
        .unwrap_or_default();
    let place = match (city.is_empty(), state.is_empty()) {
        (true, true) => String::new(),
        (false, true) => city,
        (true, false) => state,
        (false, false) => format!("{city}, {state}"),
    };
    Some(VenueLine {
        name,
        place,
        attendance: info.attendance,
    })
}

fn first_number(s: &str) -> Option<f32> {
    let t = s.trim().trim_end_matches('%').trim();
    if let Some((m, sec)) = t.split_once(':') {
        if !sec.contains(':') {
            let mins: f32 = m.parse().ok()?;
            let secs: f32 = sec.parse().ok()?;
            return Some(mins * 60.0 + secs);
        }
    }
    let bytes = t.as_bytes();
    let mut end = 0;
    if bytes.first() == Some(&b'-') {
        end = 1;
    }
    let start = end;
    while end < bytes.len() && (bytes[end].is_ascii_digit() || bytes[end] == b'.') {
        end += 1;
    }
    if end == start {
        return None;
    }
    let from = if bytes.first() == Some(&b'-') {
        0
    } else {
        start
    };
    t[from..end].parse().ok()
}

/// A list with its unreadable rows left out. Anything that is not a list is an empty one, so a
/// null or a surprise in one part of the summary never costs the rest.
fn rows<'de, D, T>(d: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let Value::Array(raw) = Value::deserialize(d)? else {
        return Ok(Vec::new());
    };
    Ok(raw
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect())
}

/// A long play list is read straight through: only a null is forgiven.
fn or_none<'de, D, T>(d: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::deserialize(d)?.unwrap_or_default())
}

/// A value, or nothing when it is not the type it should be.
fn loose<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    Ok(serde_json::from_value(Value::deserialize(d)?).ok())
}

#[derive(Debug, Deserialize)]
struct Raw {
    #[serde(default)]
    header: Option<RawHeader>,
    #[serde(default)]
    boxscore: Option<RawBox>,
    #[serde(default, deserialize_with = "rows")]
    leaders: Vec<RawLeaderSide>,
    #[serde(default, rename = "scoringPlays", deserialize_with = "or_none")]
    scoring_plays: Vec<RawPlay>,
    #[serde(default, deserialize_with = "or_none")]
    plays: Vec<RawPlay>,
    /// Soccer: goals, cards and substitutions.
    #[serde(default, rename = "keyEvents", deserialize_with = "rows")]
    key_events: Vec<RawPlay>,
    #[serde(default, rename = "gameInfo", deserialize_with = "loose")]
    game_info: Option<RawInfo>,
    // The matchup's lists stay loose: one bad row must not cost the box score.
    #[serde(default, rename = "lastFiveGames")]
    last_five_games: Option<Value>,
    #[serde(default)]
    injuries: Option<Value>,
    #[serde(default)]
    pickcenter: Option<Value>,
    #[serde(default, rename = "seasonseries")]
    season_series: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct RawHeader {
    #[serde(default, deserialize_with = "rows")]
    competitions: Vec<RawHeaderComp>,
    /// A bowl or a title game's name.
    #[serde(default, rename = "gameNote")]
    game_note: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct RawHeaderComp {
    #[serde(default)]
    date: Option<Value>,
    #[serde(default, rename = "neutralSite")]
    neutral_site: Option<Value>,
    #[serde(default, deserialize_with = "rows")]
    competitors: Vec<RawComp>,
    #[serde(default)]
    status: Option<RawStatus>,
}

#[derive(Debug, Deserialize)]
struct RawStatus {
    #[serde(rename = "type", default)]
    kind: RawStatusType,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStatusType {
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    completed: Option<bool>,
    #[serde(default)]
    short_detail: Option<String>,
    #[serde(default)]
    alt_detail: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawComp {
    #[serde(default)]
    id: String,
    #[serde(default)]
    home_away: String,
    #[serde(default)]
    score: Option<String>,
    #[serde(default, deserialize_with = "rows")]
    linescores: Vec<Value>,
    #[serde(default)]
    team: Option<RawTeam>,
    #[serde(default)]
    record: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct RawDisplay {
    #[serde(default, rename = "displayValue")]
    display_value: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawTeam {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    abbreviation: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBox {
    #[serde(default, deserialize_with = "rows")]
    teams: Vec<RawBoxTeam>,
    #[serde(default, deserialize_with = "rows")]
    players: Vec<RawPlayerGroup>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBoxTeam {
    #[serde(default)]
    home_away: String,
    #[serde(default)]
    team: Option<RawTeam>,
    #[serde(default, deserialize_with = "rows")]
    statistics: Vec<RawStat>,
}

#[derive(Debug, Deserialize)]
struct RawStat {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, rename = "displayValue")]
    display_value: Option<String>,
    /// Baseball groups its rows (batting, pitching, fielding).
    #[serde(default, deserialize_with = "rows")]
    stats: Vec<RawStat>,
}

#[derive(Debug, Deserialize)]
struct RawPlayerGroup {
    #[serde(default)]
    team: Option<RawTeam>,
    #[serde(default, deserialize_with = "rows")]
    statistics: Vec<RawPlayerBlock>,
}

#[derive(Debug, Deserialize)]
struct RawPlayerBlock {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "rows")]
    keys: Vec<Value>,
    #[serde(default, deserialize_with = "rows")]
    athletes: Vec<RawAthleteRow>,
}

#[derive(Debug, Deserialize)]
struct RawAthleteRow {
    #[serde(default)]
    athlete: Option<RawAthlete>,
    #[serde(default)]
    saves: Option<String>,
    #[serde(default, deserialize_with = "rows")]
    stats: Vec<Value>,
}

#[derive(Debug, Deserialize)]
struct RawAthlete {
    #[serde(default, rename = "displayName")]
    display_name: Option<String>,
    #[serde(default)]
    position: Option<RawPos>,
}

#[derive(Debug, Deserialize)]
struct RawPos {
    #[serde(default)]
    abbreviation: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawLeaderSide {
    #[serde(default)]
    team: Option<RawTeam>,
    #[serde(default, deserialize_with = "rows")]
    leaders: Vec<RawLeaderCat>,
}

#[derive(Debug, Deserialize)]
struct RawLeaderCat {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "rows")]
    leaders: Vec<RawLeader>,
}

#[derive(Debug, Deserialize)]
struct RawLeader {
    #[serde(default, rename = "displayValue")]
    display_value: Option<String>,
    #[serde(default, rename = "mainStat")]
    main_stat: Option<Value>,
    #[serde(default)]
    athlete: Option<RawAthlete>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPlay {
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    short_text: Option<String>,
    #[serde(default)]
    shootout: Option<bool>,
    #[serde(default)]
    away_score: Option<u16>,
    #[serde(default)]
    home_score: Option<u16>,
    #[serde(default)]
    period: Option<RawPeriod>,
    #[serde(default)]
    clock: Option<RawDisplay>,
    #[serde(default)]
    team: Option<RawTeam>,
    #[serde(default)]
    scoring_play: Option<bool>,
    #[serde(default)]
    score_value: Option<u16>,
    #[serde(rename = "type", default)]
    kind: Option<RawText>,
    #[serde(default)]
    scoring_type: Option<RawText>,
    #[serde(default)]
    strength: Option<RawText>,
}

#[derive(Debug, Deserialize)]
struct RawPeriod {
    /// Baseball: "Top" or "Bottom".
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    number: Option<u8>,
    #[serde(default, rename = "displayValue")]
    display_value: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawText {
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default, rename = "displayName")]
    display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawInfo {
    #[serde(default)]
    weather: Option<Value>,
    #[serde(default, deserialize_with = "loose")]
    venue: Option<RawVenue>,
    #[serde(default, deserialize_with = "loose")]
    attendance: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct RawVenue {
    #[serde(default, rename = "fullName")]
    full_name: Option<String>,
    #[serde(default)]
    address: Option<RawAddress>,
}

#[derive(Debug, Deserialize)]
struct RawAddress {
    #[serde(default)]
    city: Option<String>,
    #[serde(default)]
    state: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    const CFB: &str =
        include_str!("../fixtures/espn/recorded/summary-detail-college-football.json");
    const BB: &str = include_str!("../fixtures/espn/recorded/summary-detail-pro-basketball.json");
    const HK: &str = include_str!("../fixtures/espn/recorded/summary-detail-hockey.json");

    fn row<'a>(d: &'a GameDetail, key: &str) -> &'a StatRow {
        d.team_stats.iter().find(|r| r.key == key).expect(key)
    }

    fn leader<'a>(d: &'a GameDetail, key: &str) -> &'a LeaderRow {
        d.leaders.iter().find(|r| r.key == key).expect(key)
    }

    #[test]
    fn football_detail_from_recorded_summary() {
        let d = parse_game_detail("401869533", Sport::CollegeFootball, 1_000, CFB).unwrap();
        assert!(d.final_);
        assert_eq!(d.linescore[0].abbr, "TTU");
        assert_eq!(d.linescore[0].periods, ["10", "10", "13", "0"]);
        assert_eq!(d.linescore[0].total, "33");
        assert_eq!(d.linescore[1].abbr, "UTAH");
        assert_eq!(d.linescore[1].total, "34");
        assert_eq!(d.period_labels, ["1", "2", "3", "4"]);
        let yards = row(&d, "totalYards");
        assert_eq!(yards.away, "345");
        assert_eq!(yards.home, "523");
        assert_eq!(row(&d, "possessionTime").away, "28:25");
        assert!(row(&d, "turnovers").lower_is_better);
        assert!(d.team_stats.iter().all(|r| r.key != "sacks"));
        assert_eq!(
            leader(&d, "passingYards").away.as_ref().unwrap().name,
            "Thomas Castellanos"
        );
        assert_eq!(
            leader(&d, "passingYards").home.as_ref().unwrap().name,
            "Devon Dampier"
        );
        match d.timeline {
            Timeline::ScoringPlays { plays } => assert_eq!(plays.len(), 11),
            other => panic!("football timeline {other:?}"),
        }
        let venue = d.venue.unwrap();
        assert_eq!(venue.name, "AT&T Stadium");
        assert_eq!(venue.place, "Arlington, TX");
        assert_eq!(venue.attendance, Some(63416));
    }

    #[test]
    fn basketball_detail_from_recorded_summary() {
        let d = parse_game_detail("401909452", Sport::Basketball, 0, BB).unwrap();
        assert_eq!(row(&d, "fieldGoalPct").away, "54%");
        assert_eq!(row(&d, "fieldGoalPct").home, "46%");
        assert_eq!(
            row(&d, "threePointFieldGoalsMade-threePointFieldGoalsAttempted").away,
            "11-29"
        );
        assert_eq!(
            leader(&d, "points").away.as_ref().unwrap().name,
            "Jayson Tatum"
        );
        assert_eq!(
            leader(&d, "points").home.as_ref().unwrap().name,
            "Daniss Jenkins"
        );
        assert_eq!(d.linescore[0].abbr, "BOS");
        assert_eq!(d.linescore[1].abbr, "DET");
    }

    /// The UI reads camelCase names (`src/types.ts`), the fields inside a timeline too.
    #[test]
    fn timeline_fields_reach_the_ui_in_camel_case() {
        let runs = Timeline::Runs {
            runs: Vec::new(),
            lead_changes: 7,
            ties: 3,
        };
        let sent = serde_json::to_value(&runs).unwrap();
        assert_eq!(
            sent,
            serde_json::json!({ "kind": "runs", "runs": [], "leadChanges": 7, "ties": 3 })
        );
    }

    #[test]
    fn basketball_runs_and_lead_changes_match_boxscore() {
        let d = parse_game_detail("401909452", Sport::Basketball, 0, BB).unwrap();
        let Timeline::Runs {
            runs,
            lead_changes,
            ties,
        } = d.timeline
        else {
            panic!("runs");
        };
        assert!(!runs.is_empty());
        assert!(runs.len() <= 4);
        assert!(runs.iter().all(|r| r.points_for >= RUN_MIN_POINTS));
        assert!(runs.iter().all(|r| r.points_against <= RUN_MAX_AGAINST));
        let raw: Raw = serde_json::from_str(BB).unwrap();
        let events = events_of(Sport::Basketball, &raw);
        let (derived, derived_ties) = lead_and_ties(&events);
        assert_eq!(ties, derived_ties);
        assert_eq!(
            derived, 4,
            "derived lead changes match the box score on this fixture"
        );
        assert_eq!(lead_changes, 4);
    }

    #[test]
    fn hockey_goals_with_strength() {
        let d = parse_game_detail("401892865", Sport::Hockey, 0, HK).unwrap();
        let Timeline::Goals { ref goals } = d.timeline else {
            panic!("goals");
        };
        assert_eq!(goals.len(), 7);
        assert!(goals.iter().any(|g| g.strength == "PP"));
        assert!(goals.iter().any(|g| g.strength == "Even"));
        assert!(goals
            .iter()
            .all(|g| g.strength == "Even" || g.strength == "PP" || g.strength == "SH"));
        assert_eq!(goals.last().unwrap().period, "OT");
        assert_eq!(d.period_labels, ["1", "2", "3", "OT"]);
        assert_eq!(row(&d, "powerPlay").away, "1/2");
        assert_eq!(row(&d, "faceoffPercent").away, "40.4%");
    }

    #[test]
    fn hockey_goalie_saves_leader() {
        let d = parse_game_detail("401892865", Sport::Hockey, 0, HK).unwrap();
        let saves = leader(&d, "saves");
        assert_eq!(saves.away.as_ref().unwrap().name, "Scott Wedgewood");
        assert_eq!(saves.away.as_ref().unwrap().line, "15");
        assert_eq!(saves.home.as_ref().unwrap().name, "Joonas Korpisalo");
        assert_eq!(saves.home.as_ref().unwrap().line, "34");
    }

    #[test]
    fn pct_with_and_without_percent_sign() {
        let body = include_str!("../fixtures/espn/synthetic-pct.json");
        let d = parse_game_detail("p", Sport::Basketball, 0, body).unwrap();
        assert_eq!(row(&d, "fieldGoalPct").away, "54%");
        assert_eq!(row(&d, "fieldGoalPct").home, "46%");
        assert_eq!(pct_text("50.0"), "50.0%");
        assert_eq!(pct_text("50.0%"), "50.0%");
    }

    #[test]
    fn overtime_and_shootout_labels() {
        let ot = parse_game_detail(
            "ot",
            Sport::CollegeFootball,
            0,
            include_str!("../fixtures/espn/synthetic-overtime.json"),
        )
        .unwrap();
        assert_eq!(ot.period_labels, ["1", "2", "3", "4", "OT"]);
        let so = parse_game_detail(
            "so",
            Sport::Hockey,
            0,
            include_str!("../fixtures/espn/synthetic-shootout.json"),
        )
        .unwrap();
        assert_eq!(so.period_labels, ["1", "2", "3", "OT", "SO"]);
    }

    #[test]
    fn missing_leaders_and_empty_boxscore_are_fine() {
        let none = parse_game_detail(
            "n",
            Sport::CollegeFootball,
            0,
            include_str!("../fixtures/espn/synthetic-no-leaders.json"),
        )
        .unwrap();
        assert!(none.leaders.is_empty());
        assert_eq!(row(&none, "totalYards").away, "100");
        let empty = parse_game_detail(
            "e",
            Sport::CollegeFootball,
            0,
            include_str!("../fixtures/espn/synthetic-empty-boxscore.json"),
        )
        .unwrap();
        assert!(empty.team_stats.is_empty());
        assert_eq!(empty.linescore[0].total, "3");
        let quiet = parse_game_detail(
            "q",
            Sport::Basketball,
            0,
            include_str!("../fixtures/espn/synthetic-no-scoring.json"),
        )
        .unwrap();
        match quiet.timeline {
            Timeline::Runs {
                runs, lead_changes, ..
            } => {
                assert!(runs.is_empty());
                assert_eq!(lead_changes, 0);
            }
            other => panic!("{other:?}"),
        }
    }

    fn scored(team: &str, period: &str, clock: &str, points: u16) -> Event {
        Event {
            period: period.into(),
            clock: clock.into(),
            team_id: team.into(),
            points,
            away: 0,
            home: 0,
            text: String::new(),
            kind: String::new(),
            strength: None,
        }
    }

    #[test]
    fn runs_list_in_game_order_not_clock_text_order() {
        // Dec 10 audit E14: "2:00" sorted before "8:00" as text, though 8:00 comes first.
        let events = [
            scored("a", "1", "8:00", 3),
            scored("a", "1", "7:40", 3),
            scored("a", "1", "7:20", 3),
            scored("b", "1", "2:00", 3),
            scored("b", "1", "1:40", 3),
            scored("b", "1", "1:20", 3),
            scored("b", "1", "1:00", 3),
        ];
        let runs = runs_of(&events);
        let starts: Vec<&str> = runs.iter().map(|r| r.start_clock.as_str()).collect();
        assert_eq!(starts, ["8:00", "2:00"]);
    }

    #[test]
    fn a_huge_score_value_does_not_overflow_the_run_margin() {
        let events = [
            scored("a", "1", "5:00", 32_768),
            scored("b", "1", "4:50", 1),
            scored("b", "1", "4:00", 9),
        ];
        let runs = runs_of(&events);
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].points_for, 32_768);
    }

    const PRE: [(Sport, &str); 5] = [
        (
            Sport::CollegeFootball,
            include_str!("../fixtures/espn/pregame-football.json"),
        ),
        (
            Sport::Basketball,
            include_str!("../fixtures/espn/pregame-basketball.json"),
        ),
        (
            Sport::Hockey,
            include_str!("../fixtures/espn/pregame-hockey.json"),
        ),
        (
            Sport::Soccer,
            include_str!("../fixtures/espn/pregame-soccer.json"),
        ),
        (
            Sport::Baseball,
            include_str!("../fixtures/espn/pregame-baseball.json"),
        ),
    ];
    const SC_FINAL: &str = include_str!("../fixtures/espn/final-soccer.json");
    const MLB_FINAL: &str = include_str!("../fixtures/espn/final-baseball.json");

    fn pregame(sport: Sport) -> GameDetail {
        let body = PRE.iter().find(|(s, _)| *s == sport).unwrap().1;
        parse_game_detail("p", sport, 0, body).unwrap()
    }

    fn season<'a>(m: &'a Matchup, key: &str) -> (&'a str, &'a str) {
        let r = m.season_stats.iter().find(|r| r.key == key).expect(key);
        (&r.away, &r.home)
    }

    fn results(form: &[matchup::FormGame]) -> String {
        form.iter().map(|g| g.result.as_str()).collect()
    }

    #[test]
    fn season_numbers_are_never_shown_as_the_box_score() {
        for (sport, body) in PRE {
            let d = parse_game_detail("p", sport, 0, body).unwrap();
            assert!(d.pre && !d.final_, "{sport:?}");
            assert!(d.team_stats.is_empty() && d.leaders.is_empty(), "{sport:?}");
            assert_eq!(d.timeline, Timeline::None, "{sport:?}");
            assert!(d.period_labels.is_empty(), "{sport:?}");
            assert_eq!(d.linescore[0].total, "", "{sport:?}: no 0 before a game");
            assert!(d.matchup.is_some() && d.venue.is_some(), "{sport:?}");
        }
    }

    #[test]
    fn a_football_matchup_has_every_part() {
        let d = pregame(Sport::CollegeFootball);
        let m = d.matchup.unwrap();
        let away = m.records[0].as_ref().unwrap();
        assert_eq!(
            (&*away.overall, away.split.as_deref()),
            ("9-1", Some("4-1 away"))
        );
        assert_eq!(
            m.records[1].as_ref().unwrap().split.as_deref(),
            Some("4-1 home")
        );
        assert_eq!(results(&m.form[0]), "WWLWW");
        // The 2016 game that pads the short list is not recent form.
        assert_eq!(results(&m.form[1]), "WLW");
        assert_eq!(m.form[1][1].score.as_deref(), Some("30-27 OT"));
        assert_eq!(m.form[1][1].opponent.as_deref(), Some("@ LKS"));
        assert_eq!(season(&m, "totalPointsPerGame"), ("31.4", "24.8"));
        assert_eq!(m.season_stats.len(), 8);
        assert_eq!(m.season_leaders.len(), 3);
        assert_eq!(m.season_leaders[0].away.as_ref().unwrap().name, "Alex Arm");
        let [away, home] = m.injuries.unwrap();
        assert_eq!((away.len(), home.len()), (2, 1));
        assert_eq!(
            (&*home[0].status, home[0].part.as_deref()),
            ("Out", Some("Knee"))
        );
        assert_eq!(away[1].part, None, "\"Not Specified\" is not a body part");
        let line = m.line.unwrap();
        assert_eq!((line.spread, line.total), (Some(6.5), Some(48.5)));
        assert_eq!((line.away_price, line.home_price), (Some(-240), Some(198)));
        assert_eq!(line.source.as_deref(), Some("Example Sportsbook"));
        let w = m.weather.unwrap();
        assert_eq!(
            (w.temp_f, w.gust_mph, w.precip_pct),
            (Some(41), Some(18), Some(35))
        );
        assert_eq!(m.note.as_deref(), Some("Harbor Bowl"));
        assert_eq!(m.series, None);
    }

    #[test]
    fn each_sport_reads_its_own_season_stats() {
        let bb = pregame(Sport::Basketball).matchup.unwrap();
        assert_eq!(season(&bb, "fieldGoalPct"), ("47.1%", "49.0%"));
        assert_eq!(season(&bb, "Last Ten Games"), ("6-4", "8-2"));
        assert_eq!(bb.season_leaders[0].home.as_ref().unwrap().line, "27.3");
        assert_eq!(bb.series.unwrap().text, "LKS leads series 2-1");
        let hk = pregame(Sport::Hockey).matchup.unwrap();
        assert_eq!(season(&hk, "avgGoals"), ("3.41", "2.87"));
        assert_eq!(season(&hk, "powerPlayPct"), ("24.1%", "18.8%"));
        assert_eq!(hk.form[1][0].score.as_deref(), Some("3-2 SO"));
        let sc = pregame(Sport::Soccer).matchup.unwrap();
        assert_eq!(season(&sc, "totalGoals"), ("18", "31"));
        assert_eq!(
            sc.records[1].as_ref().unwrap().split.as_deref(),
            Some("36 pts")
        );
        assert_eq!(sc.line.unwrap().draw_price, Some(360));
        let top = sc.season_leaders[0].home.as_ref().unwrap();
        assert_eq!((&*top.name, &*top.line), ("Nils Net", "12"));
        assert_eq!(sc.injuries, None, "the feed has no soccer injury report");
        assert_eq!(sc.series.unwrap().label, "Recent meetings");
        let mlb = pregame(Sport::Baseball).matchup.unwrap();
        assert!(mlb.season_stats.is_empty() && mlb.season_leaders.is_empty());
        assert!(mlb.form.iter().all(Vec::is_empty));
        assert_eq!(mlb.series.unwrap().text, "FMU leads series 4-2");
        assert_eq!(mlb.injuries.unwrap()[1][0].part, None);
    }

    #[test]
    fn a_malformed_pregame_summary_keeps_what_it_can_read() {
        let body = include_str!("../fixtures/espn/pregame-malformed.json");
        let d = parse_game_detail("p", Sport::CollegeFootball, 0, body).unwrap();
        assert_eq!(d.matchup, None, "nothing readable is nothing, not blanks");
        assert_eq!(d.venue.unwrap().name, "Ironwood Field");
        assert_eq!(d.linescore[0].abbr, "CWT");
    }

    #[test]
    fn one_bad_part_never_costs_the_others() {
        let good: Value = serde_json::from_str(PRE[0].1).unwrap();
        let parts = [
            "lastFiveGames",
            "injuries",
            "pickcenter",
            "seasonseries",
            "gameInfo",
            "leaders",
            "plays",
            "scoringPlays",
            "keyEvents",
            "boxscore",
        ];
        for part in parts {
            let mut without = good.clone();
            without[part] = Value::Null;
            let d = parse_game_detail("p", Sport::CollegeFootball, 0, &without.to_string())
                .unwrap_or_else(|| panic!("{part}: null"));
            let m = d.matchup.unwrap();
            assert!(m.records[0].is_some(), "{part}");
            assert_eq!(m.line.is_none(), part == "pickcenter", "{part}");
            assert_eq!(m.injuries.is_none(), part == "injuries", "{part}");
            assert_eq!(m.form[0].is_empty(), part == "lastFiveGames", "{part}");
            assert_eq!(m.weather.is_none(), part == "gameInfo", "{part}");
        }
        let mut odd = good;
        odd["leaders"] = serde_json::json!([7, null, { "leaders": "none" }]);
        odd["gameInfo"] = serde_json::json!("Ironwood Field");
        let d = parse_game_detail("p", Sport::CollegeFootball, 0, &odd.to_string()).unwrap();
        assert!(d.venue.is_none());
        assert!(d.matchup.unwrap().season_leaders.is_empty());
    }

    #[test]
    fn a_postponed_game_has_no_box_score() {
        let mut v: Value = serde_json::from_str(PRE[1].1).unwrap();
        v["header"]["competitions"][0]["status"]["type"] =
            serde_json::json!({ "state": "post", "description": "Postponed" });
        let d = parse_game_detail("p", Sport::Basketball, 0, &v.to_string()).unwrap();
        assert!(!d.final_ && d.team_stats.is_empty());
    }

    #[test]
    fn a_soccer_final_has_its_numbers_and_goals() {
        let d = parse_game_detail("s", Sport::Soccer, 0, SC_FINAL).unwrap();
        assert!(d.final_ && !d.pre);
        assert_eq!(d.period_labels, ["1st", "2nd"]);
        assert_eq!(
            (&*row(&d, "possessionPct").home, &*row(&d, "saves").away),
            ("58.8%", "4")
        );
        assert!(row(&d, "redCards").lower_is_better);
        assert_eq!(leader(&d, "totalShots").home.as_ref().unwrap().line, "5");
        let Timeline::Goals { goals } = &d.timeline else {
            panic!("goals");
        };
        // The feed's goals have no score, so it is counted; the yellow card is not a goal.
        let seen: Vec<_> = goals
            .iter()
            .map(|g| (g.clock.as_str(), g.away, g.home, g.strength.as_str()))
            .collect();
        assert_eq!(
            seen,
            [
                ("23'", 0, 1, ""),
                ("58'", 1, 1, ""),
                ("90'+3'", 1, 2, "Pen")
            ]
        );
        assert_eq!(
            d.matchup.unwrap().form[1].len(),
            1,
            "soccer keeps the form list"
        );
    }

    #[test]
    fn soccer_goals_that_do_not_add_up_are_left_out() {
        let mut v: Value = serde_json::from_str(SC_FINAL).unwrap();
        // An own goal listed under the team that conceded it.
        v["keyEvents"][1]["team"]["id"] = "41".into();
        let d = parse_game_detail("s", Sport::Soccer, 0, &v.to_string()).unwrap();
        assert_eq!(d.timeline, Timeline::Goals { goals: vec![] });
        // A shootout kick is not a goal in the match.
        let mut v: Value = serde_json::from_str(SC_FINAL).unwrap();
        let mut kick = v["keyEvents"][1].clone();
        kick["shootout"] = true.into();
        v["keyEvents"].as_array_mut().unwrap().push(kick);
        let d = parse_game_detail("s", Sport::Soccer, 0, &v.to_string()).unwrap();
        assert!(matches!(d.timeline, Timeline::Goals { goals } if goals.len() == 3));
    }

    #[test]
    fn a_baseball_final_has_its_numbers_and_scoring_plays() {
        let d = parse_game_detail("m", Sport::Baseball, 0, MLB_FINAL).unwrap();
        assert_eq!(d.period_labels.len(), 9);
        assert_eq!(d.period_labels[8], "9");
        // The home team led and did not bat in the 9th. The cell is blank, not a 0.
        assert_eq!(d.linescore[1].periods.len(), 9);
        assert_eq!(d.linescore[1].periods[8], "");
        // "hits" is under batting and pitching; only the first is a team's hits.
        assert_eq!(
            (
                &*row(&d, "batting.hits").away,
                &*row(&d, "batting.hits").home
            ),
            ("6", "8")
        );
        assert_eq!(row(&d, "fielding.errors").away, "1");
        let Timeline::ScoringPlays { plays } = &d.timeline else {
            panic!("scoring plays");
        };
        let when: Vec<_> = plays.iter().map(|p| p.period.as_str()).collect();
        assert_eq!(when, ["Bottom 2nd", "Top 4th", "Bottom 5th"]);
        assert_eq!((plays[2].away, plays[2].home), (1, 3));
    }

    #[test]
    fn a_goalie_row_of_numbers_is_read_by_its_keys() {
        let goalie = |id: &str, name: &str, stats: Value| {
            serde_json::json!({
                "team": { "id": id },
                "statistics": [{
                    "name": "goalies", "keys": ["goalsAgainst", "saves"],
                    "athletes": [{ "athlete": { "displayName": name }, "stats": stats }],
                }],
            })
        };
        let body = serde_json::json!({
            "header": { "competitions": [{ "competitors": [
                { "id": "1", "homeAway": "home" }, { "id": "2", "homeAway": "away" }
            ] }] },
            "boxscore": { "players": [
                goalie("1", "Kit Crease", serde_json::json!(["2", "31"])),
                goalie("2", "Gil Glove", serde_json::json!(["4"])),
            ] },
        });
        let d = parse_game_detail("h", Sport::Hockey, 0, &body.to_string()).unwrap();
        let saves = leader(&d, "saves");
        assert_eq!(saves.home.as_ref().unwrap().line, "31");
        assert_eq!(saves.away, None, "a name with no number is not a leader");
        assert!(d.team_stats.is_empty(), "no \"0/0\" power play without one");
    }

    #[test]
    fn college_basketball_plays_halves() {
        assert_eq!(
            period_labels(Sport::CollegeBasketball, 4, ""),
            ["1", "2", "OT", "2OT"]
        );
        assert_eq!(
            period_labels(Sport::Basketball, 5, ""),
            ["1", "2", "3", "4", "OT"]
        );
        assert_eq!(
            period_labels(Sport::Soccer, 5, ""),
            ["1st", "2nd", "ET1", "ET2", "Pens"]
        );
        assert_eq!(period_labels(Sport::Baseball, 10, "")[9], "10");
    }
}
