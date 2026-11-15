use super::*;
use crate::model::test_support::game;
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
fn kickoff_then_no_snap_goes_likely_then_break_then_live_on_snap() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 1_000), 0);
    d.on_event(T, &play(2, PlayType::Kickoff, 10_000), 0);
    let v = tick(&mut d, &g, 22_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert_eq!(v.chip, "Likely break · kickoff · no snap 12s");
    assert!(!v.muted, "LIKELY never mutes");
    let v = tick(&mut d, &g, 55_000);
    assert_eq!(v.state, BreakState::Break);
    assert!(v.muted);
    assert_eq!(v.since, 55_000);
    assert!(v.evidence.contains("no snap 45s"), "{}", v.evidence);
    assert!(v.evidence.starts_with("90% sure"), "{}", v.evidence);
    // Kickoff pod 2:00 from the stoppage at 10 s → back by 130 s.
    assert_eq!(v.countdown.as_deref(), Some("Back in ~1:15"));
    let v = tick(&mut d, &g, 140_000);
    assert_eq!(
        v.countdown.as_deref(),
        Some("Back any moment"),
        "never negative"
    );
    assert!(v.countdown_ms.unwrap() < 0);
    d.on_event(T, &play(3, PlayType::Pass, 150_000), 0);
    let v = tick(&mut d, &g, 150_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · next snap in feed"));
    let states: Vec<_> = d.transitions().iter().map(|t| t.to).collect();
    assert_eq!(
        states,
        vec![BreakState::LikelyBreak, BreakState::Break, BreakState::Live]
    );
}

#[test]
fn return_is_shifted_by_stream_delay() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 6_000);
    d.tick(T, 50_000, Some(&g), 6_000, DetectionMode::DataAndScorebug);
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
fn long_gap_without_stoppage_never_mutes() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Rush, 0), 0);
    let v = tick(&mut d, &g, 61_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert_eq!(v.cause, Some(Stoppage::Unknown));
    assert!(v.chip.contains("no TV-timeout pattern"), "{}", v.chip);
    for t in (61_000..600_000).step_by(5_000) {
        let v = tick(&mut d, &g, t);
        assert_eq!(v.state, BreakState::LikelyBreak);
        assert!(v.confidence < d.cfg.mute_confidence);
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
    assert_eq!(v.state, BreakState::Break);
    assert_eq!(v.evidence, "94% sure · scorebug gone 3/3 · no snap 12s");
    // Bug back 2/2 → LIVE before any play reaches the feed.
    d.on_bug_sample(T, 100_000, true);
    assert_eq!(d.state(T), BreakState::Break);
    d.on_bug_sample(T, 101_000, true);
    let v = tick(&mut d, &g, 101_000);
    assert_eq!(v.state, BreakState::Live);
    assert_eq!(v.back_flash.as_deref(), Some("Back · scorebug back 2/2"));
}

#[test]
fn visible_scorebug_blocks_data_only_break() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::Punt, 0), 0);
    d.on_bug_sample(T, 1_000, true);
    d.on_bug_sample(T, 2_000, true);
    assert_eq!(tick(&mut d, &g, 60_000).state, BreakState::LikelyBreak);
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
    // A one-second replay right as the 45 s no-snap mark passes.
    d.on_bug_sample(T, 50_000, false);
    assert_eq!(tick(&mut d, &g, 50_000).state, BreakState::LikelyBreak);
    // Unsampled (data-only) tiles have no scorebug on screen.
    let mut other = BreakDetector::new(BreakConfig::default());
    other.bind(1, "g", 0);
    assert!(!other.bug_on_screen(1));
    assert_eq!(other.cause(1), None);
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
    let v = tick(&mut d, &g, 41_000);
    assert_eq!(v.state, BreakState::LikelyBreak);
    assert_eq!(
        v.chip,
        "Likely break · score + PAT · kickoff next · no snap 1s"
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
        tick(&mut d, &g2, 80_000).state,
        BreakState::LikelyBreak,
        "try wait elapsed"
    );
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
    assert_eq!(v.state, BreakState::Break);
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
    tick(&mut d, &g, 60_000);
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
    assert!(
        v.evidence.contains("data only (DRM tile)"),
        "{}",
        v.evidence
    );
}

#[test]
fn kickoff_that_ends_a_break_can_start_another_likely() {
    let (mut d, g) = setup();
    d.on_event(T, &play(1, PlayType::ExtraPoint, 0), 0);
    tick(&mut d, &g, 50_000);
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
