use super::*;
use crate::fight::test_support::{set, six_bouts};
use crate::fight::BoutPhase;
use crate::model::test_support::{card_game, game};
use crate::model::{Play, Side};

const T: u8 = 0;

fn play(seq: u32, t: PlayType, at: Millis) -> SlateEvent {
    SlateEvent::Play {
        at,
        play: Play {
            id: format!("p{seq}"),
            game_id: "g".into(),
            seq,
            period: 1,
            clock_secs: 600,
            play_type: t,
            offense: Some(Side::Away),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(60),
            home_score: 0,
            away_score: 0,
            text: String::new(),
            wallclock: Some(at),
            change_of_possession: false,
        },
    }
}

fn setup() -> (BreakDetector, Game) {
    let mut d = BreakDetector::new(BreakConfig::default());
    d.bind(T, "g", 0);
    (d, game("g"))
}

fn tick(d: &mut BreakDetector, g: &Game, now: Millis) -> TileBreakView {
    d.tick(T, now, Some(g), 0, DetectionMode::DataAndScorebug)
}

#[test]
fn kickoff_stays_likely_until_the_picture_leaves() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 1_000), 0);
    d.on_event(T, &play(2, PlayType::Kickoff, 10_000), 0);
    let v = tick(&mut d, &g, 55_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert!(!v.muted, "time alone never mutes");
    assert!(v.chip.contains("kickoff"), "{}", v.chip);
    d.mark_picture_off(T, 56_000, Some(g.status));
    let v = tick(&mut d, &g, 58_000);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    d.on_event(T, &play(3, PlayType::Pass, 150_000), 0);
    let v = tick(&mut d, &g, 150_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next snap in feed"));
}

#[test]
fn return_is_shifted_by_stream_delay() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 6_000);
    d.mark_picture_off(T, 10_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.on_event(T, &play(2, PlayType::Rush, 140_000), 6_000);
    assert_eq!(
        d.tick(T, 145_000, Some(&g), 6_000, DetectionMode::DataAndScorebug)
            .state,
        BreakState::Break
    );
    let v = d.tick(T, 146_000, Some(&g), 6_000, DetectionMode::DataAndScorebug);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.since, 146_000);
}

#[test]
fn snap_while_likely_clears_false_positive_and_logs_it() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Timeout, 0), 0);
    assert_eq!(tick(&mut d, &g, 10_000).state, BreakState::LikelyBreak);
    d.on_event(T, &play(2, PlayType::Rush, 30_000), 0);
    assert_eq!(tick(&mut d, &g, 30_000).state, BreakState::Live);
    assert_eq!(d.labels().len(), 1);
    assert_eq!(d.labels()[0].kind, LabelKind::AutoClearedBySnap);
    assert_eq!(d.labels()[0].cause, Some(Stoppage::TeamTimeout));
}

#[test]
fn long_gap_without_stoppage_stays_live() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 0), 0);
    for t in (60_000..600_000).step_by(30_000) {
        assert_eq!(tick(&mut d, &g, t).state, BreakState::Live, "t={t}");
    }
}

#[test]
fn scorebug_missing_confirms_break_and_back_returns_early() {
    let (mut d, g) = setup();
    // End of quarter: a strong stoppage, so 3 missing samples confirm the break.
    d.on_event(T, &play(1, PlayType::EndPeriod, 0), 0);
    tick(&mut d, &g, 5_000);
    for (i, at) in [10_000, 11_000].iter().enumerate() {
        d.on_bug_sample(T, *at, false);
        assert_eq!(d.state(T), BreakState::LikelyBreak, "sample {i}");
    }
    d.on_bug_sample(T, 12_000, false);
    let v = tick(&mut d, &g, 12_000);
    // Football quarter ends are commercials: the scorebug coming back ends them.
    assert_eq!(v.state, BreakState::Break);
    assert!(v.evidence.contains("scorebug gone 3/3"), "{}", v.evidence);
    d.on_bug_sample(T, 100_000, true);
    d.on_bug_sample(T, 101_000, true);
    assert_eq!(tick(&mut d, &g, 101_000).state, BreakState::Live);
}

