//! Big-moment replay tests: a scoring play in a game that is not featured, fed through the same
//! [`Engine`] path the replay harness and the app use (fixture events → slate → break detector →
//! director → snapshot). Every fixture is fictional.

use super::{apply_event, engine_for, run, Fixture, FixtureEvent, ReplayOptions, TileSpec};
use crate::director::{AutoStyle, DecisionKind, MomentKind, MomentOutcome};
use crate::engine::{Engine, EngineConfig, EngineMode, UiSnapshot};
use crate::model::test_support::{baseball_game, game, team};
use crate::model::{DetectionMode, Game, InningHalf, Millis, Play, PlayType, Side, Sport, WinProb};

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
    replay_engine(fx, cfg).0
}

/// Replay `fx` and return every snapshot and the engine (decision and moment logs).
fn replay_engine(fx: &Fixture, cfg: EngineConfig) -> (Vec<UiSnapshot>, Engine) {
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
    (out, e)
}

/// When the featured tile changed, and to what.
fn cuts(snaps: &[UiSnapshot]) -> Vec<(Millis, Option<u8>)> {
    snaps
        .windows(2)
        .filter(|w| w[0].featured != w[1].featured)
        .map(|w| (w[1].now, w[1].featured))
        .collect()
}

/// Scoreboard polls every `every` ms up to `end`: each game's clock runs, and `edit` changes a
/// board from a given time (a score, a new count). Data-only tiles stay live on the snaps.
fn polls(
    games: &[Game],
    every: Millis,
    end: Millis,
    edit: impl Fn(Millis, &mut Game),
) -> Vec<FixtureEvent> {
    let mut out = Vec::new();
    let mut t = 0;
    while t <= end {
        let boards = games
            .iter()
            .map(|g0| {
                let mut g = g0.clone();
                if g.sport.has_game_clock() {
                    g.clock_secs = g.clock_secs.saturating_sub((t / 1000) as u32);
                }
                if let Some(b) = g.baseball.as_mut() {
                    // A new count on every poll: a pitch.
                    b.balls = ((t / every) % 4) as u8;
                }
                edit(t, &mut g);
                g
            })
            .collect();
        out.push(FixtureEvent::Scoreboard {
            at: t,
            games: boards,
        });
        t += every;
    }
    out
}

const HOLD: Millis = 15_000;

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

/// The cut is scheduled against the stream delay (air − pre-roll), held for the configured time
/// after the touchdown airs, and logged as a preemptive big-moment decision.
#[test]
fn football_cut_lands_inside_the_latency_window_and_the_hold_is_respected() {
    let delay = 40_000;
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
        240_000,
    );
    let cfg = EngineConfig::default();
    let pre_roll = cfg.director.big_moment.pre_roll_ms;
    assert_eq!(cfg.director.big_moment.hold_ms, HOLD);
    let (snaps, e) = replay_engine(&fx, cfg);
    let air = td_at + delay;
    // Not cut minutes early: the stream is 40 s behind, so the cut waits for air − pre-roll.
    assert_eq!(featured_at(&snaps, air - pre_roll - TICK), Some(0));
    assert_eq!(featured_at(&snaps, air - pre_roll), Some(1));
    // Held from the cut through air + hold.
    for t in (air - pre_roll..air + HOLD).step_by(TICK as usize) {
        assert_eq!(featured_at(&snaps, t), Some(1), "t={t}");
    }
    let d = e
        .director
        .decisions()
        .iter()
        .find(|d| d.kind == DecisionKind::BigMoment)
        .unwrap();
    assert!(d.preemptive);
    let m = d.big_moment.as_ref().unwrap();
    assert_eq!(
        (m.kind, m.air_at, m.lead_ms),
        (MomentKind::Touchdown, air, pre_roll as i64)
    );
    assert_eq!(m.label, "Go-ahead touchdown");
    // The dwell explains the hold while it lasts.
    let held = snaps.iter().find(|s| s.now == air).unwrap();
    let dwell = held.dwell.as_ref().unwrap();
    assert_eq!(dwell.hold_ms, Some(HOLD));
    assert!(dwell.label.contains("big moment"), "{}", dwell.label);
    assert!(held
        .toasts
        .iter()
        .any(|t| t.text.contains("Go-ahead touchdown coming up")));
    // The rail names the moment, and says it is still on its way until it airs.
    let row = |s: &UiSnapshot| {
        s.scores
            .iter()
            .find(|r| r.tile == 1)
            .map(|r| (r.reason, r.reason_text.clone()))
            .unwrap()
    };
    let before = snaps.iter().find(|s| s.now == air - 1_000).unwrap();
    assert_eq!(
        row(before),
        (
            crate::director::Reason::BigMoment,
            "Live feed — Ab go-ahead touchdown · coming up".to_string()
        )
    );
    assert_eq!(row(held).1, "Live feed — Ab go-ahead touchdown");
}

