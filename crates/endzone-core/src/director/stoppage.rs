//! Is play stopped on the featured stream? (ez-058)
//!
//! An ordinary cut waits for it, so the picture does not leave in the middle of a play. Everything
//! is read as of what the stream shows, never from the feed's own time: the tile's break state, a
//! replay on the picture, the game clock on the picture, and what the feed says about play
//! ([`Slate::last_play_as_of`], [`Slate::play_state_as_of`]) at the stream's delay.

use super::config::StoppageConfig;
use super::content::ContentType;
use super::Candidate;
use crate::data::slate::Slate;
use crate::fight::BoutPhase;
use crate::model::{BreakState, Game, GameStatus, Millis, Sport};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Play {
    /// A play is on, or the next one could start any second.
    On,
    /// Between plays, or stopped by a whistle.
    Stopped,
    /// Nothing says. There is no stoppage to wait for.
    Unseen,
}

/// `game` is what the stream of `c` shows now.
pub(super) fn on_stream(
    slate: &Slate,
    game: &Game,
    c: &Candidate,
    content: ContentType,
    now: Millis,
    cfg: &StoppageConfig,
) -> Play {
    let at = now.saturating_sub(c.delay_ms);
    let within = |since: Millis, ms: u64| at.saturating_sub(since) < ms;
    // The detector hears of a stoppage from the feed, ahead of the stream.
    let break_shown = c.break_state != BreakState::Live && now >= c.break_since + c.delay_ms;
    if break_shown
        || game.status != GameStatus::InProgress
        || content == ContentType::HighlightOrReplay
    {
        return Play::Stopped;
    }
    let dead = if game.sport.is_basketball() {
        cfg.board_ms
    } else {
        cfg.after_score_ms
    };
    let scored = slate.last_score_as_of(&c.game_id, at);
    if scored.is_some_and(|s| within(s.at, dead)) {
        return Play::Stopped;
    }
    let clock = c.clock_stopped_ms.filter(|_| stops_with_play(game.sport));
    if clock.is_some_and(|ms| ms >= cfg.clock_stopped_ms) {
        return Play::Stopped;
    }
    if game.sport == Sport::Mma {
        return in_the_cage(game, cfg);
    }
    // A running clock is play, except in football, where it runs between plays too.
    if clock.is_some() && !game.sport.is_football() {
        return Play::On;
    }
    let stopped = match slate.last_play_as_of(&c.game_id, at) {
        Some(p) if game.sport.is_football() => {
            let ago = at.saturating_sub(p.wallclock.unwrap_or(0));
            let over = if p.play_type.is_snap() {
                cfg.play_ms
            } else {
                0
            };
            Some((over..cfg.next_snap_ms).contains(&ago))
        }
        _ => slate
            .play_state_as_of(&c.game_id, at)
            .map(|(since, stopped)| stopped && within(since, cfg.board_ms)),
    };
    match stopped {
        Some(true) => Play::Stopped,
        Some(false) => Play::On,
        None => Play::Unseen,
    }
}

/// When the stream of `c` starts its next play: the snap the feed already has, or the earliest it
/// usually comes after the last one. `now` while a play is on. Football only: no other feed says when
/// a play starts.
pub(super) fn next_play(
    slate: &Slate,
    game: &Game,
    c: &Candidate,
    now: Millis,
    cfg: &StoppageConfig,
) -> Option<Millis> {
    if !game.sport.is_football() {
        return None;
    }
    let at = now.saturating_sub(c.delay_ms);
    let snaps = || {
        let plays = slate.plays(&c.game_id).iter().rev();
        plays
            .filter(|p| p.play_type.is_snap())
            .filter_map(|p| p.wallclock)
    };
    let last = snaps().find(|w| *w <= at);
    if last.is_some_and(|w| at - w < cfg.play_ms) {
        return Some(now);
    }
    let next = snaps().take_while(|w| *w > at).last();
    next.or_else(|| last.map(|w| w.saturating_add(cfg.next_snap_ms)))
        .map(|w| w.saturating_add(c.delay_ms).max(now))
}

/// The clock on the picture stands while play is stopped. Soccer's never does, and baseball has none.
fn stops_with_play(sport: Sport) -> bool {
    sport.is_football() || sport.is_basketball() || sport == Sport::Hockey
}

