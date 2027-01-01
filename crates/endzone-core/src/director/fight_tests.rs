//! A fight card in the director (ez-038): what a bout is worth, leaving the card between two bouts,
//! and coming back at the next Round Start.

use super::config::FavoriteTeamRef;
use super::situations::evaluate;
use super::*;
use crate::breaks::PERIOD_BUFFER_MS;
use crate::fight::test_support::{set, six_bouts};
use crate::fight::BoutPhase::{self, BetweenRounds, InRound, Over, Walkouts};
use crate::model::test_support::{card_game, game, team};
use crate::model::WinProb;

const S: Millis = 1_000;
const MIN: Millis = 60 * S;

/// Bouts of [`six_bouts`]: an early prelim, a prelim, the co-main, and the main event over five.
const EARLY: usize = 0;
const PRELIM: usize = 2;
const CO_MAIN: usize = 4;
const MAIN: usize = 5;

/// The card with bout `i` in this phase and every bout before it over.
fn at(i: usize, phase: BoutPhase, round: u8) -> Game {
    let mut bouts = six_bouts();
    for done in &mut bouts[..i] {
        set(done, Over, 3, 0);
    }
    let clock = if phase == InRound { 200 } else { 0 };
    set(&mut bouts[i], phase, round, clock);
    card_game("card", bouts)
}

/// The main event for a belt.
fn title(round: u8) -> Game {
    let mut g = at(MAIN, InRound, round);
    g.fight_card.as_mut().unwrap().bouts[MAIN].title = true;
    g
}

/// "Fight Over" is in for the main event and the judges have not been read out.
fn judges() -> Game {
    let mut bouts = six_bouts();
    bouts.iter_mut().for_each(|b| set(b, Over, 5, 0));
    bouts[MAIN].result = None;
    card_game("card", bouts)
}

fn worth(g: &Game, knockdown: bool) -> Option<(Reason, f32)> {
    let ctx = EvalCtx {
        knockdown,
        ..EvalCtx::default()
    };
    let eval = evaluate(g, &ctx, &DirectorConfig::default());
    eval.primary().map(|t| (t.reason, t.score))
}

#[test]
fn a_bout_is_worth_its_round_its_place_on_the_card_and_a_fresh_knockdown() {
    use Reason::{ChampionshipRounds, FightOn, Knockdown, MainEvent, TitleFight};
    let rows = [
        // The floor for a first round, less before the main card.
        (at(EARLY, InRound, 1), false, FightOn, 15.0 * 0.75),
        (at(PRELIM, InRound, 1), false, FightOn, 15.0 * 0.85),
        (at(PRELIM, InRound, 3), false, FightOn, (15.0 + 6.0) * 0.85),
        (at(CO_MAIN, InRound, 1), false, FightOn, 15.0 + 5.0),
        // Main event 10, over five rounds 5, and 3 for each round after the first.
        (at(MAIN, InRound, 1), false, MainEvent, 30.0),
        (at(MAIN, InRound, 3), false, MainEvent, 36.0),
        (at(MAIN, InRound, 4), false, ChampionshipRounds, 50.0),
        (at(MAIN, InRound, 5), false, ChampionshipRounds, 70.0),
        // A belt adds 10.
        (title(1), false, TitleFight, 40.0),
        (title(5), false, ChampionshipRounds, 80.0),
        // A knockdown adds 15 for a minute, and it is what the viewer should be told.
        (at(PRELIM, InRound, 1), true, Knockdown, 30.0 * 0.85),
        (title(5), true, Knockdown, 95.0),
        // The minute between rounds and the wait for the judges keep the reason and 70%.
        (at(MAIN, BetweenRounds, 1), false, MainEvent, 30.0 * 0.7),
        (judges(), false, ChampionshipRounds, 70.0 * 0.7),
    ];
    for (g, knockdown, reason, score) in rows {
        let (got, points) = worth(&g, knockdown).expect("a bout is on");
        let bout = g.card().unwrap().current().unwrap();
        let what = format!("{} round {} {:?}", bout.id, bout.round, bout.phase);
        assert_eq!(got, reason, "{what}");
        assert!(
            (points - score).abs() < 1e-3,
            "{what}: {points} for {score}"
        );
    }
    // Entrances are worth next to nothing, whoever is coming out. Between bouts there is nothing.
    let floor = DirectorConfig::default().min_feature_score;
    for i in [EARLY, MAIN] {
        let (reason, points) = worth(&at(i, Walkouts, 0), false).unwrap();
        assert_eq!(reason, Reason::Walkouts);
        assert!(points > 0.0 && points < floor, "{points}");
    }
    let between = at(CO_MAIN, Over, 2);
    assert_eq!(between.status, GameStatus::Intermission);
    assert_eq!(worth(&between, false), None);
}

