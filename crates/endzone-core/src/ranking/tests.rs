//! The spec's formulas and its section 8 checklist, with expected values worked out by hand.

use super::config::Weights;
use super::*;

const NOW: Millis = 1_797_000_000_000;
const MIN: Millis = 60_000;

fn cfg() -> RankingConfig {
    RankingConfig::default()
}

#[track_caller]
fn near(got: f64, want: f64) {
    assert!((got - want).abs() < 1e-9, "got {got}, want {want}");
}

fn with(mut g: GameInput, change: impl FnOnce(&mut GameInput)) -> GameInput {
    change(&mut g);
    g
}

/// A live regular-season game that just started: 0-0, unranked teams, no win probability.
fn live(id: &str, sport: SportId, league: &str) -> GameInput {
    GameInput {
        game_id: id.into(),
        sport,
        league_id: league.into(),
        status: Phase::Live,
        start_at: Some(NOW - 60 * MIN),
        end_at: None,
        progress: Some(Progress {
            elapsed: 0.0,
            total_regulation: None,
            is_overtime: false,
        }),
        home_score: 0.0,
        away_score: 0.0,
        win_probability_home: None,
        stakes: Stakes::default(),
        special_events: vec![],
        home_team_id: format!("{league}:{id}-home"),
        away_team_id: format!("{league}:{id}-away"),
        undercard_ids: vec![],
    }
}

fn played(g: GameInput, elapsed: f64) -> GameInput {
    with(g, |g| {
        g.progress = Some(Progress {
            elapsed,
            total_regulation: None,
            is_overtime: false,
        })
    })
}

fn overtime(g: GameInput) -> GameInput {
    with(g, |g| {
        g.progress = Some(Progress {
            elapsed: 1_000.0,
            total_regulation: None,
            is_overtime: true,
        })
    })
}

fn scored(g: GameInput, home: f64, away: f64) -> GameInput {
    with(g, |g| {
        g.home_score = home;
        g.away_score = away;
    })
}

fn upcoming(id: &str, league: &str, in_minutes: i64) -> GameInput {
    with(live(id, SportId::Nfl, league), |g| {
        g.status = Phase::Upcoming;
        g.start_at = Some((NOW as i64 + in_minutes * MIN as i64) as Millis);
        g.progress = None;
    })
}

fn finished(id: &str, league: &str, minutes_ago: Millis) -> GameInput {
    with(live(id, SportId::Nfl, league), |g| {
        g.status = Phase::Final;
        g.end_at = Some(NOW - minutes_ago * MIN);
        g.progress = None;
    })
}

fn total(g: &GameInput) -> f64 {
    global_score(g, NOW, &cfg()).total
}

/// The ids in the order this user sees them.
fn order(user: &UserProfile, games: Vec<GameInput>) -> Vec<String> {
    let mut top = TopGames::new(cfg(), user.clone());
    top.score(NOW, vec![], games);
    top.rank(NOW)
        .iter()
        .map(|r| r.game.game_id.clone())
        .collect()
}

fn follows(leagues: &[&str]) -> UserProfile {
    UserProfile {
        followed_league_ids: leagues.iter().map(|l| l.to_string()).collect(),
        ..UserProfile::default()
    }
}

fn favorite(team: &str) -> UserProfile {
    UserProfile {
        favorite_team_ids: BTreeSet::from([team.to_string()]),
        ..UserProfile::default()
    }
}

const SPORTS: [SportId; 9] = [
    SportId::Nfl,
    SportId::Cfb,
    SportId::Nba,
    SportId::Cbb,
    SportId::Soccer,
    SportId::Nhl,
    SportId::Mlb,
    SportId::Tennis,
    SportId::Other,
];

// ---- The config file (spec 4 to 7) ----

