//! Pregame matchup info (ez-023): records, recent results, season stats, injuries, the betting
//! line and the weather, read from the ESPN scoreboard and game summary.
//!
//! The feed sends a different set for each sport and league (`docs/ESPN_DATA.md`), so every part
//! is optional. A part that is missing, null or unreadable is left out and the rest still shows.
//! Nothing here is filled in or estimated, and nothing here is an input to the director, the
//! ranking, or captions.

use crate::data::parse::parse_iso8601_ms;
use crate::detail::{pct_text, LeaderRow, StatRow};
use crate::model::{Millis, Side, Sport};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Recent results shown for a team.
const FORM_MAX: usize = 5;
/// A result older than this is not recent form. The feed pads a short list with old seasons: a
/// small school's "last five" went back ten years (2026-12-23).
const FORM_MAX_AGE_MS: Millis = 120 * 24 * 60 * 60 * 1000;
/// Injuries shown for a team.
const INJURIES_MAX: usize = 8;
/// Longest feed text kept (a name, a status, a series line).
const TEXT_MAX: usize = 120;

/// Everything known about a matchup before it starts. Pairs are away, then home.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Matchup {
    pub records: [Option<TeamRecord>; 2],
    /// Newest first.
    pub form: [Vec<FormGame>; 2],
    pub season_stats: Vec<StatRow>,
    pub season_leaders: Vec<LeaderRow>,
    /// `None` when the feed sends no injury report for this game (college, soccer).
    pub injuries: Option<[Vec<Injury>; 2]>,
    pub line: Option<BettingLine>,
    /// Only for a game the feed says is played outdoors.
    pub weather: Option<Weather>,
    pub series: Option<SeriesLine>,
    /// The game's own name ("Harbor Bowl").
    pub note: Option<String>,
}

impl Matchup {
    pub fn is_empty(&self) -> bool {
        *self == Matchup::default()
    }
}

/// A team's record going in ("9-3"), with its record at this end or its points ("5-1 home").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamRecord {
    pub overall: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split: Option<String>,
}

/// One recent result.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormGame {
    /// `W`, `L`, `D` or `T`.
    pub result: String,
    /// As the feed writes it: the winner's score first, with "OT" or "SO".
    pub score: Option<String>,
    /// "vs HPU" at home or "@ HPU" away.
    pub opponent: Option<String>,
    pub at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Injury {
    pub name: String,
    pub pos: Option<String>,
    /// The feed's word: "Out", "Questionable", "Injured Reserve".
    pub status: String,
    /// "Ankle".
    pub part: Option<String>,
}

/// The pregame betting line. The feed keeps the closing line once the game starts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BettingLine {
    /// Who set it, as the feed names them.
    pub source: Option<String>,
    /// Home spread. Negative: the home team is favoured.
    pub spread: Option<f32>,
    /// Over/under.
    pub total: Option<f32>,
    /// American odds.
    pub away_price: Option<i32>,
    pub home_price: Option<i32>,
    /// Soccer only.
    pub draw_price: Option<i32>,
}

/// The forecast at the stadium, or the conditions there once the game is on.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Weather {
    /// "Mostly cloudy".
    pub sky: Option<String>,
    /// Fahrenheit, which is what the feed the app reads sends.
    pub temp_f: Option<i16>,
    pub gust_mph: Option<u16>,
    /// Chance of rain or snow.
    pub precip_pct: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesLine {
    pub label: &'static str,
    /// The feed's sentence: "HPU leads series 2-1".
    pub text: String,
}

/// The part of a matchup the scoreboard already carries, so the page has something to show before
/// a summary arrives, and without one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMatchup {
    /// Away, then home.
    pub records: [Option<TeamRecord>; 2],
    pub line: Option<BettingLine>,
    pub weather: Option<Weather>,
    /// The board says this stadium is outdoors. It sends a forecast for domes too.
    pub outdoors: bool,
}

impl BoardMatchup {
    /// The later board, keeping what it no longer sends: the odds leave the board at kickoff.
    /// Once a game has `started`, the line it had before stays the pregame line.
    pub fn after(mut self, old: &BoardMatchup, started: bool) -> BoardMatchup {
        if self.line.is_none() || (started && old.line.is_some()) {
            self.line = old.line.clone();
        }
        if self.weather.is_none() {
            self.weather = old.weather.clone();
        }
        for (now, was) in self.records.iter_mut().zip(&old.records) {
            if now.is_none() {
                now.clone_from(was);
            }
        }
        self.outdoors |= old.outdoors;
        self
    }
}

