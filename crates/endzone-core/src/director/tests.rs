//! Director tests: the featured-game algorithm (SPEC §3–§4, §8) and the product contracts kept
//! around it (never feature a break, don't cut away before the play is on screen, pin / off /
//! manual feature, determinism).

use super::config::FavoriteTeamRef;
use super::*;
use crate::breaks::watermark::Watermark;
use crate::model::test_support::{game, team};
use crate::model::{Game, SeasonType, Side, Sport, WinProb};

mod multipliers;

const EPS: f32 = 1e-3;

fn approx(a: f32, b: f32) -> bool {
    (a - b).abs() < EPS
}

/// A decoded tile with its scorebug on screen: live gameplay (content multiplier 1.0).
fn cand(tile: u8, id: &str) -> Candidate {
    Candidate {
        tile,
        game_id: id.into(),
        break_state: BreakState::Live,
        break_since: 0,
        delay_ms: 0,
        cause: None,
        bug_on_screen: true,
        clock_ready: true,
        detection: DetectionMode::DataAndScorebug,
        watermark: WatermarkSignal::default(),
        return_confirmed: true,
        clock_stopped_ms: None,
    }
}

/// What the watermark reader reports for a tile, at a confident 0.9.
fn mark(state: Watermark) -> WatermarkSignal {
    WatermarkSignal {
        state,
        confidence: 0.9,
    }
}

fn slate_of(games: Vec<Game>) -> Slate {
    let mut s = Slate::new();
    s.apply_scoreboard(0, games);
    s
}

fn update(s: &mut Slate, now: Millis, g: Game) {
    s.apply_scoreboard(now, vec![g]);
}

/// No win-probability estimate and no leverage approximation (the two documented stubs), and no
/// imminent bonus (added by ADR-011, not part of the SPEC formula), so the arithmetic in a
/// test is exactly the SPEC's.
fn plain() -> DirectorConfig {
    let mut c = DirectorConfig::default();
    c.win_prob.estimate_when_missing = false;
    c.leverage.approximate_when_missing = false;
    c.imminent.enabled = false;
    c
}

fn row(out: &DirectorOutput, tile: u8) -> &TileScore {
    out.scores.iter().find(|r| r.tile == tile).unwrap()
}

/// 1st quarter, tied, feed WP 50%: nothing happening (tension only).
fn quiet(id: &str) -> Game {
    let mut g = game(id);
    g.home = team(&format!("H{id}"), "Tamarack");
    g.away = team(&format!("A{id}"), "Prairie Lantern");
    g
}

/// College 3rd quarter, 31-point margin: garbage time (over 28 in Q3).
fn blowout(id: &str) -> Game {
    let mut g = game(id);
    g.home = team(&format!("H{id}"), "Tamarack");
    g.away = team(&format!("A{id}"), "Prairie Lantern");
    g.period = 3;
    g.clock_secs = 400;
    g.home_score = 7;
    g.away_score = 38;
    g.win_prob = Some(WinProb::new(0.02));
    g
}

/// Q4 5:00, down 3, away ball in its own end: close and late (15) + tension 13.5 = 28.5.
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

/// Q4 2:11, CWT down 3, 1st & Goal at the 4: goal to go (45) + close-late secondary + tension.
fn red_zone(id: &str) -> Game {
    let mut g = game(id);
    g.period = 4;
    g.clock_secs = 131;
    g.home_score = 20;
    g.away_score = 17;
    g.win_prob = Some(WinProb::new(0.35));
    g.situation.possession = Some(Side::Away);
    g.situation.down = Some(1);
    g.situation.goal_to_go = true;
    g.situation.yards_to_goal = Some(4);
    g
}

/// `red_zone` under `plain()`: 45 + 0.1 × (15 + 20 × (1 − 131/300)) + 15 × (1 − |0.7 − 1|).
fn red_zone_situation() -> f32 {
    45.0 + 0.1 * (15.0 + 20.0 * (1.0 - 131.0 / 300.0)) + 10.5
}

// ---------- 1. scoring ----------

#[test]
fn initial_pick_is_the_highest_feature_score_and_logged() {
    let s = slate_of(vec![blowout("a"), close_late("b"), red_zone("c")]);
    let cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(2));
    assert_eq!(d.decisions()[0].kind, DecisionKind::Initial);
    assert_eq!(d.decisions()[0].reason, Reason::GoalToGo);
    assert_eq!(out.scores[0].tile, 2);
    assert!(out.scores.windows(2).all(|w| w[0].score >= w[1].score));
    for r in &out.scores {
        assert!(approx(r.breakdown.total, r.score), "{r:?}");
    }
    assert!(row(&out, 0).garbage);
}

#[test]
fn feature_score_follows_the_spec_formula() {
    // College playoff game, the user's favorite team (home, tied) has 1st & Goal at the 4 in the 1st
    // quarter; college football is the user's first favorite sport.
    let mut g = quiet("f");
    g.season_type = Some(SeasonType::Postseason);
    g.home_score = 7;
    g.away_score = 7;
    g.situation.possession = Some(Side::Home);
    g.situation.down = Some(1);
    g.situation.goal_to_go = true;
    g.situation.yards_to_goal = Some(4);
    let s = slate_of(vec![g]);
    let mut cfg = plain();
    cfg.favorite_teams = vec![FavoriteTeamRef {
        key: "college_football:hf".into(),
        weight: 1.0,
    }];
    cfg.favorite_sports = vec![Sport::CollegeFootball];
    let mut d = Director::new(cfg);
    let mut data_only = cand(1, "f");
    data_only.detection = DetectionMode::DataOnly;
    data_only.bug_on_screen = false;
    let out = d.tick(0, &s, &[cand(0, "f"), data_only]);
    let b = row(&out, 0).breakdown;
    // SituationScore: goal to go 45 (red zone is part of it) + tension 15 at 50%.
    assert_eq!(b.situation, 60.0);
    assert_eq!(b.sport_weight, 1.3);
    assert_eq!(b.playoff, 1.6);
    assert_eq!(b.liveness, 1.0);
    assert_eq!(b.content, 1.0);
    // Favorite playing (+20), tied in a high-leverage spot (+10).
    assert_eq!(b.user_team, 30.0);
    assert_eq!(
        (b.user_sport, b.anticipation, b.swing, b.upset_ranked),
        (0.0, 0.0, 0.0, 0.0)
    );
    assert!(
        approx(b.total, 60.0 * 1.3 * 1.6 * 1.0 * 1.0 + 30.0),
        "{}",
        b.total
    );
    // No frames to read: Unknown, a slight discount on the multiplied part only.
    let u = row(&out, 1).breakdown;
    assert_eq!(u.content, 0.75);
    assert!(
        approx(u.total, 60.0 * 1.3 * 1.6 * 0.75 + 30.0),
        "{}",
        u.total
    );
    assert_eq!(row(&out, 1).content, ContentType::Unknown);
}

// ---------- 2. hysteresis and anti-thrash ----------

#[test]
fn hysteresis_needs_the_stickiness_plus_the_margin() {
    // Identical close games; b's away team becomes a favorite with weight `w`: its user-team
    // bonus is (20 + 15 close-and-late) × w.
    let run = |w: f32, margin: f32| {
        let s = slate_of(vec![close_late("a"), close_late("b")]);
        let mut cfg = plain();
        cfg.hysteresis.margin = margin;
        let mut d = Director::new(cfg);
        d.tick(0, &s, &[cand(0, "a")]);
        d.cfg.favorite_teams = vec![FavoriteTeamRef {
            key: "college_football:ab".into(),
            weight: w,
        }];
        let out = d.tick(1_000, &s, &[cand(0, "a"), cand(1, "b")]);
        (out.featured, out.dwell.unwrap())
    };
    let (f, dwell) = run(1.0, 12.0);
    assert_eq!(f, Some(1), "+35 clears stickiness 10 + margin 12");
    assert_eq!(dwell.since, 1_000);
    let (f, hold) = run(0.6, 12.0);
    assert_eq!(f, Some(0), "+21 does not clear 22");
    assert_eq!(hold.barrier, 22.0);
    assert!(!hold.free && hold.pressure > 0.5);
    assert_eq!(run(1.0, 30.0).0, Some(0), "+35 does not clear 10 + 30");
}