/// Retuning `ranking.json` on purpose? Change the number here too.
#[test]
fn the_config_file_holds_the_spec_numbers() {
    let c = cfg();
    assert!((15..=30).contains(&c.refresh_secs));
    assert_eq!(c.candidate_limit, 50);
    let w = |w: &Weights| [w.excitement, w.stakes, w.freshness];
    assert_eq!(w(&c.weights.default), [0.50, 0.30, 0.20]);
    assert_eq!(w(&c.weights.upcoming), [0.0, 0.65, 0.35]);
    let e = &c.excitement;
    assert_eq!([e.base, e.progress, e.max], [0.25, 0.75, 1.2]);
    assert_eq!([e.overtime_progress, e.event_bonus_cap], [1.25, 0.25]);
    let s = &c.stakes;
    assert_eq!(
        [s.stage_weight, s.quality_weight, s.upset_weight],
        [0.50, 0.35, 0.15]
    );
    assert_eq!([s.upset_after_progress, s.unranked_norm], [0.5, 0.5]);
    let f = &c.freshness;
    assert_eq!([f.live, f.soon, f.later, f.beyond], [1.0, 0.60, 0.15, 0.10]);
    assert_eq!([f.soon_min, f.later_min], [15.0, 360.0]);
    assert_eq!(
        [f.final_start, f.final_decay_min, f.final_window_min],
        [0.50, 20.0, 60.0]
    );
    let p = &c.personal;
    assert_eq!(
        [p.followed_league, p.recent_league, p.ignored_sport],
        [1.30, 1.10, 0.80]
    );
    assert_eq!(
        [p.favorite_live, p.favorite_upcoming, p.favorite_final],
        [1.50, 0.80, 0.50]
    );
    assert_eq!(
        [p.favorite_upcoming_min, p.favorite_final_min],
        [180.0, 60.0]
    );
    assert_eq!((c.diversity.max_run, c.diversity.penalty), (3, 0.05));

    use SpecialEvent::*;
    type Events = &'static [(SpecialEvent, f64)];
    let football: Events = &[(RedZoneLate, 0.15), (TwoMinDrill, 0.10)];
    let hoops: Events = &[(LeadChangeFinal2m, 0.15)];
    let table: [(SportId, Option<f64>, f64, Events); 9] = [
        (SportId::Nfl, Some(60.0), 8.0, football),
        (SportId::Cfb, Some(60.0), 8.0, football),
        (SportId::Nba, Some(48.0), 9.0, hoops),
        (SportId::Cbb, Some(40.0), 9.0, hoops),
        (
            SportId::Soccer,
            Some(90.0),
            1.2,
            &[(PenaltyKick, 0.20), (RedCard, 0.10), (StoppageTime, 0.10)],
        ),
        (
            SportId::Nhl,
            Some(60.0),
            1.5,
            &[(EmptyNet, 0.15), (LatePowerPlay, 0.10)],
        ),
        (
            SportId::Mlb,
            Some(54.0),
            2.5,
            &[(BasesLoaded, 0.15), (NoHitterWatch, 0.20)],
        ),
        (
            SportId::Tennis,
            None,
            1.0,
            &[(MatchPoint, 0.20), (FinalSetTiebreak, 0.20)],
        ),
        (SportId::Other, Some(1.0), 1.0, &[(Custom, 0.10)]),
    ];
    for (sport, regulation, sigma, events) in table {
        let r = c.sports.of(sport);
        assert_eq!(r.total_regulation, regulation, "{sport:?}");
        assert_eq!(r.close_margin, sigma, "{sport:?}");
        assert_eq!(r.event_bonus, events.iter().copied().collect(), "{sport:?}");
        // An empty title would match every headline.
        assert!(r.title_round.iter().all(|t| !t.trim().is_empty()));
    }
    for (stage, value) in STAGES {
        assert_eq!(c.stakes.stages.of(stage), value);
    }
}

const STAGES: [(Stage, f64); 5] = [
    (Stage::Preseason, 0.10),
    (Stage::Regular, 0.30),
    (Stage::PlayoffImplications, 0.70),
    (Stage::Postseason, 0.85),
    (Stage::Championship, 1.00),
];

#[test]
fn a_missing_sport_or_a_misspelled_key_does_not_load() {
    let shipped: serde_json::Value = serde_json::from_str(include_str!("ranking.json")).unwrap();
    let loads = |change: fn(&mut serde_json::Value)| {
        let mut v = shipped.clone();
        change(&mut v);
        serde_json::from_value::<RankingConfig>(v).is_ok()
    };
    assert!(loads(|_| {}));
    assert!(!loads(|v| {
        v["sports"].as_object_mut().unwrap().remove("nhl");
    }));
    assert!(!loads(|v| {
        v["sports"]["nfl"]["event_bonus"]["red_zone"] = 0.15.into();
    }));
    assert!(!loads(|v| v["diversity"]["penalties"] = 0.05.into()));
}

// ---- 5.1 Live excitement ----

#[test]
fn progress_stops_at_regulation_and_overtime_is_a_fixed_value() {
    let c = cfg();
    let nba = || live("g", SportId::Nba, "nba");
    let p = |elapsed: f64| progress(&played(nba(), elapsed), &c);
    near(p(0.0), 0.0);
    near(p(12.0), 0.25);
    near(p(48.0), 1.0);
    near(p(4_800.0), 1.0);
    near(p(-5.0), 0.0);
    // 1,000 minutes elapsed, and still 1.25.
    near(progress(&overtime(nba()), &c), 1.25);
}

#[test]
fn closeness_is_the_win_probability_when_there_is_one() {
    let c = cfg();
    // A 35-point gap that the win probability overrules.
    let by_wp = |wp: f64| {
        closeness(
            &with(scored(live("g", SportId::Nfl, "nfl"), 35.0, 0.0), |g| {
                g.win_probability_home = Some(wp)
            }),
            &c,
        )
    };
    near(by_wp(0.5), 1.0);
    near(by_wp(0.8), 0.4);
    near(by_wp(0.2), 0.4);
    near(by_wp(0.0), 0.0);
    near(by_wp(1.0), 0.0);
    // Not a number is the same as missing.
    near(by_wp(f64::NAN), (-(35.0f64 / 8.0).powi(2)).exp());
}

