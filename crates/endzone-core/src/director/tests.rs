use super::*;
use crate::model::test_support::{game, team};
use crate::model::{Game, Side, WinProb};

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

fn cand(tile: u8, id: &str) -> Candidate {
    Candidate {
        tile,
        game_id: id.into(),
        break_state: BreakState::Live,
        break_since: 0,
        delay_ms: 0,
        cause: None,
        bug_on_screen: false,
        clock_ready: true,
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

#[test]
fn initial_pick_is_highest_leverage_and_logged() {
    let s = slate_of(vec![blowout("a"), close_late("b"), red_zone("c")]);
    let cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(2));
    assert_eq!(out.caption.as_ref().unwrap().reason, Reason::RedZone);
    assert_eq!(d.decisions()[0].kind, DecisionKind::Initial);
    // Leverage list: sorted descending, featured first.
    assert_eq!(out.leverage[0].tile, 2);
    assert!(out
        .leverage
        .windows(2)
        .all(|w| w[0].leverage >= w[1].leverage));
}

#[test]
fn min_dwell_blocks_then_allows_switch() {
    let mut s = slate_of(vec![blowout("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(1));
    // Game a turns into a red-zone thriller at t=5s; b goes quiet.
    let mut a = red_zone("a");
    a.home = team("Ha", "Tamarack");
    a.away = team("Aa", "Prairie Lantern");
    update(&mut s, 5_000, a);
    update(&mut s, 5_000, blowout("b"));
    let out = d.tick(5_000, &s, &cands);
    assert_eq!(out.featured, Some(1), "dwell not met");
    let p = out.pending.unwrap();
    assert_eq!((p.tile, p.ready_at), (0, 20_000));
    assert!(out.dwell.unwrap().remaining_ms == 15_000);
    assert_eq!(d.tick(19_999, &s, &cands).featured, Some(1));
    let out = d.tick(20_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out.switched);
    assert!(out.toasts.iter().any(|t| t.kind == ToastKind::Switch));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::Switch);
}

#[test]
fn hysteresis_depends_on_sensitivity() {
    // Identical games; b's away team is a favourite (+10 leverage).
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let run = |sensitivity: u8| {
        let mut d = Director::new(DirectorConfig {
            sensitivity,
            favorites: vec!["college_football:ab".into()],
            switch_cost: 0.0, // margin only (the cost has its own tests)
            ..Default::default()
        });
        d.tick(0, &s, &[cand(0, "a")]); // initial onto a
        d.tick(60_000, &s, &cands).featured
    };
    assert_eq!(run(4), Some(0), "+10 < margin 12 at default sensitivity");
    assert_eq!(run(7), Some(1), "+10 > margin 4 at sensitivity 7");
    assert_eq!(run(1), Some(0));
    assert_eq!(DirectorConfig::default().switch_margin(), 12.0);
}

#[test]
fn red_zone_lock_holds_until_drive_ends() {
    let mut s = slate_of(vec![red_zone("a"), blowout("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        ..Default::default()
    });
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out.lock_on);
    assert!(out.caption.unwrap().context.contains("Red-zone lock on"));

    // b becomes a red-zone game with bigger leverage (ranked teams, closer WP).
    let mut b = red_zone("b");
    b.home = team("Hb", "Tamarack");
    b.away = team("Ab", "Prairie Lantern");
    b.away.rank = Some(1);
    b.win_prob = Some(WinProb::new(0.5));
    update(&mut s, 1_000, b);
    let out = d.tick(1_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "locked mid-drive");
    assert!(out.lock_on);

    // Drive ends: turnover, the other side has the ball deep in its own end.
    let mut a = red_zone("a");
    a.situation.possession = Some(Side::Home);
    a.situation.goal_to_go = false;
    a.situation.down = Some(1);
    a.situation.distance = Some(10);
    a.situation.yards_to_goal = Some(97);
    a.win_prob = Some(WinProb::new(0.8));
    update(&mut s, 2_000, a);
    let out = d.tick(2_000, &s, &cands);
    assert!(!out.lock_on || out.featured == Some(1));
    assert_eq!(d.tick(3_000, &s, &cands).featured, Some(1));
}

#[test]
fn never_features_a_tile_in_likely_break_or_break() {
    let s = slate_of(vec![red_zone("a"), close_late("b"), blowout("c")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    cands[0].break_state = BreakState::LikelyBreak;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(1));
    let ex = out.leverage.iter().find(|t| t.tile == 0).unwrap();
    assert!(ex.excluded);
    assert_eq!(
        out.leverage.last().unwrap().tile,
        0,
        "excluded tiles sort last"
    );
    cands[0].break_state = BreakState::Break;
    for t in (0..600_000).step_by(5_000) {
        let out = d.tick(t, &s, &cands);
        assert_ne!(out.featured, Some(0));
    }
}

#[test]
fn featured_break_forces_leave_ignoring_dwell_and_lock() {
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

#[test]
fn cut_is_held_by_target_stream_delay() {
    let mut s = slate_of(vec![close_late("a"), blowout("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[1].delay_ms = 8_000;
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        red_zone_lock: false,
        ..Default::default()
    });
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut b = red_zone("b");
    b.away.rank = Some(2);
    b.win_prob = Some(WinProb::new(0.5));
    update(&mut s, 30_000, b);
    let out = d.tick(30_000, &s, &cands);
    assert_eq!(
        out.featured,
        Some(0),
        "the stream is still on the earlier clock"
    );
    assert!(out.pending.is_none());
    assert_eq!(d.tick(37_999, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(38_000, &s, &cands).featured, Some(1));
}

#[test]
fn a_few_minutes_of_delay_follows_the_game_clock_not_the_live_feed() {
    let mut s = slate_of(vec![close_late("a"), blowout("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[1].delay_ms = 180_000;
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        red_zone_lock: false,
        ..Default::default()
    });
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut red = red_zone("b");
    red.away.rank = Some(2);
    red.win_prob = Some(WinProb::new(0.5));
    update(&mut s, 30_000, red);
    // The data has moved on, but this stream is still three minutes behind that moment.
    update(&mut s, 60_000, blowout("b"));
    assert_eq!(d.tick(30_000, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(209_999, &s, &cands).featured, Some(0));
    let out = d.tick(210_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(
        d.decisions().last().unwrap().reason,
        Reason::RedZone,
        "the stream's clock is the red-zone picture, not the later blowout"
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
    assert_eq!(out.featured, Some(0));
    assert_eq!(out.pinned, Some(0));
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
    // Same suggestion isn't repeated within the cooldown.
    assert!(d.tick(65_000, &s, &cands).toasts.is_empty());
    // Toggle unpins and the director resumes after dwell.
    d.toggle_pin(0, 70_000, &s, &cands).unwrap();
    assert_eq!(d.pinned(), None);
    assert_eq!(d.tick(70_000, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(90_000, &s, &cands).featured, Some(1));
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
    assert_eq!(d.pinned(), Some(2));
    assert_eq!(d.featured(), Some(2));
    let out = d.tick(1_000, &slate_of(vec![]), &[]);
    assert_eq!(out.featured, Some(2));
    assert!(out
        .toasts
        .iter()
        .any(|t| t.text.contains("no matched game")));
    assert!(!d.feature_manual(2, 2_000));
    assert_eq!(d.pinned(), None);
    assert_eq!(d.featured(), Some(2));
}

#[test]
fn pin_mode_turn_director_off() {
    let s = slate_of(vec![blowout("a"), close_late("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig {
        pin_mode: PinMode::TurnDirectorOff,
        ..Default::default()
    });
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
    // Featured goes to break with director off: still no move, just a suggestion.
    let mut c2 = cands.clone();
    c2[0].break_state = BreakState::Break;
    update(&mut s, 31_000, blowout("a"));
    assert_eq!(d.tick(100_000, &s, &c2).featured, Some(0));
}

#[test]
fn hold_slate_policy_keeps_featured_in_break() {
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig {
        on_featured_break: FeaturedBreakPolicy::HoldSlate,
        ..Default::default()
    });
    d.tick(0, &s, &cands);
    cands[0].break_state = BreakState::Break;
    assert_eq!(d.tick(50_000, &s, &cands).featured, Some(0));
}

#[test]
fn score_then_pat_then_leave_before_kickoff_break() {
    let mut s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    // Touchdown CWT at t=30s.
    let mut a = red_zone("a");
    a.away_score = 23;
    a.situation.down = None;
    a.situation.is_try = true;
    a.situation.yards_to_goal = Some(3);
    a.win_prob = Some(WinProb::new(0.12));
    update(&mut s, 30_000, a.clone());
    let out = d.tick(30_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    let cap = out.caption.unwrap();
    assert_eq!(cap.reason, Reason::JustScored);
    assert!(
        cap.headline.starts_with("Score CWT · now leads 23–20"),
        "{}",
        cap.headline
    );
    // Try is good; break detector flags "score + PAT · kickoff next".
    a.away_score = 24;
    update(&mut s, 60_000, a);
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].break_since = 60_000;
    let out = d.tick(60_000, &s, &cands);
    assert_eq!(out.featured, Some(1), "moved off before the kickoff break");
}

#[test]
fn decisions_are_deterministic() {
    let run = || {
        let mut s = slate_of(vec![blowout("a"), close_late("b"), red_zone("c")]);
        let mut cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
        let mut d = Director::new(DirectorConfig::default());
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
            d.tick(t, &s, &cands);
        }
        d.decisions().to_vec()
    };
    assert_eq!(run(), run());
}

fn play(id: &str, seq: u32, play_type: crate::model::PlayType, at: Millis) -> crate::model::Play {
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

/// 1st & 10 at the 18: in the red zone, but no score imminent.
fn red_zone_far(id: &str) -> Game {
    let mut g = red_zone(id);
    g.situation.goal_to_go = false;
    g.situation.distance = Some(10);
    g.situation.yards_to_goal = Some(18);
    g
}

/// 4th & 6 at the 28: the field goal is next.
fn fourth_down_fg(id: &str) -> Game {
    let mut g = red_zone(id);
    g.home = team(&format!("H{id}"), "Tamarack");
    g.away = team(&format!("A{id}"), "Prairie Lantern");
    g.situation.goal_to_go = false;
    g.situation.down = Some(4);
    g.situation.distance = Some(6);
    g.situation.yards_to_goal = Some(28);
    g
}

#[test]
fn imminent_score_breaks_a_lock_on_a_drive_that_isnt() {
    let run = |imminent_cut: bool| {
        let mut s = slate_of(vec![red_zone_far("a"), blowout("b")]);
        let cands = vec![cand(0, "a"), cand(1, "b")];
        let mut d = Director::new(DirectorConfig {
            min_dwell_ms: 0,
            imminent_cut,
            ..Default::default()
        });
        let out = d.tick(0, &s, &cands);
        assert_eq!(out.featured, Some(0));
        assert!(out.lock_on);
        update(&mut s, 1_000, fourth_down_fg("b"));
        d.tick(1_000, &s, &cands).featured
    };
    assert_eq!(
        run(true),
        Some(1),
        "field goal next beats 1st & 10 at the 18"
    );
    assert_eq!(run(false), Some(0), "without the rule the lock holds");
}

#[test]
fn imminent_score_does_not_break_a_lock_on_an_imminent_drive() {
    // Goal to go on the featured game: it is just as close to scoring, so the lock holds.
    let mut s = slate_of(vec![red_zone("a"), blowout("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        ..Default::default()
    });
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut b = fourth_down_fg("b");
    b.away.rank = Some(1);
    update(&mut s, 1_000, b);
    let out = d.tick(1_000, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out.lock_on);
}

#[test]
fn score_in_flight_holds_the_featured_game_until_it_is_on_screen() {
    let mut s = slate_of(vec![red_zone("a"), blowout("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 8_000;
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        red_zone_lock: false,
        ..Default::default()
    });
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    // The touchdown reaches the data at 10 s; the featured stream shows it at 18 s.
    apply_play(
        &mut s,
        10_000,
        "a",
        play("a", 1, crate::model::PlayType::Touchdown, 10_000),
    );
    let mut b = fourth_down_fg("b");
    b.away.rank = Some(1);
    update(&mut s, 10_000, b);
    let out = d.tick(12_000, &s, &cands);
    assert_eq!(
        out.featured,
        Some(0),
        "the viewer hasn't seen the touchdown yet"
    );
    assert!(
        out.pending.is_none(),
        "the stream clock is still in the red zone"
    );
    let at_score = d.tick(18_000, &s, &cands);
    assert_eq!(at_score.featured, Some(0));
    assert!(
        at_score.pending.is_some_and(|p| p.tile == 1),
        "the score is on screen, and the kick has not finished"
    );
    let grace = SCORE_ON_STREAM_GRACE_MS;
    assert_eq!(d.tick(18_000 + grace - 1, &s, &cands).featured, Some(0));
    assert_eq!(d.tick(18_000 + grace, &s, &cands).featured, Some(1));
}

#[test]
fn likely_break_leave_waits_for_a_field_goal_to_reach_the_stream() {
    let mut s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 6_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    // The kick is the stoppage: LIKELY from the moment it reaches the data.
    apply_play(
        &mut s,
        10_000,
        "a",
        play("a", 1, crate::model::PlayType::FieldGoalGood, 10_000),
    );
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].break_since = 10_000;
    let out = d.tick(16_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "kick only just reached the stream");
    let ready = 16_000 + SCORE_ON_STREAM_GRACE_MS;
    assert_eq!(out.pending.unwrap().ready_at, ready);
    assert_eq!(d.tick(ready, &s, &cands).featured, Some(1));
}

fn likely(c: &mut Candidate, cause: crate::breaks::Stoppage, bug: bool, since: Millis) {
    c.break_state = BreakState::LikelyBreak;
    c.cause = Some(cause);
    c.bug_on_screen = bug;
    c.break_since = since;
}

#[test]
fn featured_tile_holds_a_weak_likely_while_the_scorebug_is_on_screen() {
    use crate::breaks::Stoppage;
    let s = slate_of(vec![close_late("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].delay_ms = 6_000;
    let mut d = Director::new(DirectorConfig::default());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    // A punt: weak stoppage, bug still on screen. Stay past the delay hold.
    likely(&mut cands[0], Stoppage::ChangeOfPossession, true, 10_000);
    for t in [16_000, 30_000, 50_000] {
        let out = d.tick(t, &s, &cands);
        assert_eq!(out.featured, Some(0), "t={t}");
        assert!(!out.leverage.iter().find(|x| x.tile == 0).unwrap().excluded);
    }
    // The bug goes (the detector mutes it): leave at once.
    cands[0].break_state = BreakState::Break;
    cands[0].bug_on_screen = false;
    let out = d.tick(51_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(d.decisions().last().unwrap().kind, DecisionKind::LeaveBreak);
}

#[test]
fn strong_likely_or_no_scorebug_still_leaves_after_the_delay() {
    use crate::breaks::Stoppage;
    for (cause, bug, prior_cap) in [
        (Stoppage::TwoMinuteMark, true, 0.85),
        (Stoppage::ChangeOfPossession, false, 0.85),
        (Stoppage::ChangeOfPossession, true, 0.0),
    ] {
        let s = slate_of(vec![close_late("a"), close_late("b")]);
        let mut cands = vec![cand(0, "a"), cand(1, "b")];
        cands[0].delay_ms = 6_000;
        let mut d = Director::new(DirectorConfig {
            likely_hold_max_prior: prior_cap,
            ..Default::default()
        });
        assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
        likely(&mut cands[0], cause, bug, 10_000);
        assert_eq!(d.tick(15_999, &s, &cands).featured, Some(0), "{cause:?}");
        assert_eq!(d.tick(16_000, &s, &cands).featured, Some(1), "{cause:?}");
    }
}

#[test]
fn never_cuts_to_a_likely_tile_even_with_the_scorebug_on_screen() {
    use crate::breaks::Stoppage;
    let s = slate_of(vec![red_zone("a"), close_late("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    likely(&mut cands[0], Stoppage::ChangeOfPossession, true, 0);
    let mut d = Director::new(DirectorConfig::default());
    for t in (0..120_000).step_by(5_000) {
        assert_eq!(d.tick(t, &s, &cands).featured, Some(1));
    }
}

#[test]
fn switch_cost_fades_and_red_zone_challengers_skip_it() {
    let cfg = DirectorConfig::default();
    assert_eq!(cfg.switch_cost_at(0, Reason::CloseLate), 20.0);
    assert_eq!(cfg.switch_cost_at(90_000, Reason::WpSwing), 10.0);
    assert_eq!(cfg.switch_cost_at(180_000, Reason::Upset), 0.0);
    assert_eq!(cfg.switch_cost_at(400_000, Reason::Upset), 0.0);
    assert_eq!(cfg.switch_cost_at(0, Reason::RedZone), 0.0);
    let off = DirectorConfig {
        switch_cost_fade_ms: 0,
        ..Default::default()
    };
    assert_eq!(off.switch_cost_at(0, Reason::CloseLate), 0.0);
}

#[test]
fn switch_cost_delays_a_marginal_cut() {
    // b beats a by the sensitivity margin but not by margin + cost: the cut waits for the cost
    // to fade.
    let mut s = slate_of(vec![close_late("a"), blowout("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(DirectorConfig {
        min_dwell_ms: 0,
        favorites: vec!["college_football:ab".into()],
        ..Default::default()
    });
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let mut b = close_late("b");
    b.away.rank = Some(1); // +6 ranked, +10 favourite = 16 over a, margin 12
    update(&mut s, 1_000, b);
    let out = d.tick(1_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "cost 20 not yet faded");
    let free = DirectorConfig {
        switch_cost: 0.0,
        min_dwell_ms: 0,
        favorites: vec!["college_football:ab".into()],
        ..Default::default()
    };
    let mut d2 = Director::new(free);
    d2.tick(0, &slate_of(vec![close_late("a"), blowout("b")]), &cands);
    assert_eq!(d2.tick(1_000, &s, &cands).featured, Some(1));
    // Once the cost has faded below 4 points the cut goes through.
    assert_eq!(d.tick(150_000, &s, &cands).featured, Some(1));
}

#[test]
fn a_blowout_does_not_wear_a_close_and_late_card() {
    let s = slate_of(vec![blowout("c")]);
    let cands = vec![cand(0, "c")];
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(0));
    assert!(out.caption.is_none());
}

#[test]
fn a_commercial_does_not_show_why_were_here() {
    let s = slate_of(vec![close_late("a")]);
    let mut cands = vec![cand(0, "a")];
    cands[0].break_state = BreakState::Break;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert!(out.caption.is_none());
}

#[test]
fn an_unsynced_stream_cannot_win_the_feature_on_a_moment() {
    let s = slate_of(vec![close_late("a"), blowout("b")]);
    let mut cands = vec![cand(0, "a"), cand(1, "b")];
    cands[0].clock_ready = false;
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    let close = out.leverage.iter().find(|t| t.tile == 0).unwrap();
    assert!(close.leverage < 15.0, "{}", close.leverage);
    assert!(out.caption.is_none());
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

fn risp(g: &mut Game) {
    let b = g.baseball.as_mut().unwrap();
    b.on_second = true;
    b.on_third = true;
}

#[test]
fn a_scoring_position_game_takes_the_feature_and_holds_the_lock_until_the_half_ends() {
    let quiet = ball("q", 3, |g| g.home_score = 5);
    let hot = ball("h", 8, |g| {
        g.home_score = 2;
        g.away_score = 2;
        risp(g);
    });
    let mut s = slate_of(vec![quiet.clone(), hot.clone()]);
    let cands = vec![cand(0, "q"), cand(1, "h")];
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(
        out.caption.as_ref().unwrap().reason,
        Reason::ScoringPosition
    );
    assert!(out.lock_on, "a scoring chance holds like a red-zone drive");
    // Another game gets interesting: the lock holds the featured at-bat.
    let challenger = ball("q", 9, |g| {
        g.home_score = 3;
        g.away_score = 3;
        g.baseball.as_mut().unwrap().half = crate::model::InningHalf::Bottom;
        g.baseball.as_mut().unwrap().on_first = true;
    });
    update(&mut s, 30_000, challenger);
    let out = d.tick(30_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
    // The third out: batting side changes, the lock lets go.
    let mut over = hot.clone();
    {
        let b = over.baseball.as_mut().unwrap();
        b.half = crate::model::InningHalf::Middle;
        b.on_second = false;
        b.on_third = false;
        b.outs = 3;
    }
    over.situation.possession = None;
    update(&mut s, 60_000, over);
    let out = d.tick(60_000, &s, &cands);
    assert!(!out.lock_on);
}

#[test]
fn scoring_position_challengers_skip_the_switch_cost() {
    let cfg = DirectorConfig::default();
    assert_eq!(cfg.switch_cost_at(0, Reason::ScoringPosition), 0.0);
    assert_eq!(cfg.switch_cost_at(0, Reason::RedZone), 0.0);
    assert!(cfg.switch_cost_at(0, Reason::NoHitter) > 0.0);
}

#[test]
fn a_review_keeps_the_featured_game_even_on_a_data_only_tile() {
    let hot = ball("h", 8, |g| {
        g.home_score = 2;
        g.away_score = 2;
        risp(g);
    });
    let other = ball("o", 4, |g| g.home_score = 1);
    let s = slate_of(vec![hot, other]);
    let mut d = Director::new(DirectorConfig::default());
    let mut cands = vec![cand(0, "h"), cand(1, "o")];
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    cands[0].break_state = BreakState::LikelyBreak;
    cands[0].cause = Some(Stoppage::Review);
    cands[0].break_since = 25_000;
    let out = d.tick(30_000, &s, &cands);
    assert_eq!(out.featured, Some(0), "the review is on the air");
    // A half-inning break on the same tile is left.
    cands[0].cause = Some(Stoppage::HalfInning);
    cands[0].break_state = BreakState::Break;
    let out = d.tick(40_000, &s, &cands);
    assert_eq!(out.featured, Some(1));
}

#[test]
fn baseball_reasons_have_labels_and_football_still_names_the_red_zone() {
    assert_eq!(Reason::ScoringPosition.label(), "Scoring position");
    assert_eq!(Reason::NoHitter.label(), "No-hit watch");
    assert_eq!(Reason::ALL.len(), 8);
    let s = slate_of(vec![red_zone("c"), blowout("a")]);
    let mut d = Director::new(DirectorConfig::default());
    let out = d.tick(0, &s, &[cand(0, "a"), cand(1, "c")]);
    assert_eq!(out.caption.unwrap().reason, Reason::RedZone);
}