#[test]
fn small_swings_never_thrash() {
    let mut s = slate_of(vec![close_late("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(plain());
    for i in 0..120u64 {
        let t = i * 5_000;
        let (wa, wb) = if i % 2 == 0 { (0.5, 0.4) } else { (0.4, 0.5) };
        let mut a = close_late("a");
        a.win_prob = Some(WinProb::new(wa));
        let mut b = close_late("b");
        b.win_prob = Some(WinProb::new(wb));
        update(&mut s, t, a);
        update(&mut s, t, b);
        d.tick(t, &s, &cands);
    }
    let cuts = d
        .decisions()
        .iter()
        .filter(|x| x.kind == DecisionKind::Switch)
        .count();
    assert_eq!(cuts, 0, "{:?}", d.decisions());
}

/// `b` leads `a` by +21: under the whole barrier (22) and over the eased one.
fn a_lead_of_21(d: &mut Director) {
    d.cfg.favorite_teams = vec![FavoriteTeamRef {
        key: "college_football:ab".into(),
        weight: 0.6,
    }];
}

#[test]
fn a_challenger_needs_less_the_longer_a_game_has_been_up() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let cands = [cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(plain());
    d.tick(0, &s, &cands[..1]);
    a_lead_of_21(&mut d);
    let cut = (1..=60).map(|s| s * 1_000).find(|t| {
        let out = d.tick(*t, &s, &cands);
        let barrier = out.dwell.unwrap().barrier;
        assert!(*t > 15_000 || (out.featured == Some(0) && barrier == 22.0));
        out.switched
    });
    assert_eq!(cut, Some(17_000), "the barrier is under 21 from 17 s on");
    // The barrier is whole again for the game that was just cut to.
    let out = d.tick(18_000, &s, &cands);
    assert_eq!((out.featured, out.dwell.unwrap().barrier), (Some(1), 22.0));
}

#[test]
fn a_pin_and_the_off_switch_keep_the_whole_barrier() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let cands = [cand(0, "a"), cand(1, "b")];
    for pinned in [true, false] {
        let mut d = Director::new(plain());
        d.tick(0, &s, &cands[..1]);
        if pinned {
            d.toggle_pin(0, 0, &s, &cands).unwrap();
        } else {
            d.set_enabled(false);
        }
        a_lead_of_21(&mut d);
        for t in (1_000..=120_000).step_by(1_000) {
            let out = d.tick(t, &s, &cands);
            assert_eq!((out.featured, out.dwell.unwrap().barrier), (Some(0), 22.0));
            assert!(
                !out.toasts.iter().any(|t| t.kind == ToastKind::Suggestion),
                "+21 is not worth a suggestion"
            );
        }
    }
}

#[test]
fn two_games_that_take_turns_do_not_trade_places() {
    // a and b lead by +21 in turns, 20 s each, for ten minutes: every turn beats the eased barrier.
    let run = |guard_ms: u64| {
        let s = slate_of(vec![close_late("a"), close_late("b")]);
        let cands = [cand(0, "a"), cand(1, "b")];
        let mut cfg = plain();
        cfg.hysteresis.return_guard_ms = guard_ms;
        let mut d = Director::new(cfg);
        d.tick(0, &s, &cands[..1]);
        a_lead_of_21(&mut d);
        let teams = ["college_football:ab", "college_football:aa"];
        for t in (1_000..=600_000u64).step_by(1_000) {
            d.cfg.favorite_teams[0].key = teams[(t / 20_000 % 2) as usize].into();
            d.tick(t, &s, &cands);
        }
        d.decisions()
            .iter()
            .filter(|x| x.kind == DecisionKind::Switch)
            .map(|x| x.at)
            .collect::<Vec<_>>()
    };
    let cuts = run(DirectorConfig::default().hysteresis.return_guard_ms);
    assert!(cuts.len() >= 2, "it still moves: {cuts:?}");
    assert!(
        cuts.windows(2).all(|w| w[1] - w[0] >= 90_000),
        "never straight back: {cuts:?}"
    );
    assert!(run(0).len() > cuts.len(), "the guard is what holds them");
}

#[test]
fn a_third_game_is_not_held_by_the_return_guard() {
    // a is left for b, and c comes up level with b's old lead: c needs only the eased barrier.
    let mut s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut d = Director::new(plain());
    d.tick(0, &s, &[cand(0, "a")]);
    a_lead_of_21(&mut d);
    let two = [cand(0, "a"), cand(1, "b")];
    for t in (1_000..=17_000).step_by(1_000) {
        d.tick(t, &s, &two);
    }
    assert_eq!(d.featured(), Some(1));
    update(&mut s, 17_000, close_late("c"));
    // Now a and c are both 21 ahead of b.
    d.cfg.favorite_teams = ["aa", "ac"]
        .map(|id| FavoriteTeamRef {
            key: format!("college_football:{id}"),
            weight: 0.6,
        })
        .to_vec();
    let three = [cand(0, "a"), cand(1, "b"), cand(2, "c")];
    let cut = (18..=60)
        .map(|s| s * 1_000)
        .find(|t| d.tick(*t, &s, &three).switched);
    assert_eq!((cut, d.featured()), (Some(34_000), Some(2)));
}

#[test]
fn a_sharp_drop_waives_the_hysteresis() {
    // b: close and late at 2:00 (27) + tension 13.5 = 40.5.
    let mut b = close_late("b");
    b.clock_secs = 120;
    // a after its drive ends: turnover, IWS ball at its own 3, still close and late.
    let mut after = red_zone("a");
    after.situation.possession = Some(Side::Home);
    after.situation.goal_to_go = false;
    after.situation.distance = Some(10);
    after.situation.yards_to_goal = Some(97);
    after.win_prob = Some(WinProb::new(0.8));
    let cands = vec![cand(0, "a"), cand(1, "b")];

    // Featured during the drive; the drive ends; b is only ~8 points better.
    let mut s = slate_of(vec![red_zone("a"), b.clone()]);
    let mut d = Director::new(plain());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    update(&mut s, 5_000, after.clone());
    let out = d.tick(5_000, &s, &cands);
    let (fa, fb) = (row(&out, 0).score, row(&out, 1).score);
    assert!(fb > fa && fb - fa < 22.0, "{fa} {fb}");
    assert_eq!(
        out.featured,
        Some(1),
        "situation ended: the margin is waived"
    );
    assert!(out.switched);

    // The same scores without a drop: a was never more than close and late, so b can't take over.
    let s2 = slate_of(vec![after, b]);
    let mut d2 = Director::new(plain());
    d2.tick(0, &s2, &[cand(0, "a")]);
    let out = d2.tick(5_000, &s2, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(!out.dwell.unwrap().free);
}

#[test]
fn a_degraded_picture_waives_the_hysteresis() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut d = Director::new(plain());
    let mut ca = cand(0, "a");
    let mut cb = cand(1, "b");
    cb.bug_on_screen = false; // b's picture is Unknown (0.75)
    d.tick(0, &s, std::slice::from_ref(&ca));
    assert_eq!(
        d.tick(1_000, &s, &[ca.clone(), cb.clone()]).featured,
        Some(0)
    );
    // a's picture is lost: no scorebug and nothing the watermark reader can stand behind.
    ca.bug_on_screen = false;
    cb.bug_on_screen = true;
    d.tick(2_000, &s, &[ca.clone(), cb.clone()]);
    let out = d.tick(4_000, &s, &[ca, cb]);
    assert_eq!(row(&out, 0).content, ContentType::Unknown);
    assert_eq!(
        out.featured,
        Some(1),
        "content degraded: any higher challenger takes over"
    );
}

#[test]
fn a_replay_waives_the_hysteresis_only_once_it_has_lasted() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut d = Director::new(plain());
    let mut ca = cand(0, "a");
    let cb = cand(1, "b");
    d.tick(0, &s, std::slice::from_ref(&ca));
    // a's scorebug goes and the network mark stays: a highlight (SPEC §3.8) from 2 s, scored
    // as one once the 1.5 s smoothing has passed.
    ca.bug_on_screen = false;
    ca.watermark = mark(Watermark::Network);
    let mut first_cut = None;
    for t in (2_000..=20_000).step_by(1_000) {
        let out = d.tick(t, &s, &[ca.clone(), cb.clone()]);
        if t == 4_000 {
            assert_eq!(row(&out, 0).content, ContentType::HighlightOrReplay);
        }
        if out.featured == Some(1) && first_cut.is_none() {
            first_cut = Some(t);
        }
    }
    // First scored as a highlight at 4 s; the barrier is waived 8 s later.
    assert_eq!(first_cut, Some(4_000 + d.cfg.content.replay_waiver_ms));
}

#[test]
fn a_moment_in_the_data_airs_before_the_director_cuts_away() {
    // The featured stream is 45 s behind. Its data shows CWT's red-zone two-minute drill from 10 s
    // to 20 s, then an interception (IWS ball at its own 20, up 4, 1:40 left): the stream shows the
    // drill from 55 s to 65 s. c is close and late at 2:00 (27) + tension 13.5 = 40.5.
    let base = drill_slate();
    let before = base.game_as_of("d", 0).cloned().unwrap();
    let drill = base.game("d").cloned().unwrap();
    let mut picked = drill.clone();
    picked.clock_secs = 100;
    picked.situation.possession = Some(Side::Home);
    picked.situation.down = Some(1);
    picked.situation.distance = Some(10);
    picked.situation.yards_to_goal = Some(80);
    let mut c = close_late("c");
    c.clock_secs = 120;
    let mut s = slate_of(vec![before, c]);
    let mut cands = vec![cand(0, "d"), cand(1, "c")];
    cands[0].delay_ms = 45_000;
    let mut d = Director::new(plain());
    assert_eq!(d.tick(0, &s, &cands[..1]).featured, Some(0));
    for t in (1_000..=64_000).step_by(1_000) {
        if t == 10_000 {
            update(&mut s, t, drill.clone());
        }
        if t == 20_000 {
            update(&mut s, t, picked.clone());
        }
        let out = d.tick(t, &s, &cands);
        if t == 20_000 {
            // The drill ended in the data before the stream showed it. Without the hold, the
            // "situation ended" waiver would hand the feature to c right here.
            let (fd, fc) = (row(&out, 0).score, row(&out, 1).score);
            assert!(fd < fc && fc < fd + 22.0, "{fd} {fc}");
            let dwell = out.dwell.unwrap();
            assert!(!dwell.free, "{dwell:?}");
            assert_eq!(dwell.barrier, d.cfg.eased_barrier(20_000));
        }
        assert_eq!(out.featured, Some(0), "t={t}: the drill hasn't aired yet");
    }
    // 65 s: the stream has shown the whole drill and now shows the interception.
    let out = d.tick(65_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert!(out.switched);
}

// ---------- 3. garbage time ----------

#[test]
fn garbage_time_is_sticky_until_the_margin_falls_back_below_the_line() {
    let mut g = game("n");
    g.sport = Sport::ProFootball;
    g.period = 3;
    g.clock_secs = 600;
    g.home_score = 21;
    g.away_score = 7;
    g.win_prob = Some(WinProb::new(0.96));
    let mut s = slate_of(vec![g.clone(), quiet("q")]);
    let cands = vec![cand(0, "n"), cand(1, "q")];
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert!(row(&out, 0).garbage, "95% leader (suggested default)");
    assert_eq!(row(&out, 0).breakdown.liveness, 0.1);
    // Win probability dips under 95% but the 14-point margin holds: still garbage (sticky).
    g.win_prob = Some(WinProb::new(0.93));
    update(&mut s, 5_000, g.clone());
    assert!(row(&d.tick(5_000, &s, &cands), 0).garbage);
    // The margin falls back below the line it crossed.
    g.home_score = 17;
    g.win_prob = Some(WinProb::new(0.9));
    update(&mut s, 10_000, g);
    let out = d.tick(10_000, &s, &cands);
    assert!(!row(&out, 0).garbage);
    assert_eq!(row(&out, 0).breakdown.liveness, 1.0);
}

#[test]
fn a_growing_lead_does_not_raise_the_garbage_line() {
    // Enters garbage time at a 10-point lead (95% leader rule), then the lead grows to 24.
    let mut g = game("n");
    g.sport = Sport::ProFootball;
    g.period = 3;
    g.clock_secs = 600;
    g.home_score = 17;
    g.away_score = 7;
    g.win_prob = Some(WinProb::new(0.96));
    let mut s = slate_of(vec![g.clone()]);
    let cands = vec![cand(0, "n")];
    let mut d = Director::new(DirectorConfig::default());
    assert!(row(&d.tick(0, &s, &cands), 0).garbage);
    g.home_score = 31;
    g.win_prob = Some(WinProb::new(0.99));
    update(&mut s, 5_000, g.clone());
    assert!(row(&d.tick(5_000, &s, &cands), 0).garbage);
    // Back to a 17-point lead under 95%: still past the 10-point line it crossed.
    g.away_score = 14;
    g.win_prob = Some(WinProb::new(0.9));
    update(&mut s, 10_000, g.clone());
    assert!(
        row(&d.tick(10_000, &s, &cands), 0).garbage,
        "the line stayed at 10"
    );
    // The polling budget's rating agrees while the game is in garbage time...
    let unseen = |s: &Slate, g: &Game, at| {
        Director::new(DirectorConfig::default())
            .rate_untiled(s, g, at)
            .0
    };
    assert!(d.rate_untiled(&s, &g, 10_000).0 < unseen(&s, &g, 10_000));
    // ...and, off the grid, stops discounting it once the margin falls back below the line.
    g.away_score = 28;
    g.win_prob = Some(WinProb::new(0.6));
    update(&mut s, 15_000, g.clone());
    assert!(approx(
        d.rate_untiled(&s, &g, 15_000).0,
        unseen(&s, &g, 15_000)
    ));
}

#[test]
fn a_garbage_game_is_only_featured_for_a_favorite_or_as_a_last_resort() {
    let cfg = DirectorConfig {
        favorite_teams: vec![FavoriteTeamRef {
            key: "college_football:ha".into(),
            weight: 1.0,
        }],
        ..Default::default()
    };
    // A favorite's blowout loses to any clean game that passes the filter.
    let s = slate_of(vec![blowout("a"), quiet("q")]);
    let mut d = Director::new(cfg.clone());
    assert_eq!(
        d.tick(0, &s, &[cand(0, "a"), cand(1, "q")]).featured,
        Some(1)
    );
    // With only blowouts left, the favorite's is featured.
    let mut other = blowout("b");
    other.home_score = 3;
    other.away_score = 33;
    let s = slate_of(vec![blowout("a"), other]);
    let mut d = Director::new(cfg);
    assert_eq!(
        d.tick(0, &s, &[cand(0, "a"), cand(1, "b")]).featured,
        Some(0)
    );
    // No favorites and all blowouts: the closest game.
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(
        d.tick(0, &s, &[cand(0, "a"), cand(1, "b")]).featured,
        Some(1)
    );
}

// ---------- 4. highlight discount ----------

#[test]
fn a_highlight_is_discounted_but_its_bonuses_are_not() {
    let s = slate_of(vec![red_zone("g"), quiet("q")]);
    let mut cfg = plain();
    cfg.favorite_teams = vec![FavoriteTeamRef {
        key: "college_football:cwt".into(),
        weight: 1.0,
    }];
    let mut highlight = cand(1, "g");
    highlight.bug_on_screen = false;
    highlight.watermark = mark(Watermark::Network);
    let mut d = Director::new(cfg.clone());
    let out = d.tick(0, &s, &[cand(0, "g"), highlight.clone(), cand(2, "q")]);
    let (live, hl) = (row(&out, 0), row(&out, 1));
    assert_eq!(live.content, ContentType::LiveGameplay);
    assert_eq!(hl.content, ContentType::HighlightOrReplay);
    assert_eq!(hl.breakdown.content, 0.55);
    // CWT trails, close and late: 20 + 15 on both, untouched by the discount.
    assert_eq!(
        (live.breakdown.user_team, hl.breakdown.user_team),
        (35.0, 35.0)
    );
    // 2:11 left, trailing side driving: the two-minute window is approaching (+10 proactive).
    assert_eq!(
        (live.breakdown.anticipation, hl.breakdown.anticipation),
        (10.0, 10.0)
    );
    let sit = red_zone_situation();
    let round = |x: f32| (x * 10.0).round() / 10.0;
    assert!(
        approx(live.score, round(sit + 35.0 + 10.0)),
        "{}",
        live.score
    );
    assert!(
        approx(hl.score, round(sit * 0.55 + 35.0 + 10.0)),
        "{}",
        hl.score
    );
    assert!(hl
        .reason_text
        .starts_with("Highlight — CWT goal to go (your team)"));
    // Live beats the same game's highlight; the favorite's highlight beats a quiet live game.
    assert_eq!(out.featured, Some(0));
    let mut d = Director::new(cfg);
    assert_eq!(d.tick(0, &s, &[highlight, cand(2, "q")]).featured, Some(1));
}

#[test]
fn a_missing_scorebug_is_unknown_only_while_the_reader_has_nothing() {
    let s = slate_of(vec![close_late("a")]);
    let mut c = cand(0, "a");
    c.bug_on_screen = false;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, std::slice::from_ref(&c));
    assert_eq!(row(&out, 0).content, ContentType::Unknown);
    assert_eq!(
        row(&out, 0).breakdown.content,
        0.75,
        "SPEC §3 Unknown multiplier"
    );
    // The reader sees a REPLAY tag: the discount applies from the real signal.
    c.watermark = mark(Watermark::Replay);
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &[c]);
    assert_eq!(row(&out, 0).content, ContentType::HighlightOrReplay);
    assert_eq!(row(&out, 0).breakdown.content, 0.55);
    assert!(row(&out, 0).reason_text.starts_with("Highlight — "));
}

