//! Load a real past slate the user downloaded from CollegeFootballData into a replay fixture.
//!
//! This is an offline file import for the replay harness only: no key, no network. The app has
//! no CollegeFootballData adapter any more (ez-008); its live data comes from ESPN. There is no
//! ESPN-shaped importer yet, so this one stays for evaluating the director on a real slate.
//!
//! Expected directory layout (kept locally by the user; never committed):
//!
//! ```text
//! slate/
//!   games.json            # CFBD /games response (array)
//!   plays/{gameId}.json   # CFBD /plays response for that game (array)
//!   wp/{gameId}.json      # optional: CFBD /metrics/wp response
//! ```
//!
//! Both camelCase (v2) and snake_case (v1) field names are accepted. Plays need `wallclock`
//! timestamps for meaningful timing; without them plays are spaced ~40 s apart and stoppages get
//! a synthetic gap, and the report says so. Break truth is *estimated* from play gaps ≥ 100 s
//! after a stoppage, as in research §6.2.

use super::{Fixture, FixtureEvent, TileSpec, TruthBreak};
use crate::data::parse::{classify_play_type, derive_abbr, parse_iso8601_ms, placeholder_color};
use crate::model::{
    Broadcast, DetectionMode, Game, GameStatus, Millis, Play, PlayType, Side, Situation, Sport,
    Team, WinProb,
};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error("could not read {0}: {1}")]
    Io(String, std::io::Error),
    #[error("could not parse {0}: {1}")]
    Json(String, serde_json::Error),
    #[error("no games with plays found in {0}")]
    Empty(String),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfbdGame {
    id: serde_json::Value,
    #[serde(alias = "home_team")]
    home_team: Option<String>,
    #[serde(default, alias = "home_id")]
    home_id: Option<serde_json::Value>,
    #[serde(alias = "away_team")]
    away_team: Option<String>,
    #[serde(default, alias = "away_id")]
    away_id: Option<serde_json::Value>,
    #[serde(default, alias = "start_date")]
    start_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Clock {
    #[serde(default)]
    minutes: Option<u32>,
    #[serde(default)]
    seconds: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfbdPlay {
    id: serde_json::Value,
    #[serde(default)]
    offense: Option<String>,
    #[serde(default)]
    home: Option<String>,
    #[serde(default, alias = "offense_score")]
    offense_score: Option<u16>,
    #[serde(default, alias = "defense_score")]
    defense_score: Option<u16>,
    #[serde(default)]
    period: Option<u8>,
    #[serde(default)]
    clock: Option<Clock>,
    #[serde(default, alias = "yards_to_goal")]
    yards_to_goal: Option<i32>,
    #[serde(default)]
    down: Option<u8>,
    #[serde(default)]
    distance: Option<i32>,
    #[serde(default, alias = "play_type")]
    play_type: Option<String>,
    #[serde(default, alias = "play_text")]
    play_text: Option<String>,
    #[serde(default)]
    wallclock: Option<String>,
    #[serde(default, alias = "play_number")]
    play_number: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfbdWp {
    #[serde(alias = "play_id")]
    play_id: serde_json::Value,
    #[serde(
        alias = "home_win_prob",
        alias = "homeWinProb",
        alias = "home_win_probability"
    )]
    home_win_probability: f32,
}

fn id_str(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        o => o.to_string(),
    }
}

fn read(path: &Path) -> Result<String, ImportError> {
    std::fs::read_to_string(path).map_err(|e| ImportError::Io(path.display().to_string(), e))
}

fn team(name: &str, id: Option<&serde_json::Value>) -> Team {
    let id = id.map(id_str).unwrap_or_else(|| name.to_string());
    Team {
        abbr: derive_abbr(name),
        color: placeholder_color(&id),
        name: name.to_string(),
        id,
        rank: None,
        short_name: String::new(),
        aliases: Vec::new(),
        logo: None,
        conference: None,
        alternate_color: None,
        color_missing: true,
    }
}