impl Weather {
    /// These values, and `other`'s where one is missing.
    fn or(self, other: Option<&Weather>) -> Weather {
        let Some(o) = other else {
            return self;
        };
        Weather {
            sky: self.sky.or_else(|| o.sky.clone()),
            temp_f: self.temp_f.or(o.temp_f),
            gust_mph: self.gust_mph.or(o.gust_mph),
            precip_pct: self.precip_pct.or(o.precip_pct),
        }
    }
}

impl Matchup {
    /// Fill the gaps from the scoreboard, and drop a forecast for a game under a roof.
    pub fn with_board(mut self, board: Option<&BoardMatchup>) -> Matchup {
        let Some(b) = board else {
            self.weather = None;
            return self;
        };
        for (mine, theirs) in self.records.iter_mut().zip(&b.records) {
            if mine.is_none() {
                mine.clone_from(theirs);
            }
        }
        if self.line.is_none() {
            self.line = b.line.clone();
        }
        self.weather = if b.outdoors {
            let merged = self.weather.unwrap_or_default().or(b.weather.as_ref());
            (merged != Weather::default()).then_some(merged)
        } else {
            None
        };
        self
    }

    /// Recent results, season stats and season leaders are only in the summary until the game
    /// starts. They describe the teams coming in, so a later summary keeps the ones already read.
    pub fn keep_from(&mut self, before: &Matchup) {
        for (now, was) in self.form.iter_mut().zip(&before.form) {
            if now.is_empty() {
                now.clone_from(was);
            }
        }
        if self.season_stats.is_empty() {
            self.season_stats.clone_from(&before.season_stats);
        }
        if self.season_leaders.is_empty() {
            self.season_leaders.clone_from(&before.season_leaders);
        }
    }
}

/// Trimmed text, or nothing when it is absent, empty, not text, or too long to be what it claims.
fn text(v: Option<&Value>) -> Option<String> {
    let t = v?.as_str()?.trim();
    (!t.is_empty() && t.len() <= TEXT_MAX).then(|| t.to_string())
}

/// A finite number the feed may send as a number or a numeric string ("+280").
fn number(v: Option<&Value>) -> Option<f64> {
    let n = match v? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().trim_start_matches('+').parse().ok()?,
        _ => return None,
    };
    n.is_finite().then_some(n)
}

