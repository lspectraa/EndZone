//! Big-moment replay tests: a scoring play in a game that is not featured, fed through the same
//! [`Engine`] path the replay harness and the app use (fixture events → slate → break detector →
//! director → snapshot). Every fixture is fictional.

use super::{apply_event, engine_for, Fixture, FixtureEvent, TileSpec};
use crate::engine::{EngineConfig, EngineMode, UiSnapshot};
use crate::model::test_support::{game, team};
use crate::model::{DetectionMode, Game, Millis, Play, PlayType, Side, WinProb};

const TICK: Millis = 1_000;

fn tile(index: u8, game_id: &str, delay_ms: u64) -> TileSpec {
    TileSpec {
        index,
        game_id: game_id.into(),
        delay_ms,
        // Data only: no simulated scorebug, so the break detector runs from the feed alone.
        detection: DetectionMode::DataOnly,
        label: "Provider window · remote-control mode".into(),
    }
}

fn fixture(
    games: Vec<Game>,
    tiles: Vec<TileSpec>,
    events: Vec<FixtureEvent>,
    end: Millis,
) -> Fixture {
    Fixture {
        name: "big moment (fictional)".into(),
        note: String::new(),
        truth_source: "none".into(),
        start_ms: 0,
        end_ms: end,
        games,
        tiles,
        events,
        truth_breaks: vec![],
    }
}

/// Replay `fx` tick by tick and return every snapshot.
fn replay(fx: &Fixture, cfg: EngineConfig) -> Vec<UiSnapshot> {
    let mut e = engine_for(fx, EngineMode::Replay, cfg);
    let mut cursor = 0;
    let mut out = Vec::new();
    let mut t = fx.start_ms;
    while t <= fx.end_ms {
        while cursor < fx.events.len() && fx.events[cursor].at() <= t {
            apply_event(&mut e, &fx.events[cursor], t);
            cursor += 1;
        }
        out.push(e.tick(t));
        t += TICK;
    }
    out
}

fn featured_at(snaps: &[UiSnapshot], t: Millis) -> Option<u8> {
    snaps
        .iter()
        .rev()
        .find(|s| s.now <= t)
        .and_then(|s| s.featured)
}

/// Q4 5:00, home up 3, away ball in its own end: close and late, the best game on the board.
fn close_late(id: &str) -> Game {
    let mut g = game(id);
    g.home = team(&format!("H{id}"), "Marrow Valley");
    g.away = team(&format!("A{id}"), "Granite Bluff");
    g.period = 4;
    g.clock_secs = 300;
    g.home_score = 27;
    g.away_score = 24;
    g.win_prob = Some(WinProb::new(0.55));
    g.situation.possession = Some(Side::Away);
    g.situation.down = Some(2);
    g.situation.distance = Some(7);
    g.situation.yards_to_goal = Some(62);
    g
}

/// Q2, 7–7, away ball at its own 40: nothing on the board says a score is coming.
fn midfield(id: &str) -> Game {
    let mut g = game(id);
    g.home = team(&format!("H{id}"), "Tamarack");
    g.away = team(&format!("A{id}"), "Prairie Lantern");
    g.period = 2;
    g.clock_secs = 600;
    g.home_score = 7;
    g.away_score = 7;
    g.situation.possession = Some(Side::Away);
    g.situation.down = Some(1);
    g.situation.distance = Some(10);
    g.situation.yards_to_goal = Some(60);
    g
}

fn football_play(g: &Game, seq: u32, play_type: PlayType, at: Millis) -> Play {
    Play {
        id: format!("{}-{seq}", g.id),
        game_id: g.id.clone(),
        seq,
        period: g.period,
        clock_secs: g.clock_secs,
        play_type,
        offense: Some(Side::Away),
        down: Some(1),
        distance: Some(10),
        yards_to_goal: Some(60),
        home_score: g.home_score,
        away_score: g.away_score,
        text: "pass complete, touchdown".into(),
        wallclock: Some(at),
        change_of_possession: false,
    }
}

/// The scoring game's board right after a 60-yard touchdown pass: the try is next.
fn after_touchdown(mut g: Game) -> Game {
    g.away_score += 6;
    g.clock_secs -= 12;
    g.situation.down = None;
    g.situation.distance = None;
    g.situation.is_try = true;
    g.situation.yards_to_goal = Some(3);
    g
}

/// Regression for the root cause (no scoring-event path in the FeatureScore director): a
/// touchdown from midfield in a game that is not featured, with the data feed 25 s ahead of
/// both streams. Before the fix the director never cut: the touchdown is not a situation
/// trigger, the dead ball after the score switches the game's red-zone trigger off, and the
/// close-and-late game keeps the feature behind its 22-point barrier.
#[test]
fn a_touchdown_in_a_game_that_is_not_featured_is_cut_to_before_the_stream_shows_it() {
    let delay = 25_000;
    let td_at = 60_000;
    let a = close_late("a");
    let b = midfield("b");
    let scored = after_touchdown(b.clone());
    let fx = fixture(
        vec![a.clone(), b.clone()],
        vec![tile(0, "a", delay), tile(1, "b", delay)],
        vec![
            FixtureEvent::Scoreboard {
                at: 0,
                games: vec![a, b],
            },
            FixtureEvent::Play {
                at: td_at,
                play: football_play(&scored, 1, PlayType::Touchdown, td_at),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        180_000,
    );
    let snaps = replay(&fx, EngineConfig::default());
    assert_eq!(
        featured_at(&snaps, td_at - TICK),
        Some(0),
        "close and late leads"
    );
    let air = td_at + delay;
    assert_eq!(
        featured_at(&snaps, air),
        Some(1),
        "the touchdown must be on the featured tile when it reaches the stream"
    );
    // The cut lands inside the latency window: after the feed had the score, before the
    // stream showed it.
    let cut = snaps
        .iter()
        .find(|s| s.featured == Some(1))
        .map(|s| s.now)
        .unwrap();
    assert!(
        (td_at..=air).contains(&cut),
        "cut at {cut}, window {td_at}..={air}"
    );
}