#[test]
fn a_commercial_returns_when_the_scorebug_is_back() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    d.on_bug_sample(T, 1_000, false);
    d.on_bug_sample(T, 2_000, false);
    d.on_bug_sample(T, 3_000, false);
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    for at in [4_000, 5_000, 6_000, 7_000] {
        d.on_bug_sample(T, at, false);
    }
    // Weak stoppage needs a longer missing run. Force the confirmed break.
    d.mark_picture_off(T, 8_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.on_bug_sample(T, 20_000, true);
    assert_eq!(d.state(T), BreakState::Break);
    d.on_bug_sample(T, 21_000, true);
    let v = tick(&mut d, &g, 21_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · scorebug back 2/2"));
}

#[test]
fn a_commercial_return_waits_for_a_second_check_before_it_can_be_featured() {
    let (mut d, g) = setup();
    d.mark_picture_off(T, 1_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    assert!(d.return_confirmed(T));
    d.on_bug_sample(T, 2_000, true);
    assert_eq!(d.state(T), BreakState::Break, "one sample is not back");
    d.on_bug_sample(T, 3_000, true);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(
        !d.return_confirmed(T),
        "the check that ended the commercial is not enough"
    );
    d.on_bug_sample(T, 4_000, false);
    assert!(
        !d.return_confirmed(T),
        "a miss does not confirm the game is on"
    );
    d.on_bug_sample(T, 5_000, true);
    assert!(d.return_confirmed(T));
    // The viewer marking it back does not wait for another check.
    d.mark_picture_off(T, 6_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.manual_back(T, 7_000);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(d.return_confirmed(T));
}

/// Back from a commercial with the second picture check still owed.
fn returned_owing_a_check() -> (BreakDetector, Game) {
    let (mut d, g) = setup();
    d.mark_picture_off(T, 1_000, Some(g.status));
    d.on_bug_sample(T, 2_000, true);
    d.on_bug_sample(T, 3_000, true);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(!d.return_confirmed(T));
    (d, g)
}

#[test]
fn a_return_check_is_not_owed_forever_when_the_frames_stop() {
    // Nov 28 audit, E3: a stalled player (or a tile no longer sampled) never sends the check.
    let (mut d, g) = returned_owing_a_check();
    let wait = RETURN_CHECK_WAIT_INTERVALS * d.cfg.check_interval_ms;
    tick(&mut d, &g, 3_000 + wait - 1);
    assert!(!d.return_confirmed(T), "still inside the wait");
    tick(&mut d, &g, 3_000 + wait);
    assert!(d.return_confirmed(T), "no sample for three intervals");
}

#[test]
fn a_half_rate_tile_waits_three_of_its_own_intervals_for_its_return_check() {
    // ez-006: the engine samples the lower-scoring half at twice the interval. One skipped
    // sample there must not waive the check.
    let (mut d, g) = returned_owing_a_check();
    let every = d.cfg.check_interval_ms;
    d.set_sample_interval(T, 2 * every);
    tick(&mut d, &g, 3_000 + RETURN_CHECK_WAIT_INTERVALS * every);
    assert!(
        !d.return_confirmed(T),
        "three full-rate intervals is 1.5 of its own"
    );
    tick(
        &mut d,
        &g,
        3_000 + RETURN_CHECK_WAIT_INTERVALS * 2 * every - 1,
    );
    assert!(!d.return_confirmed(T));
    tick(&mut d, &g, 3_000 + RETURN_CHECK_WAIT_INTERVALS * 2 * every);
    assert!(
        d.return_confirmed(T),
        "no sample for three of its intervals"
    );

    // Back at the full rate, the wait is three check intervals again.
    let (mut d, g) = returned_owing_a_check();
    d.set_sample_interval(T, 2 * every);
    d.set_sample_interval(T, every);
    tick(&mut d, &g, 3_000 + RETURN_CHECK_WAIT_INTERVALS * every);
    assert!(d.return_confirmed(T));
}

#[test]
fn a_return_check_still_waits_while_samples_keep_missing() {
    let (mut d, g) = returned_owing_a_check();
    for at in (4_000..=9_000).step_by(1_000) {
        d.on_bug_sample(T, at, false);
        tick(&mut d, &g, at);
    }
    assert_eq!(
        d.state(T),
        BreakState::Live,
        "fewer misses than a commercial needs"
    );
    assert!(
        !d.return_confirmed(T),
        "the samples are still coming and none showed the game"
    );
}

#[test]
fn a_return_check_is_dropped_when_the_tile_stops_reading_the_picture() {
    // A mirror swap to a provider window or embed keeps the game but goes data-only.
    let (mut d, g) = returned_owing_a_check();
    d.tick(T, 3_500, Some(&g), 0, DetectionMode::DataOnly);
    assert!(d.return_confirmed(T));
}

#[test]
fn visible_scorebug_keeps_a_decoded_tile_live() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    d.on_bug_sample(T, 1_000, true);
    d.on_bug_sample(T, 2_000, true);
    assert_eq!(
        tick(&mut d, &g, 60_000).state,
        BreakState::Live,
        "the game on screen clears a likely break"
    );
    // The same stoppage with no picture becomes a break on the clock.
    let (mut data_only, g2) = setup();
    data_only.on_event(T, &play(1, PlayType::Punt, 0), 0);
    let v = data_only.tick(T, 60_000, Some(&g2), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
}

#[test]
fn weak_stoppage_needs_a_longer_bug_run_before_muting() {
    // A replay after a punt hides the bug for 3-6 s; that alone must not mute the tile.
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    d.on_bug_sample(T, 1_000, true);
    assert!(d.bug_on_screen(T));
    for i in 0..6 {
        d.on_bug_sample(T, 2_000 + i * 1_000, false);
        assert_eq!(d.state(T), BreakState::LikelyBreak, "sample {i}");
        assert!(
            d.bug_on_screen(T),
            "a short dropout still counts as on screen"
        );
    }
    d.on_bug_sample(T, 8_000, false);
    let v = tick(&mut d, &g, 8_000);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.evidence.contains("scorebug gone 7/7"), "{}", v.evidence);
    assert!(!d.bug_on_screen(T));
    assert_eq!(d.cause(T), Some(Stoppage::ChangeOfPossession));
    // Strong stoppages keep the quick 3-sample rule.
    assert!(Stoppage::ScorePat.prior() >= WEAK_PRIOR);
    assert!(Stoppage::Kickoff.prior() < WEAK_PRIOR);
}

#[test]
fn one_sample_dropout_does_not_fire_the_no_snap_rule() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    for i in 0..49 {
        d.on_bug_sample(T, 1_000 + i * 1_000, true);
    }
    assert_eq!(d.state(T), BreakState::Live, "the scorebug is on screen");
    d.on_bug_sample(T, 50_000, false);
    assert_eq!(tick(&mut d, &g, 50_000).state, BreakState::Live);
    // A data-only tile has no scorebug. One quiet moment is not a break; 45s is.
    let mut other = BreakDetector::new(BreakConfig::default());
    other.bind(1, "g", 0);
    other.on_event(1, &play(1, PlayType::Punt, 0), 0);
    assert_eq!(
        other
            .tick(1, 10_000, Some(&g), 0, DetectionMode::DataOnly)
            .state,
        BreakState::LikelyBreak
    );
    let v = other.tick(1, 50_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
}

#[test]
fn bug_dropout_from_live_needs_a_longer_streak() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 0), 0);
    for i in 0..7 {
        d.on_bug_sample(T, 1_000 + i * 1_000, false);
    }
    assert_eq!(
        tick(&mut d, &g, 8_000).state,
        BreakState::Live,
        "replay hid the bug"
    );
    d.on_bug_sample(T, 8_000, false);
    assert_eq!(d.state(T), BreakState::Break);
}

#[test]
fn black_frame_or_silence_while_likely_breaks_immediately() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Kickoff, 0), 0);
    tick(&mut d, &g, 3_000);
    d.on_hint(T, 4_000, Hint::BlackFrame);
    let v = tick(&mut d, &g, 4_000);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.evidence.contains("black frame"), "{}", v.evidence);
    // Hints while LIVE do nothing.
    let (mut d2, g2) = setup();
    d2.on_event(T, &play(1, PlayType::Rush, 0), 0);
    d2.on_hint(T, 1_000, Hint::Silence);
    assert_eq!(tick(&mut d2, &g2, 1_000).state, BreakState::Live);
}

#[test]
fn touchdown_waits_for_the_try_then_score_pat() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Touchdown, 0), 0);
    assert_eq!(
        tick(&mut d, &g, 20_000).state,
        BreakState::Live,
        "the try is coming"
    );
    d.on_event(T, &play(2, PlayType::ExtraPoint, 40_000), 0);
    assert_eq!(
        tick(&mut d, &g, 50_000).state,
        BreakState::Live,
        "the kick is still on screen"
    );
    let v = tick(&mut d, &g, 75_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert!(
        v.chip
            .starts_with("Likely break · score + PAT · kickoff next"),
        "{}",
        v.chip
    );
}

#[test]
fn scoreboard_only_scores_and_periods() {
    let (mut d, g) = setup();
    d.on_event(
        T,
        &SlateEvent::Score {
            at: 0,
            game_id: "g".into(),
            side: Side::Home,
            points: 3,
        },
        0,
    );
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    let (mut d, g2) = setup();
    d.on_event(
        T,
        &SlateEvent::Score {
            at: 0,
            game_id: "g".into(),
            side: Side::Home,
            points: 6,
        },
        0,
    );
    assert_eq!(d.state(T), BreakState::Live);
    assert_eq!(
        tick(&mut d, &g2, 30_000).state,
        BreakState::Live,
        "a touchdown is not a commercial yet"
    );
    assert_eq!(
        tick(&mut d, &g2, 80_000).state,
        BreakState::LikelyBreak,
        "try wait elapsed"
    );
    // A feed that posts the touchdown and the try as one 7-point jump still
    // waits for the kick to air.
    let (mut d, g3) = setup();
    d.on_event(
        T,
        &SlateEvent::Score {
            at: 0,
            game_id: "g".into(),
            side: Side::Home,
            points: 7,
        },
        0,
    );
    assert_eq!(tick(&mut d, &g3, 30_000).state, BreakState::Live);
    assert_eq!(tick(&mut d, &g3, 80_000).state, BreakState::LikelyBreak);
    let (mut d, _) = setup();
    d.on_event(
        T,
        &SlateEvent::PeriodEnd {
            at: 0,
            game_id: "g".into(),
            period: 1,
        },
        0,
    );
    assert_eq!(tick(&mut d, &g, 1_000).cause, Some(Stoppage::QuarterEnd));
}