/// Two touchdowns a second apart in two games that are not featured: one cut, held; the second
/// is cut to only after the hold (late, logged), never back and forth.
#[test]
fn two_simultaneous_touchdowns_do_not_thrash() {
    let delay = 25_000;
    let a = close_late("a");
    let b = midfield("b");
    let mut c = midfield("c");
    c.home = team("Hc", "Juniper Flats");
    c.away = team("Ac", "Quarry Hill");
    let sb = after_touchdown(b.clone());
    let sc = after_touchdown(c.clone());
    let fx = fixture(
        vec![a.clone(), b.clone(), c.clone()],
        vec![
            tile(0, "a", delay),
            tile(1, "b", delay),
            tile(2, "c", delay),
        ],
        vec![
            FixtureEvent::Scoreboard {
                at: 0,
                games: vec![a, b, c],
            },
            FixtureEvent::Play {
                at: 60_000,
                play: football_play(&sb, 1, PlayType::Touchdown, 60_000),
                game: Box::new(sb),
                home_wp: None,
            },
            FixtureEvent::Play {
                at: 61_000,
                play: football_play(&sc, 1, PlayType::Touchdown, 61_000),
                game: Box::new(sc),
                home_wp: None,
            },
        ],
        200_000,
    );
    let (snaps, e) = replay_engine(&fx, EngineConfig::default());
    let changes: Vec<_> = cuts(&snaps)
        .into_iter()
        .filter(|(t, _)| (60_000..=200_000).contains(t))
        .collect();
    // b airs first (85 s): cut at 70 s and held to 100 s; c (aired 86 s) is cut at 100 s.
    assert_eq!(changes[0], (70_000, Some(1)), "{changes:?}");
    assert_eq!(changes[1], (100_000, Some(2)), "{changes:?}");
    assert_eq!(featured_at(&snaps, 85_000), Some(1));
    // No tile is cut to twice and nothing returns inside c's hold.
    assert!(changes
        .iter()
        .all(|(t, _)| *t < 100_000 + HOLD || *t >= 115_000));
    let big: Vec<_> = e
        .director
        .decisions()
        .iter()
        .filter(|d| d.kind == DecisionKind::BigMoment)
        .collect();
    assert_eq!(big.len(), 2, "{big:?}");
    assert!(
        big[1].big_moment.as_ref().unwrap().lead_ms < 0,
        "c was cut after it aired"
    );
    assert!(e.director.moment_log().iter().any(|r| matches!(
        r.outcome,
        MomentOutcome::Late {
            late_ms: 14_000,
            ..
        }
    )));
}