/// A decoded tile that is on the air.
fn cand(tile: u8, id: &str, delay_ms: u64) -> Candidate {
    Candidate {
        tile,
        game_id: id.into(),
        break_state: BreakState::Live,
        break_since: 0,
        delay_ms,
        cause: None,
        bug_on_screen: true,
        clock_ready: true,
        detection: DetectionMode::DataAndScorebug,
        watermark: WatermarkSignal::default(),
        return_confirmed: true,
        clock_stopped_ms: None,
    }
}

/// A tied game early on: 15 points of tension and nothing happening.
fn quiet() -> Game {
    let mut g = game("quiet");
    g.home = team("TMK", "Tamarack");
    g.away = team("PLN", "Prairie Lantern");
    g.win_prob = Some(WinProb::new(0.5));
    g
}

/// Goal to go with 2:11 left and down three.
fn drive() -> Game {
    let mut g = quiet();
    g.period = 4;
    g.clock_secs = 131;
    (g.home_score, g.away_score) = (20, 17);
    g.situation.possession = Some(Side::Away);
    g.situation.down = Some(1);
    g.situation.goal_to_go = true;
    g.situation.yards_to_goal = Some(4);
    g
}

/// No estimates and no imminent bonus, so the numbers here are the tables' own.
fn cfg() -> DirectorConfig {
    let mut c = DirectorConfig::default();
    c.win_prob.estimate_when_missing = false;
    c.leverage.approximate_when_missing = false;
    c.imminent.enabled = false;
    c
}

/// The card on tile 0 and the other game on tile 1, with the tile states the break tracker gives
/// them: a card dims [`PERIOD_BUFFER_MS`] after its stream shows the end of a bout.
struct Night {
    slate: Slate,
    d: Director,
    delay: Millis,
    ended: Option<Millis>,
}

impl Night {
    fn new(delay: Millis, card: Game, other: Game) -> Self {
        let mut slate = Slate::new();
        slate.apply_scoreboard(0, vec![card, other]);
        // These tell the return at Round Start from an ordinary cut by the whole barrier, minutes
        // after the last cut, so it does not ease here (ez-082).
        let mut cfg = cfg();
        cfg.hysteresis.ease_points = 0.0;
        Self {
            slate,
            d: Director::new(cfg),
            delay,
            ended: None,
        }
    }

    fn board(&mut self, now: Millis, g: Game) {
        if g.card().is_some() {
            self.ended = (g.status == GameStatus::Intermission).then_some(now);
        }
        self.slate.apply_scoreboard(now, vec![g]);
    }

    fn cands(&self, now: Millis) -> Vec<Candidate> {
        let mut card = cand(0, "card", self.delay);
        if self
            .ended
            .is_some_and(|at| now >= at + self.delay + PERIOD_BUFFER_MS)
        {
            card.break_state = BreakState::Intermission;
        }
        vec![card, cand(1, "quiet", 0)]
    }

    fn tick(&mut self, now: Millis) -> DirectorOutput {
        let cands = self.cands(now);
        self.d.tick(now, &self.slate, &cands)
    }

    fn featured(&mut self, now: Millis) -> Option<u8> {
        self.tick(now).featured
    }

    /// The co-main ends at 1:00 and the card is left for the quiet game after the buffer.
    fn left_for_the_gap(delay: Millis) -> Self {
        let mut n = Self::new(delay, at(CO_MAIN, InRound, 1), quiet());
        assert_eq!(n.featured(delay), Some(0), "20 beats 15");
        n.board(MIN, at(CO_MAIN, Over, 1));
        let left = MIN + delay + PERIOD_BUFFER_MS;
        for now in [MIN, MIN + delay, left - S] {
            assert_eq!(
                n.featured(now),
                Some(0),
                "the finish and its replay stay up at {now}"
            );
        }
        let out = n.tick(left);
        assert_eq!((out.featured, out.switched), (Some(1), true), "at {left}");
        n
    }
}

