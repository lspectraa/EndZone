//! Slate state: merges scoreboard polls, play-by-play and win probability into one view and emits
//! [`SlateEvent`]s that drive the break detector and the director.

use super::PlaysUpdate;
use crate::breaks::PERIOD_BUFFER_MS;
use crate::fight::{BoutPhase, FightCard};
use crate::model::{
    Board, Game, GameId, GameStatus, InningHalf, Millis, Play, PlayType, Pregame, Side, Sport,
    WinProbPoint, MAX_STREAM_DELAY_MS,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

/// How recently a game must have been seen on for its first final board to say when it ended.
/// Past this (the app was closed, asleep or offline) the end is unknown. The slowest poll
/// setting is 2 minutes.
const END_SEEN_WITHIN_MS: Millis = 10 * 60 * 1000;

/// How long a sport's boards can leave an unfinished game out before its last score is too old to
/// go by (ez-024). Several polls at the slowest setting (2 minutes), so one odd board is not enough.
const OFF_BOARD_AFTER_MS: Millis = 10 * 60 * 1000;

/// Something that happened on the slate, observed at engine time `at`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SlateEvent {
    /// A new play from play-by-play.
    Play { at: Millis, play: Play },
    /// The scoreboard changed in a way that implies a snap happened (down/distance/spot/clock),
    /// for games without play-by-play.
    ScoreboardSnap { at: Millis, game_id: GameId },
    /// Score changed on the scoreboard.
    Score {
        at: Millis,
        game_id: GameId,
        side: Side,
        points: u16,
    },
    /// Quarter ended (period advanced) or halftime/final reached.
    PeriodEnd {
        at: Millis,
        game_id: GameId,
        period: u8,
    },
    /// Status changed (e.g. halftime → in progress).
    Status {
        at: Millis,
        game_id: GameId,
        status: crate::model::GameStatus,
    },
    /// A sport-specific stoppage read from the scoreboard (baseball: the half-inning ended, a
    /// pitching change, a replay review, a mound visit).
    Cue {
        at: Millis,
        game_id: GameId,
        cue: Cue,
    },
}

/// Stoppages a scoreboard implies: baseball's, and the college basketball media timeout.
/// Football's come from play-by-play instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Cue {
    /// Third out: the half-inning is over (a commercial follows on almost every broadcast).
    HalfInningEnd,
    /// A new pitcher inside a half-inning (never a break, ez-089).
    PitchingChange,
    /// A call is under replay review (the broadcast usually stays on).
    Review,
    /// A mound visit (short; no commercial).
    MoundVisit,
    /// College basketball: the clock passed a media-timeout mark and then stopped (the next
    /// poll shows the same clock). That first dead ball is the TV timeout.
    MediaTimeout,
}

impl SlateEvent {
    pub fn game_id(&self) -> &str {
        match self {
            SlateEvent::Play { play, .. } => &play.game_id,
            SlateEvent::ScoreboardSnap { game_id, .. }
            | SlateEvent::Score { game_id, .. }
            | SlateEvent::PeriodEnd { game_id, .. }
            | SlateEvent::Status { game_id, .. }
            | SlateEvent::Cue { game_id, .. } => game_id,
        }
    }

    pub fn at(&self) -> Millis {
        match self {
            SlateEvent::Play { at, .. }
            | SlateEvent::ScoreboardSnap { at, .. }
            | SlateEvent::Score { at, .. }
            | SlateEvent::PeriodEnd { at, .. }
            | SlateEvent::Status { at, .. }
            | SlateEvent::Cue { at, .. } => *at,
        }
    }
}

#[derive(Debug, Clone, Default)]
struct GameTrack {
    /// When a scoreboard last had this game on it.
    on_board_at: Option<Millis>,
    plays: Vec<Play>,
    /// Home WP after each play, stamped with the play's time.
    wp: Vec<(Millis, f32)>,
    /// When the game was first seen as final, so a long-finished game can be dropped.
    final_since: Option<Millis>,
    /// When the game ended, when that was watched (see [`Slate::ended_at`]).
    ended_at: Option<Millis>,
    /// When a board first had the game over, called off included.
    over_since: Option<Millis>,
    last_score_at: Option<Millis>,
    /// Engine time of the latest play or scoreboard-implied snap.
    last_activity_at: Option<Millis>,
    last_scoring_side: Option<Side>,
    last_scoring_type: Option<PlayType>,
    last_scoring_wp: Option<(f32, f32)>,
    /// Scores in order, so a delayed stream can still see an earlier one.
    score_log: Vec<Logged>,
    /// Baseball: a runner has reached base for (home, away) at some point this game.
    reached: [bool; 2],
    /// Baseball: the game has been watched since the 1st inning, so "nobody has reached" is
    /// known rather than guessed.
    seen_from_start: Option<bool>,
    /// Baseball: the last half-inning whose end was reported, so it is reported once.
    half_end_seen: Option<(u8, InningHalf)>,
    /// College basketball: a media-timeout mark the clock passed (period, mark) whose dead ball
    /// has not come yet.
    media_due: Option<(u8, u32)>,
    /// MMA: when each knockdown was first on the board, oldest first. The feed gives them no time.
    knockdowns: Vec<Millis>,
    /// Hockey: when a summary last said who is on the ice.
    skaters_at: Option<Millis>,
    /// Hockey: when the power-play flag was last read.
    power_play_at: Option<Millis>,
}

/// Hockey: what was read longer ago than this says nothing about who is on the ice now. It is a
/// minor penalty's length, and as long as the slowest play-by-play setting.
const SKATERS_FRESH_MS: Millis = 120_000;

/// Football posts a score twice, on the board and in the play-by-play. This long after one, the
/// board's next score is taken for the same one.
const SCORE_POSTED_TWICE_MS: Millis = 60_000;

/// A score in a game's log.
#[derive(Debug, Clone, Copy)]
struct Logged {
    score: LastScore,
    /// It came within [`SCORE_POSTED_TWICE_MS`] of the one before it (never in football). The
    /// moments need every score (ez-075). [`Slate::last_score`] is paced: in basketball there would
    /// always be a new one, which says play has stopped and raises the game's polls.
    close: bool,
}

#[derive(Debug, Clone)]
struct GameSample {
    at: Millis,
    game: Arc<Game>,
}

#[derive(Debug, Clone, Default)]
pub struct Slate {
    /// Shared with the history and with whoever draws them. A poll that changes nothing keeps the
    /// same one, so "is it the same game" is a pointer comparison.
    games: BTreeMap<GameId, Arc<Game>>,
    order: Vec<GameId>,
    tracks: HashMap<GameId, GameTrack>,
    /// Scoreboard pictures, oldest first, kept for [`MAX_STREAM_DELAY_MS`].
    history: HashMap<GameId, Vec<GameSample>>,
    /// When each current board was last read (see [`Slate::note_board`]).
    boards_at: BTreeMap<Board, Millis>,
}

/// Summary of the most recent score in a game, for "Just scored" captions and the director's
/// big-moment path.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LastScore {
    pub at: Millis,
    /// The last board that did not have it, when a board is all that says when it happened. `None`
    /// when `at` is the time of the play itself.
    pub seen_without: Option<Millis>,
    pub side: Side,
    pub play_type: Option<PlayType>,
    /// Scoring team's WP before → after, when known.
    pub wp: Option<(f32, f32)>,
    /// Points the play scored (0 when the feed didn't say).
    pub points: u16,
    /// (away, home) score after the play.
    pub score_after: (u16, u16),
}

impl LastScore {
    /// (away, home) score before the play.
    pub fn score_before(&self) -> (u16, u16) {
        let (away, home) = self.score_after;
        match self.side {
            Side::Away => (away.saturating_sub(self.points), home),
            Side::Home => (away, home.saturating_sub(self.points)),
        }
    }

    /// Both are of the same points: one side's, and the scores they went through overlap.
    pub fn same_points(&self, other: &LastScore) -> bool {
        let through = |s: &LastScore| match s.side {
            Side::Away => (s.score_before().0, s.score_after.0),
            Side::Home => (s.score_before().1, s.score_after.1),
        };
        let ((from, to), (other_from, other_to)) = (through(self), through(other));
        self.side == other.side && from.max(other_from) < to.min(other_to)
    }
}

