//! From EndZone's scoreboard to the spec's Game object (spec section 3).
//!
//! ADR-017: what no feed carries keeps the spec's neutral value and is never guessed: penalty
//! kicks, empty nets, power plays and playoff implications (docs/OPEN_QUESTIONS.md). Late, two
//! minutes, one score and the no-hit watch are the director's own thresholds, so they mean one
//! thing in the app. See docs/adrs/017-top-game-ranking.md.

use super::config::{SportRules, StakesConfig};
use super::{
    GameInput, Phase, Progress, RankingConfig, SlateKey, SpecialEvent, SportId, Stage, Stakes,
};
use crate::data::slate::Slate;
use crate::director::{inputs, DirectorConfig};
use crate::fight::Billing;
use crate::model::{Game, GameStatus, InningHalf, Millis, SeasonType, Side, Sport};

/// What the screen shows of a game. A stream that runs behind the feed shows an older board, and
/// the ranking reads that same board, so the order never gives a score away.
#[derive(Debug, Clone, Copy)]
pub struct Shown<'a> {
    pub game: &'a Game,
    /// The status on screen. A halftime or a final still reads as in progress while the score is
    /// pending.
    pub status: GameStatus,
    /// The feed's score has not reached the picture yet.
    pub score_pending: bool,
    /// The moment of the feed the picture has reached.
    pub at: Millis,
}

impl Shown<'_> {
    /// `None` when the game is not ranked.
    pub fn key(&self) -> Option<SlateKey> {
        Some(SlateKey {
            game_id: self.game.id.clone(),
            status: Phase::of(self.status)?,
            score_pending: self.score_pending,
            at: self.at,
        })
    }
}

/// A team's id in the ranking. ESPN reuses team numbers across leagues, so the league is part of
/// it. The same form as [`crate::director::config::FavoriteTeamRef::key`].
pub fn team_key(sport: Sport, team_id: &str) -> String {
    format!("{}:{team_id}", sport.favorite_id())
}

/// The spec's Game object for what the screen shows. `None` when the game is not ranked.
pub fn game_input(
    shown: &Shown<'_>,
    slate: &Slate,
    director: &DirectorConfig,
    cfg: &RankingConfig,
) -> Option<GameInput> {
    let g = shown.game;
    let status = Phase::of(shown.status)?;
    let sport = SportId::from(g.sport);
    // How the game is going counts only once the picture has shown it.
    let known = status == Phase::Live && !shown.score_pending;
    Some(GameInput {
        game_id: g.id.clone(),
        sport,
        league_id: g.sport.favorite_id().to_string(),
        status,
        start_at: g.starts_at,
        end_at: slate.ended_at(&g.id).filter(|_| status == Phase::Final),
        progress: known.then(|| progress(g)),
        home_score: f64::from(g.home_score),
        away_score: f64::from(g.away_score),
        win_probability_home: g.win_prob.map(|w| f64::from(w.home)),
        stakes: Stakes {
            stage: stage(g, cfg.sports.of(sport)),
            home_rank_norm: rank_norm(g.home.rank, &cfg.stakes),
            away_rank_norm: rank_norm(g.away.rank, &cfg.stakes),
            pregame_underdog_gap: g
                .pregame
                .as_ref()
                .map_or(0.0, |p| (2.0 * f64::from(p.home_wp) - 1.0).abs()),
            is_underdog_leading_or_tied: inputs::underdog(g)
                .is_some_and(|(side, _)| g.margin(side) >= 0),
        },
        special_events: if known {
            special_events(g, shown.at, slate, director)
        } else {
            Vec::new()
        },
        home_team_id: team_key(g.sport, &g.home.id),
        away_team_id: team_key(g.sport, &g.away.id),
        undercard_ids: g
            .card()
            .into_iter()
            .flat_map(|card| &card.bouts)
            .filter(|b| b.billing != Some(Billing::Main))
            .flat_map(|b| &b.fighters)
            .map(|f| team_key(g.sport, &f.id))
            .collect(),
    })
}