/// Load a CFBD-shaped slate directory. Up to `max_tiles` games become tiles (data-only).
pub fn load_dir(dir: &Path, max_tiles: usize) -> Result<Fixture, ImportError> {
    let games_path = dir.join("games.json");
    let body = read(&games_path)?;
    let raw: Vec<CfbdGame> = serde_json::from_str(&body)
        .map_err(|e| ImportError::Json(games_path.display().to_string(), e))?;
    let mut events = Vec::new();
    let mut truth = Vec::new();
    let mut games = Vec::new();
    let mut tiles = Vec::new();
    let mut synthetic_timing = false;
    let mut fallback_clock: Millis = 0;

    for g in raw {
        let gid = id_str(&g.id);
        let plays_path = dir.join("plays").join(format!("{gid}.json"));
        if !plays_path.exists() {
            continue;
        }
        let body = read(&plays_path)?;
        let mut plays: Vec<CfbdPlay> = serde_json::from_str(&body)
            .map_err(|e| ImportError::Json(plays_path.display().to_string(), e))?;
        plays.sort_by_key(|p| {
            (
                p.period.unwrap_or(0),
                std::cmp::Reverse(
                    p.clock
                        .as_ref()
                        .map(|c| c.minutes.unwrap_or(0) * 60 + c.seconds.unwrap_or(0))
                        .unwrap_or(0),
                ),
                p.play_number.unwrap_or(0),
            )
        });
        let wp: BTreeMap<String, f32> = {
            let p = dir.join("wp").join(format!("{gid}.json"));
            if p.exists() {
                let b = read(&p)?;
                let rows: Vec<CfbdWp> = serde_json::from_str(&b)
                    .map_err(|e| ImportError::Json(p.display().to_string(), e))?;
                rows.into_iter()
                    .map(|r| (id_str(&r.play_id), r.home_win_probability))
                    .collect()
            } else {
                BTreeMap::new()
            }
        };
        let home_name = g.home_team.clone().unwrap_or_else(|| "Home".into());
        let away_name = g.away_team.clone().unwrap_or_else(|| "Away".into());
        let home = team(&home_name, g.home_id.as_ref());
        let away = team(&away_name, g.away_id.as_ref());
        let kickoff = g.start_date.as_deref().and_then(parse_iso8601_ms);
        let mut game = Game {
            id: gid.clone(),
            sport: Sport::CollegeFootball,
            home: home.clone(),
            away: away.clone(),
            home_score: 0,
            away_score: 0,
            status: GameStatus::Scheduled,
            period: 0,
            clock_secs: 900,
            situation: Situation::default(),
            win_prob: None,
            pregame: None,
            broadcasts: vec![Broadcast {
                name: format!("Game {gid}"),
            }],
            last_play_text: None,
            starts_at: kickoff,
            baseball: None,
            season_type: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
        };
        games.push(game.clone());
        let mut t_prev: Option<Millis> = None;
        let mut last_stop: Option<(Millis, PlayType)> = None;
        for (i, p) in plays.iter().enumerate() {
            let pt = classify_play_type(p.play_type.as_deref().unwrap_or(""));
            let at = match p.wallclock.as_deref().and_then(parse_iso8601_ms) {
                Some(w) => w,
                None => {
                    synthetic_timing = true;
                    let base = t_prev.unwrap_or_else(|| kickoff.unwrap_or(fallback_clock));
                    let gap = match last_stop {
                        Some((_, PlayType::EndHalf)) => 20 * 60_000,
                        Some(_) => 150_000,
                        None => 40_000,
                    };
                    base + if t_prev.is_some() { gap } else { 0 }
                }
            };
            let at = t_prev.map_or(at, |t| at.max(t));
            let offense_is_home = p
                .offense
                .as_deref()
                .zip(p.home.as_deref())
                .map(|(o, h)| o == h);
            let offense = offense_is_home.map(|h| if h { Side::Home } else { Side::Away });
            if let (Some(os), Some(ds), Some(h)) =
                (p.offense_score, p.defense_score, offense_is_home)
            {
                let (hs, aws) = if h { (os, ds) } else { (ds, os) };
                game.home_score = game.home_score.max(hs);
                game.away_score = game.away_score.max(aws);
            }
            game.status = match pt {
                PlayType::EndGame => GameStatus::Final,
                PlayType::EndHalf => GameStatus::Halftime,
                _ => GameStatus::InProgress,
            };
            game.period = p.period.unwrap_or(game.period);
            if let Some(c) = &p.clock {
                game.clock_secs = c.minutes.unwrap_or(0) * 60 + c.seconds.unwrap_or(0);
            }
            let ytg = p
                .yards_to_goal
                .filter(|y| (1..=99).contains(y))
                .map(|y| y as u8);
            let dist = p.distance.filter(|d| (1..=99).contains(d)).map(|d| d as u8);
            game.situation = Situation {
                possession: offense,
                down: p.down.filter(|d| (1..=4).contains(d)),
                distance: dist,
                goal_to_go: matches!((dist, ytg), (Some(d), Some(y)) if d >= y),
                yards_to_goal: ytg,
                is_red_zone: false,
                is_try: false,
            };
            let pid = id_str(&p.id);
            let home_wp = wp.get(&pid).copied();
            if let Some(w) = home_wp {
                game.win_prob = Some(WinProb::new(w));
            }
            // Estimated truth: a gap ≥ 100 s after a stoppage.
            if let (Some((stop_at, _)), true) = (last_stop, pt.is_snap()) {
                if at.saturating_sub(stop_at) >= 100_000 {
                    truth.push(TruthBreak {
                        game_id: gid.clone(),
                        start: stop_at + 5_000,
                        end: at.saturating_sub(15_000).max(stop_at + 6_000),
                        cause: "estimated from gap".into(),
                    });
                }
            }
            let stoppage = matches!(
                pt,
                PlayType::Kickoff
                    | PlayType::ExtraPoint
                    | PlayType::TwoPoint
                    | PlayType::FieldGoalGood
                    | PlayType::Safety
                    | PlayType::Punt
                    | PlayType::Turnover
                    | PlayType::Timeout
                    | PlayType::EndPeriod
                    | PlayType::EndHalf
            );
            last_stop = if stoppage { Some((at, pt)) } else { None };
            let play = Play {
                id: pid,
                game_id: gid.clone(),
                seq: i as u32 + 1,
                period: game.period,
                clock_secs: game.clock_secs,
                play_type: pt,
                offense,
                down: game.situation.down,
                distance: dist,
                yards_to_goal: ytg,
                home_score: game.home_score,
                away_score: game.away_score,
                text: p.play_text.clone().unwrap_or_default(),
                wallclock: Some(at),
                change_of_possession: false,
            };
            events.push(FixtureEvent::Play {
                at,
                game: Box::new(game.clone()),
                play,
                home_wp,
            });
            t_prev = Some(at);
        }
        if let Some(t) = t_prev {
            game.status = GameStatus::Final;
            events.push(FixtureEvent::Scoreboard {
                at: t + 30_000,
                games: vec![game.clone()],
            });
            // Games without any timing play back to back.
            fallback_clock = fallback_clock.max(t + 60_000);
        }
        if tiles.len() < max_tiles {
            tiles.push(TileSpec {
                index: tiles.len() as u8,
                game_id: gid,
                delay_ms: 6_000,
                detection: DetectionMode::DataOnly,
                label: "Recorded slate · data only".into(),
            });
        }
    }
    if events.is_empty() {
        return Err(ImportError::Empty(dir.display().to_string()));
    }
    events.sort_by_key(FixtureEvent::at);
    let start_ms = events
        .first()
        .map(FixtureEvent::at)
        .unwrap_or(0)
        .saturating_sub(60_000);
    let end_ms = events.last().map(FixtureEvent::at).unwrap_or(0) + 60_000;
    Ok(Fixture {
        name: format!(
            "Recorded slate from {}",
            dir.file_name()
                .map(|f| f.to_string_lossy().to_string())
                .unwrap_or_default()
        ),
        note: if synthetic_timing {
            "Loaded from local CFBD-shaped JSON. Some plays lacked wallclock; timing is approximate.".into()
        } else {
            "Loaded from local CFBD-shaped JSON (user-supplied, not committed).".into()
        },
        truth_source: "estimated_from_gaps".into(),
        start_ms,
        end_ms,
        games,
        tiles,
        events,
        truth_breaks: truth,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_cfbd_shaped_fixture_dir() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/replay/cfbd-slate");
        let fx = load_dir(&dir, 8).unwrap();
        assert_eq!(fx.games.len(), 1);
        assert_eq!(fx.tiles.len(), 1);
        assert_eq!(fx.truth_source, "estimated_from_gaps");
        assert!(fx.truth_breaks.len() >= 2, "{:?}", fx.truth_breaks);
        let plays = fx
            .events
            .iter()
            .filter(|e| matches!(e, FixtureEvent::Play { .. }))
            .count();
        assert_eq!(plays, 10);
        // Replays end to end.
        let r = super::super::run(&fx, &super::super::ReplayOptions::default());
        assert_eq!(r.metrics.featured_in_break_s, 0);
        assert_eq!(r.metrics.scoring_plays, 1);
    }

    #[test]
    fn missing_dir_is_an_error() {
        assert!(load_dir(Path::new("/nonexistent/endzone"), 8).is_err());
    }
}
