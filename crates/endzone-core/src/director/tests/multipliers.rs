//! The user's sport and team multipliers on the FeatureScore (ez-085, ADR-010).

use super::*;
use crate::demo::{DemoDriver, DEMO_SEED};
use crate::engine::EngineConfig;
use crate::fight::test_support::six_bouts;
use crate::model::test_support::card_game;

const CFB: Sport = Sport::CollegeFootball;
const EVERY_SPORT: [Sport; 8] = [
    Sport::CollegeFootball,
    Sport::ProFootball,
    Sport::Hockey,
    Sport::Basketball,
    Sport::Baseball,
    Sport::CollegeBasketball,
    Sport::Soccer,
    Sport::Mma,
];

fn mult(sports: &[(Sport, f32)], teams: &[(&str, f32)]) -> MultiplierConfig {
    MultiplierConfig {
        sports: sports
            .iter()
            .map(|(sport, multiplier)| SportMultiplier {
                sport: *sport,
                multiplier: *multiplier,
            })
            .collect(),
        teams: teams
            .iter()
            .map(|(key, multiplier)| TeamMultiplier {
                key: (*key).into(),
                multiplier: *multiplier,
            })
            .collect(),
    }
}

fn with(mut cfg: DirectorConfig, sports: &[(Sport, f32)], teams: &[(&str, f32)]) -> DirectorConfig {
    cfg.multipliers = mult(sports, teams);
    cfg
}

fn favorite(key: &str) -> DirectorConfig {
    DirectorConfig {
        favorite_teams: vec![FavoriteTeamRef {
            key: key.into(),
            weight: 1.0,
        }],
        ..plain()
    }
}

/// A close and late game of another sport, so a sport multiplier can part two games.
fn pro(mut g: Game) -> Game {
    g.sport = Sport::ProFootball;
    g
}

#[test]
fn sport_and_team_multiply_and_the_higher_of_two_teams_counts() {
    let m = mult(
        &[(CFB, 0.5), (Sport::Hockey, 0.0)],
        &[
            ("college_football:fav", 3.0),
            ("college_football:dull", 0.0),
            ("college_football:set", 1.0),
            ("hockey:fav", 3.0),
            ("pro_football:odd", f32::NAN),
            ("pro_football:big", 99.0),
            ("pro_football:neg", -4.0),
        ],
    );
    let rows = [
        // A sport or a team without a setting is at 1x.
        (Sport::Baseball, ["a", "b"], 1.0),
        (CFB, ["a", "b"], 0.5),
        // Sport x team.
        (CFB, ["fav", "b"], 1.5),
        (CFB, ["a", "fav"], 1.5),
        // Two teams with a setting: the higher. 1x is no setting, so 0x against it is 0x.
        (CFB, ["dull", "fav"], 1.5),
        (CFB, ["dull", "b"], 0.0),
        (CFB, ["set", "dull"], 0.0),
        // The same id in another sport is another team.
        (Sport::ProFootball, ["fav", "b"], 1.0),
        // A 0x sport stays out whatever its teams have.
        (Sport::Hockey, ["fav", "b"], 0.0),
        // Values the settings can't hold are clamped, and what is not a number is 1x.
        (Sport::ProFootball, ["odd", "b"], 1.0),
        (Sport::ProFootball, ["big", "b"], 3.0),
        (Sport::ProFootball, ["neg", "b"], 0.0),
    ];
    for (sport, teams, want) in rows {
        assert_eq!(m.for_game(sport, teams), want, "{sport:?} {teams:?}");
    }
}

#[test]
fn the_multiplier_scales_the_finished_score_with_its_bonuses() {
    let s = slate_of(vec![close_late("a")]);
    let score =
        |cfg: DirectorConfig| row(&Director::new(cfg).tick(0, &s, &[cand(0, "a")]), 0).breakdown;
    let base = favorite("college_football:ha");
    let one = score(base.clone());
    assert!(one.user_team > 0.0 && one.user_multiplier == 1.0);
    let sport = score(with(base.clone(), &[(CFB, 1.5)], &[]));
    assert_eq!(sport.user_multiplier, 1.5);
    assert!((sport.total - one.total * 1.5).abs() < 0.11, "{sport:?}");
    // The parts are shown as they were; only the total moves.
    assert_eq!(
        (sport.situation, sport.user_team),
        (one.situation, one.user_team)
    );
    let team = score(with(base.clone(), &[], &[("college_football:ha", 2.0)]));
    assert!((team.total - one.total * 2.0).abs() < 0.11, "{team:?}");
    let both = score(with(base, &[(CFB, 1.5)], &[("college_football:ha", 2.0)]));
    assert_eq!(both.user_multiplier, 3.0);
    assert!((both.total - one.total * 3.0).abs() < 0.11, "{both:?}");
}