// ---------- 5. anticipation ----------

/// Pro football, CWT (away) down 4. At 0 s: 2:30 left, 2nd & 8 at the 30. At 45 s: 1:45 left, 3rd & 6 at
/// the 12 — a two-minute drill in the red zone (P2).
fn drill_slate() -> Slate {
    let mut before = game("d");
    before.sport = Sport::ProFootball;
    before.win_prob = None;
    before.period = 4;
    before.clock_secs = 150;
    before.home_score = 24;
    before.away_score = 20;
    before.situation.possession = Some(Side::Away);
    before.situation.down = Some(2);
    before.situation.distance = Some(8);
    before.situation.yards_to_goal = Some(30);
    let mut after = before.clone();
    after.clock_secs = 105;
    after.situation.down = Some(3);
    after.situation.distance = Some(6);
    after.situation.yards_to_goal = Some(12);
    let mut s = slate_of(vec![before, quiet("q")]);
    update(&mut s, 45_000, after);
    s
}

#[test]
fn anticipation_switches_early_for_a_p2_moment_on_a_delayed_stream() {
    let s = drill_slate();
    let mut delayed = cand(1, "d");
    delayed.delay_ms = 45_000;
    let cands = vec![cand(0, "q"), delayed];
    let mut d = Director::new(plain());
    d.tick(0, &s, &cands[..1]);
    assert_eq!(d.featured(), Some(0));
    // The stream still shows 2:30 at the 30; the data shows the drill.
    let out = d.tick(45_000, &s, &cands);
    let r = row(&out, 1);
    assert_eq!(r.reason, Reason::TwoMinuteDrill);
    assert!(r.anticipation);
    // The moment reaches the stream in 45 s: full P2 lookahead bonus.
    assert_eq!(r.breakdown.anticipation, 40.0);
    assert_eq!(r.breakdown.situation, 85.0);
    assert_eq!(out.featured, Some(1));
    assert!(out.preemptive);
    let last = d.decisions().last().unwrap();
    assert!(last.preemptive && last.kind == DecisionKind::Switch);
    assert!(out
        .toasts
        .iter()
        .any(|t| t.text.starts_with("Switched early")));
}

#[test]
fn anticipation_is_time_aware_and_can_be_turned_off() {
    let s = drill_slate();
    // 100 s behind: the drill reaches the stream in 100 s, so the bonus is a third of 40, and
    // SituationScore still scores the stream's near future (close and late at 2:30 = 25).
    let mut far = cand(1, "d");
    far.delay_ms = 100_000;
    let mut d = Director::new(plain());
    d.tick(0, &s, &[cand(0, "q")]);
    let out = d.tick(45_000, &s, &[cand(0, "q"), far.clone()]);
    let r = row(&out, 1);
    assert!(
        approx(
            r.breakdown.anticipation,
            (40.0f32 / 3.0 * 10.0).round() / 10.0
        ),
        "{}",
        r.breakdown.anticipation
    );
    assert_eq!(r.breakdown.situation, 25.0);
    // 40 s later the drill is within the full window.
    let out = d.tick(85_000, &s, &[cand(0, "q"), far]);
    let r = row(&out, 1);
    assert_eq!(
        (r.breakdown.anticipation, r.breakdown.situation),
        (40.0, 85.0)
    );

    // Lookahead off: the director follows the stream and cuts when the drill is on screen. The
    // barrier stays whole here, or the close game would win on its own after 45 s.
    let mut cfg = plain();
    cfg.anticipation.enabled = false;
    cfg.hysteresis.ease_points = 0.0;
    let mut delayed = cand(1, "d");
    delayed.delay_ms = 45_000;
    let cands = vec![cand(0, "q"), delayed];
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands[..1]);
    let out = d.tick(45_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert_eq!(row(&out, 1).breakdown.anticipation, 0.0);
    let out = d.tick(90_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert!(!out.preemptive);
}

#[test]
fn a_long_delay_is_not_cut_to_minutes_early() {
    // Rewired stream-delay hold: a stream three minutes behind the data is cut to at most the
    // full lookahead window (60 s) before the moment reaches it.
    let mut s = slate_of(vec![close_late("a"), blowout("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[1].delay_ms = 180_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut red = red_zone("b");
    red.home = team("Hb", "Tamarack");
    red.away = team("Ab", "Prairie Lantern");
    update(&mut s, 30_000, red);
    update(&mut s, 60_000, blowout("b"));
    for t in [30_000, 90_000, 149_000] {
        assert_eq!(d.tick(t, &s, &cands).featured, Some(0), "t={t}");
    }
    assert_eq!(d.tick(150_000, &s, &cands).featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().reason, Reason::GoalToGo);
}

// ---------- 6. the SPEC §8 worked example ----------

/// SPEC §8: the user's favorite pro football team is in a playoff game, trailing by 4 with 1:45 left in
/// Q4, on offense in the red zone (the 12). The stream is 45 s behind and shows a highlight
/// (scorebug gone, network watermark on). The data already shows the two-minute drill.
fn worked_example(cfg: DirectorConfig) -> DirectorOutput {
    let mut s = drill_slate();
    // Make it a playoff game in both samples, and add the comparison games.
    let before = s.game_as_of("d", 0).cloned().unwrap();
    let after = s.game("d").cloned().unwrap();
    let mut s2 = Slate::new();
    let mut b0 = before;
    b0.season_type = Some(SeasonType::Postseason);
    s2.apply_scoreboard(0, vec![b0, quiet("q")]);
    let mut a0 = after;
    a0.season_type = Some(SeasonType::Postseason);
    // An equivalent, live, in-sync playoff two-minute drill between two other teams.
    let mut eq = a0.clone();
    eq.id = "e".into();
    eq.home = team("HE", "Tamarack");
    eq.away = team("AE", "Prairie Lantern");
    // A live, regular-season close-and-late game with nothing else going on.
    let mut cl = game("c");
    cl.sport = Sport::ProFootball;
    cl.win_prob = None;
    cl.period = 4;
    cl.clock_secs = 120;
    cl.home_score = 17;
    cl.away_score = 14;
    cl.home = team("HC", "Marrow Valley");
    cl.away = team("AC", "Granite Bluff");
    s2.apply_scoreboard(45_000, vec![a0, eq, cl]);
    s = s2;
    let mut cfg = cfg;
    cfg.favorite_teams = vec![FavoriteTeamRef {
        key: "pro_football:cwt".into(),
        weight: 1.0,
    }];
    cfg.favorite_sports = vec![Sport::ProFootball];
    // The stream shows the network mark without its scorebug (SPEC §8 "scorebug gone, network
    // watermark present").
    let mut fav = cand(0, "d");
    fav.delay_ms = 45_000;
    fav.bug_on_screen = false;
    fav.watermark = mark(Watermark::Network);
    let cands = vec![fav, cand(1, "e"), cand(2, "c")];
    let mut d = Director::new(cfg);
    d.tick(45_000, &s, &cands)
}

#[test]
fn the_spec_worked_example_numbers_and_pick() {
    // The SPEC's walkthrough leaves out win probability and leverage, so they are off here.
    let out = worked_example(plain());
    let ex = row(&out, 0);
    let b = ex.breakdown;
    assert_eq!(ex.reason, Reason::TwoMinuteDrill);
    assert_eq!(ex.content, ContentType::HighlightOrReplay);
    assert_eq!(
        b.situation, 85.0,
        "SituationScore ≈ 85 (P2: two-minute drill + red zone + close)"
    );
    assert_eq!(b.playoff, 2.2, "PlayoffMultiplier = 2.2");
    assert_eq!(
        b.user_team, 35.0,
        "UserTeamBonus = +35 (favorite + close/late + trailing)"
    );
    assert_eq!(b.anticipation, 40.0, "AnticipationBonus = +40");
    assert_eq!(b.sport_weight, 1.3, "SportBaseWeight = 1.3");
    assert_eq!(b.content, 0.55, "ContentTypeMultiplier = 0.55");
    assert_eq!(b.liveness, 1.0);
    let expected: f32 = 85.0 * 1.3 * 2.2 * 1.0 * 0.55 + 35.0 + 40.0;
    assert!(
        approx(b.total, (expected * 10.0).round() / 10.0),
        "{} vs {expected}",
        b.total
    );
    assert!(approx(ex.score, 208.7));
    // "Would lose to an equivalent live stream of another interesting game": 85 × 1.3 × 2.2.
    let equivalent = row(&out, 1);
    assert!(approx(equivalent.score, 243.1), "{}", equivalent.score);
    assert_eq!(out.featured, Some(1));
    // "Remains competitive": it beats a live regular-season close-and-late game.
    let close = row(&out, 2);
    assert!(ex.score > close.score, "{} vs {}", ex.score, close.score);
    assert!(approx(
        close.score,
        ((15.0 + 20.0 * 0.6) * 1.3 * 10.0f32).round() / 10.0
    ));
}

#[test]
fn the_worked_example_holds_with_the_default_modifiers() {
    // With the documented WP estimate and leverage approximation on, SituationScore gains tension
    // and leverage; the listed multipliers and bonuses, and the ranking, do not change.
    let out = worked_example(DirectorConfig::default());
    let b = row(&out, 0).breakdown;
    assert!(b.situation > 85.0);
    assert_eq!(
        (
            b.playoff,
            b.user_team,
            b.anticipation,
            b.sport_weight,
            b.content
        ),
        (2.2, 35.0, 40.0, 1.3, 0.55)
    );
    assert_eq!(out.featured, Some(1));
    assert!(row(&out, 0).score > row(&out, 2).score);
}

// ---------- product contracts ----------

#[test]
fn a_commercial_is_left_when_the_only_live_game_just_returned() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(
        d.tick(0, &s, &[cand(0, "a"), cand(1, "b")]).featured,
        Some(0)
    );
    let mut on_break = cand(0, "a");
    on_break.break_state = BreakState::Break;
    on_break.break_since = 1_000;
    let mut back = cand(1, "b");
    back.return_confirmed = false;
    let out = d.tick(1_000, &s, &[on_break, back]);
    assert_eq!(out.featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::LeaveBreak);
}

#[test]
fn a_return_from_commercial_is_not_featured_until_the_next_check() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut back = cand(0, "a");
    back.return_confirmed = false;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &[back.clone(), cand(1, "b")]);
    assert_eq!(out.featured, Some(1));
    assert!(row(&out, 0).excluded);
    back.return_confirmed = true;
    let out = d.tick(1_000, &s, &[back, cand(1, "b")]);
    assert_eq!(
        out.featured,
        Some(0),
        "the second check confirmed the game, so it can be featured"
    );
}

#[test]
fn a_close_game_outranks_a_ranked_team_that_is_not_close() {
    let close = close_late("c");
    let mut ranked = game("r");
    ranked.period = 2;
    ranked.clock_secs = 600;
    ranked.home_score = 28;
    ranked.away_score = 7;
    ranked.home.rank = Some(2);
    ranked.win_prob = Some(WinProb::new(0.9));
    let s = slate_of(vec![close, ranked]);
    let out = Director::new(DirectorConfig::default()).tick(0, &s, &[cand(0, "c"), cand(1, "r")]);
    assert_eq!(out.featured, Some(0));
    assert!(row(&out, 0).score > row(&out, 1).score);
}

#[test]
fn never_features_a_tile_in_likely_break_or_break() {
    let s = slate_of(vec![red_zone("a"), close_late("b"), blowout("c")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    cands[0].break_state = BreakState::LikelyBreak;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert!(row(&out, 0).excluded);
    assert_eq!(
        out.scores.last().unwrap().tile,
        0,
        "excluded tiles sort last"
    );
    cands[0].break_state = BreakState::Break;
    for t in (0..600_000).step_by(5_000) {
        assert_ne!(d.tick(t, &s, &cands).featured, Some(0));
    }
}

#[test]
fn featured_break_forces_an_immediate_leave() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    cands[0].break_state = BreakState::Break;
    cands[0].break_since = 1_000;
    let out = d.tick(1_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::LeaveBreak);
}

#[test]
fn likely_break_leave_waits_for_stream_delay() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 6_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].break_since = 10_000;
    let out = d.tick(12_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "viewer hasn't seen the PAT yet");
    assert_eq!(out.pending.unwrap().ready_at, 16_000);
    assert_eq!(d.tick(16_000, &s, &cands).featured, Some(1));
}