impl Slate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn games(&self) -> impl Iterator<Item = &Game> {
        self.shared_games().map(Arc::as_ref)
    }

    /// [`Slate::games`] to keep: the same `Arc` until something about the game changes.
    pub fn shared_games(&self) -> impl Iterator<Item = &Arc<Game>> {
        self.order.iter().filter_map(|id| self.games.get(id))
    }

    pub fn game(&self, id: &str) -> Option<&Game> {
        self.games.get(id).map(Arc::as_ref)
    }

    pub fn shared_game(&self, id: &str) -> Option<&Arc<Game>> {
        self.games.get(id)
    }

    /// `(at, period, clock_secs)` samples, oldest first, for lining a picture's clock up
    /// with the feed.
    pub fn clock_history(&self, id: &str) -> Vec<(Millis, u8, u32)> {
        self.history
            .get(id)
            .map(|h| {
                h.iter()
                    .map(|s| (s.at, s.game.period, s.game.clock_secs))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// `(at, away score, home score)` samples, oldest first.
    pub fn score_history(&self, id: &str) -> Vec<(Millis, u16, u16)> {
        self.history
            .get(id)
            .map(|h| {
                h.iter()
                    .map(|s| (s.at, s.game.away_score, s.game.home_score))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Oldest saved scoreboard. Used when the stream is further behind than the history.
    pub fn earliest(&self, id: &str) -> Option<(Millis, &Game)> {
        self.history.get(id)?.first().map(|s| (s.at, &*s.game))
    }

    /// The scoreboard picture a stream delayed until `at` would be showing,
    /// with the time that sample was stored.
    pub fn board_at(&self, id: &str, at: Millis) -> Option<(Millis, &Game)> {
        self.history
            .get(id)?
            .iter()
            .rev()
            .find(|s| s.at <= at)
            .map(|s| (s.at, &*s.game))
    }

    /// The scoreboard picture a stream delayed until `at` would be showing.
    pub fn game_as_of(&self, id: &str, at: Millis) -> Option<&Game> {
        self.shared_as_of(id, at).map(Arc::as_ref)
    }

    /// [`Slate::game_as_of`] to keep, like [`Slate::shared_games`].
    pub fn shared_as_of(&self, id: &str, at: Millis) -> Option<&Arc<Game>> {
        let boards = self.history.get(id)?;
        boards.iter().rev().find(|s| s.at <= at).map(|s| &s.game)
    }

    /// The saved boards up to `at`, oldest first.
    pub fn boards_as_of(&self, id: &str, at: Millis) -> impl Iterator<Item = &Game> {
        self.history
            .get(id)
            .into_iter()
            .flatten()
            .take_while(move |s| s.at <= at)
            .map(|s| &*s.game)
    }

    /// The last in-progress board at or before `at`. A stream whose clock is still
    /// running shows this after the feed has gone to a break or a final.
    pub fn playing_as_of(&self, id: &str, at: Millis) -> Option<&Game> {
        self.history.get(id)?.iter().rev().find_map(|s| {
            (s.at <= at && s.game.status == GameStatus::InProgress).then_some(&*s.game)
        })
    }

    /// MMA: the last board of a bout that a stream showing `at` saw end less than
    /// [`PERIOD_BUFFER_MS`] ago. A tile waits that long before it dims, as after every period, so
    /// the finish and its first replay stay up: the director judges a featured card by this bout,
    /// and the shell leaves the tile on the grid. ADR-018, see docs/adrs/018-fight-cards.md.
    pub fn bout_just_ended(&self, id: &str, at: Millis) -> Option<&Game> {
        let boards = self.history.get(id)?;
        let last = boards
            .iter()
            .rposition(|s| s.at <= at && s.game.status == GameStatus::InProgress)?;
        let ended = boards.get(last + 1).filter(|s| s.at <= at)?;
        let held = ended.game.card().is_some()
            && matches!(
                ended.game.status,
                GameStatus::Intermission | GameStatus::Final
            )
            && at < ended.at + PERIOD_BUFFER_MS;
        held.then_some(&boards[last].game)
    }

    /// The last board at or before `at` that is not final. Used while a stream is still
    /// in the game and the live feed has already moved on.
    pub fn open_as_of(&self, id: &str, at: Millis) -> Option<&Game> {
        self.history
            .get(id)?
            .iter()
            .rev()
            .find(|s| s.at <= at && s.game.status != GameStatus::Final)
            .map(|s| &*s.game)
    }

    pub fn plays(&self, id: &str) -> &[Play] {
        self.tracks
            .get(id)
            .map(|t| t.plays.as_slice())
            .unwrap_or(&[])
    }

    /// Home win-probability history the stream can already have seen (oldest first).
    pub fn wp_as_of(&self, id: &str, at: Millis) -> Vec<(Millis, f32)> {
        self.tracks
            .get(id)
            .map(|t| t.wp.iter().copied().filter(|(ts, _)| *ts <= at).collect())
            .unwrap_or_default()
    }

    /// Home win-probability history (oldest first), including points still ahead of a stream.
    pub fn wp_history(&self, id: &str) -> Vec<f32> {
        self.wp_as_of(id, u64::MAX)
            .into_iter()
            .map(|(_, w)| w)
            .collect()
    }

    /// The latest play seen for a game.
    pub fn last_play(&self, id: &str) -> Option<&Play> {
        self.tracks.get(id).and_then(|t| t.plays.last())
    }

    /// Latest play whose clock is at or before `at`. Untimed plays stay visible.
    pub fn last_play_as_of(&self, id: &str, at: Millis) -> Option<&Play> {
        self.tracks
            .get(id)?
            .plays
            .iter()
            .rev()
            .find(|p| match p.wallclock {
                Some(w) => w <= at,
                None => true,
            })
    }

    /// The newest change by `at` that says something about play, for games without play-by-play
    /// (ez-058): when it was on the board, and whether it ended or stopped play. `None` when no
    /// board has said anything about play.
    pub fn play_state_as_of(&self, id: &str, at: Millis) -> Option<(Millis, bool)> {
        let boards = self.history.get(id)?;
        let shown = boards.iter().rposition(|s| s.at <= at)?;
        (1..=shown)
            .rev()
            .find_map(|i| Some((boards[i].at, stopped(&boards[i - 1].game, &boards[i].game)?)))
    }

    pub fn last_score(&self, id: &str) -> Option<LastScore> {
        let t = self.tracks.get(id)?;
        let paced = t.score_log.iter().rev().find(|l| !l.close);
        let logged = paced
            .map(|l| l.score)
            .filter(|s| Some(s.at) == t.last_score_at);
        Some(LastScore {
            at: t.last_score_at?,
            seen_without: logged.and_then(|s| s.seen_without),
            side: t.last_scoring_side?,
            play_type: t.last_scoring_type,
            wp: t.last_scoring_wp,
            points: logged.map_or(0, |s| s.points),
            score_after: logged.map_or((0, 0), |s| s.score_after),
        })
    }

    /// Latest score that had already happened by `at`. One that followed another within a minute is
    /// left out ([`Slate::scores_between`] has it).
    pub fn last_score_as_of(&self, id: &str, at: Millis) -> Option<LastScore> {
        let t = self.tracks.get(id)?;
        let paced = t.score_log.iter().rev().filter(|l| !l.close);
        if let Some(s) = paced.map(|l| l.score).find(|s| s.at <= at) {
            return Some(s);
        }
        let ls = self.last_score(id)?;
        (ls.at <= at).then_some(ls)
    }

    /// Every score in the log with `from <= at <= to`, oldest first (the log keeps
    /// [`MAX_STREAM_DELAY_MS`] of them).
    pub fn scores_between(&self, id: &str, from: Millis, to: Millis) -> Vec<LastScore> {
        self.tracks
            .get(id)
            .map(|t| {
                t.score_log
                    .iter()
                    .map(|l| l.score)
                    .filter(|s| s.at >= from && s.at <= to)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Plays whose wallclock is in `from..=to`, oldest first. Untimed plays are left out.
    pub fn plays_between(&self, id: &str, from: Millis, to: Millis) -> Vec<Play> {
        self.plays(id)
            .iter()
            .filter(|p| p.wallclock.is_some_and(|at| at >= from && at <= to))
            .cloned()
            .collect()
    }

    /// Last-play text changes on the saved boards with `from <= at <= to`, oldest first: the board
    /// each was on, the board before it, and the text. Used when a game has no play-by-play feed
    /// (ez-048).
    pub fn last_play_texts_between(
        &self,
        id: &str,
        from: Millis,
        to: Millis,
    ) -> Vec<(Millis, Millis, String)> {
        let Some(history) = self.history.get(id) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        let mut prev: Option<&str> = None;
        let mut before = None;
        for sample in history {
            let text = sample.game.last_play_text.as_deref();
            if text != prev {
                if let Some(t) = text.filter(|t| !t.is_empty()) {
                    if sample.at >= from && sample.at <= to {
                        out.push((sample.at, before.unwrap_or(sample.at), t.to_string()));
                    }
                }
                prev = text;
            }
            before = Some(sample.at);
        }
        out
    }

    /// The first saved board at or after `at` (the board that shows a score made at `at`), else
    /// the latest.
    pub fn game_at_or_after(&self, id: &str, at: Millis) -> Option<&Game> {
        let h = self.history.get(id)?;
        h.iter()
            .find(|s| s.at >= at)
            .or_else(|| h.last())
            .map(|s| &*s.game)
    }

    /// Baseball: whether `side` has had a runner reach base this game. `None` when the app
    /// joined after the 1st inning and can't know.
    pub fn reached_base(&self, id: &str, side: Side) -> Option<bool> {
        let t = self.tracks.get(id)?;
        if t.seen_from_start != Some(true) {
            return None;
        }
        Some(t.reached[side_idx(side)])
    }

    /// MMA: the latest knockdown the board had by `at`.
    pub fn knockdown_as_of(&self, id: &str, at: Millis) -> Option<Millis> {
        let t = self.tracks.get(id)?;
        t.knockdowns.iter().rev().copied().find(|k| *k <= at)
    }

    /// MMA: when the board first had the newest finished bout as over. `None` once no stream can
    /// still be short of it.
    pub fn last_finish(&self, id: &str) -> Option<Millis> {
        let over = |s: &GameSample| s.game.card().map_or(0.0, FightCard::share_over);
        let boards = self.history.get(id)?;
        let ended = boards.windows(2).rev().find(|b| over(&b[1]) > over(&b[0]));
        ended.map(|b| b[1].at)
    }

    /// Engine time of the latest play / snap seen for a game.
    pub fn last_activity(&self, id: &str) -> Option<Millis> {
        self.tracks.get(id).and_then(|t| t.last_activity_at)
    }

    /// When the game ended: its first final board, if the game was still on shortly before that.
    /// `None` while it is on, and for a game that was already over when the app started.
    /// ADR-017: the feed has no end time, and a guess would call an old final new. See
    /// docs/adrs/017-top-game-ranking.md.
    pub fn ended_at(&self, id: &str) -> Option<Millis> {
        self.tracks.get(id).and_then(|t| t.ended_at)
    }

    /// When a board first said this game is over, called off included. At a start that is the first
    /// board, so it is always later than anything saved before. ADR-019, see docs/adrs/019-old-games.md.
    pub fn over_since(&self, id: &str) -> Option<Millis> {
        self.tracks.get(id).and_then(|t| t.over_since)
    }

    /// The newest saved board has the game on, and is recent enough to date an end by.
    fn seen_on(&self, id: &str, now: Millis) -> bool {
        self.history
            .get(id)
            .and_then(|h| h.last())
            .is_some_and(|s| {
                (s.game.status.is_live() || s.game.status == GameStatus::Intermission)
                    && now.saturating_sub(s.at) <= END_SEEN_WITHIN_MS
            })
    }

    /// This current board was read. One with no games counts too: it left every game out.
    /// Yesterday's board does not, because it leaves out today's games.
    pub fn note_board(&mut self, board: impl Into<Board>, now: Millis) {
        self.boards_at.insert(board.into(), now);
    }

    /// When a current board was last read.
    pub fn board_read_at(&self, board: Board) -> Option<Millis> {
        self.boards_at.get(&board).copied()
    }

    /// How long its boards have left an unfinished game out. It runs to the newest board, not to
    /// the clock, so a game does not go missing while the app is offline.
    fn missing_for(&self, id: &str) -> Millis {
        let Some(g) = self.games.get(id) else {
            return 0;
        };
        if matches!(g.status, GameStatus::Final | GameStatus::Postponed) {
            return 0;
        }
        let seen = self.tracks.get(id).and_then(|t| t.on_board_at);
        match (self.boards_at.get(&g.board()), seen) {
            (Some(board), Some(seen)) => board.saturating_sub(seen),
            _ => 0,
        }
    }

    /// The newest board does not have this unfinished game, and nothing newer does.
    pub fn left_out(&self, id: &str) -> bool {
        self.missing_for(id) > 0
    }

    /// An unfinished game its sport's boards dropped a while ago. Its score and clock are stuck at
    /// the last board that had it, so it must not lead (ez-024).
    /// ADR-017: such a game has no place. See docs/adrs/017-top-game-ranking.md.
    pub fn off_board(&self, id: &str) -> bool {
        self.missing_for(id) > OFF_BOARD_AFTER_MS
    }

    pub fn apply_pregame(&mut self, rows: &[Pregame]) {
        for r in rows {
            if let Some(g) = self.games.get_mut(&r.game_id) {
                Arc::make_mut(g).pregame = Some(r.clone());
            }
        }
    }

    /// Merge a scoreboard poll. Returns events derived from differences with the last poll.
    pub fn apply_scoreboard(&mut self, now: Millis, games: Vec<Game>) -> Vec<SlateEvent> {
        let mut ev = Vec::new();
        for mut g in games {
            let id = g.id.clone();
            let feed_wp = g.win_prob;
            if g.sport.is_baseball() {
                self.note_baseball(&g);
            }
            let prev = self.games.get(&id).cloned();
            if let Some(prev) = prev.as_deref() {
                // Keep fresher fields the scoreboard may lack.
                if g.pregame.is_none() {
                    g.pregame = prev.pregame.clone();
                }
                if g.win_prob.is_none() {
                    g.win_prob = prev.win_prob;
                }
                if g.starts_at.is_none() {
                    g.starts_at = prev.starts_at;
                }
                // Hockey's board does not say who is on the ice.
                let track = self.tracks.get(&id);
                let fresh = |at: Option<Millis>| {
                    at.is_some_and(|at| now.saturating_sub(at) <= SKATERS_FRESH_MS)
                };
                if fresh(track.and_then(|t| t.skaters_at)) {
                    g.situation.skaters = prev.situation.skaters;
                }
                if fresh(track.and_then(|t| t.power_play_at)) {
                    g.situation.power_play = prev.situation.power_play;
                }
                if let Some(old) = &prev.matchup_info {
                    let started = g.status != GameStatus::Scheduled;
                    let now = g.matchup_info.take().unwrap_or_default();
                    g.matchup_info = Some(Box::new(now.after(old, started)));
                }
                for side in [Side::Home, Side::Away] {
                    if g.score(side) > prev.score(side) {
                        let points = g.score(side) - prev.score(side);
                        ev.push(SlateEvent::Score {
                            at: now,
                            game_id: id.clone(),
                            side,
                            points,
                        });
                        let t = self.tracks.entry(id.clone()).or_default();
                        let close = t
                            .last_score_at
                            .is_some_and(|a| now.saturating_sub(a) <= SCORE_POSTED_TWICE_MS);
                        if !close {
                            t.last_score_at = Some(now);
                            t.last_scoring_side = Some(side);
                            t.last_scoring_type = None;
                            t.last_scoring_wp = None;
                        }
                        // Football's play-by-play can have this score already. Every other sport
                        // has only the board, so there it is a score of its own.
                        if !(close && g.sport.is_football()) {
                            let score = LastScore {
                                at: now,
                                seen_without: t.on_board_at.or(Some(now)),
                                side,
                                play_type: None,
                                wp: None,
                                points,
                                score_after: (g.away_score, g.home_score),
                            };
                            t.log_score(score, close);
                        }
                    }
                }
                // The minute between two rounds of a fight is on the air: not a period break.
                if g.period > prev.period && prev.period > 0 && g.sport != Sport::Mma {
                    ev.push(SlateEvent::PeriodEnd {
                        at: now,
                        game_id: id.clone(),
                        period: prev.period,
                    });
                }
                if g.status != prev.status {
                    ev.push(SlateEvent::Status {
                        at: now,
                        game_id: id.clone(),
                        status: g.status,
                    });
                }
                let baseball = g.sport.is_baseball();
                let (cues, pitch) = if baseball {
                    let seen = self.tracks.get(&id).and_then(|t| t.half_end_seen);
                    baseball_diff(prev, &g, seen)
                } else {
                    (vec![], false)
                };
                for cue in &cues {
                    if *cue == Cue::HalfInningEnd {
                        let key = prev.baseball.as_ref().map(|b| (prev.period, b.half));
                        self.tracks.entry(id.clone()).or_default().half_end_seen = key;
                    }
                    ev.push(SlateEvent::Cue {
                        at: now,
                        game_id: id.clone(),
                        cue: *cue,
                    });
                }
                if new_knockdown(prev, &g) {
                    let t = self.tracks.entry(id.clone()).or_default();
                    t.knockdowns.push(now);
                    t.knockdowns
                        .retain(|at| now.saturating_sub(*at) <= 2 * MAX_STREAM_DELAY_MS);
                }
                // A baseball "snap" is a pitch: the count, outs, runners or score moved inside
                // a half. The third out and a pitching change are stoppages, not pitches. A
                // fight's is a round that starts or ends, whatever its clock says.
                let moved = if baseball {
                    pitch
                } else if g.sport == Sport::Mma {
                    g.period > 0 && round_of(&g) != round_of(prev)
                } else {
                    ball_moved(prev, &g)
                };
                // Soccer stoppage time holds the clock at 0 left; the added minute still runs.
                let clock_ran = g.period == prev.period
                    && (g.clock_secs < prev.clock_secs || g.added_secs() > prev.added_secs());
                let track = self.tracks.entry(id.clone()).or_default();
                if let Some(cue) = media_timeout(track, prev, &g, clock_ran) {
                    ev.push(SlateEvent::Cue {
                        at: now,
                        game_id: id.clone(),
                        cue,
                    });
                }
                if g.status == crate::model::GameStatus::InProgress && (moved || clock_ran) {
                    self.tracks.entry(id.clone()).or_default().last_activity_at = Some(now);
                    ev.push(SlateEvent::ScoreboardSnap {
                        at: now,
                        game_id: id.clone(),
                    });
                }
            } else {
                self.order.push(id.clone());
            }
            // A scoreboard-only baseball game has no play feed, so the board's win probability
            // is its history (the swing signal needs more than one point).
            if g.sport.is_baseball() && g.status == GameStatus::InProgress {
                if let Some(wp) = feed_wp {
                    let t = self.tracks.entry(id.clone()).or_default();
                    if t.wp.last().is_none_or(|(_, w)| *w != wp.home) {
                        t.wp.push((now, wp.home));
                        let extra = t.wp.len().saturating_sub(400);
                        if extra > 0 {
                            t.wp.drain(0..extra);
                        }
                    }
                }
            }
            let status = g.status;
            let was_on = self.seen_on(&id, now);
            let g = match prev {
                Some(prev) if *prev == g => prev,
                _ => Arc::new(g),
            };
            self.games.insert(id.clone(), g);
            let track = self.tracks.entry(id.clone()).or_default();
            track.on_board_at = Some(now);
            track.over_since = status.is_over().then(|| track.over_since.unwrap_or(now));
            if status == crate::model::GameStatus::Final {
                if track.final_since.is_none() {
                    track.final_since = Some(now);
                    track.ended_at = was_on.then_some(now);
                }
            } else {
                track.final_since = None;
                track.ended_at = None;
            }
            self.remember(&id, now);
        }
        ev
    }

    /// Merge a play-by-play update. Returns one event per new play.
    pub fn apply_plays(&mut self, now: Millis, game_id: &str, up: PlaysUpdate) -> Vec<SlateEvent> {
        let mut ev = Vec::new();
        let t = self.tracks.entry(game_id.to_string()).or_default();
        let last_seq = t.plays.last().map(|p| p.seq);
        let known: std::collections::HashSet<String> =
            t.plays.iter().map(|p| p.id.clone()).collect();
        for mut p in up.plays {
            if known.contains(&p.id) || last_seq.is_some_and(|s| p.seq <= s) {
                continue;
            }
            let at = p.wallclock.map(|w| w.min(now)).unwrap_or(now);
            let unstamped = p.wallclock.is_none();
            if unstamped {
                p.wallclock = Some(at);
            }
            if p.is_scoring() {
                let prev = t.plays.last();
                let side = p.offense.or_else(|| scoring_side(prev, &p));
                t.last_score_at = Some(at);
                t.last_scoring_side = side;
                t.last_scoring_type = Some(p.play_type);
                t.last_scoring_wp = None;
                if let Some(side) = side {
                    let points = scoring_points(prev, &p, side);
                    let score = LastScore {
                        at,
                        seen_without: unstamped.then(|| t.on_board_at.unwrap_or(now)),
                        side,
                        play_type: Some(p.play_type),
                        wp: None,
                        points,
                        score_after: (p.away_score, p.home_score),
                    };
                    t.log_score(score, false);
                }
            }
            t.last_activity_at = Some(t.last_activity_at.map_or(at, |a| a.max(at)));
            t.plays.push(p.clone());
            ev.push(SlateEvent::Play { at, play: p });
        }
        if let (Some(sit), Some(g)) = (up.situation, self.games.get_mut(game_id)) {
            Arc::make_mut(g).situation = sit;
        }
        if let (Some(skaters), Some(g)) = (up.skaters, self.games.get_mut(game_id)) {
            t.skaters_at = Some(now);
            if g.situation.skaters != Some(skaters) {
                Arc::make_mut(g).situation.skaters = Some(skaters);
            }
        }
        if !up.win_probs.is_empty() {
            self.apply_win_probs(game_id, &up.win_probs);
        }
        self.remember(game_id, now);
        ev
    }

    /// Hockey: the flag of a game's situation resource (ez-059).
    pub fn apply_power_play(&mut self, now: Millis, game_id: &str, on: bool) {
        let Some(g) = self.games.get_mut(game_id) else {
            return;
        };
        let t = self.tracks.entry(game_id.to_string()).or_default();
        t.power_play_at = Some(now);
        if g.situation.power_play != Some(on) {
            Arc::make_mut(g).situation.power_play = Some(on);
            self.remember(game_id, now);
        }
    }

    /// Replace the WP history for a game (points sorted by play number).
    pub fn apply_win_probs(&mut self, game_id: &str, points: &[WinProbPoint]) {
        let t = self.tracks.entry(game_id.to_string()).or_default();
        t.wp = points
            .iter()
            .map(|p| {
                let at = t
                    .plays
                    .iter()
                    .find(|pl| pl.id == p.play_id)
                    .and_then(|pl| pl.wallclock)
                    .unwrap_or(0);
                (at, p.home)
            })
            .collect();
        if let (Some(last), Some(g)) = (t.wp.last(), self.games.get_mut(game_id)) {
            set_win_prob(g, last.1);
        }
        // Attach before/after WP to the last scoring play if we can find it.
        if let (Some(side), Some(scoring)) = (
            t.last_scoring_side,
            t.plays.iter().rev().find(|p| p.is_scoring()),
        ) {
            if let Some(i) = points.iter().position(|p| p.play_id == scoring.id) {
                let after = points[i].home;
                let before = if i > 0 { points[i - 1].home } else { after };
                let f = |h: f32| if side == Side::Home { h } else { 1.0 - h };
                t.last_scoring_wp = Some((f(before), f(after)));
            }
        }
    }

    /// Push a single WP value (demo/replay drivers that produce WP per play).
    /// Stamped with the game's latest activity, or 0 before any play arrives.
    pub fn push_win_prob(&mut self, game_id: &str, home: f32) {
        let at = self.last_activity(game_id).unwrap_or(0);
        self.push_win_prob_at(game_id, home, at);
    }

    /// Push a WP value at a known time, so a delayed stream ignores later points.
    pub fn push_win_prob_at(&mut self, game_id: &str, home: f32, at: Millis) {
        let t = self.tracks.entry(game_id.to_string()).or_default();
        if t.wp.last().is_none_or(|(_, w)| *w != home) {
            t.wp.push((at, home));
            let extra = t.wp.len().saturating_sub(400);
            if extra > 0 {
                t.wp.drain(0..extra);
            }
        }
        if let Some(g) = self.games.get_mut(game_id) {
            set_win_prob(g, home);
        }
        self.sync_history(game_id);
    }

    /// Drop games that have been final for more than six hours, and cap play logs.
    pub fn prune(&mut self, now: Millis) {
        const SIX_HOURS: Millis = 6 * 60 * 60 * 1000;
        let drop: Vec<GameId> = self
            .tracks
            .iter()
            .filter(|(_, t)| {
                t.final_since
                    .is_some_and(|at| now.saturating_sub(at) > SIX_HOURS)
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in drop {
            self.games.remove(&id);
            self.order.retain(|g| g != &id);
            self.tracks.remove(&id);
            self.history.remove(&id);
        }
        for t in self.tracks.values_mut() {
            let extra = t.plays.len().saturating_sub(400);
            if extra > 0 {
                t.plays.drain(0..extra);
            }
        }
    }

    /// Record before/after WP for the latest score (used by drivers that know it directly).
    pub fn set_last_score_wp(&mut self, game_id: &str, before: f32, after: f32) {
        if let Some(t) = self.tracks.get_mut(game_id) {
            t.last_scoring_wp = Some((before, after));
            if let Some(last) = t.score_log.iter_mut().rev().find(|l| !l.close) {
                last.score.wp = Some((before, after));
            }
        }
    }

    fn remember(&mut self, id: &str, at: Millis) {
        let Some(game) = self.games.get(id).cloned() else {
            return;
        };
        let h = self.history.entry(id.to_string()).or_default();
        match h.last_mut() {
            Some(last) if last.at == at => last.game = game,
            _ => h.push(GameSample { at, game }),
        }
        let floor = at.saturating_sub(MAX_STREAM_DELAY_MS);
        // Keep the newest sample at or before the cutoff. Dropping it makes
        // `game_as_of` miss for the part of a poll cycle when the delay is near the max.
        let keep_from = h.iter().rposition(|s| s.at <= floor).unwrap_or(0);
        if keep_from > 0 {
            h.drain(0..keep_from);
        }
    }

    /// Copy the current game onto the newest saved picture (win probability arrived later).
    pub fn sync_history(&mut self, id: &str) {
        let Some(game) = self.games.get(id).cloned() else {
            return;
        };
        if let Some(last) = self.history.get_mut(id).and_then(|h| h.last_mut()) {
            last.game = game;
        }
    }

    /// Mutable access for drivers (demo/replay) that update games directly.
    pub fn game_mut(&mut self, id: &str) -> Option<&mut Game> {
        self.games.get_mut(id).map(Arc::make_mut)
    }
}

/// Leaves the shared game alone when it already says so.
fn set_win_prob(g: &mut Arc<Game>, home: f32) {
    let wp = Some(crate::model::WinProb::new(home));
    if g.win_prob != wp {
        Arc::make_mut(g).win_prob = wp;
    }
}

impl Slate {
    /// Baseball bookkeeping that needs every poll: who has reached base, and whether the game
    /// has been seen since the start.
    fn note_baseball(&mut self, g: &Game) {
        let Some(b) = g.diamond() else {
            return;
        };
        let t = self.tracks.entry(g.id.clone()).or_default();
        if t.seen_from_start.is_none() && g.status != GameStatus::Scheduled {
            t.seen_from_start = Some(g.period <= 1 && b.half == InningHalf::Top && b.outs == 0);
        }
        if let Some(side) = b.half.batting() {
            if b.runners_on() > 0 {
                t.reached[side_idx(side)] = true;
            }
        }
        for side in [Side::Home, Side::Away] {
            if b.hits(side) > 0 {
                t.reached[side_idx(side)] = true;
            }
        }
    }
}

fn side_idx(s: Side) -> usize {
    match s {
        Side::Home => 0,
        Side::Away => 1,
    }
}

/// What changed between two baseball boards: stoppage cues, and whether a pitch happened.
/// `seen` is the half-inning whose end was already reported.
fn baseball_diff(prev: &Game, g: &Game, seen: Option<(u8, InningHalf)>) -> (Vec<Cue>, bool) {
    let (Some(pb), Some(nb)) = (prev.diamond(), g.diamond()) else {
        return (vec![], false);
    };
    if g.status != GameStatus::InProgress {
        return (vec![], false);
    }
    let mut cues = Vec::new();
    let same_half = g.period == prev.period && nb.half == pb.half;
    let ended = pb.half.in_play()
        && (!same_half || (nb.outs >= 3 && pb.outs < 3))
        && seen != Some((prev.period, pb.half));
    if ended {
        cues.push(Cue::HalfInningEnd);
    }
    let changed_pitcher = same_half
        && nb.half.in_play()
        && !ended
        && nb.outs < 3
        && matches!((&pb.pitcher, &nb.pitcher), (Some(a), Some(b)) if a != b);
    if changed_pitcher {
        cues.push(Cue::PitchingChange);
    }
    // On the third-out board the half-inning cue owns the stoppage.
    if nb.half.in_play() && nb.outs < 3 && g.last_play_text != prev.last_play_text {
        let text = g
            .last_play_text
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase();
        if text.contains("review") || text.contains("challenge") {
            cues.push(Cue::Review);
        } else if text.contains("mound visit") {
            cues.push(Cue::MoundVisit);
        }
    }
    let resumed = !pb.half.in_play() && nb.half.in_play();
    let moved = nb.balls != pb.balls
        || nb.strikes != pb.strikes
        || nb.outs != pb.outs
        || nb.on_first != pb.on_first
        || nb.on_second != pb.on_second
        || nb.on_third != pb.on_third
        || g.home_score != prev.home_score
        || g.away_score != prev.away_score;
    let pitch = nb.half.in_play()
        && nb.outs < 3
        && !ended
        && !changed_pitcher
        && (resumed || (same_half && moved));
    (cues, pitch)
}

impl GameTrack {
    fn log_score(&mut self, score: LastScore, close: bool) {
        let floor = score.at.saturating_sub(MAX_STREAM_DELAY_MS);
        self.score_log.push(Logged { score, close });
        self.score_log.retain(|l| l.score.at >= floor);
    }
}

/// Points a scoring play made: the score change from the previous play when there is one, else
/// the play's usual value (touchdown 6, field goal 3, safety 2).
fn scoring_points(prev: Option<&Play>, p: &Play, side: Side) -> u16 {
    let after = |pl: &Play| match side {
        Side::Home => pl.home_score,
        Side::Away => pl.away_score,
    };
    let by_type = match p.play_type {
        PlayType::Touchdown => 6,
        PlayType::FieldGoalGood => 3,
        PlayType::Safety => 2,
        _ => 0,
    };
    match prev.map(|q| after(p).saturating_sub(after(q))) {
        Some(d) if d > 0 => d,
        _ => by_type,
    }
}

fn scoring_side(prev: Option<&Play>, p: &Play) -> Option<Side> {
    let prev = prev?;
    if p.home_score > prev.home_score {
        Some(Side::Home)
    } else if p.away_score > prev.away_score {
        Some(Side::Away)
    } else {
        None
    }
}

/// Football: a new down, distance, spot or possession.
fn ball_moved(prev: &Game, g: &Game) -> bool {
    let at = |g: &Game| {
        let s = &g.situation;
        (s.down, s.distance, s.yards_to_goal, s.possession)
    };
    at(prev) != at(g)
}

/// What a board says about play next to the one before it: `Some(true)` when a play is over or
/// a whistle stopped it, `Some(false)` when play went on, `None` when nothing about play changed.
/// Soccer's and a fight's boards never say.
fn stopped(prev: &Game, g: &Game) -> Option<bool> {
    let scored = (g.away_score, g.home_score) != (prev.away_score, prev.home_score);
    match g.sport {
        Sport::CollegeFootball | Sport::ProFootball => {
            (scored || ball_moved(prev, g)).then_some(true)
        }
        // The count, the outs, the runners or the half changed: a pitch is over.
        Sport::Baseball => (scored || g.baseball != prev.baseball).then_some(true),
        Sport::Basketball | Sport::CollegeBasketball | Sport::Hockey => {
            let next = g.last_play_text != prev.last_play_text || g.clock_secs != prev.clock_secs;
            if scored {
                Some(true)
            } else {
                g.situation.play_stopped.filter(|_| next)
            }
        }
        Sport::Soccer | Sport::Mma => None,
    }
}

/// The bout a card is at and where it is, so two boards can be compared.
fn round_of(g: &Game) -> Option<(&str, u8, BoutPhase)> {
    let bout = g.card()?.current()?;
    Some((bout.id.as_str(), bout.round, bout.phase))
}

/// A bout that is being fought has a knockdown in its play list that the board before did not. One
/// that is there when the app first sees the card could be old, and one that is added after the
/// bout is a correction: neither counts.
fn new_knockdown(prev: &Game, g: &Game) -> bool {
    let (Some(old), Some(new)) = (prev.card(), g.card()) else {
        return false;
    };
    new.bouts.iter().filter(|b| b.phase.fighting()).any(|b| {
        old.bouts
            .iter()
            .find(|o| o.id == b.id)
            .is_some_and(|o| b.knockdowns.iter().any(|k| !o.knockdowns.contains(k)))
    })
}

/// A media timeout from two polls in a row: the clock passed a mark (16:00, 12:00, 8:00, 4:00 of
/// a half) on one, then stood still on a later one. Once per mark.
fn media_timeout(t: &mut GameTrack, prev: &Game, g: &Game, clock_ran: bool) -> Option<Cue> {
    let marks = g.sport.media_timeout_marks();
    if marks.is_empty() || g.status != GameStatus::InProgress || g.period != prev.period {
        return None;
    }
    if t.media_due.is_some_and(|(p, _)| p != g.period) {
        t.media_due = None;
    }
    let crossed = marks
        .iter()
        .copied()
        .filter(|m| prev.clock_secs > *m && g.clock_secs <= *m)
        .min();
    if let Some(mark) = crossed {
        t.media_due = Some((g.period, mark));
        return None;
    }
    let stopped = !clock_ran && g.clock_secs == prev.clock_secs && g.clock_secs > 0;
    if stopped && t.media_due.take().is_some() {
        return Some(Cue::MediaTimeout);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::espn::EspnAdapter;
    use crate::data::DataAdapter;
    use crate::fight::test_support::{set, six_bouts};
    use crate::fight::BoutPhase::{self, BetweenRounds, InRound, Over, Walkouts};
    use crate::model::test_support::{card_game, game};
    use crate::model::GameStatus;

    #[test]
    fn scoreboard_diffs_produce_events() {
        let mut s = Slate::new();
        let mut g = game("g1");
        g.period = 1;
        g.clock_secs = 500;
        assert!(s.apply_scoreboard(0, vec![g.clone()]).is_empty());

        let mut g2 = g.clone();
        g2.away_score = 7;
        g2.clock_secs = 470;
        let ev = s.apply_scoreboard(15_000, vec![g2.clone()]);
        assert!(ev.iter().any(|e| matches!(
            e,
            SlateEvent::Score {
                side: Side::Away,
                points: 7,
                ..
            }
        )));
        assert!(ev
            .iter()
            .any(|e| matches!(e, SlateEvent::ScoreboardSnap { .. })));
        assert_eq!(s.last_score("g1").unwrap().side, Side::Away);
        let early = s.game_as_of("g1", 0).unwrap();
        assert_eq!(early.clock_secs, 500);
        assert_eq!(early.away_score, 0);
        let mid = s.game_as_of("g1", 15_000).unwrap();
        assert_eq!(mid.clock_secs, 470);
        assert_eq!(mid.away_score, 7);
        assert!(s.last_score_as_of("g1", 0).is_none());
        assert_eq!(s.last_score_as_of("g1", 15_000).unwrap().side, Side::Away);

        let mut g3 = g2.clone();
        g3.period = 2;
        g3.clock_secs = 900;
        let ev = s.apply_scoreboard(30_000, vec![g3.clone()]);
        assert!(ev
            .iter()
            .any(|e| matches!(e, SlateEvent::PeriodEnd { period: 1, .. })));

        let mut g4 = g3.clone();
        g4.status = GameStatus::Halftime;
        let ev = s.apply_scoreboard(45_000, vec![g4]);
        assert!(ev.iter().any(|e| matches!(
            e,
            SlateEvent::Status {
                status: GameStatus::Halftime,
                ..
            }
        )));
    }

    fn ball(f: impl FnOnce(&mut Game, &mut crate::model::BaseballState)) -> Game {
        let mut g = crate::model::test_support::baseball_game("b");
        let mut b = g.baseball.take().unwrap();
        f(&mut g, &mut b);
        g.situation.possession = b.half.batting();
        g.baseball = Some(b);
        g
    }

    fn cues(ev: &[SlateEvent]) -> Vec<Cue> {
        ev.iter()
            .filter_map(|e| match e {
                SlateEvent::Cue { cue, .. } => Some(*cue),
                _ => None,
            })
            .collect()
    }

    fn snaps(ev: &[SlateEvent]) -> usize {
        ev.iter()
            .filter(|e| matches!(e, SlateEvent::ScoreboardSnap { .. }))
            .count()
    }

    #[test]
    fn a_pitch_is_a_snap_and_the_third_out_is_a_half_inning_end() {
        let mut s = Slate::new();
        let p = |b: &mut crate::model::BaseballState| b.pitcher = Some("p1".into());
        s.apply_scoreboard(0, vec![ball(|_, b| p(b))]);
        let ev = s.apply_scoreboard(
            20_000,
            vec![ball(|_, b| {
                p(b);
                b.balls = 1;
            })],
        );
        assert_eq!(snaps(&ev), 1);
        assert!(cues(&ev).is_empty());
        // Two outs, then the third: a half-inning end, not a pitch.
        s.apply_scoreboard(
            40_000,
            vec![ball(|_, b| {
                p(b);
                b.outs = 2;
            })],
        );
        let ev = s.apply_scoreboard(
            60_000,
            vec![ball(|_, b| {
                p(b);
                b.outs = 3;
            })],
        );
        assert_eq!(cues(&ev), vec![Cue::HalfInningEnd]);
        assert_eq!(snaps(&ev), 0);
        // "Mid 1st" right after is the same half ending: reported once.
        let ev = s.apply_scoreboard(
            80_000,
            vec![ball(|_, b| {
                b.half = InningHalf::Middle;
                b.outs = 3;
            })],
        );
        assert!(cues(&ev).is_empty(), "{ev:?}");
        assert_eq!(snaps(&ev), 0);
        // The bottom half starting is play resuming.
        let ev = s.apply_scoreboard(
            200_000,
            vec![ball(|_, b| {
                b.half = InningHalf::Bottom;
                b.pitcher = Some("p9".into());
            })],
        );
        assert_eq!(snaps(&ev), 1);
        assert!(
            cues(&ev).is_empty(),
            "a new pitcher between halves is not a change"
        );
    }

    #[test]
    fn a_college_basketball_media_timeout_is_the_first_dead_ball_under_a_mark() {
        use crate::model::test_support::cbb_game;
        let mut s = Slate::new();
        let mut at = 0;
        let mut poll = |s: &mut Slate, clock: u32| {
            let mut g = cbb_game("c");
            g.clock_secs = clock;
            at += 10_000;
            s.apply_scoreboard(at, vec![g])
        };
        assert!(cues(&poll(&mut s, 990)).is_empty());
        assert!(cues(&poll(&mut s, 975)).is_empty(), "running above 16:00");
        assert!(
            cues(&poll(&mut s, 975)).is_empty(),
            "a stop above the mark is not one"
        );
        let crossed = poll(&mut s, 952);
        assert!(
            cues(&crossed).is_empty(),
            "passing 16:00 with the clock running"
        );
        assert_eq!(snaps(&crossed), 1);
        assert!(cues(&poll(&mut s, 940)).is_empty(), "still running");
        let stopped = poll(&mut s, 940);
        assert_eq!(cues(&stopped), vec![Cue::MediaTimeout]);
        assert_eq!(snaps(&stopped), 0);
        assert!(cues(&poll(&mut s, 940)).is_empty(), "once per mark");
        assert!(cues(&poll(&mut s, 925)).is_empty());
        assert!(
            cues(&poll(&mut s, 925)).is_empty(),
            "the next stop is a foul, not a timeout"
        );
        // 12:00: the stop right after the crossing poll.
        assert!(cues(&poll(&mut s, 730)).is_empty());
        assert!(cues(&poll(&mut s, 712)).is_empty());
        assert_eq!(cues(&poll(&mut s, 712)), vec![Cue::MediaTimeout]);

        // The pro game has no media marks, and a soccer clock never stops for one.
        let mut pro = Slate::new();
        for (i, clock) in [990, 950, 950].into_iter().enumerate() {
            let mut g = game("p");
            g.sport = crate::model::Sport::Basketball;
            g.clock_secs = clock;
            assert!(cues(&pro.apply_scoreboard(i as u64 * 10_000, vec![g])).is_empty());
        }
    }

    #[test]
    fn soccer_stoppage_time_still_counts_as_the_clock_running() {
        use crate::model::test_support::soccer_at;
        let mut s = Slate::new();
        let mut g = soccer_at("s", 90);
        s.apply_scoreboard(0, vec![g.clone()]);
        g.soccer.as_mut().unwrap().added_secs = 60;
        assert_eq!(snaps(&s.apply_scoreboard(15_000, vec![g.clone()])), 1);
        assert_eq!(
            snaps(&s.apply_scoreboard(30_000, vec![g.clone()])),
            0,
            "the same minute twice"
        );
        g.soccer.as_mut().unwrap().added_secs = 120;
        assert_eq!(snaps(&s.apply_scoreboard(45_000, vec![g])), 1);
    }

    #[test]
    fn a_new_pitcher_inside_a_half_is_a_pitching_change() {
        let mut s = Slate::new();
        let on = |pitcher: &str| {
            let pitcher = pitcher.to_string();
            ball(move |_, b| {
                b.outs = 1;
                b.on_first = true;
                b.pitcher = Some(pitcher);
            })
        };
        s.apply_scoreboard(0, vec![on("p1")]);
        let ev = s.apply_scoreboard(30_000, vec![on("p2")]);
        assert_eq!(cues(&ev), vec![Cue::PitchingChange]);
        assert_eq!(snaps(&ev), 0);
    }

    #[test]
    fn review_and_mound_visit_cues_come_from_the_last_play_text() {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![ball(|_, _| {})]);
        let ev = s.apply_scoreboard(
            10_000,
            vec![ball(|g, _| {
                g.last_play_text = Some("Play under review at second".into())
            })],
        );
        assert_eq!(cues(&ev), vec![Cue::Review]);
        let ev = s.apply_scoreboard(
            20_000,
            vec![ball(|g, _| g.last_play_text = Some("Mound visit".into()))],
        );
        assert_eq!(cues(&ev), vec![Cue::MoundVisit]);
    }

    #[test]
    fn a_poll_that_changes_nothing_keeps_the_same_game() {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![game("g")]);
        let first = s.shared_game("g").unwrap().clone();
        s.apply_scoreboard(10_000, vec![game("g")]);
        assert!(Arc::ptr_eq(&first, s.shared_game("g").unwrap()));
        assert!(Arc::ptr_eq(&first, s.shared_as_of("g", 10_000).unwrap()));
        // A score makes a new one. The earlier board stays as it was.
        let mut scored = game("g");
        scored.home_score = 7;
        s.apply_scoreboard(20_000, vec![scored]);
        let now = s.shared_game("g").unwrap().clone();
        assert_eq!((first.home_score, now.home_score), (0, 7));
        assert_eq!(s.game_as_of("g", 19_999).unwrap().home_score, 0);
        // The same win probability again changes nothing. Another one does.
        let point = |home| WinProbPoint {
            game_id: "g".into(),
            play_id: "p".into(),
            play_number: 1,
            home,
        };
        s.apply_win_probs("g", &[point(0.6)]);
        let sixty = s.shared_game("g").unwrap().clone();
        assert!(!Arc::ptr_eq(&now, &sixty));
        s.apply_win_probs("g", &[point(0.6)]);
        assert!(Arc::ptr_eq(&sixty, s.shared_game("g").unwrap()));
        assert_eq!(now.win_prob, game("g").win_prob);
    }

    #[test]
    fn baseball_wp_is_kept_as_history_and_reached_base_is_tracked() {
        let mut s = Slate::new();
        let mut g = ball(|_, _| {});
        g.win_prob = Some(crate::model::WinProb::new(0.5));
        s.apply_scoreboard(0, vec![g.clone()]);
        assert_eq!(s.reached_base("b", Side::Away), Some(false));
        g.win_prob = Some(crate::model::WinProb::new(0.62));
        g.baseball.as_mut().unwrap().on_first = true;
        s.apply_scoreboard(30_000, vec![g.clone()]);
        assert_eq!(s.wp_history("b"), vec![0.5, 0.62]);
        assert_eq!(s.reached_base("b", Side::Away), Some(true));
        assert_eq!(s.reached_base("b", Side::Home), Some(false));
        // Joined in the 4th: unknown, not "perfect".
        let mut late = Slate::new();
        let mut g4 = ball(|_, _| {});
        g4.period = 4;
        late.apply_scoreboard(0, vec![g4]);
        assert_eq!(late.reached_base("b", Side::Home), None);
        // Football boards still keep no scoreboard WP history.
        let mut f = Slate::new();
        let mut fg = game("f");
        fg.win_prob = Some(crate::model::WinProb::new(0.4));
        f.apply_scoreboard(0, vec![fg.clone()]);
        fg.win_prob = Some(crate::model::WinProb::new(0.7));
        f.apply_scoreboard(10_000, vec![fg]);
        assert!(f.wp_history("f").is_empty());
    }

    /// ez-075: every sport but football has only the board, so no score may be lost there. What asks
    /// for the last score still gets at most one a minute.
    #[test]
    fn quick_scores_are_all_logged_outside_football() {
        let board = |sport, away, home| {
            let mut g = game("g");
            (g.sport, g.away_score, g.home_score) = (sport, away, home);
            vec![g]
        };
        let sides = |s: &Slate| -> Vec<(Side, u16)> {
            let log = s.scores_between("g", 0, 60_000);
            log.iter().map(|l| (l.side, l.points)).collect()
        };
        for sport in [
            Sport::Hockey,
            Sport::Soccer,
            Sport::Baseball,
            Sport::Basketball,
            Sport::CollegeBasketball,
        ] {
            let mut s = Slate::new();
            s.apply_scoreboard(0, board(sport, 1, 1));
            // Both sides between two polls, then one of them again.
            s.apply_scoreboard(15_000, board(sport, 2, 3));
            s.apply_scoreboard(30_000, board(sport, 3, 3));
            let all = [(Side::Home, 2), (Side::Away, 1), (Side::Away, 1)];
            assert_eq!(sides(&s), all, "{sport:?}");
            let last = s.last_score_as_of("g", 60_000).unwrap();
            assert_eq!((last.at, last.side), (15_000, Side::Home), "{sport:?}");
            assert_eq!(s.last_score("g"), Some(last), "{sport:?}");
            // A minute after that one, the next is the last score.
            s.apply_scoreboard(76_000, board(sport, 3, 4));
            assert_eq!(s.last_score_as_of("g", 80_000).unwrap().at, 76_000);
        }
        // Football's play-by-play has the second one, when there is one.
        let mut f = Slate::new();
        f.apply_scoreboard(0, board(Sport::ProFootball, 0, 0));
        f.apply_scoreboard(15_000, board(Sport::ProFootball, 6, 0));
        f.apply_scoreboard(45_000, board(Sport::ProFootball, 8, 0));
        assert_eq!(sides(&f), [(Side::Away, 6)]);
    }

    /// A board says only that the score came after the board before it (ez-082).
    #[test]
    fn a_score_from_a_board_remembers_the_last_board_without_it() {
        let mut s = Slate::new();
        let mut g = game("g");
        for at in [0, 15_000, 30_000] {
            s.apply_scoreboard(at, vec![g.clone()]);
        }
        g.away_score = 6;
        g.last_play_text = Some("CWT touchdown".into());
        s.apply_scoreboard(45_000, vec![g.clone()]);
        let score = s.last_score("g").unwrap();
        assert_eq!((score.at, score.seen_without), (45_000, Some(30_000)));
        let text = (45_000, 30_000, "CWT touchdown".to_string());
        assert_eq!(s.last_play_texts_between("g", 0, 60_000), [text]);
        // The play-by-play has the time of the play itself, when it is stamped.
        for (stamp, seen_without) in [(Some(70_000), None), (None, Some(45_000))] {
            let mut s = s.clone();
            let play = Play {
                id: "g-1".into(),
                game_id: "g".into(),
                seq: 1,
                period: 1,
                clock_secs: 600,
                play_type: PlayType::Touchdown,
                offense: Some(Side::Home),
                down: Some(1),
                distance: Some(10),
                yards_to_goal: Some(30),
                home_score: 6,
                away_score: 6,
                text: "Pass for a touchdown".into(),
                wallclock: stamp,
                change_of_possession: false,
            };
            let up = PlaysUpdate {
                plays: vec![play],
                ..Default::default()
            };
            s.apply_plays(80_000, "g", up);
            let score = s.last_score("g").unwrap();
            assert_eq!(score.at, stamp.unwrap_or(80_000));
            assert_eq!(score.seen_without, seen_without);
        }
    }

    #[test]
    fn plays_dedupe_and_track_scores() {
        let a = EspnAdapter::new(true);
        let sb = a
            .parse_scoreboard(include_str!("../../fixtures/espn/scoreboard.json"))
            .unwrap();
        let mut s = Slate::new();
        s.apply_scoreboard(0, sb);
        let board_situation = s.game("801").unwrap().situation.clone();
        let body = include_str!("../../fixtures/espn/summary.json");
        let now = crate::data::parse::parse_iso8601_ms("2026-11-14T23:50:00Z").unwrap();
        let ev = s.apply_plays(now, "801", a.parse_plays("801", body).unwrap());
        assert_eq!(ev.len(), 4);
        // Second identical poll yields nothing new.
        assert!(s
            .apply_plays(now, "801", a.parse_plays("801", body).unwrap())
            .is_empty());
        let ls = s.last_score("801").unwrap();
        assert_eq!(ls.side, Side::Away);
        assert_eq!(ls.play_type, Some(PlayType::Touchdown));

        // The summary carries the win probability, so the plays poll already filled it.
        assert_eq!(s.wp_history("801").len(), 3);
        let (before, after) = s.last_score("801").unwrap().wp.unwrap();
        // Away (CWT) WP: 1 - 0.35 = 0.65 → 1 - 0.12 = 0.88
        assert!((before - 0.65).abs() < 1e-5 && (after - 0.88).abs() < 1e-5);
        assert!((s.game("801").unwrap().win_prob.unwrap().home - 0.12).abs() < 1e-6);
        // The summary has no situation, so the scoreboard's stays.
        assert_eq!(s.game("801").unwrap().situation, board_situation);
    }

    #[test]
    fn a_later_board_keeps_a_known_start() {
        let mut s = Slate::new();
        let mut g = game("g1");
        g.starts_at = Some(1_700_000_000_000);
        s.apply_scoreboard(0, vec![g.clone()]);
        g.starts_at = None;
        s.apply_scoreboard(1_000, vec![g]);
        assert_eq!(s.game("g1").unwrap().starts_at, Some(1_700_000_000_000));
    }

    #[test]
    fn a_game_ended_when_its_final_board_followed_a_live_one() {
        let with = |status: GameStatus| {
            let mut g = game("g1");
            g.status = status;
            vec![g]
        };
        let mut s = Slate::new();
        s.apply_scoreboard(0, with(GameStatus::InProgress));
        assert_eq!(s.ended_at("g1"), None, "still on");
        s.apply_scoreboard(15_000, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), Some(15_000));
        s.apply_scoreboard(600_000, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), Some(15_000), "later finals keep the end");
        // A corrected board puts the game back on; the next final is the end.
        s.apply_scoreboard(615_000, with(GameStatus::Intermission));
        assert_eq!(s.ended_at("g1"), None);
        s.apply_scoreboard(630_000, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), Some(630_000));
        assert_eq!(s.ended_at("nope"), None);
    }

    #[test]
    fn an_end_nobody_watched_is_unknown() {
        let with = |status: GameStatus| {
            let mut g = game("g1");
            g.status = status;
            vec![g]
        };
        // Already over when the app started.
        let mut s = Slate::new();
        s.apply_scoreboard(0, with(GameStatus::Final));
        s.apply_scoreboard(15_000, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), None);
        // Scheduled on the last board seen.
        let mut s = Slate::new();
        s.apply_scoreboard(0, with(GameStatus::Scheduled));
        s.apply_scoreboard(15_000, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), None);
        // The app slept through the end of the game.
        let mut s = Slate::new();
        s.apply_scoreboard(0, with(GameStatus::InProgress));
        s.apply_scoreboard(END_SEEN_WITHIN_MS + 1, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), None);
        // A few missed polls are not a gap.
        let mut s = Slate::new();
        s.apply_scoreboard(0, with(GameStatus::Halftime));
        s.apply_scoreboard(END_SEEN_WITHIN_MS, with(GameStatus::Final));
        assert_eq!(s.ended_at("g1"), Some(END_SEEN_WITHIN_MS));
    }

    // ---- A fight card (ez-038) ----

    /// The card with bout `i` in this phase, every one before it over, and these knockdowns in the
    /// play list of bout `i`.
    fn bout(i: usize, phase: BoutPhase, round: u8, knockdowns: &[&str]) -> Game {
        let mut bouts = six_bouts();
        bouts[..i].iter_mut().for_each(|b| set(b, Over, 3, 0));
        set(&mut bouts[i], phase, round, 300);
        bouts[i].knockdowns = knockdowns.iter().map(|k| k.to_string()).collect();
        card_game("card", bouts)
    }

    #[test]
    fn a_round_starts_and_ends_as_play_and_never_as_a_period_break() {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![bout(0, Walkouts, 0, &[])]);
        let mut now = 0;
        // The snaps and the new status of the next board.
        let mut next = |g: Game| {
            now += 15_000;
            let ev = s.apply_scoreboard(now, vec![g]);
            assert!(
                !ev.iter().any(|e| matches!(e, SlateEvent::PeriodEnd { .. })),
                "{ev:?}"
            );
            let status = ev.iter().find_map(|e| match e {
                SlateEvent::Status { status, .. } => Some(*status),
                _ => None,
            });
            (snaps(&ev), status)
        };
        assert_eq!(next(bout(0, InRound, 1, &[])), (1, None), "Round Start");
        assert_eq!(next(bout(0, InRound, 1, &[])), (0, None), "nothing new");
        assert_eq!(next(bout(0, BetweenRounds, 1, &[])), (1, None), "Round End");
        assert_eq!(next(bout(0, InRound, 2, &[])), (1, None));
        assert_eq!(
            next(bout(0, Over, 2, &[])),
            (0, Some(GameStatus::Intermission)),
            "the bout is over and the next one is not on"
        );
        assert_eq!(
            next(bout(1, Walkouts, 0, &[])),
            (0, Some(GameStatus::InProgress))
        );
        assert_eq!(next(bout(1, InRound, 1, &[])), (1, None));
    }

    #[test]
    fn a_knockdown_counts_once_from_the_board_that_first_has_it() {
        let mut s = Slate::new();
        let down = |s: &Slate, at| s.knockdown_as_of("card", at);
        // In the list when the app first sees the card: it could be from rounds ago.
        s.apply_scoreboard(0, vec![bout(0, InRound, 2, &["k1"])]);
        assert_eq!(down(&s, 0), None);
        s.apply_scoreboard(15_000, vec![bout(0, InRound, 2, &["k2", "k1"])]);
        assert_eq!(down(&s, 15_000), Some(15_000));
        assert_eq!(down(&s, 14_999), None, "a stream behind has not shown it");
        s.apply_scoreboard(30_000, vec![bout(0, InRound, 2, &["k2", "k1"])]);
        assert_eq!(down(&s, 30_000), Some(15_000), "the same one");
        s.apply_scoreboard(45_000, vec![bout(0, BetweenRounds, 2, &["k3", "k2"])]);
        assert_eq!(down(&s, 45_000), Some(45_000), "at the bell");
        // Added once the bout is over: a correction.
        s.apply_scoreboard(60_000, vec![bout(0, Over, 3, &["k4", "k3"])]);
        assert_eq!(down(&s, 60_000), Some(45_000));
        // The next bout is another list, and its first board can already have one.
        s.apply_scoreboard(75_000, vec![bout(1, InRound, 1, &["k5"])]);
        assert_eq!(down(&s, 75_000), Some(75_000));
    }

    #[test]
    fn the_end_of_a_bout_is_held_for_the_finish_and_its_replay() {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![bout(0, InRound, 2, &[])]);
        s.apply_scoreboard(60_000, vec![bout(0, Over, 2, &[])]);
        let held = |s: &Slate, at| {
            let g = s.bout_just_ended("card", at)?;
            Some(g.card().unwrap().current().unwrap().id.clone())
        };
        assert_eq!(held(&s, 59_999), None, "still on");
        assert_eq!(held(&s, 60_000).as_deref(), Some("e1"));
        let end = 60_000 + PERIOD_BUFFER_MS;
        assert_eq!(held(&s, end - 1).as_deref(), Some("e1"));
        assert_eq!(held(&s, end), None);
        // The next fighters are out before the buffer is over.
        s.apply_scoreboard(75_000, vec![bout(1, Walkouts, 0, &[])]);
        assert_eq!(held(&s, 75_000), None);
        assert_eq!(
            held(&s, 74_999).as_deref(),
            Some("e1"),
            "a stream behind is not there yet"
        );
        // The other sports leave with their stream.
        let mut g = game("g1");
        s.apply_scoreboard(80_000, vec![g.clone()]);
        g.status = GameStatus::Halftime;
        s.apply_scoreboard(90_000, vec![g]);
        assert!(s.bout_just_ended("g1", 90_000).is_none());
    }

    /// A hockey game with nothing about the ice, as every board has it.
    fn ice_board() -> Game {
        let mut g = game("h");
        g.sport = Sport::Hockey;
        g
    }

    fn on_ice(away: u8, home: u8) -> crate::model::Skaters {
        let side = |skaters| crate::model::OnIce {
            skaters,
            goalie: true,
        };
        crate::model::Skaters {
            away: side(away),
            home: side(home),
        }
    }

    fn summary_with(skaters: Option<crate::model::Skaters>) -> PlaysUpdate {
        PlaysUpdate {
            skaters,
            ..Default::default()
        }
    }

    #[test]
    fn who_is_on_the_ice_outlives_the_boards_until_it_is_old() {
        let five = on_ice(3, 5);
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![ice_board()]);
        s.apply_plays(1_000, "h", summary_with(Some(five)));
        s.apply_power_play(1_000, "h", true);
        // A summary that says nothing changes nothing.
        s.apply_plays(2_000, "h", summary_with(None));
        let now = |s: &Slate| {
            let sit = &s.game("h").unwrap().situation;
            (sit.skaters, sit.power_play)
        };
        s.apply_scoreboard(121_000, vec![ice_board()]);
        assert_eq!(now(&s), (Some(five), Some(true)));
        s.apply_scoreboard(121_001, vec![ice_board()]);
        assert_eq!(now(&s), (None, None));
        // A delayed stream still has the 5-on-3 it is showing.
        let then = s.game_as_of("h", 100_000).unwrap();
        assert_eq!(then.situation.skaters, Some(five));
        // A game that is not on the slate.
        s.apply_power_play(130_000, "x", true);
        assert!(s.game("x").is_none());
    }
}