#[test]
fn halftime_is_a_break_with_18_minute_countdown() {
    let (mut d, mut g) = setup();
    g.period = 2;
    g.clock_secs = 0;
    d.on_event(T, &play(1, PlayType::EndHalf, 0), 0);
    g.status = GameStatus::Halftime;
    let v = tick(&mut d, &g, 60_000);
    assert_eq!(v.state, BreakState::Halftime);
    assert!(v.halftime);
    assert_eq!(v.evidence, "data feed: End of Half");
    assert_eq!(v.countdown.as_deref(), Some("Back in ~17:00"));
}

#[test]
fn two_minute_mark_in_q4() {
    let (mut d, mut g) = setup();
    g.period = 4;
    g.clock_secs = 135;
    tick(&mut d, &g, 0);
    g.clock_secs = 120;
    let v = tick(&mut d, &g, 15_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert_eq!(v.cause, Some(Stoppage::TwoMinuteMark));
    // Q3 crossing 2:00 is not special.
    let (mut d, mut g) = setup();
    g.period = 3;
    g.clock_secs = 135;
    tick(&mut d, &g, 0);
    g.clock_secs = 110;
    assert_eq!(tick(&mut d, &g, 15_000).state, BreakState::Live);
}

#[test]
fn manual_overrides_are_logged() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Kickoff, 0), 0);
    tick(&mut d, &g, 1_000);
    let ex = d.not_a_break(T, 2_000).unwrap();
    assert_eq!(ex.kind, LabelKind::NotABreak);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(d.not_a_break(T, 2_500).is_none(), "only cancels LIKELY");

    d.on_event(T, &play(2, PlayType::Punt, 3_000), 0);
    d.mark_picture_off(T, 4_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    assert!(d.not_a_break(T, 61_000).is_none());
    let ex = d.manual_back(T, 61_000).unwrap();
    assert_eq!(ex.kind, LabelKind::ItsBack);
    assert_eq!(ex.state_before, BreakState::Break);
    let v = tick(&mut d, &g, 61_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · marked by you"));
    assert!(d.manual_back(T, 62_000).is_none());
    assert_eq!(d.labels().len(), 2);
}

#[test]
fn data_only_tiles_say_so() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    let v = d.tick(T, 60_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    assert!(v.evidence.contains("data only"), "{}", v.evidence);
}

#[test]
fn a_hockey_intermission_waits_out_the_stream_delay_and_comes_back() {
    let (mut d, mut g) = setup();
    g.sport = crate::model::Sport::Hockey;
    let mut live = g.clone();
    live.status = crate::model::GameStatus::InProgress;
    d.on_event(T, &play(1, PlayType::Rush, 0), 60_000);
    d.on_event(
        T,
        &SlateEvent::Status {
            game_id: "g".into(),
            at: 10_000,
            status: crate::model::GameStatus::Intermission,
        },
        60_000,
    );
    assert_ne!(
        d.tick(T, 10_000, Some(&live), 60_000, DetectionMode::DataOnly)
            .state,
        BreakState::Intermission
    );
    assert_eq!(
        d.tick(T, 100_000, Some(&live), 60_000, DetectionMode::DataOnly)
            .state,
        BreakState::Intermission,
        "delay plus the 30s buffer"
    );
    d.on_event(
        T,
        &SlateEvent::Status {
            game_id: "g".into(),
            at: 200_000,
            status: crate::model::GameStatus::InProgress,
        },
        60_000,
    );
    assert_eq!(
        d.tick(T, 200_000, Some(&live), 60_000, DetectionMode::DataOnly)
            .state,
        BreakState::Intermission
    );
    assert_eq!(
        d.tick(T, 260_000, Some(&live), 60_000, DetectionMode::DataOnly)
            .state,
        BreakState::Live
    );
}

#[test]
fn kickoff_that_ends_a_break_can_start_another_likely() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::ExtraPoint, 0), 0);
    assert_eq!(
        tick(&mut d, &g, 10_000).state,
        BreakState::Live,
        "stay up through the kick"
    );
    assert_eq!(tick(&mut d, &g, 70_000).state, BreakState::LikelyBreak);
    d.mark_picture_off(T, 71_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.on_event(T, &play(2, PlayType::Kickoff, 150_000), 0);
    let v = tick(&mut d, &g, 150_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert_eq!(v.cause, Some(Stoppage::Kickoff));
    assert!(!v.muted);
}

#[test]
fn rebinding_a_tile_to_another_game_resets() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Kickoff, 0), 0);
    tick(&mut d, &g, 1_000);
    d.bind(T, "g", 2_000);
    assert_eq!(d.state(T), BreakState::LikelyBreak, "same game keeps state");
    d.bind(T, "other", 2_000);
    assert_eq!(d.state(T), BreakState::Live);
    // Events for other games are ignored.
    d.on_event(T, &play(2, PlayType::Kickoff, 3_000), 0);
    assert_eq!(d.state(T), BreakState::Live);
}

#[test]
fn a_final_game_is_dimmed_and_stays_dimmed_when_a_mark_remains() {
    let (mut d, mut g) = setup();
    g.status = GameStatus::Final;
    let v = tick(&mut d, &g, 1_000);
    assert_eq!(v.state, BreakState::Final);
    assert!(v.muted);
    assert!(!v.state.is_live());
    d.on_bug_sample(T, 2_000, true);
    d.on_bug_sample(T, 3_000, true);
    assert_eq!(tick(&mut d, &g, 4_000).state, BreakState::Final);
}

#[test]
fn a_hockey_period_break_is_an_intermission() {
    let (mut d, mut g) = setup();
    g.sport = Sport::Hockey;
    d.on_event_for(
        T,
        &SlateEvent::PeriodEnd {
            at: 0,
            game_id: "g".into(),
            period: 1,
        },
        0,
        Sport::Hockey,
    );
    let v = tick(&mut d, &g, 31_000);
    assert_eq!(v.state, BreakState::Intermission);
    assert!(v.muted);
    assert_ne!(v.state, BreakState::Halftime);
}