fn likely(c: &mut Candidate, cause: Stoppage, bug: bool, since: Millis) {
    c.break_state = BreakState::LikelyBreak;
    c.cause = Some(cause);
    c.bug_on_screen = bug;
    c.break_since = since;
}

#[test]
fn featured_tile_holds_a_weak_likely_while_the_scorebug_is_on_screen() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 6_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    likely(&mut cands[0], Stoppage::ChangeOfPossession, true, 10_000);
    for t in [16_000, 30_000, 50_000] {
        let out = d.tick(t, &s, &cands);
        assert_eq!(out.featured, Some(0), "t={t}");
        assert!(!row(&out, 0).excluded);
    }
    cands[0].break_state = BreakState::Break;
    cands[0].bug_on_screen = false;
    let out = d.tick(51_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::LeaveBreak);
}

#[test]
fn strong_likely_or_no_scorebug_still_leaves_after_the_delay() {
    for (cause, bug, prior_cap) in [
        (Stoppage::TwoMinuteMark, true, 0.85),
        (Stoppage::ChangeOfPossession, false, 0.85),
        (Stoppage::ChangeOfPossession, true, 0.0),
    ] {
        let s = slate_of(vec![close_late("a"), close_late("b")]);
        let mut cands = vec![cand(0, "a"), cand(1, "b")];
        cands[0].delay_ms = 6_000;
        let mut cfg = DirectorConfig::default();
        cfg.safeguards.likely_hold_max_prior = prior_cap;
        let mut d = Director::new(cfg);
        assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
        likely(&mut cands[0], cause, bug, 10_000);
        assert_eq!(d.tick(15_999, &s, &cands).featured, Some(0), "{cause:?}");
        assert_eq!(d.tick(16_000, &s, &cands).featured, Some(1), "{cause:?}");
    }
}

#[test]
fn never_cuts_to_a_likely_tile_even_with_the_scorebug_on_screen() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    likely(&mut cands[0], Stoppage::ChangeOfPossession, true, 0);
    let mut d = Director::new(DirectorConfig::default());
    for t in (0..120_000).step_by(5_000) {
        assert_eq!(d.tick(t, &s, &cands).featured, Some(1));
    }
}

fn scoring_play(
    id: &str,
    seq: u32,
    play_type: crate::model::PlayType,
    at: Millis,
) -> crate::model::Play {
    crate::model::Play {
        id: format!("{id}-{seq}"),
        game_id: id.into(),
        seq,
        period: 4,
        clock_secs: 120,
        play_type,
        offense: Some(Side::Away),
        down: Some(1),
        distance: Some(4),
        yards_to_goal: Some(4),
        home_score: 20,
        away_score: 23,
        text: "play".into(),
        wallclock: Some(at),
        change_of_possession: false,
    }
}

fn apply_play(s: &mut Slate, at: Millis, id: &str, p: crate::model::Play) {
    s.apply_plays(
        at,
        id,
        crate::data::PlaysUpdate {
            plays: vec![p],
            ..Default::default()
        },
    );
}