/// A moment the feed reports only after the stream showed it still cuts, logged as late.
#[test]
fn a_late_report_still_cuts_and_is_logged() {
    let delay = 20_000;
    let a = close_late("a");
    let b = midfield("b");
    let scored = after_touchdown(b.clone());
    // The play is stamped at 30 s but only arrives at 60 s (a slow play feed).
    let fx = fixture(
        vec![a.clone(), b.clone()],
        vec![tile(0, "a", delay), tile(1, "b", delay)],
        vec![
            FixtureEvent::Scoreboard {
                at: 0,
                games: vec![a, b],
            },
            FixtureEvent::Play {
                at: 60_000,
                play: football_play(&scored, 1, PlayType::Touchdown, 30_000),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        120_000,
    );
    let (snaps, e) = replay_engine(&fx, EngineConfig::default());
    assert_eq!(featured_at(&snaps, 59_000), Some(0));
    assert_eq!(featured_at(&snaps, 60_000), Some(1));
    let r = e.director.moment_log().last().unwrap();
    assert_eq!(
        r.outcome,
        MomentOutcome::Late {
            at: 60_000,
            late_ms: 10_000
        }
    );
    assert!(snaps[60]
        .toasts
        .iter()
        .any(|t| t.text.contains("(just aired)")));
}

/// A pinned tile is never left for a big moment: the director suggests it instead.
#[test]
fn a_pin_wins_over_a_big_moment() {
    let delay = 25_000;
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
                at: 60_000,
                play: football_play(&scored, 1, PlayType::Touchdown, 60_000),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        120_000,
    );
    let mut e = engine_for(&fx, EngineMode::Replay, EngineConfig::default());
    let mut cursor = 0;
    let mut toasts = Vec::new();
    for t in (0..=120_000).step_by(TICK as usize) {
        while cursor < fx.events.len() && fx.events[cursor].at() <= t {
            apply_event(&mut e, &fx.events[cursor], t);
            cursor += 1;
        }
        if t == 10_000 {
            assert!(
                e.command(t, crate::engine::Command::TogglePin { tile: 0 })
                    .ok
            );
        }
        let s = e.tick(t);
        assert_eq!(s.featured, Some(0), "t={t}");
        toasts.extend(s.toasts.into_iter().map(|x| x.text));
    }
    assert!(toasts
        .iter()
        .any(|t| t.starts_with("Director suggests") && t.contains("touchdown")));
}

// ---------- other sports (scoreboard only) ----------

/// Hockey: a go-ahead goal in a game that is not featured.
#[test]
fn hockey_goal_in_a_game_that_is_not_featured() {
    let delay = 30_000;
    // A playoff game (1.6×) leads the board before the goal.
    let mut a = game("a");
    a.sport = Sport::Hockey;
    a.season_type = Some(crate::model::SeasonType::Postseason);
    a.period = 3;
    a.clock_secs = 600;
    a.home_score = 2;
    a.away_score = 1;
    let mut b = game("b");
    b.sport = Sport::Hockey;
    b.home = team("Hb", "Tamarack");
    b.away = team("Ab", "Prairie Lantern");
    b.period = 2;
    b.clock_secs = 900;
    b.home_score = 1;
    b.away_score = 1;
    let goal_at = 40_000;
    let events = polls(&[a.clone(), b.clone()], 10_000, 160_000, |t, g| {
        if g.id == "b" && t >= goal_at {
            g.away_score = 2;
        }
    });
    let fx = fixture(
        vec![a, b],
        vec![tile(0, "a", delay), tile(1, "b", delay)],
        events,
        160_000,
    );
    let (snaps, e) = replay_engine(&fx, EngineConfig::default());
    assert_eq!(featured_at(&snaps, goal_at - TICK), Some(0));
    let air = goal_at + delay;
    assert_eq!(featured_at(&snaps, air), Some(1));
    let cuts: Vec<_> = e.director.decisions().iter().skip(1).collect();
    let d = cuts[0];
    assert_eq!((d.kind, d.to), (DecisionKind::BigMoment, 1));
    let m = d.big_moment.as_ref().unwrap();
    assert_eq!(
        (m.kind, m.label.as_str()),
        (MomentKind::Goal, "Go-ahead goal")
    );
    assert!(m.lead_ms > 0);
    for t in (air..air + HOLD).step_by(TICK as usize) {
        assert_eq!(featured_at(&snaps, t), Some(1), "t={t}");
    }
    // The playoff game is still the better one, so the feature goes back after the hold (ez-082).
    let back = cuts.get(1).expect("back to the playoff game");
    assert_eq!(
        (back.kind, back.to, cuts.len()),
        (DecisionKind::Switch, 0, 2)
    );
    assert!(back.at >= air + HOLD, "{back:?}");
}

/// Basketball: a go-ahead basket in the late window cuts; a basket that only extends a lead
/// does not.
#[test]
fn basketball_go_ahead_basket_cuts_and_a_routine_basket_does_not() {
    let delay = 20_000;
    let mut a = game("a");
    a.sport = Sport::Basketball;
    a.period = 4;
    a.clock_secs = 290;
    a.home_score = 98;
    a.away_score = 95;
    let mut b = game("b");
    b.sport = Sport::Basketball;
    b.home = team("Hb", "Tamarack");
    b.away = team("Ab", "Prairie Lantern");
    b.period = 4;
    b.clock_secs = 600;
    b.home_score = 80;
    b.away_score = 70;
    let run = |go_ahead: bool| {
        let (mut a, mut b) = (a.clone(), b.clone());
        if go_ahead {
            // b is now a one-point game at 4:50 and the away side scores to lead.
            b.clock_secs = 340;
            b.home_score = 90;
            b.away_score = 89;
            a.clock_secs = 600;
            a.home_score = 70;
            a.away_score = 69;
            a.period = 3;
            // A playoff game (1.6×) leads the board before the basket.
            a.season_type = Some(crate::model::SeasonType::Postseason);
        }
        let events = polls(&[a.clone(), b.clone()], 10_000, 120_000, |t, g| {
            if g.id == "b" && t >= 40_000 {
                g.away_score += 2;
            }
        });
        let fx = fixture(
            vec![a, b],
            vec![tile(0, "a", delay), tile(1, "b", delay)],
            events,
            120_000,
        );
        replay_engine(&fx, EngineConfig::default())
    };
    // A routine basket in a ten-point game: nothing moves.
    let (snaps, e) = run(false);
    assert!(snaps.iter().all(|s| s.featured == Some(0)));
    assert!(e.director.moment_log().is_empty());
    // A go-ahead basket at 4:50 of the 4th in a game that is not featured.
    let (snaps, e) = run(true);
    let air = 40_000 + delay;
    assert_eq!(featured_at(&snaps, 39_000), Some(0), "{:?}", cuts(&snaps));
    assert_eq!(featured_at(&snaps, air), Some(1));
    let d = e.director.decisions().last().unwrap();
    let m = d.big_moment.as_ref().unwrap();
    assert_eq!(
        (m.kind, m.label.as_str()),
        (MomentKind::Basket, "Go-ahead basket")
    );
}

/// Baseball: a home run in a game that is not featured.
#[test]
fn baseball_home_run_in_a_game_that_is_not_featured() {
    let delay = 15_000;
    let mut a = baseball_game("a");
    a.period = 7;
    a.home_score = 3;
    a.away_score = 2;
    {
        let s = a.baseball.as_mut().unwrap();
        s.half = InningHalf::Top;
        s.outs = 1;
        s.home_hits = 6;
        s.away_hits = 5;
    }
    let mut b = baseball_game("b");
    b.home = team("Hb", "Tamarack");
    b.away = team("Ab", "Prairie Lantern");
    b.period = 4;
    b.home_score = 2;
    b.away_score = 0;
    {
        let s = b.baseball.as_mut().unwrap();
        s.half = InningHalf::Top;
        s.home_hits = 4;
        s.away_hits = 2;
    }
    let hr_at = 60_000;
    let events = polls(&[a.clone(), b.clone()], 15_000, 150_000, |t, g| {
        if g.id == "b" && t >= hr_at {
            g.away_score = 1;
            g.last_play_text = Some("Solo home run to left field".into());
            g.baseball.as_mut().unwrap().away_hits = 3;
        }
    });
    let fx = fixture(
        vec![a, b],
        vec![tile(0, "a", delay), tile(1, "b", delay)],
        events,
        150_000,
    );
    let (snaps, e) = replay_engine(&fx, EngineConfig::default());
    assert_eq!(featured_at(&snaps, hr_at - TICK), Some(0));
    let air = hr_at + delay;
    assert_eq!(featured_at(&snaps, air), Some(1), "{:?}", cuts(&snaps));
    let m = e
        .director
        .decisions()
        .iter()
        .rev()
        .find_map(|d| d.big_moment.clone())
        .unwrap();
    assert_eq!(
        (m.kind, m.label.as_str()),
        (MomentKind::HomeRun, "Home run")
    );
    assert!(m.lead_ms > 0);
    for t in (air..air + HOLD).step_by(TICK as usize) {
        assert_eq!(featured_at(&snaps, t), Some(1), "t={t}");
    }
}

/// A featured game in a decisive spot of its own (P2, final two minutes of a one-score game) is
/// not left for a routine touchdown elsewhere.
#[test]
fn a_decisive_featured_game_is_kept_for_a_routine_touchdown() {
    let delay = 25_000;
    let mut a = close_late("a");
    a.clock_secs = 100;
    a.situation.yards_to_goal = Some(15);
    a.situation.down = Some(1);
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
                at: 60_000,
                play: football_play(&scored, 1, PlayType::Touchdown, 60_000),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        150_000,
    );
    let (snaps, e) = replay_engine(&fx, EngineConfig::default());
    assert!(
        snaps.iter().all(|s| s.featured == Some(0)),
        "{:?}",
        cuts(&snaps)
    );
    assert!(e
        .director
        .moment_log()
        .iter()
        .any(|r| r.outcome == MomentOutcome::Missed));
}