#[test]
fn a_hockey_intermission_stays_dim_while_the_scorebug_is_up() {
    let (mut d, mut g) = setup();
    g.sport = Sport::Hockey;
    g.status = GameStatus::Intermission;
    let v = tick(&mut d, &g, 1_000);
    assert_eq!(v.state, BreakState::Intermission);
    assert!(v.muted);
    d.on_bug_sample(T, 2_000, true);
    d.on_bug_sample(T, 3_000, true);
    assert_eq!(tick(&mut d, &g, 4_000).state, BreakState::Intermission);
    g.status = GameStatus::InProgress;
    g.period = 2;
    g.clock_secs = 20 * 60;
    d.on_event_for(
        T,
        &SlateEvent::Status {
            at: 5_000,
            game_id: "g".into(),
            status: GameStatus::InProgress,
        },
        4_000,
        Sport::Hockey,
    );
    assert_eq!(tick(&mut d, &g, 8_000).state, BreakState::Intermission);
    // The scorebug stayed up through the intermission. The delayed feed is what
    // brings the period back; a mark on screen is not enough on its own.
    let v = tick(&mut d, &g, 9_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next period in feed"));
}

#[test]
fn an_on_screen_clock_ends_an_intermission_before_the_feed_delay() {
    let (mut d, mut g) = setup();
    g.sport = Sport::Hockey;
    g.status = GameStatus::Intermission;
    let _ = tick(&mut d, &g, 1_000);
    d.on_bug_sample(T, 2_000, true);
    g.status = GameStatus::InProgress;
    g.period = 2;
    g.clock_secs = 20 * 60;
    d.on_event_for(
        T,
        &SlateEvent::Status {
            at: 5_000,
            game_id: "g".into(),
            status: GameStatus::InProgress,
        },
        60_000,
        Sport::Hockey,
    );
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Intermission);
    d.confirm_picture_live(T, 7_000);
    assert_eq!(d.state(T), BreakState::Live);
}

#[test]
fn a_feed_snap_does_not_clear_a_break_the_picture_still_shows() {
    let (mut d, _g) = setup();
    d.on_event(T, &play(1, PlayType::FieldGoalGood, 0), 0);
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    d.on_bug_sample(T, 1_000, false);
    d.on_event(T, &play(2, PlayType::Rush, 2_000), 0);
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    d.on_bug_sample(T, 3_000, true);
    d.on_bug_sample(T, 4_000, true);
    assert_eq!(
        d.state(T),
        BreakState::Live,
        "the scorebug back clears likely"
    );
}

#[test]
fn picture_with_no_game_on_screen_dims_a_live_tile() {
    let (mut d, g) = setup();
    d.mark_picture_off(T, 8_000, Some(g.status));
    let v = tick(&mut d, &g, 8_000);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
}