#[test]
fn the_card_is_left_between_bouts_and_taken_back_at_round_start() {
    for delay in [0, 40 * S] {
        let mut n = Night::left_for_the_gap(delay);
        // The next fighters come out for five minutes. The card is live, and not worth a cut.
        n.board(12 * MIN, at(MAIN, Walkouts, 0));
        for now in (12 * MIN..17 * MIN).step_by(30_000) {
            assert_eq!(n.featured(now), Some(1), "walkouts at {now}, {delay} ms");
        }
        n.board(17 * MIN, at(MAIN, InRound, 1));
        // In the data and not on the stream yet: a delayed picture is still on the walkouts.
        if delay > 0 {
            assert_eq!(n.featured(17 * MIN), Some(1));
            assert_eq!(n.featured(17 * MIN + delay - S), Some(1));
        }
        let out = n.tick(17 * MIN + delay);
        assert_eq!(out.featured, Some(0), "back at Round Start, {delay} ms");
        let last = n.d.decisions().last().unwrap();
        assert_eq!(last.from, Some(1));
        assert_eq!(last.reason, Reason::MainEvent);
        // 30 against 15 is less than a cut needs, so this was the return and not a challenge.
        assert!(last.score < 15.0 + n.d.cfg.switch_barrier());
    }
}

#[test]
fn a_return_still_needs_the_better_score_and_there_is_one_for_each_gap() {
    // Goal to go in the last minutes: the next bout waits.
    let mut n = Night::left_for_the_gap(0);
    n.board(15 * MIN, drive());
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(1));
    // The drive is over while the bout is still on.
    n.board(18 * MIN, quiet());
    assert_eq!(n.featured(18 * MIN), Some(0));

    // The return is used up. Another game is up for a reason of its own, and the usual margin is
    // back between the two.
    n.board(19 * MIN, drive());
    assert_eq!(n.featured(19 * MIN), Some(1), "the drive against 30");
    n.board(20 * MIN, quiet());
    n.d.peak_tier = None;
    assert_eq!(n.featured(20 * MIN), Some(1), "30 against 15 needs 22 more");
}

#[test]
fn a_card_left_right_after_the_finish_is_owed_its_return_too() {
    // Goal to go elsewhere ten seconds after the finish. The tile still counts as live, and no
    // round is on.
    let mut n = Night::new(0, at(CO_MAIN, InRound, 1), quiet());
    assert_eq!(n.featured(0), Some(0));
    n.board(MIN, at(CO_MAIN, Over, 1));
    n.board(MIN + 10 * S, drive());
    assert_eq!(n.featured(MIN + 10 * S), Some(1), "inside the buffer");
    n.board(3 * MIN, quiet());
    n.d.peak_tier = None;
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(0), "back at Round Start");

    // The same drive during the round is a cut like any other, and nothing is owed.
    let mut n = Night::new(0, at(CO_MAIN, InRound, 1), quiet());
    assert_eq!(n.featured(0), Some(0));
    n.board(30 * S, drive());
    assert_eq!(n.featured(30 * S), Some(1));
    n.board(MIN, at(CO_MAIN, Over, 1));
    n.board(3 * MIN, quiet());
    n.d.peak_tier = None;
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(1), "30 against 15 needs 22 more");
}

#[test]
fn a_finish_the_stream_has_not_shown_yet_holds_the_cut_as_a_score_does() {
    let touchdown = {
        let mut g = quiet();
        g.home_score += 7;
        g
    };
    // A better game, and a big moment, which needs no better score.
    for (other, delay, kind) in [
        (drive(), 40 * S, DecisionKind::Switch),
        (touchdown, 10 * S, DecisionKind::BigMoment),
    ] {
        let mut n = Night::new(delay, at(CO_MAIN, InRound, 1), quiet());
        assert_eq!(n.featured(delay), Some(0));
        n.board(MIN, at(CO_MAIN, Over, 1));
        n.board(MIN + S, other);
        let seen = MIN + delay + n.d.cfg.safeguards.score_on_stream_grace_ms;
        for now in (MIN + S..seen).step_by(1_000) {
            assert_eq!(n.featured(now), Some(0), "{kind:?} at {now}");
        }
        assert_eq!(n.featured(seen), Some(1), "{kind:?} at {seen}");
        assert_eq!(n.d.decisions().last().unwrap().kind, kind);
    }
}

#[test]
fn a_card_the_director_never_left_has_to_clear_the_barrier() {
    let mut n = Night::new(0, at(MAIN, Walkouts, 0), quiet());
    assert_eq!(n.featured(0), Some(1), "entrances are not picked first");
    n.board(MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(MIN), Some(1));
    n.board(10 * MIN, at(MAIN, InRound, 3));
    assert_eq!(n.featured(10 * MIN), Some(1), "36 against 37");
    n.board(16 * MIN, at(MAIN, InRound, 4));
    assert_eq!(n.featured(16 * MIN), Some(0), "the championship rounds");
}