fn list(v: Option<&Value>) -> &[Value] {
    v.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// "9-3", "21-11-5", "9-3-0.5". Not a sentence and not an empty record's dash.
fn is_record(s: &str) -> bool {
    s.contains('-')
        && s.starts_with(|c: char| c.is_ascii_digit())
        && s.chars()
            .all(|c| c.is_ascii_digit() || c == '-' || c == '.')
}

/// A record list: the summary header's `record[]` or the board's `records[]`. The split is left
/// out at a neutral site, where neither team is at home.
pub(crate) fn record_of(rows: Option<&Value>, side: Side, neutral: bool) -> Option<TeamRecord> {
    let row = |kinds: &[&str]| {
        list(rows).iter().find_map(|r| {
            let kind = r.get("type")?.as_str()?;
            kinds.contains(&kind).then(|| text(r.get("summary")))?
        })
    };
    let overall = row(&["total"]).filter(|s| is_record(s))?;
    let (kinds, word): (&[&str], _) = match side {
        Side::Home => (&["home", "homerecord"], "home"),
        Side::Away => (&["road", "awayrecord"], "away"),
    };
    let split = if let Some(points) = row(&["points"]).filter(|p| p.parse::<u16>().is_ok()) {
        Some(format!("{points} pts"))
    } else if neutral {
        None
    } else {
        // "0-0 away" before the first road game says nothing.
        row(kinds)
            .filter(|s| is_record(s) && s.contains(|c: char| ('1'..='9').contains(&c)))
            .map(|s| format!("{s} {word}"))
    };
    Some(TeamRecord { overall, split })
}

/// American odds. "EVEN" is +100. Anything between -100 and +100 is not a price.
fn price(v: Option<&Value>) -> Option<i32> {
    let n = match v? {
        Value::String(s) if s.trim().eq_ignore_ascii_case("even") => 100.0,
        v => number(Some(v))?,
    };
    (n.abs() >= 100.0 && n.abs() <= 100_000.0).then_some(n.round() as i32)
}

/// The first odds row with something to show: the board's `odds[]` or the summary's `pickcenter[]`.
pub(crate) fn line_of(rows: &[Value]) -> Option<BettingLine> {
    rows.iter().find_map(one_line)
}

fn one_line(row: &Value) -> Option<BettingLine> {
    // The board nests the moneyline; the summary has it on each team too.
    let side_price = |team: &str, side: &str| {
        price(row.pointer(&format!("/{team}/moneyLine")))
            .or_else(|| price(row.pointer(&format!("/moneyline/{side}/close/odds"))))
    };
    let line = BettingLine {
        source: text(row.pointer("/provider/displayName"))
            .or_else(|| text(row.pointer("/provider/name"))),
        spread: number(row.get("spread"))
            .filter(|s| s.abs() < 80.0)
            .map(|s| s as f32),
        total: number(row.get("overUnder"))
            .filter(|t| *t > 0.0 && *t < 500.0)
            .map(|t| t as f32),
        away_price: side_price("awayTeamOdds", "away"),
        home_price: side_price("homeTeamOdds", "home"),
        draw_price: side_price("drawOdds", "draw"),
    };
    let priced = line.spread.is_some()
        || line.total.is_some()
        || line.away_price.is_some()
        || line.home_price.is_some();
    priced.then_some(line)
}

/// The board's event `weather` or the summary's `gameInfo.weather`. The words are in
/// `displayValue` before the start and in `conditionId` during the game; the other is a number.
pub(crate) fn weather_of(v: Option<&Value>) -> Option<Weather> {
    let v = v?;
    let words = |key: &str| {
        text(v.get(key)).filter(|t| t.chars().next().is_some_and(|c| c.is_ascii_alphabetic()))
    };
    let within = |key: &str, lo: f64, hi: f64| number(v.get(key)).filter(|n| *n >= lo && *n <= hi);
    let w = Weather {
        sky: words("displayValue").or_else(|| words("conditionId")),
        temp_f: within("temperature", -80.0, 140.0).map(|t| t.round() as i16),
        gust_mph: within("gust", 0.0, 200.0).map(|g| g.round() as u16),
        precip_pct: within("precipitation", 0.0, 100.0).map(|p| p.round() as u8),
    };
    (w != Weather::default()).then_some(w)
}

/// `venue.indoor` is an explicit `false`. A board that doesn't say gets no forecast.
pub(crate) fn is_outdoors(venue: Option<&Value>) -> bool {
    venue.and_then(|v| v.get("indoor")).and_then(Value::as_bool) == Some(false)
}

/// One team's row in a list keyed by team (`lastFiveGames[]`, `injuries[]`).
fn team_row<'a>(rows: &'a [Value], team_id: &str) -> Option<&'a Value> {
    if team_id.is_empty() {
        return None;
    }
    rows.iter()
        .find(|r| r.pointer("/team/id").and_then(Value::as_str) == Some(team_id))
}

/// A team's recent results, newest first. `start` is the game's own time.
pub(crate) fn form_of(rows: &[Value], team_id: &str, start: Option<Millis>) -> Vec<FormGame> {
    let events = team_row(rows, team_id).map_or(&[][..], |r| list(r.get("events")));
    let mut games: Vec<FormGame> = events
        .iter()
        .filter_map(|e| {
            let result =
                text(e.get("gameResult")).filter(|r| ["W", "L", "D", "T"].contains(&&**r))?;
            let at = e
                .get("gameDate")
                .and_then(Value::as_str)
                .and_then(parse_iso8601_ms);
            let old = match (at, start) {
                (Some(at), Some(start)) => start.saturating_sub(at) > FORM_MAX_AGE_MS,
                _ => false,
            };
            if old {
                return None;
            }
            let opponent = text(e.pointer("/opponent/abbreviation")).map(|abbr| {
                match e.get("atVs").and_then(Value::as_str) {
                    Some("@") => format!("@ {abbr}"),
                    _ => format!("vs {abbr}"),
                }
            });
            Some(FormGame {
                result,
                score: text(e.get("score")),
                opponent,
                at,
            })
        })
        .collect();
    // The feed lists the oldest first. One with no date keeps its place at the end.
    games.reverse();
    games.sort_by_key(|g| std::cmp::Reverse(g.at));
    games.truncate(FORM_MAX);
    games
}