#[test]
fn nothing_changes_at_1x() {
    let s = slate_of(vec![blowout("a"), close_late("b"), red_zone("c")]);
    let cands = vec![cand(0, "a"), cand(1, "b"), cand(2, "c")];
    let run = |cfg| Director::new(cfg).tick(0, &s, &cands);
    let plain_run = run(DirectorConfig::default());
    let ones: Vec<(Sport, f32)> = EVERY_SPORT.iter().map(|x| (*x, 1.0)).collect();
    let at_one = run(with(
        DirectorConfig::default(),
        &ones,
        &[("college_football:hb", 1.0)],
    ));
    assert_eq!(plain_run, at_one);
    // The snapshot has no new field until a multiplier is set.
    let json = serde_json::to_string(&plain_run).unwrap();
    assert!(!json.contains("userMultiplier"), "{json}");
    let set = run(with(DirectorConfig::default(), &[(CFB, 2.0)], &[]));
    let json = serde_json::to_string(&set).unwrap();
    assert!(json.contains("\"userMultiplier\":2.0"), "{json}");
    // And one without it reads as 1x.
    let old = serde_json::to_value(row(&plain_run, 1)).unwrap();
    let back: TileScore = serde_json::from_value(old).unwrap();
    assert_eq!(back.breakdown.user_multiplier, 1.0);
    assert_eq!(FeatureBreakdown::default().user_multiplier, 1.0);
}