#[test]
fn closeness_falls_back_to_the_score_gap_and_the_sports_own_margin() {
    let c = cfg();
    for sport in SPORTS {
        let sigma = c.sports.of(sport).close_margin;
        let by_gap =
            |home: f64, away: f64| closeness(&scored(live("g", sport, "l"), home, away), &c);
        near(by_gap(3.0, 3.0), 1.0);
        near(by_gap(sigma, 0.0), 0.367_879_441_171_442_3);
        near(by_gap(0.0, 2.0 * sigma), 0.018_315_638_888_734_18);
    }
    // One goal is a much bigger gap than one point.
    let gap = |sport| closeness(&scored(live("g", sport, "l"), 1.0, 0.0), &c);
    assert!(gap(SportId::Soccer) < 0.51 && gap(SportId::Nba) > 0.98);
}

#[test]
fn excitement_grows_late_and_is_capped() {
    let c = cfg();
    let nfl = || live("g", SportId::Nfl, "nfl");
    let e = |g: GameInput| excitement(&g, &c);
    // Tied: 0.25 + 0.75 * P^2.
    near(e(nfl()), 0.25);
    near(e(played(nfl(), 30.0)), 0.4375);
    near(e(played(nfl(), 60.0)), 1.0);
    // 0.25 + 0.75 * 1.5625 = 1.42, over the cap.
    near(e(overtime(nfl())), 1.2);
    // One score behind at the half: 0.4375 / e.
    near(
        e(scored(played(nfl(), 30.0), 0.0, 8.0)),
        0.4375 * 0.367_879_441_171_442_3,
    );
    let with_events = |elapsed: f64, events: &[SpecialEvent]| {
        e(with(played(nfl(), elapsed), |g| {
            g.special_events = events.to_vec()
        }))
    };
    use SpecialEvent::{RedZoneLate, TwoMinDrill};
    near(with_events(30.0, &[RedZoneLate]), 0.5875);
    near(with_events(30.0, &[RedZoneLate, TwoMinDrill]), 0.6875);
    // 1.0 + 0.25, over the cap.
    near(with_events(60.0, &[RedZoneLate, TwoMinDrill]), 1.2);
}

#[test]
fn event_bonuses_belong_to_their_sport_and_stop_at_a_quarter() {
    let c = cfg();
    use SpecialEvent::*;
    let all = [
        RedZoneLate,
        TwoMinDrill,
        LeadChangeFinal2m,
        PenaltyKick,
        RedCard,
        StoppageTime,
        EmptyNet,
        LatePowerPlay,
        BasesLoaded,
        NoHitterWatch,
        MatchPoint,
        FinalSetTiebreak,
        Custom,
    ];
    for sport in SPORTS {
        let e = |events: &[SpecialEvent]| {
            excitement(
                &with(live("g", sport, "l"), |g| {
                    g.special_events = events.to_vec()
                }),
                &c,
            )
        };
        let own = &c.sports.of(sport).event_bonus;
        for event in all {
            near(e(&[event]), 0.25 + own.get(&event).unwrap_or(&0.0));
        }
        near(e(&all), 0.25 + own.values().sum::<f64>().min(0.25));
    }
}

#[test]
fn only_a_live_game_the_picture_has_shown_is_exciting() {
    let c = cfg();
    let close = || overtime(live("g", SportId::Nfl, "nfl"));
    near(excitement(&close(), &c), 1.2);
    for status in [Phase::Upcoming, Phase::Final] {
        near(excitement(&with(close(), |g| g.status = status), &c), 0.0);
    }
    near(excitement(&with(close(), |g| g.progress = None), &c), 0.0);
}

// ---- 5.2 Stakes ----

#[test]
fn stakes_weigh_the_stage_and_the_teams() {
    let c = cfg();
    let s = |stakes: Stakes| {
        super::stakes(
            &with(live("g", SportId::Nfl, "nfl"), |g| g.stakes = stakes),
            &c,
        )
    };
    // Unranked teams count as 0.5 each: 0.35 * 0.5 = 0.175.
    for (stage, value) in STAGES {
        near(
            s(Stakes {
                stage,
                ..Stakes::default()
            }),
            0.5 * value + 0.175,
        );
    }
    let ranked = |home, away| {
        s(Stakes {
            home_rank_norm: home,
            away_rank_norm: away,
            ..Stakes::default()
        })
    };
    near(ranked(Some(1.0), Some(1.0)), 0.15 + 0.35);
    // The best team at home to an unranked one: (1.0 + 0.5) / 2.
    near(ranked(Some(1.0), None), 0.15 + 0.35 * 0.75);
    near(ranked(None, Some(0.52)), 0.15 + 0.35 * 0.51);
}