/// Both teams' injuries, newest first as the feed has them. `None` without a report for either.
pub(crate) fn injuries_of(rows: &[Value], away: &str, home: &str) -> Option<[Vec<Injury>; 2]> {
    let of = |id: &str| -> Vec<Injury> {
        team_row(rows, id)
            .map_or(&[][..], |r| list(r.get("injuries")))
            .iter()
            .filter_map(|i| {
                Some(Injury {
                    name: text(i.pointer("/athlete/displayName"))?,
                    pos: text(i.pointer("/athlete/position/abbreviation")),
                    status: text(i.get("status"))?,
                    part: text(i.pointer("/details/type"))
                        .filter(|p| !p.eq_ignore_ascii_case("not specified")),
                })
            })
            .take(INJURIES_MAX)
            .collect()
    };
    let both = [of(away), of(home)];
    both.iter().any(|t| !t.is_empty()).then_some(both)
}

/// How the two teams have done against each other. Other kinds the feed sends ("Series starts
/// 2/19") say nothing yet.
pub(crate) fn series_of(rows: &[Value]) -> Option<SeriesLine> {
    [
        ("playoff", "Playoff series"),
        ("season", "Season series"),
        ("head-to-head", "Recent meetings"),
    ]
    .into_iter()
    .find_map(|(kind, label)| {
        let row = rows
            .iter()
            .find(|r| r.get("type").and_then(Value::as_str) == Some(kind))?;
        Some(SeriesLine {
            label,
            text: text(row.get("summary"))?,
        })
    })
}

struct SeasonSpec {
    key: &'static str,
    label: &'static str,
    lower: bool,
    pct: bool,
}

const fn up(key: &'static str, label: &'static str) -> SeasonSpec {
    SeasonSpec {
        key,
        label,
        lower: false,
        pct: false,
    }
}

const fn down(key: &'static str, label: &'static str) -> SeasonSpec {
    SeasonSpec {
        lower: true,
        ..up(key, label)
    }
}

const fn pct(key: &'static str, label: &'static str) -> SeasonSpec {
    SeasonSpec {
        pct: true,
        ..up(key, label)
    }
}

const FOOTBALL: &[SeasonSpec] = &[
    up("totalPointsPerGame", "Points per game"),
    down("totalPointsPerGameAllowed", "Points allowed"),
    up("yardsPerGame", "Yards per game"),
    down("yardsPerGameAllowed", "Yards allowed"),
    up("passingYardsPerGame", "Passing yards"),
    up("rushingYardsPerGame", "Rushing yards"),
    down("passingYardsPerGameAllowed", "Pass yards allowed"),
    down("rushingYardsPerGameAllowed", "Rush yards allowed"),
];
const BASKETBALL: &[SeasonSpec] = &[
    up("avgPoints", "Points per game"),
    down("avgPointsAgainst", "Points allowed"),
    pct("fieldGoalPct", "Field goal %"),
    pct("threePointFieldGoalPct", "3-point %"),
    up("avgRebounds", "Rebounds"),
    up("avgAssists", "Assists"),
    down("avgTotalTurnovers", "Turnovers"),
    up("Last Ten Games", "Last 10 games"),
];
const HOCKEY: &[SeasonSpec] = &[
    up("avgGoals", "Goals per game"),
    down("avgGoalsAgainst", "Goals allowed"),
    pct("powerPlayPct", "Power play %"),
    pct("penaltyKillPct", "Penalty kill %"),
    up("avgShots", "Shots per game"),
    down("avgShotsAgainst", "Shots allowed"),
];
const SOCCER: &[SeasonSpec] = &[
    up("totalGoals", "Goals"),
    down("goalsConceded", "Goals allowed"),
    up("goalDifference", "Goal difference"),
    up("goalAssists", "Assists"),
];