#[test]
fn a_multiplier_changes_which_game_is_featured() {
    // The goal-line game is well ahead at 1x.
    let s = slate_of(vec![red_zone("a"), pro(close_late("b"))]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let pick = |cfg| Director::new(cfg).tick(0, &s, &cands).featured;
    assert_eq!(pick(plain()), Some(0));
    assert_eq!(
        pick(with(plain(), &[(Sport::ProFootball, 3.0)], &[])),
        Some(1)
    );
    assert_eq!(pick(with(plain(), &[(CFB, 0.25)], &[])), Some(1));
    assert_eq!(
        pick(with(plain(), &[], &[("pro_football:hb", 3.0)])),
        Some(1)
    );
}

#[test]
fn scaling_every_game_alike_changes_no_decision() {
    // The switch barrier and the floor scale with the scores, so only the differences between
    // the multipliers count.
    let run = |m: f32| {
        let mut cfg = EngineConfig::default();
        let all: Vec<(Sport, f32)> = EVERY_SPORT.iter().map(|x| (*x, m)).collect();
        cfg.director.multipliers = mult(&all, &[]);
        let mut d = DemoDriver::new(DEMO_SEED, cfg);
        (0..=240u64)
            .map(|k| {
                let s = d.snapshot_at(k * 1_000);
                (s.featured, s.audio_tile)
            })
            .collect::<Vec<_>>()
    };
    let one = run(1.0);
    assert!(one.iter().any(|x| x.0 != one[0].0), "the demo has cuts");
    for m in [0.25, 0.5, 2.0, 3.0] {
        assert_eq!(run(m), one, "{m}x");
    }
}

#[test]
fn the_eased_barrier_and_the_return_guard_scale_with_the_multiplier() {
    // a and b lead by 21 points in turns, 20 s each (ez-082). The eased barrier lets a cut through,
    // and the whole one keeps the game it just left from coming straight back.
    let run = |m: f32| {
        let s = slate_of(vec![close_late("a"), close_late("b")]);
        let cands = [cand(0, "a"), cand(1, "b")];
        let mut d = Director::new(with(plain(), &[(CFB, m)], &[]));
        d.tick(0, &s, &cands[..1]);
        a_lead_of_21(&mut d);
        let teams = ["college_football:ab", "college_football:aa"];
        (1_000..=300_000u64)
            .step_by(1_000)
            .map(|t| {
                d.cfg.favorite_teams[0].key = teams[(t / 20_000 % 2) as usize].into();
                let out = d.tick(t, &s, &cands);
                (out.featured, out.dwell.unwrap().barrier / m)
            })
            .collect::<Vec<_>>()
    };
    let one = run(1.0);
    let cuts = one.windows(2).filter(|w| w[0].0 != w[1].0).count();
    assert!(cuts >= 2, "{one:?}");
    assert!(one[0].1 == 22.0 && one.iter().any(|x| x.1 < 22.0));
    for m in [0.25, 0.5, 2.0, 3.0] {
        for (t, (got, want)) in run(m).iter().zip(&one).enumerate() {
            let t = t + 1;
            assert_eq!(got.0, want.0, "{m}x at {t} s");
            assert!(approx(got.1, want.1), "{m}x at {t} s: {got:?} {want:?}");
        }
    }
}

#[test]
fn a_low_multiplier_does_not_push_a_game_under_the_floor() {
    // 28.5 points at 0.25x is 7, under the floor of 10 that keeps worthless games out.
    let s = slate_of(vec![close_late("a"), quiet("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(with(plain(), &[(CFB, 0.25)], &[]));
    let out = d.tick(0, &s, &cands);
    assert!(row(&out, 0).score < d.cfg.min_feature_score);
    assert_eq!(out.featured, Some(0));
}

#[test]
fn a_game_at_0x_is_the_last_resort() {
    let mut cfg = favorite("college_football:ha");
    cfg.user.must_feature_close_late = true;
    let cfg = with(cfg, &[], &[("college_football:ha", 0.0)]);
    // A favorite's close and late game would win, and the must-feature setting would force it.
    let s = slate_of(vec![close_late("a"), quiet("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(cfg.clone());
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(1));
    assert_eq!(row(&out, 0).score, 0.0);
    for t in (1_000..=60_000).step_by(1_000) {
        assert_eq!(d.tick(t, &s, &cands).featured, Some(1), "t={t}");
    }
    // Even a game in garbage time comes before it.
    let s = slate_of(vec![close_late("a"), blowout("c")]);
    let cands = vec![cand(0, "a"), cand(1, "c")];
    assert_eq!(
        Director::new(cfg.clone()).tick(0, &s, &cands).featured,
        Some(1)
    );
    // With nothing else on it is still featured: the screen is never empty.
    let mut cands = vec![cand(0, "a"), cand(1, "c")];
    cands[1].break_state = BreakState::Break;
    let mut d = Director::new(cfg);
    let out = d.tick(0, &s, &cands);
    assert_eq!(out.featured, Some(0));
    let dwell = out.dwell.unwrap();
    assert!(
        dwell.pressure.is_finite() && dwell.barrier == 0.0,
        "{dwell:?}"
    );
}

#[test]
fn a_featured_game_set_to_0x_gives_way_to_any_game_worth_featuring() {
    let s = slate_of(vec![red_zone("a"), quiet("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(plain());
    assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
    let home = format!("college_football:{}", s.game("a").unwrap().home.id);
    d.cfg.multipliers = mult(&[], &[(&home, 0.0)]);
    let mut at = None;
    for t in (1_000..=60_000).step_by(1_000) {
        if d.tick(t, &s, &cands).featured == Some(1) {
            at = Some(t);
            break;
        }
    }
    // It waits for play to stop like any other cut, and no longer.
    assert!(
        at.is_some_and(|t| t <= 1_000 + d.cfg.stoppage.max_wait_ms),
        "{at:?}"
    );
}

#[test]
fn a_pin_and_a_click_win_over_0x() {
    let s = slate_of(vec![close_late("a"), quiet("b")]);
    let cands = vec![cand(0, "a"), cand(1, "b")];
    let mut d = Director::new(with(plain(), &[], &[("college_football:ha", 0.0)]));
    assert_eq!(d.tick(0, &s, &cands).featured, Some(1));
    d.feature(0, 1_000, "a");
    assert_eq!(d.tick(2_000, &s, &cands).featured, Some(0));
    d.toggle_pin(0, 3_000, &s, &cands).unwrap();
    assert_eq!(d.tick(200_000, &s, &cands).featured, Some(0));
}

#[test]
fn a_big_moment_cuts_in_at_any_multiplier_but_0x() {
    let run = |m: f32| {
        let mut s = moment_slate();
        let cands = moment_cands(0);
        let mut d = Director::new(with(
            DirectorConfig::default(),
            &[],
            &[("college_football:hb", m)],
        ));
        assert_eq!(d.tick(0, &s, &cands).featured, Some(0));
        update(&mut s, 10_000, second_quarter("b", 13, 7));
        d.tick(10_000, &s, &cands).featured
    };
    assert_eq!(run(1.0), Some(1));
    assert_eq!(run(0.25), Some(1));
    assert_eq!(run(0.0), Some(0));
}

#[test]
fn a_deciding_situation_in_a_0x_game_is_not_a_big_moment_coming_up() {
    // `moment_next` puts a game on screen alone (Focus) or keeps it in view.
    let mut g = close_late("a");
    g.period = 5;
    g.clock_secs = 0;
    g.situation.goal_to_go = true;
    g.situation.down = Some(1);
    g.situation.yards_to_goal = Some(4);
    let s = slate_of(vec![g, quiet("b")]);
    let cands = vec![cand(1, "b"), cand(0, "a")];
    let next = |cfg| row(&Director::new(cfg).tick(0, &s, &cands), 0).moment_next;
    assert!(next(plain()));
    assert!(!next(with(plain(), &[(CFB, 0.0)], &[])));
}

#[test]
fn the_lookahead_bonus_is_scaled_with_the_rest() {
    let s = drill_slate();
    let mut delayed = cand(1, "d");
    delayed.delay_ms = 45_000;
    let cands = vec![cand(0, "q"), delayed];
    let mut d = Director::new(with(plain(), &[(Sport::ProFootball, 2.0)], &[]));
    d.tick(0, &s, &cands[..1]);
    let out = d.tick(45_000, &s, &cands);
    let b = row(&out, 1).breakdown;
    assert_eq!((b.anticipation, b.situation), (40.0, 85.0));
    assert!(approx(b.total, 250.0), "{b:?}");
    assert!(approx(b.without_anticipation(), 170.0), "{b:?}");
    // A replay discount is scaled too.
    assert!(approx(b.with_content(0.5), 165.0), "{b:?}");
}

#[test]
fn a_fighters_multiplier_counts_while_that_fighter_is_in_the_cage() {
    let bouts = six_bouts();
    let first = format!("mma:{}", bouts[0].fighters[0].id);
    let last = format!("mma:{}", bouts[5].fighters[1].id);
    let g = card_game("card", bouts);
    let of = |key: &str| inputs::user_multiplier(&g, &with(plain(), &[], &[(key, 2.0)]));
    assert_eq!((of(&first), of(&last)), (2.0, 1.0));
}

#[test]
fn a_game_without_a_tile_is_rated_with_the_multiplier() {
    let g = close_late("a");
    let s = slate_of(vec![g.clone()]);
    let rate = |cfg| Director::new(cfg).rate_untiled(&s, &g, 0).0;
    let one = rate(plain());
    assert!(approx(rate(with(plain(), &[(CFB, 2.0)], &[])), one * 2.0));
    assert_eq!(rate(with(plain(), &[(CFB, 0.0)], &[])), 0.0);
}

#[test]
fn every_mix_of_multipliers_keeps_a_full_finite_screen() {
    // The whole demo, with every sport at 0x, at 3x, and with each game's teams mixed.
    let zero: Vec<(Sport, f32)> = EVERY_SPORT.iter().map(|x| (*x, 0.0)).collect();
    let most: Vec<(Sport, f32)> = EVERY_SPORT.iter().map(|x| (*x, 3.0)).collect();
    let steps = [0.0, 0.25, 3.0, 1.0, 0.5, 2.75];
    let keys: Vec<String> = DemoDriver::new(DEMO_SEED, EngineConfig::default())
        .snapshot_at(0)
        .games
        .iter()
        .flat_map(|g| [&g.home, &g.away].map(|t| format!("{}:{}", g.sport.favorite_id(), t.id)))
        .collect();
    let mixed: Vec<(&str, f32)> = keys
        .iter()
        .enumerate()
        .map(|(i, k)| (k.as_str(), steps[i % steps.len()]))
        .collect();
    let all_out: Vec<(&str, f32)> = keys.iter().map(|k| (k.as_str(), 0.0)).collect();
    for m in [
        mult(&zero, &[]),
        mult(&most, &mixed),
        mult(&[], &mixed),
        mult(&most, &all_out),
    ] {
        let mut cfg = EngineConfig::default();
        cfg.director.multipliers = m.clone();
        let mut d = DemoDriver::new(DEMO_SEED, cfg);
        for k in 0..=120u64 {
            let s = d.snapshot_at(k * 2_000);
            assert!(s.featured.is_some(), "{k}: {m:?}");
            assert!(!s.auto_on.is_empty(), "{k}: {m:?}");
            assert!(
                s.scores
                    .iter()
                    .all(|r| r.score.is_finite() && r.score >= 0.0),
                "{k}: {m:?}"
            );
            let dwell = s.dwell.expect("a dwell with a featured game");
            assert!(dwell.pressure_permille <= 1_000 && dwell.barrier.is_finite());
        }
    }
}