#[test]
fn its_back_holds_for_ten_seconds() {
    let (mut d, g) = setup();
    d.mark_picture_off(T, 1_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.manual_back(T, 2_000);
    d.mark_picture_off(T, 11_000, Some(g.status));
    assert_eq!(tick(&mut d, &g, 11_000).state, BreakState::Live);
    d.mark_picture_off(T, 12_000, Some(g.status));
    assert_eq!(tick(&mut d, &g, 12_000).state, BreakState::Break);
}

#[test]
fn a_hockey_game_does_not_go_likely_for_lack_of_a_snap() {
    let (mut d, mut g) = setup();
    g.sport = Sport::Hockey;
    assert_eq!(tick(&mut d, &g, 61_000).state, BreakState::Live);
}

// ---------- baseball ----------

fn cue(c: Cue, at: Millis) -> SlateEvent {
    SlateEvent::Cue {
        at,
        game_id: "g".into(),
        cue: c,
    }
}

fn pitch(at: Millis) -> SlateEvent {
    SlateEvent::ScoreboardSnap {
        at,
        game_id: "g".into(),
    }
}

fn baseball_setup() -> (BreakDetector, Game) {
    let mut d = BreakDetector::new(BreakConfig::default());
    d.bind(T, "g", 0);
    let mut g = crate::model::test_support::baseball_game("g");
    g.id = "g".into();
    (d, g)
}

fn on(d: &mut BreakDetector, ev: &SlateEvent, delay: u64) {
    d.on_event_for(T, ev, delay, Sport::Baseball);
}

#[test]
fn a_half_inning_end_mutes_a_data_only_tile_and_the_next_pitch_brings_it_back() {
    let (mut d, g) = baseball_setup();
    let data = DetectionMode::DataOnly;
    on(&mut d, &pitch(1_000), 0);
    on(&mut d, &cue(Cue::HalfInningEnd, 10_000), 0);
    let v = d.tick(T, 12_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert!(v.chip.contains("end of half-inning"), "{}", v.chip);
    assert!(v.chip.contains("no pitch"), "{}", v.chip);
    // The half-inning commercial is called sooner than a football stoppage.
    let v = d.tick(T, 31_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    assert!(v.countdown.as_deref().unwrap().starts_with("Back in ~"));
    on(&mut d, &pitch(150_000), 4_000);
    assert_eq!(
        d.tick(T, 152_000, Some(&g), 4_000, data).state,
        BreakState::Break
    );
    let v = d.tick(T, 154_000, Some(&g), 4_000, data);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next pitch in feed"));
}

#[test]
fn a_decoded_baseball_tile_follows_the_scorebug_through_the_inning_break() {
    let (mut d, g) = baseball_setup();
    on(&mut d, &cue(Cue::HalfInningEnd, 0), 0);
    for s in 1..=3 {
        d.on_bug_sample(T, s * 1_000, false);
    }
    assert_eq!(
        d.state(T),
        BreakState::Break,
        "strong prior: 3 misses confirm it"
    );
    // The half flips in the feed before the picture comes back: still a break.
    on(&mut d, &pitch(100_000), 0);
    assert_eq!(tick(&mut d, &g, 101_000).state, BreakState::Break);
    d.on_bug_sample(T, 120_000, true);
    d.on_bug_sample(T, 121_000, true);
    assert_eq!(d.state(T), BreakState::Live);
}

#[test]
fn a_pitching_change_is_never_a_break() {
    // Data only: the tile stays live through the longest warm-up, with its sound.
    let (mut d, g) = baseball_setup();
    on(&mut d, &pitch(0), 0);
    on(&mut d, &cue(Cue::PitchingChange, 5_000), 0);
    for s in (5..=300).step_by(5) {
        let v = d.tick(T, s * 1_000, Some(&g), 0, DetectionMode::DataOnly);
        assert_eq!(v.state, BreakState::Live, "{s} s");
        assert!(!v.muted, "{s} s");
    }
    // A decoded tile with its scorebug up stays live too.
    let (mut d, g) = baseball_setup();
    d.on_bug_sample(T, 0, true);
    on(&mut d, &cue(Cue::PitchingChange, 1_000), 0);
    for s in 2..=150 {
        d.on_bug_sample(T, s * 1_000, true);
        assert_eq!(tick(&mut d, &g, s * 1_000).state, BreakState::Live, "{s} s");
    }
}

#[test]
fn a_commercial_on_screen_in_a_pitching_change_is_still_called() {
    let misses = |with_change: bool| {
        let (mut d, _) = baseball_setup();
        d.on_bug_sample(T, 0, true);
        if with_change {
            on(&mut d, &cue(Cue::PitchingChange, 500), 0);
        }
        let called = (1..=30).find(|s| {
            d.on_bug_sample(T, s * 1_000, false);
            d.state(T) == BreakState::Break
        });
        assert_eq!(d.cause(T), Some(Stoppage::Unknown));
        called
    };
    // The picture decides, and the change doesn't make it any quicker.
    let without = misses(false);
    assert_eq!(
        without,
        Some(u64::from(BreakConfig::default().bug_missing_live))
    );
    assert_eq!(misses(true), without);
}

#[test]
fn a_pitching_change_leaves_the_other_baseball_breaks_alone() {
    let data = DetectionMode::DataOnly;
    // The inning ends right after a change: the half-inning break comes as always.
    let (mut d, g) = baseball_setup();
    on(&mut d, &cue(Cue::PitchingChange, 1_000), 0);
    on(&mut d, &cue(Cue::HalfInningEnd, 60_000), 0);
    assert_eq!(
        d.tick(T, 62_000, Some(&g), 0, data).state,
        BreakState::LikelyBreak
    );
    let v = d.tick(T, 81_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    // A new arm on the board during that commercial doesn't end it or start it over.
    on(&mut d, &cue(Cue::PitchingChange, 90_000), 0);
    let v = d.tick(T, 91_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::Break);
    assert_eq!(d.cause(T), Some(Stoppage::HalfInning));
}

#[test]
fn a_review_never_mutes_and_a_mound_visit_is_not_a_break() {
    let (mut d, g) = baseball_setup();
    on(&mut d, &cue(Cue::MoundVisit, 0), 0);
    assert_eq!(
        d.tick(T, 60_000, Some(&g), 0, DetectionMode::DataOnly)
            .state,
        BreakState::Live
    );
    on(&mut d, &cue(Cue::Review, 70_000), 0);
    let v = d.tick(T, 300_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert!(!v.muted);
    assert!(v.confidence < d.cfg.mute_confidence);
    assert!(Stoppage::Review.on_air());
    on(&mut d, &pitch(310_000), 0);
    assert_eq!(
        d.tick(T, 310_000, Some(&g), 0, DetectionMode::DataOnly)
            .state,
        BreakState::Live
    );
}

#[test]
fn a_new_inning_number_is_not_a_halftime() {
    let (mut d, g) = baseball_setup();
    for inning in 1..=8 {
        on(
            &mut d,
            &SlateEvent::PeriodEnd {
                at: u64::from(inning) * 1_000,
                game_id: "g".into(),
                period: inning,
            },
            0,
        );
    }
    let v = tick(&mut d, &g, 10_000);
    assert_eq!(v.state, BreakState::Live);
    assert!(!v.halftime);
}

#[test]
fn a_weather_delay_dims_until_play_resumes_and_a_postponement_is_final() {
    let (mut d, mut g) = baseball_setup();
    let status = |s: GameStatus, at: Millis| SlateEvent::Status {
        at,
        game_id: "g".into(),
        status: s,
    };
    on(&mut d, &status(GameStatus::Delayed, 1_000), 5_000);
    assert_eq!(d.state(T), BreakState::Live, "waits for the stream delay");
    g.status = GameStatus::Delayed;
    let v = d.tick(T, 6_000, Some(&g), 5_000, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Delay);
    assert!(v.muted);
    assert_eq!(v.countdown.as_deref(), Some("Back when play resumes"));
    assert_eq!(v.countdown_ms, None);
    assert!(v.evidence.contains("delay"), "{}", v.evidence);
    // Still delayed an hour later.
    let v = d.tick(T, 3_600_000, Some(&g), 5_000, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Delay);
    g.status = GameStatus::InProgress;
    on(&mut d, &status(GameStatus::InProgress, 3_700_000), 5_000);
    assert_eq!(
        d.tick(T, 3_702_000, Some(&g), 5_000, DetectionMode::DataOnly)
            .state,
        BreakState::Delay
    );
    assert_eq!(
        d.tick(T, 3_705_000, Some(&g), 5_000, DetectionMode::DataOnly)
            .state,
        BreakState::Live
    );
    on(&mut d, &status(GameStatus::Postponed, 3_800_000), 0);
    let v = d.tick(T, 3_800_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Final);
    assert!(v.evidence.contains("final"));
}

#[test]
fn football_stoppage_words_are_unchanged() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Timeout, 0), 0);
    let v = tick(&mut d, &g, 10_000);
    assert!(v.chip.contains("no snap"), "{}", v.chip);
    assert!(!Stoppage::TeamTimeout.on_air());
    assert_eq!(
        Stoppage::TeamTimeout.break_after_ms(&d.cfg),
        d.cfg.no_snap_to_break_ms
    );
}

#[test]
fn a_baseball_run_is_not_a_football_try_or_score_break() {
    let (mut d, g) = baseball_setup();
    for (i, points) in [1u16, 2, 3, 4].into_iter().enumerate() {
        let at = i as u64 * 20_000;
        on(&mut d, &pitch(at), 0);
        on(
            &mut d,
            &SlateEvent::Score {
                at,
                game_id: "g".into(),
                side: crate::model::Side::Home,
                points,
            },
            0,
        );
    }
    let v = d.tick(T, 200_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Live, "{}", v.chip);
}

const TAGGED: HighlightCue = HighlightCue {
    tag: true,
    mark: false,
    on_frame: true,
};
const MARKED: HighlightCue = HighlightCue {
    tag: false,
    mark: true,
    on_frame: false,
};
const REPLAY_ON_FRAME: HighlightCue = HighlightCue {
    tag: true,
    mark: true,
    on_frame: true,
};

#[test]
fn a_highlight_is_not_a_missing_scorebug_while_live_or_likely() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 0), 0);
    d.on_bug_sample(T, 1_000, true);
    for i in 0..20 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, TAGGED);
    }
    assert_eq!(tick(&mut d, &g, 22_000).state, BreakState::Live);
    assert!(!d.bug_on_screen(T), "the director scores the highlight");
    // A strong stoppage (three misses confirm it) stays likely through the replay.
    d.on_event(T, &play(2, PlayType::EndPeriod, 23_000), 0);
    tick(&mut d, &g, 23_000);
    for i in 0..10 {
        d.on_highlight_sample(T, 24_000 + i * 1_000, TAGGED);
    }
    assert_eq!(tick(&mut d, &g, 34_000).state, BreakState::LikelyBreak);
    // The scorebug back clears the likely break; a highlight sample did not count as present.
    d.on_bug_sample(T, 35_000, true);
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    d.on_bug_sample(T, 36_000, true);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(d.bug_on_screen(T));
}

#[test]
fn a_highlight_resets_the_miss_run() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    for i in 0..7 {
        d.on_bug_sample(T, 2_000 + i * 1_000, false);
    }
    d.on_highlight_sample(T, 9_000, TAGGED);
    for i in 0..7 {
        d.on_bug_sample(T, 10_000 + i * 1_000, false);
    }
    assert_eq!(tick(&mut d, &g, 17_000).state, BreakState::Live);
    d.on_bug_sample(T, 17_000, false);
    assert_eq!(d.state(T), BreakState::Break, "eight misses in a row");
}