#[test]
fn an_upset_counts_only_live_past_halfway_and_not_behind() {
    let c = cfg();
    let upset = |elapsed: f64, status: Phase, ahead_or_tied: bool| {
        let g = with(played(live("g", SportId::Nfl, "nfl"), elapsed), |g| {
            g.status = status;
            g.stakes.pregame_underdog_gap = 0.6;
            g.stakes.is_underdog_leading_or_tied = ahead_or_tied;
        });
        super::stakes(&g, &c) - 0.325
    };
    near(upset(31.0, Phase::Live, true), 0.15 * 0.6);
    near(upset(30.0, Phase::Live, true), 0.0);
    near(upset(31.0, Phase::Live, false), 0.0);
    near(upset(60.0, Phase::Final, true), 0.0);
    near(upset(60.0, Phase::Upcoming, true), 0.0);
}

// ---- 5.3 Freshness ----

#[test]
fn freshness_follows_the_clock() {
    let c = cfg();
    let t = |g: GameInput| freshness(&g, NOW, &c);
    near(t(live("g", SportId::Nfl, "nfl")), 1.0);
    let starts_in = |m: i64| t(upcoming("g", "nfl", m));
    near(starts_in(-20), 0.60);
    near(starts_in(0), 0.60);
    near(starts_in(15), 0.60);
    // Straight line from 0.60 at 15 min to 0.15 at 360 min.
    near(starts_in(130), 0.45);
    near(starts_in(245), 0.30);
    near(starts_in(360), 0.15);
    near(starts_in(361), 0.10);
    near(
        t(with(upcoming("g", "nfl", 5), |g| g.start_at = None)),
        0.10,
    );
    let ended = |m: Millis| t(finished("g", "nfl", m));
    near(ended(0), 0.50);
    near(ended(20), 0.50 * 0.367_879_441_171_442_3);
    near(ended(60), 0.50 * (-3.0f64).exp());
    near(ended(61), 0.0);
    near(t(with(finished("g", "nfl", 5), |g| g.end_at = None)), 0.0);
}

// ---- 4 The global score ----

#[test]
fn the_parts_are_weighed_by_status() {
    // Tied at the half: E 0.4375, S 0.325, T 1.
    near(
        total(&played(live("g", SportId::Nfl, "nfl"), 30.0)),
        0.5 * 0.4375 + 0.3 * 0.325 + 0.2,
    );
    // Upcoming in 10 min: S 0.325 and T 0.60 share the whole weight.
    near(total(&upcoming("g", "nfl", 10)), 0.65 * 0.325 + 0.35 * 0.60);
    // A final keeps the default weights with no excitement.
    near(total(&finished("g", "nfl", 0)), 0.3 * 0.325 + 0.2 * 0.50);
}

#[test]
fn no_board_leaves_the_scale() {
    let c = cfg();
    let best = Stakes {
        stage: Stage::Championship,
        home_rank_norm: Some(1.0),
        away_rank_norm: Some(1.0),
        pregame_underdog_gap: 1.0,
        is_underdog_leading_or_tied: true,
    };
    for sport in SPORTS {
        let all: Vec<SpecialEvent> = c.sports.of(sport).event_bonus.keys().copied().collect();
        for wp in [None, Some(0.0), Some(0.5), Some(1.0)] {
            for (elapsed, ot) in [(0.0, false), (0.4, false), (1e6, false), (1e6, true)] {
                for home_score in [0.0, 1.0, 90.0] {
                    for stakes in [Stakes::default(), best] {
                        let g = with(live("g", sport, "l"), |g| {
                            g.progress = Some(Progress {
                                elapsed,
                                total_regulation: None,
                                is_overtime: ot,
                            });
                            g.win_probability_home = wp;
                            g.home_score = home_score;
                            g.stakes = stakes;
                            g.special_events = all.clone();
                        });
                        let s = global_score(&g, NOW, &c);
                        assert!((0.0..=1.2).contains(&s.excitement), "{s:?}");
                        assert!((0.0..=1.0 + 1e-9).contains(&s.stakes), "{s:?}");
                        assert!((0.0..=1.0).contains(&s.freshness), "{s:?}");
                        assert!((0.0..=1.1 + 1e-9).contains(&s.total), "{s:?}");
                    }
                }
            }
        }
    }
}

#[test]
fn tennis_and_other_sports_need_no_board() {
    let c = cfg();
    // Two sets each in a best of five, match point: the match brings its own length.
    let tennis = with(live("t", SportId::Tennis, "tour"), |g| {
        g.progress = Some(Progress {
            elapsed: 4.0,
            total_regulation: Some(5.0),
            is_overtime: false,
        });
        g.home_score = 2.0;
        g.away_score = 2.0;
        g.special_events = vec![SpecialEvent::MatchPoint];
    });
    near(excitement(&tennis, &c), 0.25 + 0.75 * 0.64 + 0.20);
    // Without a length there is no progress, not a division by zero.
    near(progress(&played(tennis, 4.0), &c), 0.0);
    // Anything else runs on a clock from 0 to 1, by win probability when there is one.
    let other = played(live("o", SportId::Other, "misc"), 0.5);
    near(
        excitement(
            &with(other.clone(), |g| g.win_probability_home = Some(0.6)),
            &c,
        ),
        0.8 * 0.4375,
    );
    near(
        excitement(&scored(other, 1.0, 0.0), &c),
        0.4375 * 0.367_879_441_171_442_3,
    );
}