#[test]
fn the_users_own_pick_ends_the_wait_for_the_next_bout() {
    // A click on the game already on screen is a pick too. Its hold is long over by Round Start.
    let mut n = Night::left_for_the_gap(0);
    n.d.feature(1, 5 * MIN, "PLN–TMK");
    assert!(5 * MIN + n.d.cfg.manual_hold_ms < 17 * MIN);
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(1));
}

#[test]
fn a_tile_the_grid_took_down_for_the_gap_is_still_owed_its_return() {
    let mut n = Night::left_for_the_gap(0);
    let only = vec![cand(1, "quiet", 0)];
    for now in (3 * MIN..12 * MIN).step_by(60_000) {
        assert_eq!(n.d.tick(now, &n.slate, &only).featured, Some(1));
    }
    n.board(12 * MIN, at(MAIN, Walkouts, 0));
    assert_eq!(n.featured(12 * MIN), Some(1));
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(0));
}

#[test]
fn a_knockout_the_data_already_has_is_still_shown() {
    // The round lasts 16 seconds and the stream is 40 behind.
    let mut n = Night::left_for_the_gap(40 * S);
    n.board(17 * MIN, at(MAIN, InRound, 1));
    n.board(17 * MIN + 16 * S, judges());
    let over = {
        let mut g = judges();
        g.status = GameStatus::Final;
        g
    };
    n.board(17 * MIN + 30 * S, over);
    assert_eq!(n.featured(17 * MIN + 39 * S), Some(1), "still walking out");
    assert_eq!(n.featured(17 * MIN + 40 * S), Some(0), "Round Start");
    assert_eq!(n.featured(17 * MIN + 50 * S), Some(0));
}

#[test]
fn a_pinned_card_yields_between_bouts_and_comes_back_at_round_start() {
    let mut n = Night::new(0, at(CO_MAIN, InRound, 1), quiet());
    n.tick(0);
    let cands = n.cands(S);
    n.d.toggle_pin(0, S, &n.slate, &cands).unwrap();
    n.board(MIN, at(CO_MAIN, Over, 1));
    assert_eq!(n.featured(MIN + S), Some(0));
    let out = n.tick(MIN + PERIOD_BUFFER_MS);
    assert_eq!((out.pinned, out.featured), (Some(0), Some(1)));
    n.board(12 * MIN, at(MAIN, Walkouts, 0));
    let out = n.tick(12 * MIN);
    assert_eq!(
        (out.pinned, out.featured),
        (Some(0), Some(1)),
        "the pin does not bring back the entrances"
    );
    n.board(17 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(17 * MIN), Some(0));
    // Pinned during the entrances: the pin is the user's word.
    let mut n = Night::new(0, at(MAIN, Walkouts, 0), quiet());
    n.tick(0);
    let cands = n.cands(S);
    n.d.toggle_pin(0, S, &n.slate, &cands).unwrap();
    assert_eq!(n.featured(2 * S), Some(0));
}

#[test]
fn entrances_give_way_to_a_game_and_stay_when_there_is_none() {
    let mut n = Night::new(0, at(MAIN, Walkouts, 0), quiet());
    let card_only = vec![cand(0, "card", 0)];
    assert_eq!(n.d.tick(0, &n.slate, &card_only).featured, Some(0));
    assert_eq!(n.d.tick(MIN, &n.slate, &card_only).featured, Some(0));
    // 15 against 5 is less than the barrier. The entrances do not get it.
    assert_eq!(n.featured(2 * MIN), Some(1));
    n.board(5 * MIN, at(MAIN, InRound, 1));
    assert_eq!(n.featured(5 * MIN), Some(0));
}

#[test]
fn between_rounds_the_card_keeps_the_picture() {
    let mut n = Night::new(0, at(MAIN, InRound, 1), quiet());
    assert_eq!(n.featured(0), Some(0));
    n.board(5 * MIN, at(MAIN, BetweenRounds, 1));
    for now in (5 * MIN..6 * MIN).step_by(10_000) {
        assert_eq!(n.featured(now), Some(0));
    }
    n.board(6 * MIN, at(MAIN, InRound, 2));
    assert_eq!(n.featured(6 * MIN), Some(0));
    assert_eq!(n.d.decisions().len(), 1, "the first pick and no cut");
}