#[test]
fn hints_are_ignored_during_a_highlight() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Kickoff, 0), 0);
    tick(&mut d, &g, 1_000);
    d.on_highlight_sample(T, 2_000, TAGGED);
    d.on_hint(T, 2_500, Hint::BlackFrame);
    d.on_hint(T, 2_600, Hint::Silence);
    assert_eq!(tick(&mut d, &g, 3_000).state, BreakState::LikelyBreak);
    // Off the highlight (a plain miss), a hint confirms the break as before.
    d.on_bug_sample(T, 4_000, false);
    d.on_hint(T, 4_500, Hint::BlackFrame);
    assert_eq!(tick(&mut d, &g, 5_000).state, BreakState::Break);
}

#[test]
fn the_network_mark_alone_counts_for_a_limited_time() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    let max = d.cfg.network_highlight_max_ms;
    assert_eq!(max, 30_000);
    let mut at = 1_000;
    while at < 1_000 + max {
        at += 1_000;
        d.on_highlight_sample(T, at, MARKED);
    }
    assert_eq!(tick(&mut d, &g, at).state, BreakState::Live);
    for _ in 0..8 {
        at += 1_000;
        d.on_highlight_sample(T, at, MARKED);
    }
    assert_eq!(
        tick(&mut d, &g, at).state,
        BreakState::Break,
        "past the limit the mark alone is a miss"
    );
    // A mark with no scorebug ever seen is a miss from the start.
    let (mut fresh, g) = setup();
    for i in 0..8 {
        fresh.on_highlight_sample(T, 1_000 + i * 1_000, MARKED);
    }
    assert_eq!(tick(&mut fresh, &g, 9_000).state, BreakState::Break);
}

#[test]
fn a_replay_on_screen_ends_a_commercial_and_a_tag_or_mark_alone_does_not() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    d.mark_picture_off(T, 2_000, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    for (i, cue) in [TAGGED, MARKED, TAGGED, MARKED].into_iter().enumerate() {
        d.on_highlight_sample(T, 3_000 + i as u64 * 1_000, cue);
        assert_eq!(d.state(T), BreakState::Break, "sample {i}");
    }
    // Tag and mark settled but not both read on this frame: not enough.
    let settled = HighlightCue {
        on_frame: false,
        ..REPLAY_ON_FRAME
    };
    d.on_highlight_sample(T, 8_000, settled);
    d.on_highlight_sample(T, 9_000, settled);
    assert_eq!(d.state(T), BreakState::Break);
    d.on_highlight_sample(T, 10_000, REPLAY_ON_FRAME);
    assert_eq!(d.state(T), BreakState::Break, "one sample is not back");
    d.on_highlight_sample(T, 11_000, REPLAY_ON_FRAME);
    let v = tick(&mut d, &g, 11_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · replay on screen 2/2"));
    assert!(!d.bug_on_screen(T), "a replay, not live play");
    assert!(
        !d.return_confirmed(T),
        "not featured until the scorebug confirms it"
    );
    d.on_bug_sample(T, 12_000, true);
    assert!(d.return_confirmed(T));
}

#[test]
fn halftime_intermission_delay_and_final_ignore_highlights() {
    let (mut d, mut g) = setup();
    g.status = GameStatus::Halftime;
    tick(&mut d, &g, 1_000);
    assert_eq!(d.state(T), BreakState::Halftime);
    for i in 0..4 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, REPLAY_ON_FRAME);
    }
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Halftime);

    let (mut d, mut g) = setup();
    g.sport = Sport::Hockey;
    g.status = GameStatus::Intermission;
    tick(&mut d, &g, 1_000);
    assert_eq!(d.state(T), BreakState::Intermission);
    for i in 0..4 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, REPLAY_ON_FRAME);
    }
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Intermission);

    let (mut d, mut g) = setup();
    g.status = GameStatus::Delayed;
    tick(&mut d, &g, 1_000);
    for i in 0..4 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, REPLAY_ON_FRAME);
    }
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Delay);

    let (mut d, mut g) = setup();
    g.status = GameStatus::Final;
    tick(&mut d, &g, 1_000);
    for i in 0..4 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, REPLAY_ON_FRAME);
    }
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Final);
}

#[test]
fn a_cue_with_neither_tag_nor_mark_is_a_miss() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    for i in 0..8 {
        d.on_highlight_sample(T, 2_000 + i * 1_000, HighlightCue::default());
    }
    assert_eq!(tick(&mut d, &g, 10_000).state, BreakState::Break);
}

// ---- Commercial detection off (6ae6bf7's toggle, or a linear channel) ----

/// Every cue that calls a commercial or a likely break, in order: a miss run, a highlight under
/// the mark past its 30 s, a quiet picture, a kickoff in the feed with no snap after it, and a
/// black frame and silence.
fn commercial_cues(d: &mut BreakDetector, g: &Game) -> BreakState {
    d.on_bug_sample(T, 1_000, true);
    for i in 0..10 {
        d.on_bug_sample(T, 2_000 + i * 1_000, false);
    }
    for i in 0..40 {
        d.on_highlight_sample(T, 12_000 + i * 1_000, MARKED);
    }
    d.mark_picture_off(T, 52_000, Some(g.status));
    d.on_event(T, &play(1, PlayType::Rush, 53_000), 0);
    d.on_event(T, &play(2, PlayType::Kickoff, 54_000), 0);
    tick(d, g, 55_000);
    d.on_hint(T, 55_500, Hint::BlackFrame);
    d.on_hint(T, 55_600, Hint::Silence);
    tick(d, g, 200_000).state
}

fn called_a_commercial(d: &BreakDetector) -> bool {
    d.transitions()
        .iter()
        .any(|t| matches!(t.to, BreakState::LikelyBreak | BreakState::Break))
}

#[test]
fn commercials_off_never_calls_a_commercial_and_keeps_period_breaks() {
    let (mut normal, g) = setup();
    commercial_cues(&mut normal, &g);
    assert!(
        called_a_commercial(&normal),
        "the cues call one on a normal tile"
    );

    let (mut d, g) = setup();
    d.set_commercials_off(T, true, 0);
    assert!(d.commercials_off(T));
    let state = commercial_cues(&mut d, &g);
    assert_eq!(state, BreakState::Live);
    assert!(!called_a_commercial(&d), "{:?}", d.transitions());
    assert!(!tick(&mut d, &g, 201_000).muted);

    // Halftime, intermission, a delay and the final still apply.
    d.mark_picture_off(T, 202_000, Some(GameStatus::Halftime));
    assert_eq!(d.state(T), BreakState::Halftime);
    let mut fin = g.clone();
    fin.status = GameStatus::Final;
    assert_eq!(tick(&mut d, &fin, 203_000).state, BreakState::Final);
    for (status, sport, want) in [
        (
            GameStatus::Halftime,
            Sport::CollegeFootball,
            BreakState::Halftime,
        ),
        (
            GameStatus::Intermission,
            Sport::Hockey,
            BreakState::Intermission,
        ),
        (
            GameStatus::Delayed,
            Sport::CollegeFootball,
            BreakState::Delay,
        ),
    ] {
        let (mut d, mut g) = setup();
        d.set_commercials_off(T, true, 0);
        g.status = status;
        g.sport = sport;
        let v = tick(&mut d, &g, 1_000);
        assert_eq!(v.state, want, "{status:?}");
        assert!(v.muted);
    }
}