// ---- 5.4 Personalization ----

#[test]
fn leagues_and_sports_scale_the_score() {
    let c = cfg();
    let g = live("g", SportId::Nhl, "nhl");
    let score = |followed: bool, recent: bool, ignored: bool| {
        let leagues = |on: bool| on.then(|| "nhl".to_string()).into_iter().collect();
        let user = UserProfile {
            followed_league_ids: leagues(followed),
            recently_engaged_league_ids: leagues(recent),
            ignored_sport_ids: ignored.then_some(SportId::Nhl).into_iter().collect(),
            ..UserProfile::default()
        };
        final_score(&g, 0.5, &user, NOW, &c)
    };
    near(score(false, false, false), 0.5);
    near(score(true, false, false), 0.65);
    near(score(false, true, false), 0.55);
    // Followed wins over recent; they do not stack.
    near(score(true, true, false), 0.65);
    near(score(false, false, true), 0.40);
    near(score(true, false, true), 0.52);
    // Someone else's league and sport change nothing.
    let other = UserProfile {
        ignored_sport_ids: BTreeSet::from([SportId::Mlb]),
        ..follows(&["mlb"])
    };
    near(final_score(&g, 0.5, &other, NOW, &c), 0.5);
}

#[test]
fn a_favorite_team_is_boosted_by_what_its_game_is_doing() {
    let c = cfg();
    let boost = |g: &GameInput, team: &str| final_score(g, 0.5, &favorite(team), NOW, &c) - 0.5;
    let game = live("g", SportId::Nfl, "nfl");
    near(boost(&game, "nfl:g-home"), 1.50);
    near(boost(&game, "nfl:g-away"), 1.50);
    // The same team number in another league is another team.
    near(boost(&game, "mlb:g-home"), 0.0);
    let up = |m: i64| boost(&upcoming("g", "nfl", m), "nfl:g-home");
    near(up(10), 0.80);
    near(up(180), 0.80);
    near(up(181), 0.0);
    near(
        boost(
            &with(upcoming("g", "nfl", 10), |g| g.start_at = None),
            "nfl:g-home",
        ),
        0.0,
    );
    let done = |m: Millis| boost(&finished("g", "nfl", m), "nfl:g-away");
    near(done(0), 0.50);
    near(done(60), 0.50);
    near(done(61), 0.0);
    // The boost is added after the league multiplier, not scaled by it.
    let both = UserProfile {
        followed_league_ids: BTreeSet::from(["nfl".to_string()]),
        ..favorite("nfl:g-home")
    };
    near(final_score(&game, 0.5, &both, NOW, &c), 0.65 + 1.50);
}

// ---- 2 Candidates ----

#[test]
fn candidates_are_the_best_fifty_and_everything_the_user_follows() {
    let mut games: Vec<GameInput> = (0..60)
        .map(|i| live(&format!("live{i:02}"), SportId::Cfb, "cfb"))
        .collect();
    games.push(upcoming("starred", "nba", 900));
    games.push(upcoming("followed", "nhl", 900));
    games.push(upcoming("neither", "mlb", 900));
    let none = order(&UserProfile::default(), games.clone());
    assert_eq!(none.len(), 50);
    assert!(none.iter().all(|id| id.starts_with("live")));
    let user = UserProfile {
        followed_league_ids: BTreeSet::from(["nhl".to_string()]),
        ..favorite("nba:starred-away")
    };
    let mine = order(&user, games);
    assert_eq!(mine.len(), 52);
    assert!(mine.contains(&"starred".to_string()) && mine.contains(&"followed".to_string()));
    assert!(!mine.contains(&"neither".to_string()));
}

#[test]
fn only_a_recent_final_has_a_place() {
    let games = vec![
        finished("just", "nfl", 5),
        finished("edge", "nfl", 60),
        finished("old", "nfl", 61),
        with(finished("unknown", "nfl", 5), |g| g.end_at = None),
    ];
    assert_eq!(order(&UserProfile::default(), games), ["just", "edge"]);
}

// ---- 7 Diversity ----