/// A fight stops at the horn. A round with more left than the longest wait is not worth waiting out.
fn in_the_cage(game: &Game, cfg: &StoppageConfig) -> Play {
    let fighting = game
        .card()
        .and_then(|card| card.current())
        .is_some_and(|bout| bout.phase == BoutPhase::InRound);
    if !fighting {
        Play::Stopped
    } else if u64::from(game.clock_secs) * 1_000 <= cfg.max_wait_ms {
        Play::On
    } else {
        Play::Unseen
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use super::{next_play, on_stream, Play as OnStream};
    use crate::breaks::watermark::Watermark;
    use crate::data::PlaysUpdate;
    use crate::fight::test_support::{set, six_bouts};
    use crate::fight::BoutPhase;
    use crate::model::test_support::{baseball_game, card_game, cbb_game, game, soccer_game, team};
    use crate::model::{BaseballState, Play, Sport, WinProb};

    const DELAY: u64 = 20_000;

    /// A tied game early on. Nothing happens in it.
    fn quiet(id: &str) -> Game {
        let mut g = game(id);
        g.home = team(&format!("H{id}"), "Tamarack");
        g.away = team(&format!("A{id}"), "Prairie Lantern");
        g
    }

    /// First and goal with 2:11 left and down three: far more than a cut needs over `quiet`, and
    /// not yet the final two minutes.
    fn drive(id: &str) -> Game {
        let mut g = quiet(id);
        (g.period, g.clock_secs) = (4, 131);
        (g.home_score, g.away_score) = (20, 17);
        g.win_prob = Some(WinProb::new(0.35));
        g.situation.possession = Some(Side::Away);
        (g.situation.down, g.situation.yards_to_goal) = (Some(1), Some(4));
        g.situation.goal_to_go = true;
        g
    }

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

    fn rush(at: Millis) -> Play {
        Play {
            id: format!("a-{at}"),
            game_id: "a".into(),
            seq: at as u32,
            period: 1,
            clock_secs: 600,
            play_type: PlayType::Rush,
            offense: Some(Side::Home),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(60),
            home_score: 0,
            away_score: 0,
            text: "Rush for 4".into(),
            wallclock: Some(at),
            change_of_possession: false,
        }
    }

    /// Play-by-play of game `a`: a snap at each of `at`.
    fn snaps(s: &mut Slate, now: Millis, at: &[Millis]) {
        let plays = at.iter().map(|t| rush(*t)).collect();
        let up = PlaysUpdate {
            plays,
            ..Default::default()
        };
        s.apply_plays(now, "a", up);
    }

    /// `a` is featured from 0, with a snap at 100 s. `b` starts to drive at 90 s in the data, so a
    /// cut is wanted from then on. Both streams run `delay` behind.
    struct Pair {
        slate: Slate,
        cands: Vec<Candidate>,
        director: Director,
    }

    impl Pair {
        fn new(cfg: DirectorConfig, delay: u64) -> Self {
            let mut slate = Slate::new();
            slate.apply_scoreboard(0, vec![quiet("a"), quiet("b")]);
            let cands = vec![cand(0, "a", delay), cand(1, "b", delay)];
            let mut director = Director::new(cfg);
            assert_eq!(director.tick(0, &slate, &cands).featured, Some(0));
            Self {
                slate,
                cands,
                director,
            }
        }

        fn board(&mut self, now: Millis, g: Game) {
            self.slate.apply_scoreboard(now, vec![g]);
        }

        fn tick(&mut self, now: Millis) -> DirectorOutput {
            self.director.tick(now, &self.slate, &self.cands)
        }

        /// The first tick from `from` on that has `b` on, one second apart.
        fn cut_at(&mut self, from: Millis) -> Millis {
            (from..from + 60_000)
                .step_by(1_000)
                .find(|t| self.tick(*t).featured == Some(1))
                .expect("a cut")
        }
    }

    #[test]
    fn a_cut_waits_for_the_play_on_the_featured_stream_to_end() {
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(102_000, drive("b"));
        let out = p.tick(102_000);
        assert_eq!(out.featured, Some(0), "the play is running");
        let cap = 102_000 + p.director.cfg.stoppage.max_wait_ms;
        let pending = out.pending.expect("the cut is on its way");
        assert_eq!((pending.tile, pending.ready_at), (1, cap));
        assert_eq!(out.dwell.unwrap().stoppage_until, Some(cap));
        assert_eq!(p.tick(107_999).featured, Some(0));
        let out = p.tick(108_000);
        assert_eq!(out.featured, Some(1), "eight seconds after the snap");
        assert!(out.switched && out.pending.is_none());
        assert_eq!(out.dwell.unwrap().stoppage_until, None);
        let cut = p.director.decisions().last().unwrap();
        assert_eq!((cut.kind, cut.waited_ms), (DecisionKind::Switch, 6_000));
    }

    #[test]
    fn between_plays_there_is_nothing_to_wait_for() {
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(112_000, drive("b"));
        assert_eq!(p.tick(112_000).featured, Some(1));
        assert_eq!(p.director.decisions().last().unwrap().waited_ms, 0);
    }

    #[test]
    fn the_stoppage_is_the_streams_and_not_the_feeds() {
        // In the feed the play is long over. The stream, 20 s behind, is in the middle of it.
        let mut p = Pair::new(DirectorConfig::default(), DELAY);
        p.director.cfg.anticipation.enabled = false;
        p.board(80_000, drive("b"));
        snaps(&mut p.slate, 103_000, &[80_000]);
        assert_eq!(p.tick(100_000).featured, Some(0));
        assert_eq!(p.cut_at(101_000), 80_000 + DELAY + 8_000);
    }

    #[test]
    fn a_cut_never_waits_longer_than_the_cap() {
        // The last play was a while ago and nothing says when the next one ends.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(130_000, drive("b"));
        let cap = p.director.cfg.stoppage.max_wait_ms;
        assert!((20_000..=30_000).contains(&cap));
        assert_eq!(p.cut_at(130_000), 130_000 + cap);
        assert_eq!(p.director.decisions().last().unwrap().waited_ms, cap);
    }

    #[test]
    fn a_wait_starts_over_when_the_cut_was_not_wanted_for_a_while() {
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(130_000, drive("b"));
        assert!(p.tick(130_000).pending.is_some());
        // b scores nothing and goes quiet, then drives again.
        p.board(140_000, quiet("b"));
        assert!(p.tick(140_000).pending.is_none());
        p.board(150_000, drive("b"));
        let cap = p.director.cfg.stoppage.max_wait_ms;
        assert_eq!(p.tick(150_000).pending.unwrap().ready_at, 150_000 + cap);
    }

    #[test]
    fn a_big_moment_and_a_break_cut_in_the_middle_of_a_play() {
        // b scores the go-ahead touchdown while a's play is running.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        let mut b = quiet("b");
        b.away_score = 6;
        p.board(102_000, b);
        assert_eq!(p.tick(102_000).featured, Some(1));
        let cut = p.director.decisions().last().unwrap();
        assert_eq!((cut.kind, cut.waited_ms), (DecisionKind::BigMoment, 0));
        // a goes to a commercial.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.cands[0].break_state = BreakState::Break;
        p.cands[0].break_since = 101_000;
        assert_eq!(p.tick(102_000).featured, Some(1));
        let cut = p.director.decisions().last().unwrap();
        assert_eq!((cut.kind, cut.waited_ms), (DecisionKind::LeaveBreak, 0));
    }

    #[test]
    fn a_game_that_could_end_on_the_next_play_is_not_kept_waiting() {
        let mut p = Pair::new(DirectorConfig::default(), 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        let mut last_drive = drive("b");
        last_drive.clock_secs = 40;
        p.board(102_000, last_drive);
        let out = p.tick(102_000);
        assert_eq!(out.featured, Some(1));
        let tier = p.director.decisions().last().unwrap().reason.tier();
        assert!(tier.is_some_and(|t| t <= 2), "{tier:?}");
    }

    #[test]
    fn a_cut_made_early_is_there_when_the_other_stream_reaches_it() {
        // b's stream shows its last drive at 120 s. Nothing says when a's next play ends.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        p.cands[1].delay_ms = 10_000;
        snaps(&mut p.slate, 100_000, &[80_000]);
        let mut last_drive = drive("b");
        last_drive.clock_secs = 40;
        p.board(110_000, last_drive);
        let out = p.tick(110_000);
        assert_eq!(out.featured, Some(0));
        assert_eq!(out.pending.unwrap().ready_at, 120_000);
        assert_eq!(p.cut_at(111_000), 120_000);
    }

    /// Third and goal is not the last two minutes, so an ordinary cut can wait for it. Not into the
    /// ten seconds before its snap (ez-082).
    #[test]
    fn a_cut_does_not_wait_into_the_ten_seconds_before_the_other_games_play() {
        for delay in [0, 20_000, 45_000] {
            // a's play-by-play has nothing for a while: without b's snap the wait is the whole cap.
            let mut p = Pair::new(DirectorConfig::default(), delay);
            p.director.cfg.anticipation.enabled = false;
            snaps(&mut p.slate, 60_000, &[60_000]);
            // b gained the first down at 100 s. Its next snap comes 24 s later at the earliest.
            p.slate.apply_plays(
                100_000,
                "b",
                PlaysUpdate {
                    plays: vec![Play {
                        id: "b-1".into(),
                        game_id: "b".into(),
                        ..rush(100_000)
                    }],
                    ..Default::default()
                },
            );
            p.board(101_000, drive("b"));
            let next = 100_000 + delay + p.director.cfg.stoppage.next_snap_ms;
            let at = p.cut_at(101_000 + delay);
            assert!(next - at >= 10_000, "delay {delay}: {} ms", next - at);
        }
    }

    #[test]
    fn the_next_play_is_the_feeds_snap_or_the_earliest_one() {
        let cfg = StoppageConfig::default();
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![quiet("a")]);
        let c = cand(0, "a", DELAY);
        let g = quiet("a");
        let next = |s: &Slate, now| next_play(s, &g, &c, now, &cfg);
        assert_eq!(next(&s, 90_000), None, "no play-by-play yet");
        snaps(&mut s, 145_000, &[100_000, 140_000]);
        assert_eq!(next(&s, 119_000), Some(120_000), "the feed has it");
        assert_eq!(next(&s, 120_000), Some(120_000), "it is on");
        assert_eq!(next(&s, 127_000), Some(127_000), "it is still on");
        assert_eq!(next(&s, 128_000), Some(160_000), "the one after it");
        assert_eq!(next(&s, 168_000), Some(184_000), "24 s after the last");
        assert_eq!(next(&s, 190_000), Some(190_000), "any second now");
        // No other feed says when a play starts.
        assert_eq!(next_play(&s, &baseball_game("a"), &c, 119_000, &cfg), None);
    }

    #[test]
    fn the_wait_can_be_turned_off() {
        let mut cfg = DirectorConfig::default();
        cfg.stoppage.enabled = false;
        let mut p = Pair::new(cfg, 0);
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(102_000, drive("b"));
        assert_eq!(p.tick(102_000).featured, Some(1));
    }

    #[test]
    fn a_lost_picture_and_a_pin_that_returns_do_not_wait() {
        // The stream left the game: no scorebug and no network mark.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        p.cands[0].bug_on_screen = false;
        p.cands[0].watermark = WatermarkSignal {
            state: Watermark::Clear,
            confidence: 0.9,
        };
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.board(101_000, drive("b"));
        p.tick(101_000);
        // The picture's 1.5 s of smoothing, and no wait after it.
        assert_eq!(p.director.cfg.content.smoothing_ms, 1_500);
        assert_eq!(p.cut_at(102_000), 103_000);
        // A pinned game is back from its commercial while the stand-in's play runs.
        let mut p = Pair::new(DirectorConfig::default(), 0);
        p.director
            .toggle_pin(1, 1_000, &p.slate, &p.cands)
            .expect("pinned");
        p.cands[1].break_state = BreakState::Break;
        assert_eq!(p.tick(90_000).featured, Some(0));
        snaps(&mut p.slate, 100_000, &[100_000]);
        p.cands[1].break_state = BreakState::Live;
        assert_eq!(p.tick(101_000).featured, Some(1));
    }

    // ---------- the signs of a stoppage ----------

    /// What a stream at the feed's own time shows of `now`'s board, after `before`.
    fn seen(before: &Game, now: &Game, ago: Millis, clock_stopped_ms: Option<u64>) -> OnStream {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![before.clone()]);
        s.apply_scoreboard(100_000, vec![now.clone()]);
        let mut c = cand(0, &now.id, 0);
        c.clock_stopped_ms = clock_stopped_ms;
        on_stream(
            &s,
            now,
            &c,
            ContentType::LiveGameplay,
            100_000 + ago,
            &StoppageConfig::default(),
        )
    }

    #[test]
    fn the_clock_on_the_picture_says_when_play_stops() {
        for sport in [Sport::Hockey, Sport::Basketball, Sport::CollegeBasketball] {
            let mut g = game("g");
            g.sport = sport;
            assert_eq!(seen(&g, &g, 0, Some(0)), OnStream::On, "{sport:?}");
            assert_eq!(seen(&g, &g, 0, Some(3_000)), OnStream::Stopped, "{sport:?}");
            // No clock and no word from the board: nothing to wait for.
            assert_eq!(seen(&g, &g, 0, None), OnStream::Unseen, "{sport:?}");
        }
        // Football's clock also runs between plays, so only a stopped one says something.
        let g = game("g");
        assert_eq!(seen(&g, &g, 0, Some(3_000)), OnStream::Stopped);
        assert_eq!(seen(&g, &g, 0, Some(0)), OnStream::Unseen);
        // Soccer's never stops, so a clock that stands still is a misread.
        let g = soccer_game("g");
        assert_eq!(seen(&g, &g, 0, Some(9_000)), OnStream::Unseen);
    }

    #[test]
    fn a_board_without_play_by_play_says_when_a_play_is_over() {
        // Football: a new down. Baseball: a pitch.
        let mut down = game("g");
        down.situation.down = Some(2);
        let pitch = baseball_game("g");
        let mut strike = pitch.clone();
        strike.baseball = Some(BaseballState {
            strikes: 2,
            ..pitch.baseball.clone().unwrap()
        });
        for (before, now) in [(game("g"), down), (pitch, strike)] {
            assert_eq!(seen(&before, &now, 5_000, None), OnStream::Stopped);
            assert_eq!(seen(&before, &now, 15_000, None), OnStream::On);
            assert_eq!(seen(&now, &now, 5_000, None), OnStream::Unseen);
        }
        // Basketball: a whistle, then play goes on.
        let mut foul = cbb_game("g");
        foul.last_play_text = Some("Foul on R. Vale".into());
        foul.situation.play_stopped = Some(true);
        assert_eq!(seen(&cbb_game("g"), &foul, 5_000, None), OnStream::Stopped);
        let mut rebound = foul.clone();
        rebound.last_play_text = Some("T. Marsh Defensive Rebound".into());
        rebound.situation.play_stopped = Some(false);
        assert_eq!(seen(&foul, &rebound, 5_000, None), OnStream::On);
    }

    #[test]
    fn after_a_score_play_stays_dead_for_the_kickoff_or_the_faceoff() {
        let hockey = Game {
            sport: Sport::Hockey,
            ..game("g")
        };
        for (before, dead_for) in [
            (game("g"), 29_000),
            (hockey, 29_000),
            (cbb_game("g"), 11_000),
        ] {
            let mut now = before.clone();
            now.home_score += 3;
            assert_eq!(seen(&before, &now, dead_for, None), OnStream::Stopped);
            assert_eq!(seen(&before, &now, dead_for + 2_000, None), OnStream::On);
        }
    }

    #[test]
    fn a_fight_is_left_at_the_horn_when_it_is_close() {
        let bout = |phase, clock| {
            let mut bouts = six_bouts();
            set(&mut bouts[0], phase, 1, clock);
            let mut g = card_game("g", bouts);
            g.clock_secs = clock;
            g
        };
        let on = bout(BoutPhase::InRound, 200);
        assert_eq!(seen(&on, &on, 0, None), OnStream::Unseen);
        let late = bout(BoutPhase::InRound, 15);
        assert_eq!(seen(&late, &late, 0, None), OnStream::On);
        let corner = bout(BoutPhase::BetweenRounds, 0);
        assert_eq!(seen(&corner, &corner, 0, None), OnStream::Stopped);
    }

    #[test]
    fn a_likely_break_counts_once_the_stream_shows_it() {
        let g = quiet("a");
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![g.clone()]);
        snaps(&mut s, 100_000, &[100_000]);
        let mut c = cand(0, "a", DELAY);
        c.break_state = BreakState::LikelyBreak;
        c.break_since = 103_000;
        let see = |content, now| on_stream(&s, &g, &c, content, now, &StoppageConfig::default());
        assert_eq!(see(ContentType::LiveGameplay, 122_000), OnStream::On);
        assert_eq!(see(ContentType::LiveGameplay, 123_000), OnStream::Stopped);
        // The broadcast shows replays between plays.
        assert_eq!(
            see(ContentType::HighlightOrReplay, 122_000),
            OnStream::Stopped
        );
    }
}