#[test]
fn flipping_commercials_off_and_on_strands_no_picture_evidence() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    // Mid-highlight: the director scores the highlight. Turned off, the picture is no longer
    // read, so the highlight must not stay on until detection comes back.
    d.on_highlight_sample(T, 2_000, TAGGED);
    assert!(!d.bug_on_screen(T));
    d.set_commercials_off(T, true, 2_500);
    assert!(d.bug_on_screen(T), "a highlight stranded while off");
    // Highlights are not read while off either.
    d.on_highlight_sample(T, 2_700, TAGGED);
    assert!(d.bug_on_screen(T));

    // A miss run from before a change does not carry across it, either way.
    d.set_commercials_off(T, false, 3_000);
    for i in 0..7 {
        d.on_bug_sample(T, 4_000 + i * 1_000, false);
    }
    d.set_commercials_off(T, true, 11_000);
    d.set_commercials_off(T, false, 12_000);
    for i in 0..7 {
        d.on_bug_sample(T, 13_000 + i * 1_000, false);
    }
    assert_eq!(tick(&mut d, &g, 20_000).state, BreakState::Live);
    d.on_bug_sample(T, 20_000, false);
    assert_eq!(
        d.state(T),
        BreakState::Break,
        "eight misses since it came back on"
    );

    // Off in a commercial drops the call. A replay sample counted toward the return does not
    // carry into the next commercial: that one again needs two in a row.
    d.on_highlight_sample(T, 21_000, REPLAY_ON_FRAME);
    d.set_commercials_off(T, true, 21_500);
    assert_eq!(d.state(T), BreakState::Live);
    d.set_commercials_off(T, false, 22_000);
    d.mark_picture_off(T, 22_500, Some(g.status));
    assert_eq!(d.state(T), BreakState::Break);
    d.on_highlight_sample(T, 23_000, REPLAY_ON_FRAME);
    assert_eq!(
        d.state(T),
        BreakState::Break,
        "one replay sample is not back"
    );
    d.on_highlight_sample(T, 24_000, REPLAY_ON_FRAME);
    assert_eq!(d.state(T), BreakState::Live);

    // A return still being checked is not held against the tile once detection is off.
    d.mark_picture_off(T, 25_000, Some(g.status));
    d.on_bug_sample(T, 26_000, true);
    d.on_bug_sample(T, 27_000, true);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(!d.return_confirmed(T));
    d.set_commercials_off(T, true, 27_500);
    assert!(d.return_confirmed(T));
}

#[test]
fn releasing_a_commercial_clears_a_highlight_read_during_it() {
    let (mut d, g) = setup();
    d.on_bug_sample(T, 1_000, true);
    d.on_event(T, &play(1, PlayType::EndPeriod, 2_000), 0);
    tick(&mut d, &g, 2_000);
    d.on_highlight_sample(T, 3_000, TAGGED);
    assert_eq!(d.state(T), BreakState::LikelyBreak);
    assert!(!d.bug_on_screen(T));
    d.release_commercial(T, 4_000);
    assert_eq!(d.state(T), BreakState::Live);
    assert!(
        d.bug_on_screen(T),
        "the released tile is live play, not a highlight"
    );
}

// ---------- college basketball, soccer and a fight card ----------

fn sport_setup(sport: Sport) -> (BreakDetector, Game) {
    let mut d = BreakDetector::new(BreakConfig::default());
    d.bind(T, "g", 0);
    d.set_sport(T, sport);
    let mut g = match sport {
        Sport::Soccer => crate::model::test_support::soccer_at("g", 30),
        Sport::Mma => {
            let mut bouts = six_bouts();
            set(&mut bouts[0], BoutPhase::InRound, 1, 200);
            card_game("g", bouts)
        }
        _ => crate::model::test_support::cbb_game("g"),
    };
    g.id = "g".into();
    (d, g)
}

fn status(s: GameStatus, at: Millis) -> SlateEvent {
    SlateEvent::Status {
        at,
        game_id: "g".into(),
        status: s,
    }
}