/// Run the diversity pass over `(league, score)` rows, best first. A row's id is its league and
/// its place in that league.
fn spread(user: &UserProfile, rows: &[(&str, f64)]) -> Vec<String> {
    let games: Vec<GameInput> = rows
        .iter()
        .enumerate()
        .map(|(i, (league, _))| {
            let nth = rows[..=i].iter().filter(|(l, _)| l == league).count();
            live(&format!("{league}{nth}"), SportId::Other, league)
        })
        .collect();
    let sorted = games
        .iter()
        .zip(rows)
        .map(|(game, (_, score))| Ranked {
            game,
            score: *score,
        })
        .collect();
    spread_leagues(sorted, user, &cfg().diversity)
        .iter()
        .map(|r| r.game.game_id.clone())
        .collect()
}

#[test]
fn a_fourth_game_in_a_row_gives_way_to_a_close_one_from_another_league() {
    let rows = [
        ("a", 0.90),
        ("a", 0.89),
        ("a", 0.88),
        ("a", 0.87),
        ("a", 0.86),
        ("b", 0.84),
    ];
    let nobody = UserProfile::default();
    // b1 is within a step of a4, so it goes first. a4 and a5 then start a new run.
    assert_eq!(spread(&nobody, &rows), ["a1", "a2", "a3", "b1", "a4", "a5"]);
    // Following the league turns it off.
    assert_eq!(
        spread(&follows(&["a"]), &rows),
        ["a1", "a2", "a3", "a4", "a5", "b1"]
    );
    // Following the other league does not.
    assert_eq!(
        spread(&follows(&["b"]), &rows),
        ["a1", "a2", "a3", "b1", "a4", "a5"]
    );
    // Three in a row is fine.
    assert_eq!(
        spread(
            &nobody,
            &[("a", 0.90), ("a", 0.89), ("a", 0.88), ("b", 0.87)]
        ),
        ["a1", "a2", "a3", "b1"]
    );
}

#[test]
fn the_penalty_grows_with_the_run_and_is_not_charged_twice() {
    let nobody = UserProfile::default();
    // b1 is 0.08 behind: one step does not reach it, two do.
    let rows = [
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("b", 0.82),
    ];
    assert_eq!(spread(&nobody, &rows), ["a1", "a2", "a3", "a4", "b1", "a5"]);
    // Nothing else is close, so the league keeps its places and its order.
    let rows = [
        ("a", 0.90),
        ("a", 0.89),
        ("a", 0.88),
        ("a", 0.87),
        ("a", 0.86),
        ("a", 0.85),
        ("b", 0.10),
    ];
    assert_eq!(
        spread(&nobody, &rows),
        ["a1", "a2", "a3", "a4", "a5", "a6", "b1"]
    );
    // b1 breaks the run. a4 and a5 start a new one that is too short to give way, so they stay
    // ahead of c1.
    let rows = [
        ("a", 0.90),
        ("a", 0.89),
        ("a", 0.88),
        ("a", 0.87),
        ("a", 0.86),
        ("b", 0.84),
        ("c", 0.80),
    ];
    assert_eq!(
        spread(&nobody, &rows),
        ["a1", "a2", "a3", "b1", "a4", "a5", "c1"]
    );
}

/// Dec 22 audit E3: a5 went before a4, because a4 moved down and a5 was then placed in full.
#[test]
fn a_league_keeps_its_own_order_when_another_game_moves_up() {
    let nobody = UserProfile::default();
    let rows = [
        ("a", 0.90),
        ("a", 0.89),
        ("a", 0.88),
        ("a", 0.87),
        ("b", 0.86),
        ("a", 0.85),
    ];
    assert_eq!(spread(&nobody, &rows), ["a1", "a2", "a3", "b1", "a4", "a5"]);
    // Two long runs side by side: each gives way in turn, and neither league is shuffled.
    let rows = [
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("a", 0.90),
        ("b", 0.88),
        ("b", 0.88),
        ("c", 0.87),
    ];
    assert_eq!(
        spread(&nobody, &rows),
        ["a1", "a2", "a3", "b1", "a4", "a5", "b2", "c1"]
    );
}

#[test]
fn a_game_exactly_one_step_behind_does_not_move_up() {
    // Halves and quarters, so the step is exact.
    let cfg = DiversityConfig {
        max_run: 1,
        penalty: 0.25,
    };
    let games = [
        live("a1", SportId::Other, "a"),
        live("a2", SportId::Other, "a"),
        live("b1", SportId::Other, "b"),
    ];
    let order = |b: f64| -> Vec<&str> {
        let sorted = games
            .iter()
            .zip([1.0, 1.0, b])
            .map(|(game, score)| Ranked { game, score })
            .collect();
        spread_leagues(sorted, &UserProfile::default(), &cfg)
            .iter()
            .map(|r| r.game.game_id.as_str())
            .collect()
    };
    assert_eq!(order(0.75), ["a1", "a2", "b1"]);
    assert_eq!(order(0.875), ["a1", "b1", "a2"]);
    assert!(spread(&UserProfile::default(), &[]).is_empty());
}