// ---------- ten seconds before the play (ez-082) ----------

/// The whole path: the feed has a snap's result 12 s later, the stream is 45 s behind, and the
/// switch, the audio and Auto's one-game layout are all in place ten seconds before the play.
#[test]
fn the_switch_and_focus_are_on_screen_ten_seconds_before_the_play() {
    let (delay, snap) = (45_000, 60_000);
    let a = close_late("a");
    let b = midfield("b");
    let scored = after_touchdown(b.clone());
    let seen = snap + 12_000;
    let fx = fixture(
        vec![a.clone(), b.clone()],
        vec![tile(0, "a", delay), tile(1, "b", delay)],
        vec![
            FixtureEvent::Scoreboard {
                at: 0,
                games: vec![a, b],
            },
            FixtureEvent::Play {
                at: seen,
                play: football_play(&scored, 1, PlayType::Touchdown, snap),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        180_000,
    );
    let snaps = replay(&fx, EngineConfig::default());
    let play = snap + delay;
    for s in snaps
        .iter()
        .filter(|s| (play - 10_000..play + 10_000).contains(&s.now))
    {
        assert_eq!(s.featured, Some(1), "{}", s.now);
        assert_eq!(s.audio_tile, Some(1), "{}", s.now);
        assert_eq!(s.auto_style, AutoStyle::Focus, "{}", s.now);
    }
    let changes: Vec<Millis> = cuts(&snaps).into_iter().map(|(t, _)| t).collect();
    assert_eq!(changes[0], play - 15_000, "{changes:?}");
}

/// A simulated day with the feed polled every 15 s and streams about 45 s behind: Auto never goes to
/// one game inside the ten seconds, and a big-moment cut misses them only when the feed was too
/// late, or the picture it would leave or go to could not give way. That is the smaller part of
/// them on any one day (about one in eight over 24 days); before ez-082 it was nearly all of them.
#[test]
fn a_simulated_day_keeps_the_ten_seconds() {
    use super::eval::Suite;
    for suite in [Suite::Football, Suite::Baseball] {
        let opts = ReplayOptions {
            feed_poll_ms: 15_000,
            extra_delay_ms: 40_000,
            ..Default::default()
        };
        let leads = run(&suite.fixture(1), &opts).metrics.leads;
        let (m, focus) = (leads.moments, leads.focus);
        assert!(m.n >= 5, "{leads:?}");
        assert!(m.in_time * 2 > m.n, "{leads:?}");
        assert!(m.least_ms.is_some_and(|ms| ms >= 10_000), "{leads:?}");
        assert_eq!(focus.in_time, focus.n, "{leads:?}");
    }
}

// ---------- stream latency ----------

/// A tile whose delay nobody measured or set uses the default stream delay from Settings; a tile
/// with its own delay keeps it. The cut lands at air − pre-roll either way.
#[test]
fn the_default_stream_delay_schedules_tiles_without_a_delay_of_their_own() {
    let td_at = 60_000;
    let run = |tile_delay: u64, default_delay: u64| {
        let a = close_late("a");
        let b = midfield("b");
        let scored = after_touchdown(b.clone());
        let fx = fixture(
            vec![a.clone(), b.clone()],
            vec![tile(0, "a", tile_delay), tile(1, "b", tile_delay)],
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
            200_000,
        );
        let mut cfg = EngineConfig::default();
        cfg.director.latency.default_stream_delay_ms = default_delay;
        let (snaps, e) = replay_engine(&fx, cfg);
        let cut = cuts(&snaps)
            .into_iter()
            .find(|(_, f)| *f == Some(1))
            .map(|(t, _)| t);
        let lead = e
            .director
            .decisions()
            .iter()
            .find_map(|d| d.big_moment.as_ref().map(|m| m.lead_ms));
        (cut, lead)
    };
    let pre_roll = EngineConfig::default().director.big_moment.pre_roll_ms;
    assert!(pre_roll >= 10_000, "ten seconds before the play (ez-082)");
    // No delay of their own, default 45 s: air at 105 s, cut at 90 s.
    assert_eq!(
        run(0, 45_000),
        (Some(td_at + 45_000 - pre_roll), Some(pre_roll as i64))
    );
    // Default 0 (the shipped value): level with the feed, so the cut is at once, on air.
    assert_eq!(run(0, 0), (Some(td_at), Some(0)));
    // A tile with its own 20 s delay ignores the default: air at 80 s, cut at 65 s.
    assert_eq!(
        run(20_000, 45_000),
        (Some(td_at + 20_000 - pre_roll), Some(pre_roll as i64))
    );
}

/// The default stream delay also holds the score off a tile's scoreboard until the stream can
/// have shown it (the same rule a measured delay follows).
#[test]
fn the_default_stream_delay_keeps_a_new_score_off_the_board_until_it_airs() {
    let a = close_late("a");
    let b = midfield("b");
    let scored = after_touchdown(b.clone());
    let fx = fixture(
        vec![a.clone(), b.clone()],
        vec![tile(0, "a", 0), tile(1, "b", 0)],
        vec![
            FixtureEvent::Scoreboard {
                at: 0,
                games: vec![a, b],
            },
            FixtureEvent::Play {
                at: 60_000,
                play: football_play(&scored, 1, PlayType::Touchdown, 60_000),
                game: Box::new(scored),
                home_wp: None,
            },
        ],
        120_000,
    );
    let mut cfg = EngineConfig::default();
    cfg.director.latency.default_stream_delay_ms = 30_000;
    let snaps = replay(&fx, cfg);
    let score_at = |t: Millis| {
        snaps
            .iter()
            .find(|s| s.now == t)
            .and_then(|s| s.games.iter().find(|g| g.id == "b"))
            .map(|g| g.away_score)
    };
    assert_eq!(score_at(70_000), Some(7), "the stream hasn't shown it yet");
    assert_eq!(score_at(90_000), Some(13));
}