fn progress(g: &Game) -> Progress {
    Progress {
        elapsed: if let Some(card) = g.card() {
            card.share_over()
        } else if g.sport.is_baseball() {
            outs_made(g)
        } else {
            minutes_played(g)
        },
        total_regulation: None,
        is_overtime: g.period > g.sport.periods(),
    }
}

/// Minutes of regulation played. Period 0 is a live game whose clock has not started.
fn minutes_played(g: &Game) -> f64 {
    if g.period == 0 {
        return 0.0;
    }
    let total = u32::from(g.sport.periods()) * g.sport.period_secs();
    f64::from(total.saturating_sub(g.regulation_secs_left())) / 60.0
}

/// Outs made by both teams, six an inning.
fn outs_made(g: &Game) -> f64 {
    let before = u32::from(g.period.saturating_sub(1)) * 6;
    let this_inning = g.diamond().map_or(0, |b| {
        let outs = u32::from(b.outs.min(3));
        match b.half {
            InningHalf::Top => outs,
            InningHalf::Middle => 3,
            InningHalf::Bottom => 3 + outs,
            InningHalf::End => 6,
        }
    });
    f64::from(before + this_inning)
}

fn stage(g: &Game, rules: &SportRules) -> Stage {
    let season = g
        .season_type
        .or_else(|| g.pregame.as_ref().and_then(|p| p.season_type));
    match season {
        Some(SeasonType::Preseason) => Stage::Preseason,
        Some(SeasonType::Postseason) if is_title_round(g, rules) => Stage::Championship,
        Some(SeasonType::Postseason) => Stage::Postseason,
        Some(SeasonType::Regular) | None => Stage::Regular,
    }
}

/// The board's headline names the league's title round ("World Series - Game 2").
fn is_title_round(g: &Game, rules: &SportRules) -> bool {
    let note = g.note.as_deref().unwrap_or_default().to_lowercase();
    rules
        .title_round
        .iter()
        .any(|title| note.contains(&title.to_lowercase()))
}

/// A poll rank on the 0 to 1 scale: #1 is 1, and the last place sits just above an unranked
/// team. `None` when unranked.
fn rank_norm(rank: Option<u8>, cfg: &StakesConfig) -> Option<f64> {
    let rank = rank.filter(|r| (1..=cfg.poll_size).contains(r))?;
    let share = f64::from(cfg.poll_size + 1 - rank) / f64::from(cfg.poll_size);
    Some(cfg.unranked_norm + (1.0 - cfg.unranked_norm) * share)
}

/// The special events on screen now. A break or a delay has none.
fn special_events(
    g: &Game,
    at: Millis,
    slate: &Slate,
    director: &DirectorConfig,
) -> Vec<SpecialEvent> {
    if g.status != GameStatus::InProgress {
        return Vec::new();
    }
    let r = &director.rules;
    let mut out = Vec::new();
    match g.sport {
        Sport::ProFootball | Sport::CollegeFootball => {
            let last = g.sport.periods();
            let in_last = g.period == last;
            let late = g.period > last || (in_last && g.clock_secs <= r.football.late_secs);
            // A try is not a drive.
            let offense = g.situation.possession.filter(|_| !g.situation.is_try);
            if late && offense.is_some() && g.situation.in_red_zone() {
                out.push(SpecialEvent::RedZoneLate);
            }
            let chasing = offense
                .map(|side| g.margin(side))
                .is_some_and(|m| (-r.football.close_margin..=0).contains(&m));
            if in_last && g.clock_secs <= r.football.two_minute_secs && chasing {
                out.push(SpecialEvent::TwoMinDrill);
            }
        }
        Sport::Basketball => {
            if late_lead_change(g, at, slate, r.basketball.last_two_secs) {
                out.push(SpecialEvent::LeadChangeFinal2m);
            }
        }
        Sport::CollegeBasketball => {
            if late_lead_change(g, at, slate, r.college_basketball.last_two_secs) {
                out.push(SpecialEvent::LeadChangeFinal2m);
            }
        }
        Sport::Soccer => {
            // A side stays a player short for the rest of the match.
            if g.pitch().is_some_and(|s| s.red != [0, 0]) {
                out.push(SpecialEvent::RedCard);
            }
            if g.in_stoppage() {
                out.push(SpecialEvent::StoppageTime);
            }
        }
        Sport::Baseball => {
            if g.diamond()
                .is_some_and(|b| b.half.in_play() && b.outs < 3 && b.bases_loaded())
            {
                out.push(SpecialEvent::BasesLoaded);
            }
            if r.baseball.no_hit_watch && inputs::hitless_side(g, slate, director).is_some() {
                out.push(SpecialEvent::NoHitterWatch);
            }
        }
        // Hockey's two events are in no feed, and the spec has none for a fight.
        Sport::Hockey | Sport::Mma => {}
    }
    out
}