/// Dec 22 audit E1: five games about to start took 0.15 off a close live game, so a rout led.
#[test]
fn upcoming_games_do_not_count_toward_a_live_run() {
    let mut games: Vec<GameInput> = (1..=5)
        .map(|i| upcoming(&format!("soon{i}"), "cbb", 10))
        .collect();
    games.push(scored(
        played(live("close", SportId::Cbb, "cbb"), 10.0),
        34.0,
        30.0,
    ));
    games.push(scored(
        played(live("rout", SportId::Nba, "nba"), 40.0),
        110.0,
        70.0,
    ));
    let in_play = |user: &UserProfile| -> Vec<String> {
        order(user, games.clone())
            .into_iter()
            .filter(|id| !id.starts_with("soon"))
            .collect()
    };
    assert_eq!(in_play(&UserProfile::default()), ["close", "rout"]);
    // Following a league that is not on the board, or the close game's own, changes nothing.
    assert_eq!(in_play(&follows(&["nhl"])), ["close", "rout"]);
    assert_eq!(in_play(&follows(&["cbb"])), ["close", "rout"]);
}

/// The ids in this phase, in the order this user sees them.
fn order_in(user: &UserProfile, games: &[GameInput], phase: Phase) -> Vec<String> {
    let ids: Vec<&str> = games
        .iter()
        .filter(|g| g.status == phase)
        .map(|g| g.game_id.as_str())
        .collect();
    order(user, games.to_vec())
        .into_iter()
        .filter(|id| ids.contains(&id.as_str()))
        .collect()
}

#[test]
fn each_phase_has_its_own_run() {
    let nobody = UserProfile::default();
    // Four of one league and one close behind from another, in every phase at once. The start,
    // the end and the clock are what puts them in this order.
    let mut games = Vec::new();
    for i in 1..=4u8 {
        games.push(played(
            live(&format!("on-a{i}"), SportId::Nba, "nba"),
            20.0 - f64::from(i),
        ));
        games.push(upcoming(&format!("soon-a{i}"), "nba", 15 + i64::from(i)));
        games.push(finished(&format!("done-a{i}"), "nba", Millis::from(i)));
    }
    games.push(played(live("on-b1", SportId::Nba, "nhl"), 15.0));
    games.push(upcoming("soon-b1", "nhl", 21));
    games.push(finished("done-b1", "nhl", 5));
    for (phase, name) in [
        (Phase::Live, "on"),
        (Phase::Upcoming, "soon"),
        (Phase::Final, "done"),
    ] {
        let want = |ids: [&str; 5]| ids.map(|id| format!("{name}-{id}"));
        // The run is broken up inside each phase, by that phase's own games.
        assert_eq!(
            order_in(&nobody, &games, phase),
            want(["a1", "a2", "a3", "b1", "a4"]),
            "{name}"
        );
        // A followed league keeps its run.
        assert_eq!(
            order_in(&follows(&["nba"]), &games, phase),
            want(["a1", "a2", "a3", "a4", "b1"]),
            "{name}, followed"
        );
        // Each phase comes out the same with the other two gone.
        let alone: Vec<GameInput> = games
            .iter()
            .filter(|g| g.status == phase)
            .cloned()
            .collect();
        assert_eq!(
            order_in(&nobody, &games, phase),
            order(&nobody, alone),
            "{name}, alone"
        );
    }
}

#[test]
fn one_league_alone_keeps_its_order() {
    let games: Vec<GameInput> = (0..50)
        .map(|i| {
            with(live(&format!("g{i:02}"), SportId::Nfl, "nfl"), |g| {
                g.win_probability_home = Some(0.5 + f64::from(i) * 0.01)
            })
        })
        .collect();
    let want: Vec<String> = games.iter().map(|g| g.game_id.clone()).collect();
    let reversed = games.into_iter().rev().collect();
    assert_eq!(order(&UserProfile::default(), reversed), want);
}

// ---- 8 The checklist ----

/// The strongest game the scale allows for someone else's teams: a tied title game in overtime
/// between the two best teams, in a league the user follows.
fn best_possible() -> GameInput {
    with(overtime(live("title", SportId::Nfl, "nfl")), |g| {
        g.stakes = Stakes {
            stage: Stage::Championship,
            home_rank_norm: Some(1.0),
            away_rank_norm: Some(1.0),
            pregame_underdog_gap: 1.0,
            is_underdog_leading_or_tied: true,
        }
    })
}

#[test]
fn a_live_favorite_in_a_close_game_ranks_first() {
    let mine = scored(played(live("mine", SportId::Nba, "nba"), 40.0), 98.0, 96.0);
    let user = UserProfile {
        followed_league_ids: BTreeSet::from(["nfl".to_string()]),
        ..favorite("nba:mine-home")
    };
    let games = vec![
        best_possible(),
        upcoming("soon", "nfl", 5),
        finished("done", "nfl", 1),
        mine.clone(),
    ];
    assert_eq!(order(&user, games.clone())[0], "mine");
    // Without the favorite the title game leads, so it is the boost that decides.
    assert_eq!(order(&follows(&["nfl"]), games)[0], "title");
}