/// Season stats side by side. `value(side, key)` reads one from the summary's box score, which
/// holds season numbers until the game starts. Baseball sends none.
pub(crate) fn season_rows<'a>(
    sport: Sport,
    value: impl Fn(Side, &str) -> Option<&'a str>,
) -> Vec<StatRow> {
    let specs = match sport {
        Sport::CollegeFootball | Sport::ProFootball => FOOTBALL,
        Sport::Basketball | Sport::CollegeBasketball => BASKETBALL,
        Sport::Hockey => HOCKEY,
        Sport::Soccer => SOCCER,
        Sport::Baseball | Sport::Mma => &[],
    };
    specs
        .iter()
        .filter_map(|s| {
            let read = |side| {
                let raw = value(side, s.key).unwrap_or_default().trim();
                if s.pct {
                    pct_text(raw)
                } else {
                    raw.to_string()
                }
            };
            let (away, home) = (read(Side::Away), read(Side::Home));
            (!away.is_empty() || !home.is_empty())
                .then(|| StatRow::new(s.key, s.label, away, home, s.lower))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn arr(v: Value) -> Vec<Value> {
        v.as_array().cloned().unwrap()
    }

    #[test]
    fn a_record_has_its_split_only_at_a_real_home_game() {
        let rows = json!([
            { "type": "total", "summary": "9-3" },
            { "type": "home", "summary": "5-1" },
            { "type": "road", "summary": "4-2" },
        ]);
        let home = record_of(Some(&rows), Side::Home, false).unwrap();
        assert_eq!(
            (&*home.overall, home.split.as_deref()),
            ("9-3", Some("5-1 home"))
        );
        let away = record_of(Some(&rows), Side::Away, false).unwrap();
        assert_eq!(away.split.as_deref(), Some("4-2 away"));
        assert_eq!(
            record_of(Some(&rows), Side::Home, true).unwrap().split,
            None
        );
        // The college board's names for the same rows.
        let college = json!([
            { "type": "total", "summary": "6-6" },
            { "type": "awayrecord", "summary": "2-4" },
        ]);
        let away = record_of(Some(&college), Side::Away, false).unwrap();
        assert_eq!(away.split.as_deref(), Some("2-4 away"));
    }

    #[test]
    fn soccer_records_carry_points() {
        let rows = json!([
            { "type": "total", "summary": "6-7-3" },
            { "type": "points", "summary": "25" },
        ]);
        let r = record_of(Some(&rows), Side::Home, false).unwrap();
        assert_eq!((&*r.overall, r.split.as_deref()), ("6-7-3", Some("25 pts")));
    }

    #[test]
    fn a_missing_or_malformed_record_is_none() {
        for rows in [
            json!(null),
            json!([]),
            json!({}),
            json!("9-3"),
            json!([null, 4]),
            json!([{ "type": "total" }]),
            json!([{ "type": "total", "summary": null }]),
            json!([{ "type": "total", "summary": 9 }]),
            json!([{ "type": "total", "summary": "-" }]),
            json!([{ "type": "total", "summary": "To be decided" }]),
            json!([{ "type": "home", "summary": "5-1" }]),
        ] {
            assert_eq!(record_of(Some(&rows), Side::Home, false), None, "{rows}");
        }
        assert_eq!(record_of(None, Side::Home, false), None);
    }

    #[test]
    fn the_line_reads_the_board_and_the_summary_shapes() {
        // The board nests the moneyline as text; the summary has numbers on each team.
        let board = arr(json!([null, {
            "provider": { "name": "Example Book" },
            "details": "CWT -7", "spread": 7.0, "overUnder": 35.5,
            "homeTeamOdds": { "favorite": false },
            "moneyline": {
                "home": { "close": { "odds": "+280" } },
                "away": { "close": { "odds": "-349" } },
            },
        }]));
        let line = line_of(&board).unwrap();
        assert_eq!(line.source.as_deref(), Some("Example Book"));
        assert_eq!((line.spread, line.total), (Some(7.0), Some(35.5)));
        assert_eq!((line.away_price, line.home_price), (Some(-349), Some(280)));
        assert_eq!(line.draw_price, None);
        let summary = arr(json!([{
            "provider": { "name": "Example Book", "displayName": "Example Sportsbook" },
            "spread": -0.5, "overUnder": 2.5,
            "awayTeamOdds": { "moneyLine": 225 },
            "homeTeamOdds": { "moneyLine": 120.0 },
            "drawOdds": { "moneyLine": 250.0 },
        }]));
        let line = line_of(&summary).unwrap();
        assert_eq!(line.source.as_deref(), Some("Example Sportsbook"));
        assert_eq!(
            (line.away_price, line.home_price, line.draw_price),
            (Some(225), Some(120), Some(250))
        );
    }

    #[test]
    fn a_line_with_nothing_usable_is_none() {
        for rows in [
            json!([]),
            json!([null]),
            json!([{ "provider": { "name": "Example Book" } }]),
            json!([{ "spread": "off", "overUnder": 0, "homeTeamOdds": { "moneyLine": 4 } }]),
            json!([{ "spread": null, "overUnder": null, "homeTeamOdds": null }]),
            json!(["line", 3, []]),
        ] {
            assert_eq!(line_of(&arr(rows.clone())), None, "{rows}");
        }
        // A row with one good number shows that number, and only that.
        let line = line_of(&arr(json!([{ "overUnder": "41.5", "spread": "off" }]))).unwrap();
        assert_eq!((line.total, line.spread), (Some(41.5), None));
        let even = arr(json!([{ "moneyline": { "home": { "close": { "odds": "EVEN" } } } }]));
        assert_eq!(line_of(&even).unwrap().home_price, Some(100));
    }

    #[test]
    fn weather_words_come_from_whichever_field_has_them() {
        let before = json!({ "displayValue": "Cloudy", "conditionId": "7", "temperature": 58 });
        let during = json!({ "displayValue": "34", "conditionId": "Mostly clear",
            "temperature": 54, "gust": 7, "precipitation": 0 });
        let w = weather_of(Some(&before)).unwrap();
        assert_eq!((w.sky.as_deref(), w.temp_f), (Some("Cloudy"), Some(58)));
        assert_eq!((w.gust_mph, w.precip_pct), (None, None));
        let w = weather_of(Some(&during)).unwrap();
        assert_eq!(w.sky.as_deref(), Some("Mostly clear"));
        assert_eq!((w.gust_mph, w.precip_pct), (Some(7), Some(0)));
    }

    #[test]
    fn unreadable_weather_is_left_out() {
        for v in [
            json!(null),
            json!({}),
            json!("Cloudy"),
            json!({ "temperature": 900, "gust": -3, "precipitation": "high" }),
            json!({ "displayValue": "34", "conditionId": "7" }),
        ] {
            assert_eq!(weather_of(Some(&v)), None, "{v}");
        }
        assert_eq!(weather_of(None), None);
    }

    #[test]
    fn a_forecast_shows_only_for_a_stadium_the_board_says_is_outdoors() {
        assert!(is_outdoors(Some(&json!({ "indoor": false }))));
        for v in [
            json!({ "indoor": true }),
            json!({}),
            json!({ "indoor": null }),
            json!(null),
        ] {
            assert!(!is_outdoors(Some(&v)), "{v}");
        }
        assert!(!is_outdoors(None));
        let summary = Matchup {
            weather: Some(Weather {
                temp_f: Some(24),
                gust_mph: Some(30),
                ..Weather::default()
            }),
            ..Matchup::default()
        };
        let board = |outdoors| BoardMatchup {
            weather: Some(Weather {
                sky: Some("Snow".into()),
                temp_f: Some(25),
                ..Weather::default()
            }),
            outdoors,
            ..BoardMatchup::default()
        };
        // The summary's numbers with the board's words.
        let w = summary
            .clone()
            .with_board(Some(&board(true)))
            .weather
            .unwrap();
        assert_eq!(
            (w.sky.as_deref(), w.temp_f, w.gust_mph),
            (Some("Snow"), Some(24), Some(30))
        );
        assert_eq!(
            summary.clone().with_board(Some(&board(false))).weather,
            None
        );
        assert_eq!(summary.with_board(None).weather, None);
    }

    fn last(date: &str, result: &str) -> Value {
        json!({ "gameDate": date, "gameResult": result, "score": "3-2 OT", "atVs": "@",
            "opponent": { "abbreviation": "HPU" } })
    }

    #[test]
    fn form_is_newest_first_and_leaves_out_old_seasons() {
        let rows = arr(json!([
            { "team": { "id": "2" }, "events": [last("2026-12-01T00:00Z", "W")] },
            { "team": { "id": "1" }, "events": [
                last("2016-12-11T00:00Z", "L"),
                last("2026-12-05T00:00Z", "W"),
                last("2026-12-19T00:00Z", "D"),
            ] },
        ]));
        let start = parse_iso8601_ms("2026-12-28T17:00Z");
        let form = form_of(&rows, "1", start);
        let results: Vec<&str> = form.iter().map(|g| &*g.result).collect();
        assert_eq!(results, ["D", "W"]);
        assert_eq!(form[0].opponent.as_deref(), Some("@ HPU"));
        assert_eq!(form[0].score.as_deref(), Some("3-2 OT"));
        assert_eq!(form_of(&rows, "2", start).len(), 1);
        assert!(form_of(&rows, "3", start).is_empty());
        assert!(form_of(&rows, "", start).is_empty());
    }

    #[test]
    fn malformed_form_rows_are_skipped() {
        let rows = arr(json!([
            null,
            { "team": null, "events": [] },
            { "team": { "id": "1" }, "events": [
                null,
                { "gameResult": null },
                { "gameResult": "Win" },
                { "gameResult": "L", "score": 14, "opponent": null, "gameDate": "soon" },
            ] },
            { "team": { "id": "2" }, "events": null },
            { "team": { "id": "4" }, "events": "none" },
        ]));
        let form = form_of(&rows, "1", Some(1));
        assert_eq!(form.len(), 1);
        assert_eq!(form[0].result, "L");
        assert_eq!(
            (&form[0].score, &form[0].opponent, form[0].at),
            (&None, &None, None)
        );
        assert!(form_of(&rows, "2", None).is_empty());
        assert!(form_of(&rows, "4", None).is_empty());
    }

    #[test]
    fn injuries_need_a_name_and_a_status() {
        let rows = arr(json!([
            { "team": { "id": "h" }, "injuries": [] },
            { "team": { "id": "a" }, "injuries": [
                { "status": "Out", "athlete": { "displayName": "Sam Sample",
                    "position": { "abbreviation": "QB" } }, "details": { "type": "Ankle" } },
                { "status": "Out", "athlete": { "displayName": "Drew Demo", "position": null },
                    "details": { "type": "Not Specified" } },
                { "status": "Out", "athlete": null },
                { "athlete": { "displayName": "No Status" } },
                null,
            ] },
        ]));
        let [away, home] = injuries_of(&rows, "a", "h").unwrap();
        assert_eq!(away.len(), 2);
        assert_eq!(
            (away[0].pos.as_deref(), away[0].part.as_deref()),
            (Some("QB"), Some("Ankle"))
        );
        assert_eq!((&away[1].pos, &away[1].part), (&None, &None));
        assert!(home.is_empty());
        // No report at all, and a report with nobody on it, are both no section.
        assert_eq!(injuries_of(&[], "a", "h"), None);
        assert_eq!(injuries_of(&rows, "x", "h"), None);
    }

    #[test]
    fn a_long_injury_list_is_capped() {
        let many: Vec<Value> = (0..40)
            .map(
                |i| json!({ "status": "Out", "athlete": { "displayName": format!("Player {i}") } }),
            )
            .collect();
        let rows = arr(json!([{ "team": { "id": "a" }, "injuries": many }]));
        assert_eq!(injuries_of(&rows, "a", "h").unwrap()[0].len(), INJURIES_MAX);
    }

    #[test]
    fn the_series_prefers_the_playoffs_and_skips_one_not_played() {
        let rows = arr(json!([
            { "type": "current", "summary": "HPU leads 2-1" },
            { "type": "season", "summary": "CWT wins series 2-1" },
            { "type": "playoff", "summary": "HPU leads series 2-0" },
        ]));
        let s = series_of(&rows).unwrap();
        assert_eq!(
            (s.label, &*s.text),
            ("Playoff series", "HPU leads series 2-0")
        );
        assert_eq!(series_of(&rows[..2]).unwrap().label, "Season series");
        let soon = arr(json!([{ "type": "preseason", "summary": "Series starts 2/19" }]));
        assert_eq!(series_of(&soon), None);
        assert_eq!(
            series_of(&arr(json!([null, { "type": "season", "summary": null }]))),
            None
        );
    }

    #[test]
    fn the_board_keeps_the_line_it_had_before_the_start() {
        let line = |total: f32| {
            Some(BettingLine {
                source: None,
                spread: None,
                total: Some(total),
                away_price: None,
                home_price: None,
                draw_price: None,
            })
        };
        let old = BoardMatchup {
            line: line(41.5),
            outdoors: true,
            ..BoardMatchup::default()
        };
        let next = |l| BoardMatchup {
            line: l,
            ..BoardMatchup::default()
        };
        assert_eq!(next(None).after(&old, true).line, line(41.5));
        assert_eq!(next(line(60.5)).after(&old, true).line, line(41.5));
        assert_eq!(next(line(42.5)).after(&old, false).line, line(42.5));
        assert!(next(None).after(&old, true).outdoors);
    }
}