/// The lead changed hands in the last two minutes of the final period or an overtime, on a board
/// the picture has reached. A tie on the way does not count as a change by itself.
fn late_lead_change(g: &Game, at: Millis, slate: &Slate, window_secs: u32) -> bool {
    let in_window = |b: &Game| b.period == g.period && b.clock_secs <= window_secs;
    if g.period < g.sport.periods() || !in_window(g) {
        return false;
    }
    let mut leader = None;
    for board in slate.boards_as_of(&g.id, at) {
        let ahead = match board.margin(Side::Home) {
            0 => continue,
            m if m > 0 => Side::Home,
            _ => Side::Away,
        };
        if in_window(board) && leader.is_some_and(|l| l != ahead) {
            return true;
        }
        leader = Some(ahead);
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::espn::EspnAdapter;
    use crate::data::DataAdapter;
    use crate::model::test_support::{baseball_game, cbb_game, game, soccer_at, soccer_game};
    use crate::model::{Pregame, WinProb};

    /// The ranking's view of a board shown with no delay, with `slate` as its history.
    fn seen(g: &Game, slate: &Slate) -> GameInput {
        let shown = Shown {
            game: g,
            status: g.status,
            score_pending: false,
            at: 1_000_000,
        };
        game_input(
            &shown,
            slate,
            &DirectorConfig::default(),
            &RankingConfig::default(),
        )
        .expect("ranked")
    }

    fn input(g: &Game) -> GameInput {
        seen(g, &Slate::new())
    }

    fn elapsed(g: &Game) -> f64 {
        input(g).progress.expect("the score is on screen").elapsed
    }

    fn of_sport(sport: Sport, period: u8, clock_secs: u32) -> Game {
        Game {
            sport,
            period,
            clock_secs,
            ..game("g")
        }
    }

    #[test]
    fn every_sport_has_the_specs_id_and_the_same_regulation_as_the_model() {
        let cfg = RankingConfig::default();
        for (sport, id, league) in [
            (Sport::ProFootball, SportId::Nfl, "pro_football"),
            (Sport::CollegeFootball, SportId::Cfb, "college_football"),
            (Sport::Basketball, SportId::Nba, "pro_basketball"),
            (Sport::CollegeBasketball, SportId::Cbb, "college_basketball"),
            (Sport::Soccer, SportId::Soccer, "soccer"),
            (Sport::Hockey, SportId::Nhl, "hockey"),
            (Sport::Baseball, SportId::Mlb, "baseball"),
        ] {
            let g = input(&of_sport(sport, 1, 0));
            assert_eq!((g.sport, g.league_id.as_str()), (id, league));
            assert_eq!(g.home_team_id, format!("{league}:iws"));
            assert_eq!(g.away_team_id, format!("{league}:cwt"));
            let periods = f64::from(sport.periods());
            let whole = if sport.is_baseball() {
                periods * 6.0
            } else {
                periods * f64::from(sport.period_secs()) / 60.0
            };
            assert_eq!(cfg.sports.of(id).total_regulation, Some(whole), "{sport:?}");
        }
    }

    #[test]
    fn a_fight_card_is_as_far_along_as_its_bouts_and_lists_everyone_on_it() {
        use crate::fight::test_support::{set, six_bouts};
        use crate::fight::BoutPhase;
        use crate::ranking::UserProfile;
        let mut bouts = six_bouts();
        for over in &mut bouts[..3] {
            set(over, BoutPhase::Over, 3, 0);
        }
        set(&mut bouts[3], BoutPhase::InRound, 2, 194);
        let g = input(&crate::model::test_support::card_game("card", bouts));

        assert_eq!((g.sport, g.league_id.as_str()), (SportId::Other, "mma"));
        // Three of six bouts, whatever the round. The spec's row for a sport like this is 0 to 1.
        let progress = g.progress.as_ref().expect("the round is on screen");
        assert_eq!((progress.elapsed, progress.is_overtime), (0.5, false));
        let cfg = RankingConfig::default();
        assert_eq!(cfg.sports.of(g.sport).total_regulation, Some(1.0));

        // The main event's two are the sides, and the other ten count as favorites too.
        assert_eq!((&*g.away_team_id, &*g.home_team_id), ("mma:m2a", "mma:m2b"));
        assert_eq!(g.undercard_ids.len(), 10);
        let starred = |id: &str| UserProfile {
            favorite_team_ids: std::iter::once(id.to_string()).collect(),
            ..UserProfile::default()
        };
        for on_the_card in ["mma:m2b", "mma:m1a", "mma:e1b"] {
            assert!(starred(on_the_card).has_favorite_in(&g), "{on_the_card}");
        }
        assert!(!starred("mma:somebody").has_favorite_in(&g));
        assert!(!starred("pro_football:e1b").has_favorite_in(&g));
    }

    #[test]
    fn progress_is_minutes_on_a_clock_and_outs_in_baseball() {
        let minutes = |sport, period, clock| elapsed(&of_sport(sport, period, clock));
        assert_eq!(minutes(Sport::ProFootball, 1, 900), 0.0);
        assert_eq!(minutes(Sport::ProFootball, 4, 120), 58.0);
        assert_eq!(minutes(Sport::Basketball, 4, 300), 43.0);
        assert_eq!(minutes(Sport::Hockey, 2, 0), 40.0);
        assert_eq!(minutes(Sport::CollegeBasketball, 2, 600), 30.0);
        assert_eq!(elapsed(&soccer_at("s", 67)), 67.0);
        // On air before the clock starts: nothing played, not everything.
        assert_eq!(minutes(Sport::ProFootball, 0, 0), 0.0);

        let outs = |inning: u8, half: InningHalf, outs: u8| {
            let mut g = baseball_game("b");
            g.period = inning;
            let b = g.baseball.as_mut().unwrap();
            (b.half, b.outs) = (half, outs);
            elapsed(&g)
        };
        assert_eq!(outs(1, InningHalf::Top, 0), 0.0);
        assert_eq!(outs(1, InningHalf::Top, 2), 2.0);
        assert_eq!(outs(1, InningHalf::Middle, 3), 3.0);
        assert_eq!(outs(5, InningHalf::Bottom, 1), 28.0);
        assert_eq!(outs(5, InningHalf::End, 3), 30.0);
        assert_eq!(outs(9, InningHalf::Bottom, 2), 53.0);

        let extra = |g: &Game| input(g).progress.unwrap().is_overtime;
        assert!(!extra(&of_sport(Sport::Hockey, 3, 0)));
        assert!(extra(&of_sport(Sport::Hockey, 4, 300)));
        assert!(extra(&of_sport(Sport::CollegeBasketball, 3, 300)));
        assert!(extra(&Game {
            period: 10,
            ..baseball_game("b")
        }));
    }

    #[test]
    fn breaks_and_delays_are_live_and_a_postponed_game_has_no_place() {
        for (status, want) in [
            (GameStatus::Scheduled, Some(Phase::Upcoming)),
            (GameStatus::InProgress, Some(Phase::Live)),
            (GameStatus::Halftime, Some(Phase::Live)),
            (GameStatus::Intermission, Some(Phase::Live)),
            (GameStatus::Delayed, Some(Phase::Live)),
            (GameStatus::Final, Some(Phase::Final)),
            (GameStatus::Postponed, None),
        ] {
            assert_eq!(Phase::of(status), want, "{status:?}");
        }
        let g = Game {
            status: GameStatus::Postponed,
            ..game("g")
        };
        let shown = Shown {
            game: &g,
            status: g.status,
            score_pending: false,
            at: 0,
        };
        assert_eq!(shown.key(), None);
        let (director, cfg) = (DirectorConfig::default(), RankingConfig::default());
        assert_eq!(game_input(&shown, &Slate::new(), &director, &cfg), None);
    }

    #[test]
    fn a_poll_rank_becomes_a_strength_and_no_rank_stays_missing() {
        let ranks = |home, away| {
            let mut g = game("g");
            (g.home.rank, g.away.rank) = (home, away);
            let s = input(&g).stakes;
            (s.home_rank_norm, s.away_rank_norm)
        };
        assert_eq!(ranks(Some(1), None), (Some(1.0), None));
        let (home, away) = ranks(Some(25), Some(13));
        assert!((home.unwrap() - 0.52).abs() < 1e-9);
        assert!((away.unwrap() - 0.76).abs() < 1e-9);
        assert_eq!(ranks(Some(0), Some(26)), (None, None));
    }

    #[test]
    fn the_underdog_comes_from_the_pregame_odds() {
        let upset = |home_wp: Option<f32>, home_score: u16, away_score: u16| {
            let g = Game {
                home_score,
                away_score,
                pregame: home_wp.map(|home_wp| Pregame {
                    game_id: "g".into(),
                    home_wp,
                    spread: None,
                    season_type: None,
                }),
                ..game("g")
            };
            let s = input(&g).stakes;
            (
                (s.pregame_underdog_gap * 100.0).round(),
                s.is_underdog_leading_or_tied,
            )
        };
        // Home is a 20% underdog: 0.8 - 0.2.
        assert_eq!(upset(Some(0.2), 7, 3), (60.0, true));
        assert_eq!(upset(Some(0.2), 3, 3), (60.0, true));
        assert_eq!(upset(Some(0.2), 0, 3), (60.0, false));
        // Away is.
        assert_eq!(upset(Some(0.75), 0, 3), (50.0, true));
        assert_eq!(upset(Some(0.75), 7, 3), (50.0, false));
        assert_eq!(upset(Some(0.5), 0, 0), (0.0, false));
        assert_eq!(upset(None, 0, 0), (0.0, false));
    }

    #[test]
    fn the_stage_is_the_season_type_and_the_title_headline() {
        let stage = |sport, season, note: Option<&str>| {
            let g = Game {
                sport,
                season_type: season,
                note: note.map(str::to_string),
                ..game("g")
            };
            input(&g).stakes.stage
        };
        let post = Some(SeasonType::Postseason);
        assert_eq!(stage(Sport::ProFootball, None, None), Stage::Regular);
        assert_eq!(
            stage(Sport::ProFootball, Some(SeasonType::Preseason), None),
            Stage::Preseason
        );
        assert_eq!(stage(Sport::ProFootball, post, None), Stage::Postseason);
        assert_eq!(
            stage(Sport::ProFootball, post, Some("SUPER BOWL LXI")),
            Stage::Championship
        );
        // Another league's title, and a conference round, are not this league's title.
        assert_eq!(
            stage(Sport::ProFootball, post, Some("World Series - Game 2")),
            Stage::Postseason
        );
        assert_eq!(
            stage(Sport::Basketball, post, Some("East Finals - Game 1")),
            Stage::Postseason
        );
        // The words alone do not make a regular-season game a title game.
        assert_eq!(
            stage(
                Sport::CollegeFootball,
                Some(SeasonType::Regular),
                Some("Big Championship")
            ),
            Stage::Regular
        );
        // The pregame row's season type counts when the board has none.
        let g = Game {
            pregame: Some(Pregame {
                game_id: "g".into(),
                home_wp: 0.5,
                spread: None,
                season_type: post,
            }),
            ..game("g")
        };
        assert_eq!(input(&g).stakes.stage, Stage::Postseason);
    }

    #[test]
    fn recorded_boards_map_to_the_right_stage() {
        let stages = |body: &str, sport: Sport| -> Vec<(String, Stage)> {
            EspnAdapter::new(true)
                .parse_scoreboard_for(body, sport)
                .unwrap()
                .iter()
                .map(|g| (g.id.clone(), input(g).stakes.stage))
                .collect()
        };
        let mlb = stages(
            include_str!("../../fixtures/espn/recorded/baseball.json"),
            Sport::Baseball,
        );
        assert_eq!(mlb.len(), 1);
        assert_eq!(mlb[0].1, Stage::Championship, "World Series - Game 2");
        // Conference title games are regular-season games on this feed.
        let cfb = stages(
            include_str!("../../fixtures/espn/recorded/college-football.json"),
            Sport::CollegeFootball,
        );
        assert!(!cfb.is_empty() && cfb.iter().all(|(_, s)| *s == Stage::Regular));
    }

    #[test]
    fn football_events_are_the_late_red_zone_and_the_two_minute_drill() {
        use SpecialEvent::{RedZoneLate, TwoMinDrill};
        // Away has the ball at the 12, down 3, with the clock given.
        let drive = |period: u8, clock_secs: u32| {
            let mut g = of_sport(Sport::ProFootball, period, clock_secs);
            g.home_score = 3;
            g.situation.possession = Some(Side::Away);
            g.situation.yards_to_goal = Some(12);
            g
        };
        let events = |g: &Game| input(g).special_events;
        assert_eq!(events(&drive(4, 300)), [RedZoneLate]);
        assert_eq!(events(&drive(4, 301)), []);
        assert_eq!(events(&drive(4, 120)), [RedZoneLate, TwoMinDrill]);
        assert_eq!(events(&drive(2, 60)), [], "the end of a half is not late");
        assert_eq!(events(&drive(5, 600)), [RedZoneLate], "overtime is late");
        let change = |f: fn(&mut Game)| {
            let mut g = drive(4, 120);
            f(&mut g);
            events(&g)
        };
        assert_eq!(
            change(|g| g.situation.yards_to_goal = Some(40)),
            [TwoMinDrill]
        );
        assert_eq!(change(|g| g.away_score = 3), [RedZoneLate, TwoMinDrill]);
        assert_eq!(change(|g| g.away_score = 10), [RedZoneLate], "ahead");
        assert_eq!(change(|g| g.home_score = 9), [RedZoneLate], "two scores");
        assert_eq!(change(|g| g.situation.is_try = true), []);
        assert_eq!(change(|g| g.situation.possession = None), []);
        assert_eq!(change(|g| g.status = GameStatus::Delayed), []);
    }

    #[test]
    fn soccer_and_baseball_events_come_from_the_board() {
        let mut s = soccer_game("s");
        assert_eq!(input(&s).special_events, []);
        s.soccer.as_mut().unwrap().red = [0, 1];
        assert_eq!(input(&s).special_events, [SpecialEvent::RedCard]);
        s.clock_secs = 0;
        s.soccer.as_mut().unwrap().added_secs = 60;
        assert_eq!(
            input(&s).special_events,
            [SpecialEvent::RedCard, SpecialEvent::StoppageTime]
        );
        s.status = GameStatus::Halftime;
        assert_eq!(input(&s).special_events, []);

        // Both teams have a hit, so no bid is on.
        let loaded = |half: InningHalf, outs: u8| {
            let mut g = baseball_game("b");
            g.period = 6;
            let b = g.baseball.as_mut().unwrap();
            (b.half, b.outs, b.away_hits, b.home_hits) = (half, outs, 1, 1);
            (b.on_first, b.on_second, b.on_third) = (true, true, true);
            g
        };
        let events = |g: &Game| input(g).special_events;
        assert_eq!(
            events(&loaded(InningHalf::Bottom, 2)),
            [SpecialEvent::BasesLoaded]
        );
        assert_eq!(events(&loaded(InningHalf::Bottom, 3)), []);
        assert_eq!(events(&loaded(InningHalf::End, 0)), []);
        let mut bid = loaded(InningHalf::End, 0);
        bid.baseball.as_mut().unwrap().home_hits = 0;
        assert_eq!(events(&bid), [SpecialEvent::NoHitterWatch]);
        bid.period = 5;
        assert_eq!(events(&bid), [], "too early to watch");
        // The user can turn the no-hit watch off.
        bid.period = 6;
        let mut director = DirectorConfig::default();
        director.rules.baseball.no_hit_watch = false;
        assert_eq!(special_events(&bid, 0, &Slate::new(), &director), []);
        // Hockey's two events are in no feed.
        let hockey = of_sport(Sport::Hockey, 3, 30);
        assert_eq!(events(&hockey), []);
    }

    #[test]
    fn a_late_lead_change_needs_the_lead_to_change_hands_on_screen() {
        // (clock left, away, home) boards one second apart, all in the 2nd half.
        let run = |boards: &[(u32, u16, u16)], reached: usize| {
            let mut slate = Slate::new();
            let mut last = cbb_game("c");
            for (i, (clock, away, home)) in boards.iter().enumerate() {
                let g = Game {
                    period: 2,
                    clock_secs: *clock,
                    away_score: *away,
                    home_score: *home,
                    ..cbb_game("c")
                };
                slate.apply_scoreboard(i as Millis * 1_000, vec![g.clone()]);
                if i == reached {
                    last = g;
                }
            }
            let at = reached as Millis * 1_000;
            special_events(&last, at, &slate, &DirectorConfig::default())
        };
        let swap = [(130, 60, 61), (95, 63, 61), (40, 63, 63)];
        let yes = [SpecialEvent::LeadChangeFinal2m];
        assert_eq!(run(&swap, 1), yes);
        assert_eq!(run(&swap, 2), yes, "still on after a tie");
        // The feed is past it, the picture is not.
        assert_eq!(run(&swap, 0), []);
        // Tied and back to the same side is no change; neither is a swap before the window.
        assert_eq!(run(&[(110, 60, 61), (90, 61, 61), (60, 61, 63)], 2), []);
        assert_eq!(run(&[(400, 60, 61), (300, 63, 61), (60, 63, 62)], 2), []);
    }

    #[test]
    fn a_pending_score_says_nothing_about_the_game() {
        let mut g = of_sport(Sport::ProFootball, 4, 60);
        g.home_score = 3;
        g.situation.possession = Some(Side::Away);
        g.situation.is_red_zone = true;
        g.pregame = Some(Pregame {
            game_id: "g".into(),
            home_wp: 0.1,
            spread: None,
            season_type: None,
        });
        g.win_prob = Some(WinProb::new(0.5));
        let shown = Shown {
            game: &g,
            status: g.status,
            score_pending: true,
            at: 0,
        };
        let cfg = RankingConfig::default();
        let hidden = game_input(&shown, &Slate::new(), &DirectorConfig::default(), &cfg).unwrap();
        assert_eq!((hidden.progress, hidden.special_events.len()), (None, 0));
        let score = |g: &GameInput| super::super::global_score(g, 0, &cfg);
        // The same as any game nobody has seen: no excitement, no upset.
        assert_eq!(score(&hidden).excitement, 0.0);
        assert!((score(&hidden).stakes - 0.325).abs() < 1e-9);
        assert!(score(&input(&g)).excitement > 1.0);
        assert!(score(&input(&g)).stakes > 0.4);
    }
}