#[test]
fn score_in_flight_holds_the_featured_game_until_it_is_on_screen() {
    let mut s = slate_of(vec![red_zone("a"), quiet("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 8_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    // The touchdown reaches the data at 10 s; the featured stream shows it at 18 s. Meanwhile b
    // turns into a playoff overtime two-point round that clears any hysteresis.
    apply_play(
        &mut s,
        10_000,
        "a",
        scoring_play("a", 1, crate::model::PlayType::Touchdown, 10_000),
    );
    let mut b = quiet("b");
    b.period = 7;
    b.home_score = 30;
    b.away_score = 30;
    b.season_type = Some(SeasonType::Postseason);
    update(&mut s, 10_000, b);
    let out = d.tick(12_000, &s, &cands);
    assert_eq!(
        out.featured,
        Some(0),
        "the viewer hasn't seen the touchdown yet"
    );
    // The touchdown is a big moment on the featured game: the director stays until it has
    // aired and the hold has run (at least the old 6 s grace).
    let grace = d.cfg.safeguards.score_on_stream_grace_ms;
    let hold = d.cfg.big_moment.hold_ms.max(grace);
    assert_eq!(
        out.pending.unwrap(),
        Pending {
            tile: 1,
            ready_at: 18_000 + hold,
            reason: Reason::OtTwoPointRound,
        }
    );
    assert_eq!(d.tick(18_000 + hold - 1, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(18_000 + hold, &s, &cands).featured, Some(1));
}

#[test]
fn likely_break_leave_waits_for_a_field_goal_to_reach_the_stream() {
    let mut s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 6_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    apply_play(
        &mut s,
        10_000,
        "a",
        scoring_play("a", 1, crate::model::PlayType::FieldGoalGood, 10_000),
    );
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].break_since = 10_000;
    let out = d.tick(16_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "kick only just reached the stream");
    // The field goal is a big moment on the featured game: held for the hold (≥ the grace).
    let ready = 16_000
        + d.cfg
            .big_moment
            .hold_ms
            .max(d.cfg.safeguards.score_on_stream_grace_ms);
    assert_eq!(out.pending.unwrap().ready_at, ready);
    assert_eq!(d.tick(ready - 1, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(ready, &s, &cands).featured, Some(1));
}

#[test]
fn score_then_try_then_leave_before_the_kickoff_break() {
    let mut s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut a = red_zone("a");
    a.away_score = 23;
    a.situation.down = None;
    a.situation.is_try = true;
    a.situation.yards_to_goal = Some(3);
    a.win_prob = Some(WinProb::new(0.12));
    update(&mut s, 30_000, a.clone());
    assert_eq!(d.tick(30_000, &s, &cands).featured, Some(0));
    a.away_score = 24;
    update(&mut s, 60_000, a);
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].break_since = 60_000;
    assert_eq!(
        d.tick(60_000, &s, &cands).featured,
        Some(1),
        "moved off before the kickoff break"
    );
}

#[test]
fn pin_pauses_director_and_turns_suggestions_into_toasts() {
    let mut s = slate_of(vec![blowout("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    d.toggle_pin(0, 1_000, &s, &cands).unwrap();
    let out = d.tick(1_000, &s, &cands);
    assert_eq!((out.featured, out.pinned), (Some(0), Some(0)));
    assert_eq!(out.caption.as_ref().unwrap().reason, Reason::Pinned);
    assert!(out.toasts.iter().any(|t| t.text.starts_with("Pinned")));
    let mut b = red_zone("b");
    b.home = team("Hb", "Marrow Valley");
    update(&mut s, 2_000, b);
    let out = d.tick(60_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out
        .toasts
        .iter()
        .any(|t| t.kind == ToastKind::Suggestion && t.text.contains("you've pinned a game")));
    assert!(
        d.tick(65_000, &s, &cands).toasts.is_empty(),
        "no repeat inside the cooldown"
    );
    // Unpinned: the director resumes; the blowout is garbage, so the cut needs no margin.
    d.toggle_pin(0, 70_000, &s, &cands).unwrap();
    assert_eq!(d.pinned(), None);
    assert_eq!(d.tick(70_000, &s, &cands).featured, Some(1));
}

#[test]
fn a_pinned_commercial_halftime_or_intermission_yields_the_feature_then_comes_back() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    d.toggle_pin(0, 1_000, &s, &cands).unwrap();
    assert_eq!(d.tick(1_000, &s, &cands).featured, Some(0));

    cands[0].break_state = BreakState::Break;
    let out = d.tick(2_000, &s, &cands);
    assert_eq!(out.pinned, Some(0), "the pin is kept");
    assert_eq!(out.featured, Some(1), "a commercial yields the feature");

    cands[0].break_state = BreakState::Halftime;
    assert_eq!(d.tick(3_000, &s, &cands).featured, Some(1));

    cands[0].break_state = BreakState::Intermission;
    assert_eq!(d.tick(4_000, &s, &cands).featured, Some(1));

    cands[0].break_state = BreakState::Live;
    let back = d.tick(5_000, &s, &cands);
    assert_eq!(back.pinned, Some(0));
    assert_eq!(
        back.featured,
        Some(0),
        "play returning takes the feature back"
    );
}

#[test]
fn cannot_pin_a_tile_in_break() {
    let s = slate_of(vec![blowout("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].break_state = BreakState::Break;
    let mut d = Director::new(DirectorConfig::default());
    let err = d.toggle_pin(0, 0, &s, &cands).unwrap_err();
    assert!(matches!(err, PinError::InBreak(_)));
    assert!(err.to_string().contains("press B"));
    assert!(matches!(
        d.toggle_pin(5, 0, &s, &cands),
        Err(PinError::NoGame(5))
    ));
}

#[test]
fn manual_feature_holds_a_tile_with_no_game() {
    let mut d = Director::new(DirectorConfig::default());
    assert!(d.feature_manual(2, 0));
    assert_eq!((d.pinned(), d.featured()), (Some(2), Some(2)));
    let out = d.tick(1_000, &slate_of(vec![]), &[]);
    assert_eq!(out.featured, Some(2));
    assert!(out
        .toasts
        .iter()
        .any(|t| t.text.contains("no matched game")));
    assert!(!d.feature_manual(2, 2_000));
    assert_eq!((d.pinned(), d.featured()), (None, Some(2)));
}

#[test]
fn a_manual_pick_holds_the_director_for_thirty_seconds_unless_it_is_a_commercial() {
    let s = slate_of(vec![blowout("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(1));
    d.feature(0, 1_000, "a");
    assert_eq!(d.tick(1_000, &s, &cands).featured, Some(0));
    let until = 1_000 + d.cfg.manual_hold_ms;
    assert_eq!(d.cfg.manual_hold_ms, 30_000);
    assert_eq!(
        d.tick(until - 1, &s, &cands).featured,
        Some(0),
        "a better game waits out the pick"
    );
    assert_eq!(d.tick(until, &s, &cands).featured, Some(1));

    let mut held = Director::new(DirectorConfig::default());
    held.tick(0, &s, &cands);
    held.feature(0, 1_000, "a");
    cands[0].break_state = BreakState::LikelyBreak;
    assert_eq!(
        held.tick(5_000, &s, &cands).featured,
        Some(0),
        "a likely break is not a commercial"
    );
    cands[0].break_state = BreakState::Break;
    assert_eq!(
        held.tick(6_000, &s, &cands).featured,
        Some(1),
        "a commercial leaves at once"
    );

    // Nov 28 audit, E4: halftime, an intermission, a delay and the final are game-off too.
    for off in [
        BreakState::Halftime,
        BreakState::Intermission,
        BreakState::Delay,
        BreakState::Final,
    ] {
        let mut cands = vec![cand(0, "a"), cand(1, "b")];
        let mut d = Director::new(DirectorConfig::default());
        d.tick(0, &s, &cands);
        d.feature(0, 1_000, "a");
        assert_eq!(d.tick(2_000, &s, &cands).featured, Some(0));
        cands[0].break_state = off;
        assert_eq!(
            d.tick(3_000, &s, &cands).featured,
            Some(1),
            "{off:?} leaves at once"
        );
    }

    // The close game is on tile 0, so a click on the blowout can be repeated.
    let swapped = slate_of(vec![close_late("a"), blowout("b")]);
    let live = vec![cand(0, "a"), cand(1, "b")];
    let mut pick = Director::new(DirectorConfig::default());
    assert_eq!(pick.tick(0, &swapped, &live).featured, Some(0));
    pick.feature(1, 1_000, "b");
    pick.feature(1, 10_000, "b");
    assert_eq!(
        pick.tick(10_000 + pick.cfg.manual_hold_ms - 1, &swapped, &live)
            .featured,
        Some(1),
        "clicking the game again restarts the hold"
    );
}

#[test]
fn the_tile_the_director_cuts_to_does_not_inherit_a_clicks_hold() {
    // Nov 28 audit, E4: the click held tile 0; its commercial forced a cut to tile 1. A much
    // better game on tile 2 inside the old hold window is not kept waiting for tile 1.
    let s = slate_of(vec![blowout("a"), quiet("b"), red_zone("c")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    cands[2].break_state = BreakState::Break;
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    d.feature(0, 1_000, "a");
    assert_eq!(d.tick(1_000, &s, &cands).featured, Some(0));
    cands[0].break_state = BreakState::Break;
    assert_eq!(d.tick(2_000, &s, &cands).featured, Some(1));
    cands[2].break_state = BreakState::Live;
    assert_eq!(
        d.tick(3_000, &s, &cands).featured,
        Some(2),
        "the director's own pick holds nothing past the hysteresis"
    );
}

#[test]
fn a_clicked_tile_is_featured_and_the_director_moves_on_only_past_the_hysteresis() {
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(plain());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    d.feature(1, 1_000, "AB–HB");
    let out = d.tick(1_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert!(out.toasts.iter().any(|t| t.text == "Watching AB–HB"));
    assert_eq!(
        d.tick(60_000, &s, &cands).featured,
        Some(1),
        "equal games: no thrash back"
    );
}

#[test]
fn pin_mode_turn_director_off() {
    let s = slate_of(vec![blowout("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let cfg = DirectorConfig {
        pin_mode: PinMode::TurnDirectorOff,
        ..Default::default()
    };
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands);
    d.toggle_pin(0, 0, &s, &cands).unwrap();
    assert!(!d.cfg.enabled);
    d.unpin(10);
    assert_eq!(d.tick(100_000, &s, &cands).featured, Some(0), "stays off");
}

#[test]
fn director_off_keeps_grid_and_suggests() {
    let mut s = slate_of(vec![blowout("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &[cand(0, "a")]);
    d.set_enabled(false);
    let out = d.tick(30_000, &s, &cands);
    assert!(!out.enabled);
    assert_eq!(out.featured, Some(0));
    assert!(out
        .toasts
        .iter()
        .any(|t| t.text.starts_with("Director off")));
    assert!(out.toasts.iter().any(|t| t.kind == ToastKind::Suggestion));
    let mut c2 = cands.clone();
    c2[0].break_state = BreakState::Break;
    update(&mut s, 31_000, blowout("a"));
    assert_eq!(d.tick(100_000, &s, &c2).featured, Some(0));
}

#[test]
fn hold_slate_policy_keeps_featured_in_break() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let cfg = DirectorConfig {
        on_featured_break: FeaturedBreakPolicy::HoldSlate,
        ..Default::default()
    };
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands);
    cands[0].break_state = BreakState::Break;
    assert_eq!(d.tick(50_000, &s, &cands).featured, Some(0));
}

#[test]
fn hold_slate_still_leaves_a_game_that_is_over() {
    let mut s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let cfg = DirectorConfig {
        on_featured_break: FeaturedBreakPolicy::HoldSlate,
        ..Default::default()
    };
    let mut d = Director::new(cfg);
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut a = red_zone("a");
    a.status = GameStatus::Final;
    update(&mut s, 10_000, a);
    cands[0].break_state = BreakState::Final;
    cands[0].break_since = 10_000;
    let out = d.tick(10_000, &s, &cands);
    assert_eq!(
        out.featured,
        Some(1),
        "a final is not a break to sit through"
    );
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::LeaveBreak);
}

#[test]
fn must_feature_my_team_when_close_and_late() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut cfg = DirectorConfig {
        favorite_teams: vec![FavoriteTeamRef {
            key: "college_football:ab".into(),
            weight: 1.0,
        }],
        ..Default::default()
    };
    let mut d = Director::new(cfg.clone());
    assert_eq!(
        d.tick(0, &s, &cands).featured,
        Some(0),
        "the red zone outscores it"
    );
    cfg.user.must_feature_close_late = true;
    let mut d = Director::new(cfg);
    assert_eq!(
        d.tick(0, &s, &cands).featured,
        Some(1),
        "the override flag wins"
    );
}

#[test]
fn must_feature_holds_my_team_across_ticks_without_flip_flopping() {
    // A playoff red-zone game clears the hysteresis against the user's close-and-late game, but
    // the override keeps the user's game on screen tick after tick.
    let mut a = red_zone("a");
    a.season_type = Some(SeasonType::Postseason);
    let s = slate_of(vec![a, close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut cfg = DirectorConfig {
        favorite_teams: vec![FavoriteTeamRef {
            key: "college_football:ab".into(),
            weight: 1.0,
        }],
        ..Default::default()
    };
    cfg.user.must_feature_close_late = true;
    let mut d = Director::new(cfg);
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(1));
    let (fa, fb) = (row(&out, 0).score, row(&out, 1).score);
    assert!(fa > fb + d.cfg.switch_barrier(), "{fa} {fb}");
    for t in (1_000..=20_000).step_by(1_000) {
        let out = d.tick(t, &s, &cands);
        assert_eq!(out.featured, Some(1), "t={t}");
        assert_eq!(out.dwell.unwrap().pressure, 0.0);
    }
    assert!(
        d.decisions()
            .iter()
            .all(|x| x.kind == DecisionKind::Initial),
        "{:?}",
        d.decisions()
    );
}

#[test]
fn decisions_are_deterministic() {
    let run = || {
        let mut s = slate_of(vec![blowout("a"), close_late("b"), red_zone("c")]);
        let mut cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
        cands[1].delay_ms = 30_000;
        let mut d = Director::new(DirectorConfig::default());
        let mut outs = vec![];
        for t in (0..300_000u64).step_by(5_000) {
            if t == 100_000 {
                cands[2].break_state = BreakState::Break;
                cands[2].break_since = t;
            }
            if t == 200_000 {
                cands[2].break_state = BreakState::Live;
                let mut a = red_zone("a");
                a.home = team("Ha", "Tamarack");
                update(&mut s, t, a);
            }
            outs.push(d.tick(t, &s, &cands).scores);
        }
        (d.decisions().to_vec(), outs)
    };
    assert_eq!(run(), run());
}

#[test]
fn an_unsynced_stream_cannot_win_the_feature_on_a_moment() {
    let s = slate_of(vec![red_zone("a"), quiet("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].clock_ready = false;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(
        row(&out, 0).breakdown.situation,
        10.5,
        "tension only: no triggers, no leverage"
    );
    assert!(row(&out, 0).score < row(&out, 1).score);
}

#[test]
fn a_commercial_does_not_show_why_were_here() {
    let s = slate_of(vec![close_late("a")]);
    let mut cands = vec![cand(0, "a")];
    cands[0].break_state = BreakState::Break;
    let mut d = Director::new(DirectorConfig::default());
    assert!(d.tick(0, &s, &cands).caption.is_none());
}

#[test]
fn a_swing_caption_uses_the_swing_the_stream_shows() {
    // The data moves home win prob from 50% to 80% at 40 s; the stream is 30 s behind.
    let mut s = slate_of(vec![quiet("q")]);
    s.push_win_prob_at("q", 0.5, 0);
    let mut c = cand(0, "q");
    c.delay_ms = 30_000;
    let mut d = Director::new(plain());
    d.tick(0, &s, std::slice::from_ref(&c));
    let mut g = quiet("q");
    g.win_prob = Some(WinProb::new(0.8));
    update(&mut s, 40_000, g);
    s.push_win_prob_at("q", 0.8, 40_000);
    // 45 s: the stream (at 15 s) hasn't shown the swing. No card: mixing the data's +30 with the
    // stream's 50% would print "20% → 50%", numbers no feed ever had.
    let out = d.tick(45_000, &s, std::slice::from_ref(&c));
    assert!(out.caption.is_none(), "{:?}", out.caption);
    // 70 s: the stream shows the swing, with the feed's own numbers.
    let cap = d.tick(70_000, &s, &[c]).caption.unwrap();
    assert_eq!(cap.reason, Reason::WpSwing);
    assert!(cap.headline.contains("50% → 80%"), "{}", cap.headline);
}

#[test]
fn a_blowout_does_not_wear_a_card_and_a_live_moment_does() {
    let s = slate_of(vec![blowout("c")]);
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &[cand(0, "c")]);
    assert_eq!(out.featured, Some(0));
    assert!(out.caption.is_none());
    let s = slate_of(vec![red_zone("r")]);
    let mut d = Director::new(DirectorConfig::default());
    let cap = d.tick(0, &s, &[cand(0, "r")]).caption.unwrap();
    assert_eq!(cap.reason, Reason::GoalToGo);
    assert_eq!(cap.content, ContentType::LiveGameplay);
    assert_eq!(
        cap.headline,
        "CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left"
    );
    assert_eq!(cap.context, "CWT win prob 65%");
}

// ---------- baseball ----------

fn ball(id: &str, inning: u8, f: impl FnOnce(&mut Game)) -> Game {
    let mut g = crate::model::test_support::baseball_game(id);
    g.home = team(&format!("H{id}"), "Lakeshire");
    g.away = team(&format!("A{id}"), "Ember Ridge");
    g.period = inning;
    if let Some(b) = g.baseball.as_mut() {
        b.away_hits = 4;
        b.home_hits = 4;
    }
    f(&mut g);
    let half = g.baseball.as_ref().unwrap().half;
    g.situation.possession = half.batting();
    g
}

#[test]
fn a_walk_off_spot_takes_the_feature_from_a_quiet_game() {
    let quiet_bb = ball("q", 3, |g| g.home_score = 5);
    let hot = ball("h", 9, |g| {
        g.home_score = 2;
        g.away_score = 2;
        let b = g.baseball.as_mut().unwrap();
        b.half = crate::model::InningHalf::Bottom;
        b.on_second = true;
    });
    let s = slate_of(vec![quiet_bb, hot]);
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &[cand(0, "q"), cand(1, "h")]);
    assert_eq!(out.featured, Some(1));
    assert_eq!(row(&out, 1).reason, Reason::WalkOff);
    let caption = out.caption.unwrap();
    assert!(caption.headline.contains('2') || caption.headline.contains('–'));
}

#[test]
fn a_review_keeps_the_featured_game_even_on_a_data_only_tile() {
    let hot = ball("h", 8, |g| {
        g.home_score = 2;
        g.away_score = 2;
        let b = g.baseball.as_mut().unwrap();
        b.on_second = true;
        b.on_third = true;
    });
    let other = ball("o", 4, |g| g.home_score = 1);
    let s = slate_of(vec![hot, other]);
    let mut d = Director::new(DirectorConfig::default());
    let mut cands = vec![cand(0, "h"), cand(1, "o")];
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].cause = Some(Stoppage::Review);
    cands[0].break_since = 25_000;
    assert_eq!(
        d.tick(30_000, &s, &cands).featured,
        Some(0),
        "the review is on the air"
    );
    cands[0].cause = Some(Stoppage::HalfInning);
    cands[0].break_state = BreakState::Break;
    assert_eq!(d.tick(40_000, &s, &cands).featured, Some(1));
}

#[test]
fn reasons_have_labels() {
    assert_eq!(Reason::TwoMinuteDrill.label(), "Two-minute drill");
    assert_eq!(Reason::NoHitter.label(), "No-hit watch");
    for r in Reason::ALL {
        assert!(!r.label().is_empty());
    }
}

// ---------- big moments (ADR-011, 2026-11-23) ----------

/// `quiet` with the away side up by `lead` in the 2nd quarter.
fn second_quarter(id: &str, away: u16, home: u16) -> Game {
    let mut g = quiet(id);
    g.period = 2;
    g.away_score = away;
    g.home_score = home;
    g
}

/// a: close and late (featured); b, c: quiet second-quarter games.
fn moment_slate() -> Slate {
    slate_of(vec![
        close_late("a"),
        second_quarter("b", 7, 7),
        second_quarter("c", 3, 0),
    ])
}

fn moment_cands(delay: u64) -> Vec<Candidate> {
    let mut v = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    for c in &mut v {
        c.delay_ms = delay;
    }
    v
}

#[test]
fn director_off_turns_a_big_moment_into_a_suggestion() {
    let mut s = moment_slate();
    let cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    d.set_enabled(false);
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    let out = d.tick(10_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out
        .toasts
        .iter()
        .any(|t| t.kind == ToastKind::Suggestion && t.text.contains("Go-ahead touchdown")));
    assert_eq!(d.moment_log()[0].outcome, MomentOutcome::Suggested);
}

#[test]
fn a_click_wins_over_big_moments_for_one_hold() {
    // c is as good a game as a, so the hysteresis alone keeps the click.
    let mut s = slate_of(vec![
        close_late("a"),
        second_quarter("b", 7, 7),
        close_late("c"),
    ]);
    let cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    d.feature(2, 5_000, "c");
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    let out = d.tick(10_000, &s, &cands);
    assert_eq!(out.featured, Some(2), "the user's pick stays");
    assert!(out
        .toasts
        .iter()
        .any(|t| t.text.contains("you picked a game")));
    // After the manual hold a new moment cuts again.
    let hold = d.cfg.manual_hold_ms;
    update(&mut s, 5_000 + hold + 1_000, second_quarter("a", 24, 30));
    let mut late = close_late("a");
    late.away_score = 31;
    update(&mut s, 5_000 + hold + 2_000, late);
    let out = d.tick(5_000 + hold + 2_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
}

#[test]
fn a_big_moment_never_cuts_to_a_tile_in_a_break() {
    let mut s = moment_slate();
    let mut cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    cands[1].break_state = BreakState::Break;
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    for t in (10_000..60_000).step_by(1_000) {
        assert_eq!(d.tick(t, &s, &cands).featured, Some(0), "t={t}");
    }
    assert_eq!(
        d.moment_log().last().unwrap().outcome,
        MomentOutcome::Missed
    );
}

#[test]
fn a_decisive_moment_preempts_a_routine_hold_and_a_routine_one_waits() {
    let mut s = moment_slate();
    let cands = moment_cands(45_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    // b: a go-ahead touchdown (tier 2) between the boards at 55 s and 60 s. The play started at 43 s
    // at the earliest, 88 s on the stream → cut at 73 s, and held to 120 s (air 105 s + hold).
    update(&mut s, 55_000, second_quarter("b", 7, 7));
    update(&mut s, 60_000, second_quarter("b", 13, 7));
    assert_eq!(d.tick(72_000, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(73_000, &s, &cands).featured, Some(1));
    // c: a field goal (tier 3), on its stream from 107 s, waits behind the hold.
    update(&mut s, 74_000, second_quarter("c", 3, 0));
    update(&mut s, 75_000, second_quarter("c", 6, 0));
    let out = d.tick(94_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(out.pending.as_ref().unwrap().tile, 2);
    assert_eq!(out.pending.as_ref().unwrap().ready_at, 120_000);
    assert_eq!(out.dwell.unwrap().hold_until, Some(120_000));
    // a: a go-ahead touchdown with 4:50 left is decisive only in the final 2:00; make it 1:30.
    let mut a = close_late("a");
    a.clock_secs = 90;
    update(&mut s, 95_000, a.clone());
    a.away_score = 30;
    update(&mut s, 96_000, a);
    // Decisive (tier 1): cuts through b's hold at 113 s, 15 s before the play (128 s).
    assert_eq!(d.tick(112_000, &s, &cands).featured, Some(1));
    assert_eq!(d.tick(113_000, &s, &cands).featured, Some(0));
    let last = d.decisions().last().unwrap();
    let m = last.big_moment.as_ref().unwrap();
    assert_eq!((m.tier, m.play_at, m.air_at), (1, 128_000, 141_000));
}

#[test]
fn a_pick_six_still_cuts_after_an_interception_label() {
    let mut s = moment_slate();
    let cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    let mut taken = second_quarter("b", 7, 7);
    taken.situation.possession = Some(Side::Away);
    taken.last_play_text = Some("CWT pass intercepted by IWS".into());
    update(&mut s, 10_000, taken);
    assert_eq!(
        d.tick(20_000, &s, &cands).featured,
        Some(0),
        "a mid-game interception does not cut"
    );
    let mut scored = second_quarter("b", 13, 7);
    scored.last_play_text = Some("IWS interception return touchdown".into());
    update(&mut s, 30_000, scored);
    assert_eq!(
        d.tick(40_000, &s, &cands).featured,
        Some(1),
        "the touchdown that follows still cuts"
    );
}

#[test]
fn a_featured_break_is_left_for_a_big_moment() {
    let mut s = moment_slate();
    let mut cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    cands[0].break_state = BreakState::Break;
    cands[0].break_since = 5_000;
    update(&mut s, 5_000, second_quarter("b", 13, 7));
    let out = d.tick(5_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::BigMoment);
}

#[test]
fn big_moments_can_be_turned_off() {
    let mut s = moment_slate();
    let cands = moment_cands(0);
    let mut cfg = DirectorConfig::default();
    cfg.big_moment.enabled = false;
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands);
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    assert_eq!(d.tick(10_000, &s, &cands).featured, Some(0));
    assert!(d.moment_log().is_empty());
}

#[test]
fn imminent_signals_raise_priority_without_preempting() {
    let cfg = DirectorConfig::default();
    // Goal to go in a close, late game: the close-and-late signal (12) plus the close bonus (8).
    // A red zone that is close but not late: the red-zone signal (5) plus the close bonus (8).
    let s = slate_of(vec![red_zone("g")]);
    let mut d = Director::new(cfg.clone());
    let out = d.tick(0, &s, &[cand(0, "g")]);
    assert_eq!(row(&out, 0).breakdown.imminent, 20.0);
    let mut rz = red_zone("r");
    rz.situation.goal_to_go = false;
    rz.situation.yards_to_goal = Some(15);
    rz.situation.distance = Some(5);
    rz.clock_secs = 600;
    rz.period = 2;
    let s = slate_of(vec![rz]);
    let out = Director::new(cfg.clone()).tick(0, &s, &[cand(0, "r")]);
    assert_eq!(row(&out, 0).breakdown.imminent, 13.0);
    // Baseball: a runner on third with one out in a one-run game. The scoring-position
    // signal only. The close bonus is for timed sports; on a baseball board it pulls
    // the feature off the inning where the run scores.
    let mut b = ball("bb", 5, |g| {
        g.away_score = 2;
        g.home_score = 1;
    });
    {
        let st = b.baseball.as_mut().unwrap();
        st.on_third = true;
        st.outs = 1;
    }
    let s = slate_of(vec![b]);
    let out = Director::new(cfg.clone()).tick(0, &s, &[cand(0, "bb")]);
    assert_eq!(row(&out, 0).breakdown.imminent, 6.0);
    // Off: nothing.
    let mut off = cfg.clone();
    off.imminent.enabled = false;
    let s = slate_of(vec![red_zone("g")]);
    let out = Director::new(off).tick(0, &s, &[cand(0, "g")]);
    assert_eq!(row(&out, 0).breakdown.imminent, 0.0);
    // No preemption: the barrier is the same with or without the bonus.
    let s = slate_of(vec![close_late("a"), red_zone("g")]);
    let mut d = Director::new(cfg);
    d.tick(0, &s, &[cand(0, "a")]);
    let out = d.tick(1_000, &s, &[cand(0, "a"), cand(1, "g")]);
    assert_eq!(out.dwell.unwrap().barrier, 22.0);
}

// ---------- replays and highlights (watermark reader → director) ----------

/// a: a playoff goal-to-go spot (featured); b: the same spot in a regular-season game. With a
/// on a live picture, b is far behind; with a on a replay, b beats a's discounted score.
fn replay_pair() -> (Slate, Vec<Candidate>) {
    let mut a = red_zone("a");
    a.season_type = Some(SeasonType::Postseason);
    let s = slate_of(vec![a, red_zone("b")]);
    (s, vec![cand(0, "a"), cand(1, "b")])
}

/// Run a 10 s replay on tile 0 from 5 s to 15 s and return the featured tile every second.
fn run_replay(cfg: DirectorConfig) -> Vec<Option<u8>> {
    let (s, mut cands) = replay_pair();
    let mut d = Director::new(cfg);
    let mut out = Vec::new();
    for t in (0..=40_000).step_by(1_000) {
        cands[0].watermark = if (5_000..15_000).contains(&t) {
            mark(Watermark::Replay)
        } else {
            WatermarkSignal::default()
        };
        out.push(d.tick(t, &s, &cands).featured);
    }
    out
}

#[test]
fn a_short_replay_on_the_featured_game_does_not_cost_two_cuts() {
    let (s, cands) = replay_pair();
    let mut d = Director::new(plain());
    let out = d.tick(0, &s, &cands);
    let (a, b) = (row(&out, 0).score, row(&out, 1).score);
    let barrier = d.cfg.switch_barrier();
    let a_replay = (a - 10.0) * 0.55 + 10.0; // the +10 proactive bonus is not discounted
    assert!(
        b > a_replay && b < a - barrier,
        "a {a}, a on replay {a_replay}, b {b}"
    );
    // With the guard: the featured game keeps the feature through its replay.
    let guarded = run_replay(plain());
    assert!(guarded.iter().all(|f| *f == Some(0)), "{guarded:?}");
    // Without it, the replay waives the barrier, the director cuts to b, and a's return to live
    // play clears the barrier straight back: two cuts for one replay.
    let mut cfg = plain();
    cfg.content.replay_rebound_guard = false;
    let bare = run_replay(cfg);
    let cuts = bare.windows(2).filter(|w| w[0] != w[1]).count();
    assert_eq!(cuts, 2, "{bare:?}");
}

#[test]
fn a_replay_still_frees_the_cut_for_a_game_nearly_as_good() {
    // b is within the barrier of a's live score, so it clears a's discounted score plus the
    // barrier during the replay; a's return does not cut back (it would need +22 over b).
    let mut a = red_zone("a");
    a.season_type = Some(SeasonType::Postseason);
    let mut b = red_zone("b");
    b.season_type = Some(SeasonType::Postseason);
    b.clock_secs = 140;
    let s = slate_of(vec![a, b]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(plain());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut seen = Vec::new();
    for t in (1_000..=30_000).step_by(1_000) {
        cands[0].watermark = if (5_000..25_000).contains(&t) {
            mark(Watermark::Replay)
        } else {
            WatermarkSignal::default()
        };
        seen.push(d.tick(t, &s, &cands).featured);
    }
    assert!(seen.contains(&Some(1)), "{seen:?}");
    assert_eq!(
        seen.last(),
        Some(&Some(1)),
        "no cut back when the replay ends: {seen:?}"
    );
    assert_eq!(seen.windows(2).filter(|w| w[0] != w[1]).count(), 1);
}

#[test]
fn the_hold_runs_on_through_a_replay_of_the_moment_and_then_lets_go() {
    let mut s = moment_slate();
    let mut cands = moment_cands(20_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    // b: go-ahead touchdown at 10 s; cut at 20 s, airs at 30 s, held to 45 s.
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    assert_eq!(d.tick(20_000, &s, &cands).featured, Some(1));
    // The replay of the touchdown runs from 40 s to 55 s on b's stream.
    let mut log = Vec::new();
    for t in (21_000..=70_000).step_by(1_000) {
        cands[1].watermark = if (40_000..55_000).contains(&t) {
            mark(Watermark::Replay)
        } else {
            WatermarkSignal::default()
        };
        let out = d.tick(t, &s, &cands);
        log.push((t, out.featured, out.dwell));
    }
    let at = |t: Millis| log.iter().find(|(x, _, _)| *x == t).unwrap();
    // Past the 15 s hold (45 s), still on b while its replay runs.
    for t in (45_000..55_000).step_by(1_000) {
        assert_eq!(at(t).1, Some(1), "t={t}");
    }
    let dwell = at(50_000).2.unwrap();
    assert!(dwell.hold_replay, "{dwell:?}");
    assert!(dwell.hold_until.is_some());
    // Back to live play: the hold is over and a, the better game, takes the feature back.
    let back = log
        .iter()
        .find(|(_, f, _)| *f == Some(0))
        .map(|(t, _, _)| *t)
        .expect("a comes back");
    assert!(back > 55_000 && back <= 58_000, "back at {back}");
    assert!(!at(back).2.unwrap().hold_replay);
}

#[test]
fn a_replay_that_never_ends_holds_no_longer_than_the_cap() {
    let mut s = moment_slate();
    let mut cands = moment_cands(20_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    assert_eq!(d.tick(20_000, &s, &cands).featured, Some(1));
    cands[1].watermark = mark(Watermark::Highlight);
    let cap = 45_000 + d.cfg.big_moment.replay_hold_max_ms;
    let mut left = None;
    for t in (21_000..=90_000).step_by(1_000) {
        if d.tick(t, &s, &cands).featured == Some(0) && left.is_none() {
            left = Some(t);
        }
    }
    assert_eq!(
        left,
        Some(cap),
        "held through the highlight up to the cap, then let go"
    );
}

#[test]
fn a_replay_that_ended_before_the_hold_does_not_extend_it() {
    let mut s = moment_slate();
    let mut cands = moment_cands(20_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    d.tick(20_000, &s, &cands);
    for t in (21_000..=60_000).step_by(1_000) {
        cands[1].watermark = if (32_000..40_000).contains(&t) {
            mark(Watermark::Replay)
        } else {
            WatermarkSignal::default()
        };
        let out = d.tick(t, &s, &cands);
        if t == 44_000 {
            assert!(!out.dwell.unwrap().hold_replay);
        }
        if t == 45_000 {
            assert_eq!(out.featured, Some(0), "the hold ended on time");
        }
    }
}

#[test]
fn a_late_cut_into_a_replay_is_logged_as_one() {
    let mut s = moment_slate();
    let mut cands = moment_cands(20_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    // a's own go-ahead touchdown at 5 s: held on a until it airs (25 s) plus the hold (40 s).
    let mut a = close_late("a");
    a.away_score = 30;
    update(&mut s, 5_000, a);
    d.tick(6_000, &s, &cands);
    // b's touchdown at 10 s airs at 30 s, behind a's hold: cut late, at 40 s, into b's replay.
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    let mut cut = None;
    for t in (7_000..=50_000).step_by(1_000) {
        if t >= 33_000 {
            cands[1].watermark = mark(Watermark::Replay);
        }
        let out = d.tick(t, &s, &cands);
        if out.featured == Some(1) && cut.is_none() {
            cut = Some((t, out.toasts.clone()));
        }
    }
    let (t, toasts) = cut.expect("cut to b");
    assert_eq!(t, 40_000);
    assert!(
        toasts
            .iter()
            .any(|x| x.text.contains("replay of the go-ahead touchdown")),
        "{toasts:?}"
    );
    let r = d.moment_log().iter().find(|r| r.tile == 1).unwrap();
    assert_eq!(
        r.outcome,
        MomentOutcome::Replay {
            at: 40_000,
            late_ms: 10_000
        }
    );
}

#[test]
fn one_moment_on_two_tiles_cuts_to_the_live_picture() {
    let mut s = moment_slate();
    // Tiles 1 and 3 both carry b. Tile 1 runs 30 s behind and is on a replay; tile 3 runs 40 s
    // behind on live play. Airing first would pick tile 1; the live picture wins.
    let mut cands = moment_cands(0);
    cands[1].delay_ms = 30_000;
    cands[1].watermark = mark(Watermark::Replay);
    let mut b2 = cand(3, "b");
    b2.delay_ms = 40_000;
    cands.push(b2);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    update(&mut s, 55_000, second_quarter("b", 7, 7));
    update(&mut s, 60_000, second_quarter("b", 13, 7));
    let mut first = None;
    for t in (60_000..=110_000).step_by(1_000) {
        let f = d.tick(t, &s, &cands).featured;
        if f != Some(0) && first.is_none() {
            first = Some((t, f));
        }
    }
    assert_eq!(
        first,
        Some((68_000, Some(3))),
        "15 s before the play (43 s in the data, at the earliest), on tile 3"
    );
    assert_eq!(d.moment_log().len(), 1, "one moment, not one per tile");
}

// ---------- a big moment coming up (Auto's Focus, ez-080) ----------

#[test]
fn a_deciding_situation_marks_its_row_and_garbage_time_never_does() {
    let mut early = red_zone("e");
    early.period = 1;
    let s = slate_of(vec![red_zone("a"), early, close_late("c"), blowout("d")]);
    let cands = vec![cand(0, "a"), cand(1, "e"), cand(2, "c"), cand(3, "d")];
    let out = Director::new(DirectorConfig::default()).tick(0, &s, &cands);
    assert!(row(&out, 0).moment_next, "goal to go, down 3, 2:11 left");
    assert!(!row(&out, 1).moment_next, "goal to go in the 1st quarter");
    assert!(!row(&out, 2).moment_next, "close and late at midfield");
    assert!(row(&out, 3).garbage && !row(&out, 3).moment_next);
    // The rail's JSON carries the mark only where it is set.
    let json = |tile| serde_json::to_value(row(&out, tile)).unwrap();
    assert_eq!(json(0)["momentNext"], true);
    assert!(json(1).get("momentNext").is_none());
    let read: TileScore = serde_json::from_value(json(1)).unwrap();
    assert!(!read.moment_next);
}

#[test]
fn a_delayed_stream_keeps_the_mark_until_it_has_shown_the_situation() {
    // Down 3 in the final five minutes: at midfield, then goal to go, then stopped. The stream is
    // 45 s behind, so it gets to the goal line after the data has left it.
    let mut s = slate_of(vec![quiet("q"), close_late("d")]);
    let mut delayed = cand(1, "d");
    delayed.delay_ms = 45_000;
    let cands = vec![cand(0, "q"), delayed];
    let mut d = Director::new(DirectorConfig::default());
    let mut next = |s: &Slate, t| row(&d.tick(t, s, &cands), 1).moment_next;
    assert!(!next(&s, 0));
    update(&mut s, 20_000, red_zone("d"));
    assert!(!next(&s, 20_000), "45 s before the stream gets there");
    assert!(!next(&s, 34_000));
    assert!(next(&s, 35_000), "30 s before");
    let mut stopped = close_late("d");
    stopped.clock_secs = 100;
    stopped.situation.possession = Some(Side::Home);
    update(&mut s, 50_000, stopped);
    assert!(next(&s, 51_000), "over in the data, and still to come here");
    assert!(next(&s, 66_000) && next(&s, 90_000), "the stream is in it");
    assert!(!next(&s, 96_000), "the stream has shown the stop");
}

#[test]
fn a_reported_score_marks_its_row_until_the_stream_shows_it() {
    let mut s = moment_slate();
    let cands = moment_cands(60_000);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    // b: a go-ahead touchdown between the boards at 55 s and 60 s, on the stream by 120 s. Its play
    // starts there at 103 s at the earliest. c: a field goal, a tier-3 play.
    update(&mut s, 55_000, second_quarter("b", 7, 7));
    update(&mut s, 60_000, second_quarter("b", 13, 7));
    update(&mut s, 61_000, second_quarter("c", 6, 0));
    for t in (61_000..140_000).step_by(1_000) {
        let out = d.tick(t, &s, &cands);
        let marked = (73_000..120_000).contains(&t);
        assert_eq!(
            (row(&out, 1).moment_next, row(&out, 1).moment_play_at),
            (marked, marked.then_some(103_000)),
            "30 s before the play, until it airs: t={t}"
        );
        assert!(!row(&out, 2).moment_next, "a field goal: t={t}");
    }
    // With no delay the feed is not ahead of the picture: there is nothing to wait for.
    let mut s = moment_slate();
    let cands = moment_cands(0);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    update(&mut s, 10_000, second_quarter("b", 13, 7));
    for t in (10_000..30_000).step_by(1_000) {
        assert!(!row(&d.tick(t, &s, &cands), 1).moment_next, "t={t}");
    }
}

// ---------- ten seconds before the play (ez-082) ----------

/// The app's ticks are this far apart, and so is the worst case for landing a cut.
const TICK: Millis = 1_000;
const MIN_LEAD: Millis = config::BigMomentConfig::MIN_LEAD_MS;

fn touchdown(s: &mut Slate, id: &str, snap: Millis, seen: Millis, board: Game) {
    let play = scoring_play(id, 1, crate::model::PlayType::Touchdown, snap);
    apply_play(s, seen, id, play);
    update(s, seen, board);
}

/// When `b` takes the feature, ticking from `from` on, and what the cut was for.
fn first_cut(
    d: &mut Director,
    s: &Slate,
    cands: &[Candidate],
    from: Millis,
) -> Option<(Millis, MomentCut)> {
    let mut ticks = (from..from + 200_000).step_by(TICK as usize);
    let at = ticks.find(|t| d.tick(*t, s, cands).featured == Some(1))?;
    let cut = d.decisions().last()?;
    assert_eq!(cut.kind, DecisionKind::BigMoment);
    Some((at, cut.big_moment.clone()?))
}

/// The feed has b's touchdown `lag` after the snap at 300 s, and every stream is `delay` behind.
fn touchdown_cut(delay: u64, lag: u64, offset: u64) -> (Millis, MomentCut) {
    let snap = 300_000;
    let mut s = moment_slate();
    let cands = moment_cands(delay);
    let mut d = Director::new(DirectorConfig::default());
    d.tick(0, &s, &cands);
    let seen = snap + lag;
    touchdown(&mut s, "b", snap, seen, second_quarter("b", 13, 7));
    first_cut(&mut d, &s, &cands, seen + offset).expect("a cut")
}

#[test]
fn a_football_cut_lands_ten_seconds_before_the_snap_at_any_stream_delay() {
    let snap = 300_000;
    for delay in [35_000, 45_000, 60_000, 90_000, 150_000] {
        // The feed has the play 8 s after the snap at best, and a 15 s poll later at worst.
        for lag in [8_000, 15_000, 23_000] {
            for offset in [0, 250, 999] {
                let (at, m) = touchdown_cut(delay, lag, offset);
                let lead = snap + delay - at;
                let case = format!("delay {delay}, lag {lag}, offset {offset}: {lead} ms");
                assert_eq!(m.play_at, snap + delay, "{case}");
                assert!(lead >= MIN_LEAD, "{case}");
                // A stream delay that is measured 3 s too long still leaves the ten seconds,
                // unless the feed was that close to being too late.
                if delay - lag >= 20_000 {
                    assert!(lead >= MIN_LEAD + 3_000, "{case}");
                }
                assert!(lead <= 15_000, "not long before it either: {case}");
            }
        }
    }
}

#[test]
fn a_play_the_feed_has_too_late_for_ten_seconds_is_cut_to_at_once() {
    let snap = 300_000;
    for (delay, lag) in [(0, 8_000), (12_000, 8_000), (20_000, 15_000)] {
        let (at, m) = touchdown_cut(delay, lag, 0);
        assert_eq!(at, snap + lag, "delay {delay}, lag {lag}");
        assert_eq!(m.lead_ms, delay as i64 - lag as i64);
    }
}

/// Every sport but football: only the board says when a team scored. Boards come every 15 s, and the
/// play can have started anywhere between two of them.
#[test]
fn a_cut_from_the_board_alone_lands_ten_seconds_before_the_play() {
    let poll: Millis = 15_000;
    let soccer = |goals| {
        let mut g = crate::model::test_support::soccer_at("b", 30);
        g.away_score = goals;
        g
    };
    let hockey = |goals| {
        let mut g = second_quarter("b", goals, 1);
        g.sport = Sport::Hockey;
        g
    };
    let baseball = |runs| {
        let mut g = crate::model::test_support::baseball_game("b");
        g.away_score = runs;
        g
    };
    let football = |points| second_quarter("b", 7 * points, 0);
    let boards: [(&str, &dyn Fn(u16) -> Game); 4] = [
        ("soccer", &soccer),
        ("hockey", &hockey),
        ("baseball", &baseball),
        ("football before its play-by-play", &football),
    ];
    for (sport, board) in boards {
        for delay in [45_000, 60_000, 90_000] {
            for start in (300_000..300_000 + poll).step_by(1_000) {
                let mut s = slate_of(vec![close_late("a"), board(0)]);
                let cands = vec![cand(0, "a"), cand(1, "b")]
                    .into_iter()
                    .map(|c| Candidate {
                        delay_ms: delay,
                        ..c
                    })
                    .collect::<Vec<_>>();
                let mut d = Director::new(DirectorConfig::default());
                assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
                // The play runs for 10 s, and the next board has it.
                let over = start + 10_000;
                let seen = over.div_ceil(poll) * poll;
                for t in (270_000..seen).step_by(poll as usize) {
                    update(&mut s, t, board(0));
                }
                update(&mut s, seen, board(1));
                let (at, m) = first_cut(&mut d, &s, &cands, seen).expect("a cut");
                let lead = start + delay - at;
                let case = format!("{sport}, delay {delay}, start {start}: {lead} ms");
                assert!(m.play_at <= start + delay, "{case}");
                assert!(lead >= MIN_LEAD, "{case}");
                assert!(lead <= 15_000 + 12_000 + poll, "{case}");
                // It stays until the play is over on the stream.
                for t in (at..=over + delay).step_by(TICK as usize) {
                    assert_eq!(d.tick(t, &s, &cands).featured, Some(1), "{case}, t={t}");
                }
            }
        }
    }
}

#[test]
fn a_lower_pre_roll_still_leaves_ten_seconds() {
    let mut s = moment_slate();
    let cands = moment_cands(60_000);
    let mut cfg = DirectorConfig::default();
    cfg.big_moment.pre_roll_ms = 2_000;
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands);
    let board = second_quarter("b", 13, 7);
    touchdown(&mut s, "b", 300_000, 310_000, board);
    let (at, _) = first_cut(&mut d, &s, &cands, 310_000).unwrap();
    assert_eq!(at, 350_000);
}

/// The hold on one big play gives up its tail for the next one, and only when that is in time.
#[test]
fn a_hold_ends_early_to_be_at_the_next_play_in_time() {
    let run = |second: Millis| {
        let mut s = moment_slate();
        let cands = moment_cands(60_000);
        let mut d = Director::new(DirectorConfig::default());
        d.tick(0, &s, &cands);
        // b's touchdown is on the stream at 360 s: held to 375 s.
        let board = second_quarter("b", 13, 7);
        touchdown(&mut s, "b", 300_000, 310_000, board);
        let board = second_quarter("c", 9, 7);
        touchdown(&mut s, "c", second, second + 10_000, board);
        let mut ticks = (340_000..400_000).step_by(TICK as usize);
        ticks.find(|t| d.tick(*t, &s, &cands).featured == Some(2))
    };
    // c's play starts on the stream at 380 s: 15 s before it, b has been seen for 5 s. It gets 6 s.
    assert_eq!(run(320_000), Some(366_000), "14 s before the play");
    assert_eq!(run(325_000), Some(370_000), "15 s before the play");
    // At 375 s the ten seconds are gone by then, so b keeps its whole hold.
    assert_eq!(run(315_000), Some(375_000));
}

/// A cut made early must not meet a lower switch barrier after the play than one made late.
#[test]
fn the_switch_barrier_eases_from_the_play_and_not_from_an_early_cut() {
    let mut s = moment_slate();
    let cands = moment_cands(90_000);
    let mut cfg = DirectorConfig::default();
    // The earliest cut there is, and a long hold.
    cfg.big_moment.pre_roll_ms = 60_000;
    let whole = cfg.switch_barrier();
    let mut d = Director::new(cfg);
    d.tick(0, &s, &cands);
    let board = second_quarter("b", 13, 7);
    touchdown(&mut s, "b", 300_000, 310_000, board);
    let (at, _) = first_cut(&mut d, &s, &cands, 310_000).unwrap();
    assert_eq!(at, 330_000, "60 s before the play");
    let hold_ends = 390_000 + d.cfg.big_moment.hold_ms;
    let out = d.tick(hold_ends - TICK, &s, &cands);
    let dwell = out.dwell.unwrap();
    assert_eq!(dwell.hold_until, Some(hold_ends));
    assert!(approx(dwell.barrier, whole), "{}", dwell.barrier);
    // It was for that tile only: one the user picks in the meantime eases from the click.
    let mut d = Director::new(d.cfg.clone());
    d.tick(0, &s, &cands);
    first_cut(&mut d, &s, &cands, 310_000).unwrap();
    d.feature(0, 340_000, "a");
    let out = d.tick(385_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out.dwell.unwrap().barrier < whole);
}