#[test]
fn a_college_basketball_media_timeout_mutes_a_data_only_tile_until_play() {
    let (mut d, g) = sport_setup(Sport::CollegeBasketball);
    let data = DetectionMode::DataOnly;
    let hoops = Sport::CollegeBasketball;
    d.on_event_for(T, &pitch(1_000), 0, hoops);
    d.on_event_for(T, &cue(Cue::MediaTimeout, 10_000), 0, hoops);
    let v = d.tick(T, 12_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert!(v.chip.contains("media timeout"), "{}", v.chip);
    assert!(v.chip.contains("no play"), "{}", v.chip);
    let v = d.tick(T, 56_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    assert!(v.countdown.as_deref().unwrap().starts_with("Back in ~"));
    d.on_event_for(T, &pitch(170_000), 0, hoops);
    let v = d.tick(T, 170_000, Some(&g), 0, data);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next play in feed"));
}

#[test]
fn a_decoded_college_basketball_tile_follows_the_scorebug_through_a_media_timeout() {
    let (mut d, g) = sport_setup(Sport::CollegeBasketball);
    d.on_bug_sample(T, 1_000, true);
    d.on_event_for(
        T,
        &cue(Cue::MediaTimeout, 2_000),
        0,
        Sport::CollegeBasketball,
    );
    for i in 0..3 {
        d.on_bug_sample(T, 3_000 + i * 1_000, false);
    }
    assert_eq!(tick(&mut d, &g, 6_000).state, BreakState::Break);
    d.on_bug_sample(T, 150_000, true);
    d.on_bug_sample(T, 151_000, true);
    assert_eq!(tick(&mut d, &g, 151_000).state, BreakState::Live);
}

#[test]
fn college_basketball_halftime_and_the_break_before_overtime() {
    let (mut d, mut g) = sport_setup(Sport::CollegeBasketball);
    let hoops = Sport::CollegeBasketball;
    d.on_event_for(T, &status(GameStatus::Halftime, 1_000), 0, hoops);
    g.status = GameStatus::Halftime;
    let v = tick(&mut d, &g, 31_000);
    assert_eq!(v.state, BreakState::Halftime);
    assert!(v.muted);
    let (mut d, mut g) = sport_setup(Sport::CollegeBasketball);
    g.period = 2;
    d.on_event_for(T, &status(GameStatus::Intermission, 1_000), 0, hoops);
    g.status = GameStatus::Intermission;
    assert_eq!(tick(&mut d, &g, 31_000).state, BreakState::Intermission);
}

#[test]
fn commercials_off_keeps_a_college_basketball_media_timeout_live() {
    let (mut d, g) = sport_setup(Sport::CollegeBasketball);
    d.set_commercials_off(T, true, 0);
    d.on_event_for(
        T,
        &cue(Cue::MediaTimeout, 10_000),
        0,
        Sport::CollegeBasketball,
    );
    let v = d.tick(T, 120_000, Some(&g), 0, DetectionMode::DataOnly);
    assert_eq!(v.state, BreakState::Live);
    assert!(!called_a_commercial(&d), "{:?}", d.transitions());
    let mut half = g.clone();
    half.status = GameStatus::Halftime;
    assert_eq!(tick(&mut d, &half, 121_000).state, BreakState::Halftime);
}

/// Everything that calls a commercial on a clocked sport: a scorebug miss run, a stale network
/// mark, a quiet picture, a period end in the feed, black frame and silence.
fn every_commercial_cue(d: &mut BreakDetector, g: &Game) -> BreakState {
    d.on_bug_sample(T, 1_000, true);
    for i in 0..10 {
        d.on_bug_sample(T, 2_000 + i * 1_000, false);
    }
    for i in 0..40 {
        d.on_highlight_sample(T, 12_000 + i * 1_000, MARKED);
    }
    d.mark_picture_off(T, 52_000, Some(g.status));
    d.on_event_for(
        T,
        &SlateEvent::PeriodEnd {
            at: 53_000,
            game_id: "g".into(),
            period: 2,
        },
        0,
        g.sport,
    );
    d.on_hint(T, 55_500, Hint::BlackFrame);
    d.on_hint(T, 55_600, Hint::Silence);
    d.tick(T, 200_000, Some(g), 0, DetectionMode::DataAndScorebug)
        .state
}

#[test]
fn a_soccer_tile_never_calls_a_commercial_but_keeps_its_period_states() {
    let (mut d, g) = sport_setup(Sport::Soccer);
    assert_eq!(every_commercial_cue(&mut d, &g), BreakState::Live);
    assert!(!called_a_commercial(&d), "{:?}", d.transitions());
    assert!(
        !d.bug_on_screen(T),
        "the scorebug is still read: no bug is a replay, not live play"
    );
    let v = tick(&mut d, &g, 201_000);
    assert!(!v.muted && v.chip.is_empty());
    d.on_bug_sample(T, 202_000, true);
    d.on_bug_sample(T, 203_000, true);
    assert!(d.bug_on_screen(T));

    // Halftime, the pause before extra time, a delay and the final still apply.
    for (st, want) in [
        (GameStatus::Halftime, BreakState::Halftime),
        (GameStatus::Intermission, BreakState::Intermission),
        (GameStatus::Delayed, BreakState::Delay),
        (GameStatus::Final, BreakState::Final),
    ] {
        let (mut d, mut g) = sport_setup(Sport::Soccer);
        d.on_event_for(T, &status(st, 1_000), 0, Sport::Soccer);
        g.status = st;
        let v = tick(&mut d, &g, 40_000);
        assert_eq!(v.state, want, "{st:?}");
        assert!(v.muted);
    }
    let (mut d, g) = sport_setup(Sport::Soccer);
    d.mark_picture_off(T, 1_000, Some(GameStatus::Halftime));
    assert_eq!(tick(&mut d, &g, 2_000).state, BreakState::Halftime);
}

#[test]
fn commercials_off_on_a_soccer_tile_also_drops_the_picture_samples() {
    let (mut d, g) = sport_setup(Sport::Soccer);
    d.set_commercials_off(T, true, 0);
    assert_eq!(every_commercial_cue(&mut d, &g), BreakState::Live);
    assert!(!called_a_commercial(&d));
    let mut half = g.clone();
    half.status = GameStatus::Halftime;
    assert_eq!(tick(&mut d, &half, 201_000).state, BreakState::Halftime);
}

#[test]
fn the_gap_between_bouts_is_an_intermission_that_ends_with_the_next_bout() {
    let (mut d, g) = sport_setup(Sport::Mma);
    let delay = 60_000;
    let look =
        |d: &mut BreakDetector, now| d.tick(T, now, Some(&g), delay, DetectionMode::DataOnly);

    // The fight ends at 10 s. The stream shows that a minute later, then the winner is held for
    // the same 30 seconds as the end of a period in any other sport.
    d.on_event_for(T, &status(GameStatus::Intermission, 10_000), delay, g.sport);
    let v = look(&mut d, 99_999);
    assert_eq!(v.state, BreakState::Live);
    assert!(!v.muted);
    let v = look(&mut d, 100_000);
    assert_eq!(v.state, BreakState::Intermission);
    assert!(v.muted);
    assert_eq!(v.cause, Some(Stoppage::BetweenBouts));
    assert_eq!(v.cause.unwrap().words(), "between bouts");

    // The feed has no time for a single bout, so there is nothing to count down to.
    let v = look(&mut d, 900_000);
    assert_eq!(v.countdown.as_deref(), Some("Back at the next bout"));
    assert_eq!(v.countdown_ms, None);

    d.on_event_for(T, &status(GameStatus::InProgress, 900_000), delay, g.sport);
    assert_eq!(look(&mut d, 959_999).state, BreakState::Intermission);
    let v = look(&mut d, 960_000);
    assert_eq!(v.state, BreakState::Live);
    assert!(!v.muted);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next bout in feed"));
    assert!(!called_a_commercial(&d), "{:?}", d.transitions());
}

/// Ten minutes behind, the next bout is in the feed before the stream has shown the last one end.
#[test]
fn a_stream_far_behind_still_gets_the_gap_and_then_the_bout_after_it() {
    let (mut d, g) = sport_setup(Sport::Mma);
    let delay = 600_000;
    let look = |d: &mut BreakDetector, now| {
        d.tick(T, now, Some(&g), delay, DetectionMode::DataOnly)
            .state
    };
    d.on_event_for(T, &status(GameStatus::Intermission, 10_000), delay, g.sport);
    d.on_event_for(T, &status(GameStatus::InProgress, 500_000), delay, g.sport);
    assert_eq!(look(&mut d, 639_999), BreakState::Live);
    assert_eq!(look(&mut d, 640_000), BreakState::Intermission);
    assert_eq!(look(&mut d, 1_099_999), BreakState::Intermission);
    assert_eq!(look(&mut d, 1_100_000), BreakState::Live);
}

/// Walkouts, replays and the minute in the corner all take the scorebug down on the air.
#[test]
fn a_fight_card_never_goes_to_commercial_in_a_bout() {
    let phases = [
        (BoutPhase::Walkouts, 0),
        (BoutPhase::InRound, 2),
        (BoutPhase::BetweenRounds, 2),
    ];
    for (phase, round) in phases {
        let (mut d, _) = sport_setup(Sport::Mma);
        let mut bouts = six_bouts();
        set(&mut bouts[0], phase, round, 0);
        let g = card_game("g", bouts);
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!(every_commercial_cue(&mut d, &g), BreakState::Live);
        assert!(!called_a_commercial(&d), "{phase:?} {:?}", d.transitions());
    }
}