#[test]
fn a_close_fourth_quarter_beats_a_first_quarter_with_the_same_gap() {
    let nba =
        |id: &str, elapsed: f64| scored(played(live(id, SportId::Nba, "nba"), elapsed), 53.0, 50.0);
    // Five minutes left in the 4th against six minutes into the 1st, both 3 points apart.
    let (late, early) = (nba("q4", 43.0), nba("q1", 6.0));
    assert_eq!(
        order(&UserProfile::default(), vec![early.clone(), late.clone()]),
        ["q4", "q1"]
    );
    // By hand: closeness e^-(1/9) = 0.894839; E = 0.894839 * (0.25 + 0.75 * P^2).
    let c = cfg();
    assert!((excitement(&late, &c) - 0.762_303).abs() < 1e-6);
    assert!((excitement(&early, &c) - 0.234_196).abs() < 1e-6);
}

#[test]
fn a_championship_overtime_beats_a_regular_season_blowout() {
    let title = with(overtime(live("title", SportId::Cbb, "cbb")), |g| {
        g.stakes.stage = Stage::Championship
    });
    // Two top teams, late, 40 apart.
    let blowout = with(
        scored(played(live("rout", SportId::Cbb, "cbb"), 38.0), 90.0, 50.0),
        |g| {
            g.stakes.home_rank_norm = Some(1.0);
            g.stakes.away_rank_norm = Some(0.98);
        },
    );
    assert_eq!(
        order(&UserProfile::default(), vec![blowout, title]),
        ["title", "rout"]
    );
}

#[test]
fn a_finished_game_falls_below_live_games_within_twenty_minutes() {
    // The dullest live game of a regular season: a rout with nothing left in it.
    let rout = || {
        with(played(live("rout", SportId::Nfl, "nfl"), 55.0), |g| {
            g.win_probability_home = Some(1.0)
        })
    };
    // Against it, the biggest final there is.
    let title = |minutes_ago: Millis| {
        with(finished("title", "nfl", minutes_ago), |g| {
            g.stakes.stage = Stage::Championship;
            g.stakes.home_rank_norm = Some(1.0);
            g.stakes.away_rank_norm = Some(1.0);
        })
    };
    let first = |minutes_ago| {
        order(&UserProfile::default(), vec![rout(), title(minutes_ago)]).swap_remove(0)
    };
    assert_eq!(first(0), "title");
    assert_eq!(first(15), "title");
    assert_eq!(first(20), "rout");
    // An ordinary final is below every live game from the start.
    assert_eq!(
        order(
            &UserProfile::default(),
            vec![finished("done", "nfl", 0), rout()]
        ),
        ["rout", "done"]
    );
}

// ---- The cached global layer ----

fn key(id: &str) -> SlateKey {
    SlateKey {
        game_id: id.into(),
        status: Phase::Live,
        score_pending: false,
        at: NOW,
    }
}

#[test]
fn global_scores_are_kept_until_the_refresh_or_a_slate_change() {
    let mut top = TopGames::new(cfg(), UserProfile::default());
    let slate = vec![key("a")];
    assert!(!top.is_current(NOW, &slate), "nothing scored yet");
    top.score(NOW, slate.clone(), vec![live("a", SportId::Nfl, "nfl")]);
    assert!(top.is_current(NOW, &slate));
    assert!(top.is_current(NOW + 14_999, &slate));
    assert!(!top.is_current(NOW + 15_000, &slate));
    // The clock went back (the demo loop starts again).
    assert!(!top.is_current(NOW - 1, &slate));
    // The picture moves on with the clock.
    let later = SlateKey {
        at: NOW + 5_000,
        ..key("a")
    };
    assert!(top.is_current(NOW + 5_000, &[later]));
    // A new game, one that is gone, one that ended, and a picture that went back do not wait.
    assert!(!top.is_current(NOW, &[key("a"), key("b")]));
    assert!(!top.is_current(NOW, &[]));
    assert!(!top.is_current(NOW, &[key("b")]));
    for change in [
        |k: &mut SlateKey| k.status = Phase::Final,
        |k: &mut SlateKey| k.score_pending = true,
        |k: &mut SlateKey| k.at -= 1,
    ] {
        let mut k = key("a");
        change(&mut k);
        assert!(!top.is_current(NOW, &[k]));
    }
    // New settings start over.
    top.configure(cfg(), follows(&["nfl"]));
    assert!(!top.is_current(NOW, &slate));
}

#[test]
fn equal_games_keep_one_order() {
    let games = || {
        vec!["c", "a", "b"]
            .into_iter()
            .map(|id| live(id, SportId::Nhl, "nhl"))
    };
    let nobody = UserProfile::default();
    assert_eq!(order(&nobody, games().collect()), ["a", "b", "c"]);
    assert_eq!(order(&nobody, games().rev().collect()), ["a", "b", "c"]);
}