#[test]
fn a_knockdown_raises_its_bout_for_a_minute() {
    let mut n = Night::new(0, at(PRELIM, InRound, 1), quiet());
    n.tick(0);
    let mut down = at(PRELIM, InRound, 1);
    down.fight_card.as_mut().unwrap().bouts[PRELIM].knockdowns = vec!["k1".into()];
    n.board(MIN, down.clone());
    let reason = |out: &DirectorOutput| {
        let row = out.scores.iter().find(|r| r.tile == 0).unwrap();
        (row.reason, row.score)
    };
    assert_eq!(reason(&n.tick(MIN)), (Reason::Knockdown, 25.5));
    n.board(MIN + 30 * S, down.clone());
    assert_eq!(
        reason(&n.tick(2 * MIN - S)).0,
        Reason::Knockdown,
        "still inside the minute"
    );
    assert_eq!(
        reason(&n.tick(2 * MIN)).0,
        Reason::FightOn,
        "the same one on a later board does not start it again"
    );
}

#[test]
fn a_starred_fighter_lifts_the_card_while_in_the_cage_or_up_next() {
    let bonus = |g: Game, star: &str| {
        let mut n = Night::new(0, g, quiet());
        n.d.cfg.favorite_teams = vec![FavoriteTeamRef {
            key: star.into(),
            weight: 1.0,
        }];
        let out = n.tick(0);
        let row = out.scores.iter().find(|r| r.tile == 0).unwrap().clone();
        (row.breakdown.user_team, row.reason_text)
    };
    let (points, text) = bonus(at(PRELIM, InRound, 1), "mma:p1b");
    assert!(points > 0.0);
    assert!(
        text.contains("Ap1 vs. Bp1") && text.ends_with("(your fighter)"),
        "{text}"
    );
    assert!(bonus(at(PRELIM, Walkouts, 0), "mma:p1a").0 > 0.0);
    // On the card, and not in this bout. The main event's two are the card's own sides.
    assert_eq!(bonus(at(PRELIM, InRound, 1), "mma:m2a").0, 0.0);
    assert!(bonus(at(MAIN, InRound, 1), "mma:m2a").0 > 0.0);
    // An athlete's id is not a team's.
    assert_eq!(bonus(at(PRELIM, InRound, 1), "hockey:p1b").0, 0.0);
}

#[test]
fn the_caption_names_the_bout_and_the_round() {
    let caption = |g: Game| {
        let mut n = Night::new(0, g, quiet());
        let card_only = vec![cand(0, "card", 0)];
        let out = n.d.tick(0, &n.slate, &card_only);
        let c = out.caption.expect("a caption");
        assert!(c.headline.chars().count() <= caption::HEADLINE_MAX);
        (c.reason_label, c.headline, c.context)
    };
    let of = |label: &str, headline: &str, context: &str| {
        (label.to_string(), headline.to_string(), context.to_string())
    };
    assert_eq!(
        caption(at(MAIN, InRound, 2)),
        of(
            "Main event",
            "Am2 vs. Bm2 · Round 2 of 5 · 3:20 left",
            "Main event · Lightweight"
        )
    );
    assert_eq!(
        caption(title(4)),
        of(
            "Championship rounds",
            "Am2 vs. Bm2 · Round 4 of 5 · 3:20 left",
            "Championship rounds · Title fight · Lightweight"
        )
    );
    assert_eq!(
        caption(at(EARLY, BetweenRounds, 1)),
        of(
            "Fight on",
            "Ae1 vs. Be1 · End of round 1",
            "Early prelims · Lightweight"
        )
    );
    assert_eq!(
        caption(at(MAIN, Walkouts, 0)),
        of(
            "Walkouts",
            "Am2 vs. Bm2 · Walkouts",
            "The fighters are coming out"
        )
    );
    assert_eq!(caption(judges()).1, "Am2 vs. Bm2 · Waiting for the result");
}

#[test]
fn a_card_has_no_score_so_nothing_reads_it_as_a_tied_game() {
    let g = at(MAIN, InRound, 5);
    let c = DirectorConfig::default();
    assert!(inputs::home_wp(&g, &c).is_none() && inputs::leverage_index(&g, &c).is_none());
    let n = Night::new(0, g.clone(), quiet());
    let (total, eval) = n.d.rate_untiled(&n.slate, &g, 0);
    assert!(!eval.close_late && eval.garbage_line.is_none());
    assert_eq!(
        eval.triggers.len(),
        1,
        "the bout, and no upset, rank or tie"
    );
    // A game with no tile is rated with the picture unknown, in every sport.
    assert_eq!(
        total,
        70.0 * n.d.cfg.content.unknown,
        "the bout's own points: no tension is added"
    );
}
