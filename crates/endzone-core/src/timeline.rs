//! The Moments timeline (ez-056): what happened across the slate today.
//!
//! The director already names the big moments of the games on the grid
//! ([`crate::director::moments`]). This keeps them for **every** game on today's boards, in a list
//! the viewer opens to catch up, and adds the knockdowns and finishes of a fight card, which the
//! director handles as situations.
//!
//! - **Bounded.** At most [`MAX_MOMENTS`], for one local day at a time ([`DayLog::turn_day`]).
//! - **Never ahead of the picture.** A game on a tile is read through [`Shown`], so its moments come
//!   when the stream has reached them. A score also waits until the score on screen has it.
//! - **Only what was watched.** Nothing from before a game was first on the slate: the board of that
//!   moment is not known, so neither is the lead change.
//! - **Appended in the order they came to light.** The page sorts by time. A new entry at the end is
//!   a small change to send ([`crate::patch`]).
//!
//! When the day's last game is over it also gives a short summary of the day (ez-065, [`summary`]).
//!
//! Pure like the rest of the core: the shell gives the time and the zone.

mod summary;

pub use summary::{DayResult, DaySummary, LowPoint, ResultSide};

use crate::data::slate::{LastScore, Slate};
use crate::director::caption::inning_words;
use crate::director::moments::{self, BigMoment, MomentKind, SAME_MOMENT_MS};
use crate::director::DirectorConfig;
use crate::engine::clock_label;
use crate::fight::{Billing, Bout, BoutPhase};
use crate::model::{Game, GameId, GameStatus, Millis, Play, Side, Sport, MAX_STREAM_DELAY_MS};
use crate::ranking::feed::Shown;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// Most moments kept. Past it the log is cut to [`KEEP_MOMENTS`] in one go, so the list on the page
/// is not sent whole for every new entry.
pub const MAX_MOMENTS: usize = 240;
const KEEP_MOMENTS: usize = 200;

/// The board's text and the play-by-play can be this far apart about one play.
const SAME_PLAY_MS: Millis = 90_000;

/// A play's time in the feed is its snap. A stream that is behind has shown how it ended this much
/// later.
const PLAY_RUNS_MS: Millis = 10_000;

/// A game that began the day before and is still on this long after midnight belongs to that day.
const LATE_FINISH_MS: Millis = 6 * 60 * 60 * 1000;

/// A game the board still has as not started this long after its time is not waited for.
const NO_SHOW_MS: Millis = 6 * 60 * 60 * 1000;

/// The day has to look over for this long. The boards of a day are not all there at once when the app
/// opens, and a final can be taken back.
const SETTLE_MS: Millis = 60_000;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// One row of the timeline. It has every word the row needs, because its game can leave the slate
/// while the row stays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moment {
    pub id: u64,
    pub game_id: GameId,
    /// Data time of the play. A stream shows it one stream delay later.
    pub at: Millis,
    pub sport: Sport,
    /// "CWT–IWS". On a fight card, the bout: "Oliveira vs. Lopes".
    pub matchup: String,
    /// "Go-ahead touchdown", "Knockdown", "Oliveira by submission".
    pub label: String,
    /// The team that made the play. Absent when the feed does not say, and on a fight card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
    /// "Q4 1:58", "67'", "Bot 9th". Only the period when the board had already stopped the clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<String>,
    /// Away and home, after the play. A fight card has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub score: Option<[u16; 2]>,
    /// 1 decisive, 2 a big score or play, 3 any other ([`crate::director::moments`]).
    pub tier: u8,
}

/// What makes two readings of the feed the same moment.
#[derive(Debug, Clone, PartialEq, Eq)]
enum What {
    /// A side's score before and after. The board and the play-by-play post one score at different
    /// times, and the extra point sometimes with it, so the two overlap instead of being equal.
    Score {
        side: Side,
        before: u16,
        after: u16,
    },
    Play(MomentKind),
    Knockdown,
    /// The bout's id.
    Finish(String),
}

#[derive(Debug, Clone)]
struct Entry {
    moment: Arc<Moment>,
    what: What,
    /// The play behind it (its `seq`), once the play-by-play has one.
    play: Option<u32>,
    /// The score on screen went back to what it was: overturned. It stays here, out of sight, so
    /// the slate's score log does not bring it back.
    hidden: bool,
}

/// What a game's moments were last read from. The same again has nothing new.
#[derive(Debug, Clone)]
struct Read {
    game: Arc<Game>,
    last_play: Option<u32>,
    /// The tile's stream was behind the feed.
    behind: bool,
}

/// A game the log has seen.
#[derive(Debug, Clone, Default)]
struct Watched {
    /// The local day it starts on. None without a start time (the demo).
    day: Option<i64>,
    /// Nothing before this is logged.
    from: Millis,
    read: Option<Read>,
    /// The bouts whose end is dealt with. None until the card's first board was on screen.
    bouts_over: Option<BTreeSet<String>>,
    /// How it went, for the summary.
    course: summary::Course,
}

/// Today's moments.
#[derive(Debug, Clone, Default)]
pub struct DayLog {
    /// Local time minus UTC.
    offset_secs: i64,
    /// Days since 1970, local. None before the first look.
    day: Option<i64>,
    entries: Vec<Entry>,
    games: BTreeMap<GameId, Watched>,
    last_id: u64,
    /// The entries on show, as the snapshot has them.
    list: Vec<Arc<Moment>>,
    /// Since when the day has looked over.
    over_since: Option<Millis>,
    summary: Option<Arc<DaySummary>>,
}

impl DayLog {
    /// Local time minus UTC, for telling the days apart.
    pub fn set_offset(&mut self, secs: i64) {
        self.offset_secs = secs;
    }

    /// In the order they came to light. An unchanged one is the same `Arc` as before.
    pub fn moments(&self) -> &[Arc<Moment>] {
        &self.list
    }

    /// The day's summary, once its last game is over. An unchanged one is the same `Arc` as before.
    pub fn summary(&self) -> Option<&Arc<DaySummary>> {
        self.summary.as_ref()
    }

    /// Look at every game on the slate as the screen shows it.
    pub fn update(
        &mut self,
        now: Millis,
        slate: &Slate,
        shown: &[Shown<'_>],
        cfg: &DirectorConfig,
    ) {
        self.turn_day(now, shown);
        for s in shown {
            self.look(now, slate, s, cfg);
        }
        self.trim();
        let on_show = || self.entries.iter().filter(|e| !e.hidden);
        let same = on_show().count() == self.list.len()
            && on_show()
                .zip(&self.list)
                .all(|(e, was)| Arc::ptr_eq(&e.moment, was));
        if !same {
            self.list = on_show().map(|e| e.moment.clone()).collect();
        }
        self.sum_up(now, slate, shown, cfg);
    }

    /// Make the summary when the day's games are over, and take it away when one is not after all.
    fn sum_up(&mut self, now: Millis, slate: &Slate, shown: &[Shown<'_>], cfg: &DirectorConfig) {
        // A game without a start time (the demo) is one of today's.
        let todays = |day: Option<i64>| day.is_none() || day == self.day;
        let mut games = shown
            .iter()
            .filter(|s| todays(s.game.starts_at.map(|at| self.local_day(at))));
        if games
            .clone()
            .any(|s| !slate.off_board(&s.game.id) && summary::to_come(now, s, NO_SHOW_MS))
        {
            (self.over_since, self.summary) = (None, None);
            return;
        }
        // The slate drops old finals, and is empty after a change of settings. Neither is news.
        if !games.any(|s| s.status == GameStatus::Final) {
            return;
        }
        let since = *self.over_since.get_or_insert(now);
        if now.saturating_sub(since) < SETTLE_MS {
            return;
        }
        let courses = self.games.values().filter(|w| todays(w.day));
        let new = summary::sum_up(courses.map(|w| (w.from, &w.course)), cfg);
        if new.as_ref() != self.summary.as_deref() {
            self.summary = new.map(Arc::new);
        }
    }

    fn local_day(&self, at: Millis) -> i64 {
        (at as i64 + self.offset_secs * 1000).div_euclid(DAY_MS)
    }

    /// When a local day starts.
    fn day_start(&self, day: i64) -> Millis {
        u64::try_from(day * DAY_MS - self.offset_secs * 1000).unwrap_or(0)
    }

    /// The log is for one day, the one its games start on. It goes on to the next when a game of
    /// that day starts, not at midnight: a late game is still last night's, and last night's list is
    /// there in the morning. While a game of the old day is still on, the new day waits for it,
    /// until [`LATE_FINISH_MS`].
    fn turn_day(&mut self, now: Millis, shown: &[Shown<'_>]) {
        let today = self.local_day(now);
        let late = now.saturating_sub(self.day_start(today)) < LATE_FINISH_MS;
        let day_of = |s: &Shown<'_>| s.game.starts_at.map(|at| self.local_day(at));
        let last_night = late
            && shown
                .iter()
                .any(|s| on(s) && day_of(s) == Some(today.saturating_sub(1)));
        let Some(day) = self.day else {
            self.day = Some(if last_night { today - 1 } else { today });
            return;
        };
        let started = shown
            .iter()
            .filter(|s| on(s) || s.status == GameStatus::Final)
            .filter_map(day_of)
            .filter(|d| *d > day && *d <= today)
            .max();
        let next = match started {
            Some(_) if last_night && day == today - 1 => return,
            Some(next) => next,
            // Two days without a game: the old list is no longer news.
            None if today >= day + 2 => today,
            None => return,
        };
        self.day = Some(next);
        (self.over_since, self.summary) = (None, None);
        let from = self.day_start(next);
        let games = &self.games;
        self.entries.retain(|e| {
            let day = games.get(&e.moment.game_id).and_then(|w| w.day);
            day.map_or(e.moment.at >= from, |day| day >= next)
        });
        self.games
            .retain(|id, _| shown.iter().any(|s| s.game.id == *id));
    }

    /// Log what is new about one game.
    fn look(&mut self, now: Millis, slate: &Slate, s: &Shown<'_>, cfg: &DirectorConfig) {
        let id = &s.game.id;
        let first_board = slate.earliest(id).map(|(at, _)| at);
        let day = s.game.starts_at.map(|at| self.local_day(at));
        let watched = self.games.entry(id.clone()).or_insert_with(|| Watched {
            from: first_board.unwrap_or(now),
            ..Watched::default()
        });
        watched.day = day;
        if s.score_pending || !(on(s) || s.status == GameStatus::Final) || slate.off_board(id) {
            return;
        }
        let read = Read {
            game: s.game.clone(),
            last_play: slate.last_play(id).map(|p| p.seq),
            behind: s.at < now,
        };
        // A stream that is behind gets there with time alone.
        let nothing_new = watched.read.as_ref().is_some_and(|was| {
            !was.behind
                && !read.behind
                && Arc::ptr_eq(&was.game, &read.game)
                && was.last_play == read.last_play
        });
        if nothing_new {
            return;
        }
        let behind = read.behind;
        watched.read = Some(read);
        watched.course.see(slate, s, cfg);
        let from = watched.from.max(now.saturating_sub(MAX_STREAM_DELAY_MS));
        if s.game.card().is_some() {
            self.look_at_card(slate, s, from);
            return;
        }
        for m in moments::detect(slate, id, from, s.at, cfg) {
            let found = if m.kind.scoring() {
                score(slate, s, m)
            } else {
                // The text on the first board kept is not a new one.
                let old = slate.plays(id).is_empty() && first_board == Some(m.at);
                let shown = !behind || m.at + PLAY_RUNS_MS <= s.at;
                (shown && !old).then(|| play(slate, s.game, m))
            };
            if let Some(found) = found {
                self.log(found);
            }
        }
        for e in &mut self.entries {
            if let What::Score { side, before, .. } = e.what {
                if e.moment.game_id == *id {
                    e.hidden = s.game.score(side) <= before;
                }
            }
        }
    }

    /// The knockdowns and finishes of a fight card. The feed gives them no time, so they have the
    /// time of the first board they were on.
    fn look_at_card(&mut self, slate: &Slate, s: &Shown<'_>, from: Millis) {
        let id = &s.game.id;
        let Some(card) = s.game.card() else { return };
        let board_at = slate.board_at(id, s.at).map_or(s.at, |(at, _)| at);
        let mut found = Vec::new();
        if let Some(at) = slate.knockdown_as_of(id, s.at).filter(|at| *at >= from) {
            let board = slate.game_as_of(id, at).unwrap_or(s.game);
            let bouts = board.card().map_or(&card.bouts[..], |c| &c.bouts[..]);
            if let Some(bout) = bouts.iter().find(|b| b.phase.fighting()) {
                found.push(Found {
                    what: What::Knockdown,
                    play: None,
                    moment: Moment {
                        clock: Some(clock_label(board)),
                        ..of_bout(s.game, bout, at, "Knockdown".into())
                    },
                });
            }
        }
        let over = |b: &&Bout| b.phase == BoutPhase::Over;
        let Some(watched) = self.games.get_mut(id) else {
            return;
        };
        match &mut watched.bouts_over {
            // How long ago these ended is not known.
            None => {
                let bouts = card.bouts.iter().filter(over);
                watched.bouts_over = Some(bouts.map(|b| b.id.clone()).collect());
            }
            Some(known) => {
                for bout in card.bouts.iter().filter(over) {
                    if bout.result.is_some() && known.insert(bout.id.clone()) {
                        found.extend(finish(s.game, bout, board_at));
                    }
                }
            }
        }
        for f in found {
            self.log(f);
        }
    }

    /// Add a moment, or bring the entry that already has it up to date.
    fn log(&mut self, found: Found) {
        let Found { what, play, moment } = found;
        let apart = |e: &Entry| e.moment.at.abs_diff(moment.at);
        let same = self.entries.iter().position(|e| {
            e.moment.game_id == moment.game_id
                && match (&e.what, &what) {
                    (
                        What::Score {
                            side,
                            before,
                            after,
                        },
                        What::Score {
                            side: new_side,
                            before: new_before,
                            after: new_after,
                        },
                    ) => side == new_side && before.max(new_before) < after.min(new_after),
                    (What::Play(kind), What::Play(new)) => {
                        kind == new
                            && match (e.play, play) {
                                (Some(one), Some(other)) => one == other,
                                (None, None) => apart(e) <= SAME_MOMENT_MS,
                                _ => apart(e) <= SAME_PLAY_MS,
                            }
                    }
                    (What::Knockdown, What::Knockdown) => apart(e) == 0,
                    (What::Finish(bout), What::Finish(new)) => bout == new,
                    _ => false,
                }
        });
        if let Some(at) = same {
            let e = &mut self.entries[at];
            // The same points again, long after they were taken off the board: another score.
            if e.hidden && apart(e) > SAME_PLAY_MS {
                self.entries.remove(at);
            } else {
                if e.play.is_none() && play.is_some() {
                    let id = e.moment.id;
                    e.moment = Arc::new(Moment { id, ..moment });
                    (e.what, e.play) = (what, play);
                }
                return;
            }
        }
        self.last_id += 1;
        let id = self.last_id;
        self.entries.push(Entry {
            moment: Arc::new(Moment { id, ..moment }),
            what,
            play,
            hidden: false,
        });
    }

    /// Past [`MAX_MOMENTS`], the oldest of the smaller moments go first, then the oldest.
    fn trim(&mut self) {
        if self.entries.len() <= MAX_MOMENTS {
            return;
        }
        let mut out = self.entries.len() - KEEP_MOMENTS;
        for smaller_only in [true, false] {
            let games = &mut self.games;
            self.entries.retain(|e| {
                let goes = out > 0 && (!smaller_only || e.moment.tier >= 3);
                if goes {
                    out -= 1;
                    // The slate can still have the play. It is not a new one.
                    if let Some(w) = games.get_mut(&e.moment.game_id) {
                        w.from = w.from.max(e.moment.at + 1);
                    }
                }
                !goes
            });
        }
    }
}

/// A moment read from the feed. Its id comes with its place in the log.
struct Found {
    what: What,
    play: Option<u32>,
    moment: Moment,
}

/// The game has started and is not over, as the screen shows it.
fn on(s: &Shown<'_>) -> bool {
    match s.status {
        GameStatus::InProgress | GameStatus::Halftime | GameStatus::Intermission => true,
        // Held up before it began.
        GameStatus::Delayed => s.game.period > 0,
        GameStatus::Scheduled | GameStatus::Final | GameStatus::Postponed => false,
    }
}

/// A score, once the score on screen has it. None until then.
fn score(slate: &Slate, s: &Shown<'_>, m: BigMoment) -> Option<Found> {
    let id = &m.game_id;
    let logged = slate.scores_between(id, m.at, m.at);
    let logged = logged.iter().rev().find(|l| l.side == m.side)?;
    let board = slate.game_at_or_after(id, m.at).unwrap_or(s.game);
    let (points, (away, home)) = points_and_score(logged, m.kind, board);
    let after = match m.side {
        Side::Away => away,
        Side::Home => home,
    };
    let before = after.saturating_sub(points);
    if s.game.score(m.side) <= before {
        return None;
    }
    let side_score = |p: &Play| match m.side {
        Side::Away => p.away_score,
        Side::Home => p.home_score,
    };
    let play = slate
        .plays(id)
        .iter()
        .find(|p| p.is_scoring() && side_score(p) > before);
    Some(Found {
        what: What::Score {
            side: m.side,
            before,
            after,
        },
        play: play.map(|p| p.seq),
        moment: Moment {
            team: Some(board.team(m.side).abbr.clone()),
            score: Some([away, home]),
            ..of_game(board, play, &m)
        },
    })
}

/// The points of a logged score and the score after it, as [`moments::classify`] reads them.
fn points_and_score(s: &LastScore, kind: MomentKind, board: &Game) -> (u16, (u16, u16)) {
    let points = match (s.points, kind) {
        (0, MomentKind::Touchdown) => 6,
        (0, MomentKind::FieldGoal) => 3,
        (0, MomentKind::Safety) => 2,
        (0, _) => 1,
        (points, _) => points,
    };
    let known = u32::from(s.score_after.0) + u32::from(s.score_after.1) >= u32::from(points);
    let score = if known {
        s.score_after
    } else {
        (board.away_score, board.home_score)
    };
    (points, score)
}

/// An exciting play that did not score (ez-048).
fn play(slate: &Slate, shown: &Game, m: BigMoment) -> Found {
    let id = &m.game_id;
    let board = slate.game_at_or_after(id, m.at).unwrap_or(shown);
    let play = slate.plays(id).iter().find(|p| {
        p.wallclock == Some(m.at)
            && moments::exciting_kind(board.sport, &p.text, Some(p)) == Some(m.kind)
    });
    // From the board's text alone the ball can already be on the other side.
    let team = play
        .and_then(|p| p.offense)
        .map(|_| board.team(m.side).abbr.clone());
    let score = play
        .filter(|p| p.away_score + p.home_score > 0)
        .map_or([board.away_score, board.home_score], |p| {
            [p.away_score, p.home_score]
        });
    Found {
        what: What::Play(m.kind),
        play: play.map(|p| p.seq),
        moment: Moment {
            team,
            score: Some(score),
            ..of_game(board, play, &m)
        },
    }
}

fn of_game(board: &Game, play: Option<&Play>, m: &BigMoment) -> Moment {
    Moment {
        id: 0,
        game_id: m.game_id.clone(),
        at: m.at,
        sport: board.sport,
        matchup: board.matchup(),
        label: m.label(),
        team: None,
        clock: clock_of(board, play),
        score: None,
        tier: m.tier,
    }
}

/// Where the game was: the play's own clock when there is one, else the board's.
fn clock_of(board: &Game, play: Option<&Play>) -> Option<String> {
    let sport = board.sport;
    if let Some(p) = play.filter(|p| p.period > 0 && sport.has_game_clock()) {
        return Some(clock_label(&Game {
            status: GameStatus::InProgress,
            period: p.period,
            clock_secs: p.clock_secs,
            ..board.clone()
        }));
    }
    match (board.status, board.diamond()) {
        (GameStatus::InProgress, _) => Some(clock_label(board)),
        _ if board.period == 0 => None,
        (_, Some(b)) => Some(inning_words(board, b)),
        _ => Some(sport.period_label(board.period)),
    }
}

/// A bout that did not go to the judges. None for one that did, and for a draw or a no contest.
fn finish(g: &Game, bout: &Bout, at: Millis) -> Option<Found> {
    let r = bout.result.as_ref()?;
    let winner = bout.fighters.get(usize::from(r.winner?))?;
    let how = summary::stopped(bout, r)?;
    Some(Found {
        what: What::Finish(bout.id.clone()),
        play: None,
        moment: Moment {
            clock: Some(summary::end_time(g, r)),
            tier: if bout.billing == Some(Billing::Main) {
                1
            } else {
                2
            },
            ..of_bout(g, bout, at, format!("{} {how}", winner.last_name))
        },
    })
}

fn of_bout(g: &Game, bout: &Bout, at: Millis, label: String) -> Moment {
    Moment {
        id: 0,
        game_id: g.id.clone(),
        at,
        sport: g.sport,
        matchup: bout.matchup(),
        label,
        team: None,
        clock: None,
        score: None,
        tier: 2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::director::moments::scored;
    use crate::fight::test_support::{set, six_bouts};
    use crate::fight::{BoutResult, Method};
    use crate::model::test_support::{baseball_game, card_game, game, soccer_at};
    use crate::model::PlayType;

    const MIN: Millis = 60_000;
    const HOUR: Millis = 60 * MIN;
    /// Saturday, November 14, 2026, 00:00 UTC.
    const SATURDAY: Millis = 1_794_614_400_000;

    /// A slate, the log, and how far each game's stream is behind.
    #[derive(Default)]
    pub(super) struct Day {
        pub(super) slate: Slate,
        pub(super) log: DayLog,
        pub(super) behind: BTreeMap<GameId, Millis>,
        pub(super) cfg: DirectorConfig,
    }

    impl Day {
        pub(super) fn board(&mut self, now: Millis, games: &[Game]) -> &mut Self {
            self.slate.apply_scoreboard(now, games.to_vec());
            self.tick(now)
        }

        fn plays(&mut self, now: Millis, id: &str, plays: Vec<Play>) -> &mut Self {
            let up = crate::data::PlaysUpdate {
                plays,
                ..Default::default()
            };
            self.slate.apply_plays(now, id, up);
            self.tick(now)
        }

        /// What `Engine::shown` gives.
        pub(super) fn tick(&mut self, now: Millis) -> &mut Self {
            let shown: Vec<Shown<'_>> = self
                .slate
                .shared_games()
                .map(|live| {
                    let behind = self.behind.get(&live.id).copied().unwrap_or(0);
                    let at = now.checked_sub(behind);
                    let board = at.and_then(|at| self.slate.shared_as_of(&live.id, at));
                    let game = board.unwrap_or(live);
                    Shown {
                        game,
                        status: game.status,
                        score_pending: board.is_none(),
                        at: at.unwrap_or(0),
                    }
                })
                .collect();
            self.log.update(now, &self.slate, &shown, &self.cfg);
            self
        }

        fn labels(&self) -> Vec<&str> {
            let all = self.log.moments().iter();
            all.map(|m| m.label.as_str()).collect()
        }

        fn only(&self) -> &Moment {
            assert_eq!(self.log.moments().len(), 1, "{:?}", self.log.moments());
            &self.log.moments()[0]
        }
    }

    fn at_clock(mut g: Game, period: u8, clock_secs: u32) -> Game {
        (g.period, g.clock_secs) = (period, clock_secs);
        g
    }

    fn a_play(seq: u32, at: Millis, play_type: PlayType, text: &str, score: (u16, u16)) -> Play {
        Play {
            id: format!("p{seq}"),
            game_id: "g1".into(),
            seq,
            period: 2,
            clock_secs: 75,
            play_type,
            offense: Some(Side::Away),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(30),
            home_score: score.1,
            away_score: score.0,
            text: text.into(),
            wallclock: Some(at),
            change_of_possession: false,
        }
    }

    #[test]
    fn every_game_on_the_slate_is_logged_with_what_its_row_needs() {
        let mut day = Day::default();
        let (g, h) = (at_clock(game("g1"), 4, 118), at_clock(game("g2"), 2, 300));
        day.board(0, &[g.clone(), h.clone()]);
        assert!(day.log.moments().is_empty());
        let g = scored(g, Side::Away, 7);
        day.board(15_000, &[g.clone(), h.clone()]);
        assert_eq!(
            day.only(),
            &Moment {
                id: 1,
                game_id: "g1".into(),
                at: 15_000,
                sport: Sport::CollegeFootball,
                matchup: "CWT–IWS".into(),
                label: "Go-ahead touchdown".into(),
                team: Some("CWT".into()),
                clock: Some("Q4 1:58".into()),
                score: Some([7, 0]),
                tier: 1,
            }
        );
        let was = day.log.moments()[0].clone();
        day.board(30_000, &[g, scored(h, Side::Home, 3)]);
        assert_eq!(day.labels(), ["Go-ahead touchdown", "Go-ahead field goal"]);
        assert!(Arc::ptr_eq(&was, &day.log.moments()[0]), "an old one stays");
        // The same boards for ten more minutes add nothing.
        for n in 3..60 {
            day.tick(n * 15_000);
        }
        assert_eq!(day.log.moments().len(), 2);
    }

    #[test]
    fn a_game_on_a_tile_waits_for_its_stream() {
        let mut day = Day::default();
        day.behind.insert("g1".into(), 40_000);
        let g = game("g1");
        day.board(0, &[g.clone(), game("g2")]);
        day.board(60_000, &[scored(g, Side::Away, 7), game("g2")]);
        day.tick(99_000);
        assert!(day.log.moments().is_empty(), "the stream is not there yet");
        day.tick(100_000);
        assert_eq!(day.only().at, 60_000);
        // Without a score to wait for: the snap is on the stream at 170 s, the pick ten later.
        let pick = "Pass intercepted at the 20";
        let play = a_play(1, 130_000, PlayType::Turnover, pick, (7, 0));
        day.plays(135_000, "g1", vec![play]);
        day.tick(179_000);
        assert_eq!(day.log.moments().len(), 1);
        day.tick(180_000);
        assert_eq!(day.labels(), ["Go-ahead touchdown", "Interception"]);
    }

    #[test]
    fn the_board_and_the_play_by_play_are_one_moment() {
        let mut day = Day::default();
        let g = at_clock(game("g1"), 2, 60);
        day.board(0, std::slice::from_ref(&g));
        // The play-by-play is first. The score on screen does not have it yet.
        let score = a_play(
            1,
            40_000,
            PlayType::Touchdown,
            "Rush for a TOUCHDOWN",
            (6, 0),
        );
        day.plays(50_000, "g1", vec![score]);
        assert!(day.log.moments().is_empty());
        let g = scored(g, Side::Away, 7);
        day.board(60_000, std::slice::from_ref(&g));
        let m = day.only().clone();
        assert_eq!((m.at, m.clock.as_deref()), (40_000, Some("Q2 1:15")));
        // Now the board is first, by more than the 45 seconds of the director's own rule.
        let g = scored(g, Side::Home, 3);
        day.board(300_000, std::slice::from_ref(&g));
        assert_eq!(day.log.moments()[1].clock.as_deref(), Some("Q2 1:00"));
        let mut kick = a_play(2, 240_000, PlayType::FieldGoalGood, "34 yd FG GOOD", (7, 3));
        kick.offense = Some(Side::Home);
        day.plays(310_000, "g1", vec![kick]);
        assert_eq!(day.labels(), ["Go-ahead touchdown", "Field goal"]);
        let kick = &day.log.moments()[1];
        assert_eq!(
            (kick.id, kick.at),
            (2, 240_000),
            "the same row, with the play's time"
        );
        assert_eq!(kick.clock.as_deref(), Some("Q2 1:15"));
        assert_eq!(kick.score, Some([7, 3]));
    }

    /// ez-075.
    #[test]
    fn goals_and_late_baskets_close_together_are_all_there() {
        let mut day = Day::default();
        let sport = |id, sport| {
            let mut g = at_clock(game(id), 2, 300);
            g.sport = sport;
            g
        };
        let mut h = sport("g1", Sport::Hockey);
        let mut k = at_clock(sport("g2", Sport::Basketball), 4, 90);
        (k.away_score, k.home_score) = (98, 99);
        day.board(0, &[h.clone(), k.clone()]);
        // Two goals of one side, then one of the other.
        for (n, side) in [Side::Away, Side::Away, Side::Home].into_iter().enumerate() {
            h = scored(h, side, 1);
            // A basket each time, too: the lead changes hands.
            let basket = if n % 2 == 0 { Side::Away } else { Side::Home };
            k = scored(k, basket, 2);
            day.board(15_000 * (n as Millis + 1), &[h.clone(), k.clone()]);
        }
        let of = |id: &str| -> Vec<(Millis, &str, [u16; 2])> {
            let all = day.log.moments().iter().filter(|m| m.game_id == id);
            all.map(|m| (m.at, m.label.as_str(), m.score.unwrap()))
                .collect()
        };
        let goals = [
            (15_000, "Go-ahead goal", [1, 0]),
            (30_000, "Goal", [2, 0]),
            (45_000, "Goal", [2, 1]),
        ];
        assert_eq!(of("g1"), goals);
        let baskets = [
            (15_000, "Go-ahead basket", [100, 99]),
            (30_000, "Go-ahead basket", [100, 101]),
            (45_000, "Go-ahead basket", [102, 101]),
        ];
        assert_eq!(of("g2"), baskets);
    }

    #[test]
    fn a_play_that_did_not_score_is_logged_once() {
        let mut day = Day::default();
        let mut g = at_clock(game("g1"), 3, 500);
        g.last_play_text = Some("Pass for 60 yds".into());
        day.board(0, std::slice::from_ref(&g));
        assert!(day.log.moments().is_empty(), "it could be from before");
        g.last_play_text = Some("Pass intercepted".into());
        day.board(60_000, std::slice::from_ref(&g));
        g.last_play_text = Some("Pass intercepted, returned to the 40".into());
        day.board(75_000, std::slice::from_ref(&g));
        let m = day.only().clone();
        assert_eq!((m.label.as_str(), m.team), ("Interception", None));
        // The play-by-play knows whose it was.
        let text = "Pass intercepted, returned to the 40";
        day.plays(
            90_000,
            "g1",
            vec![a_play(1, 5_000, PlayType::Turnover, text, (0, 0))],
        );
        let named = day.only();
        assert_eq!((named.id, named.team.as_deref()), (m.id, Some("IWS")));
        // Two plays of one kind close together are two moments.
        let deep = |seq, at| a_play(seq, at, PlayType::Pass, "Pass for 45 yds", (0, 0));
        day.plays(200_000, "g1", vec![deep(2, 150_000), deep(3, 180_000)]);
        let labels = ["Interception", "Explosive play", "Explosive play"];
        assert_eq!(day.labels(), labels);
    }

    #[test]
    fn an_overturned_score_goes_and_a_late_board_brings_it_back() {
        let mut day = Day::default();
        let g = at_clock(game("g1"), 2, 60);
        let up = scored(g.clone(), Side::Away, 6);
        day.board(0, std::slice::from_ref(&g));
        day.board(60_000, std::slice::from_ref(&up));
        assert_eq!(day.only().id, 1);
        day.board(90_000, std::slice::from_ref(&g));
        assert!(day.log.moments().is_empty(), "taken off the board");
        day.board(105_000, std::slice::from_ref(&up));
        assert_eq!(day.only().id, 1, "the board in between was an old one");
        day.board(120_000, std::slice::from_ref(&g));
        assert!(day.log.moments().is_empty());
        day.board(300_000, std::slice::from_ref(&up));
        let m = day.only();
        assert_eq!((m.id, m.at), (2, 300_000), "a touchdown of its own");
    }

    #[test]
    fn nothing_from_before_the_game_was_seen() {
        let mut day = Day::default();
        let mut g = at_clock(game("g1"), 2, 60);
        (g.away_score, g.home_score) = (14, 7);
        day.board(10 * MIN, std::slice::from_ref(&g));
        let old = a_play(1, 5 * MIN, PlayType::Touchdown, "TOUCHDOWN", (14, 7));
        let new = "Fumble recovered by opponent";
        let new = a_play(2, 11 * MIN, PlayType::Turnover, new, (14, 7));
        day.plays(12 * MIN, "g1", vec![old, new]);
        assert_eq!(day.labels(), ["Fumble"]);
    }

    #[test]
    fn a_fight_card_logs_its_knockdowns_and_finishes() {
        let card = |ended: usize, method, phase, knockdowns: &[&str]| {
            let mut bouts = six_bouts();
            for bout in &mut bouts[..ended] {
                set(bout, BoutPhase::Over, 2, 0);
                bout.result = Some(BoutResult {
                    winner: Some(1),
                    method,
                    round: 2,
                    at_secs: 221,
                });
            }
            if ended < bouts.len() {
                set(&mut bouts[ended], phase, 1, 194);
                bouts[ended].knockdowns = knockdowns.iter().map(|k| k.to_string()).collect();
            }
            card_game("card", bouts)
        };
        let mut day = Day::default();
        let sub = Some(Method::Submission);
        day.board(0, &[card(1, sub, BoutPhase::InRound, &[])]);
        assert!(day.log.moments().is_empty(), "the first bout ended before");
        day.board(MIN, &[card(1, sub, BoutPhase::InRound, &["k1"])]);
        day.tick(MIN + 1_000);
        let down = day.only();
        assert_eq!((down.label.as_str(), down.at), ("Knockdown", MIN));
        assert_eq!(down.matchup, "Ae2 vs. Be2", "the bout, not the main event");
        assert_eq!((down.clock.as_deref(), down.score), (Some("R1 3:14"), None));
        day.board(2 * MIN, &[card(2, sub, BoutPhase::Walkouts, &[])]);
        let end = day.log.moments()[1].clone();
        assert_eq!(end.label, "Be2 by submission");
        assert_eq!((end.clock.as_deref(), end.tier), (Some("R2 3:41"), 2));
        day.board(3 * MIN, &[card(3, None, BoutPhase::Walkouts, &[])]);
        assert_eq!(day.log.moments()[2].label, "Bp1 by stoppage");
        // The judges' decision is not a finish.
        let judges = Some(Method::Decision);
        day.board(4 * MIN, &[card(4, judges, BoutPhase::Walkouts, &[])]);
        assert_eq!(day.log.moments().len(), 3);
        let knockout = Some(Method::Knockout);
        day.board(5 * MIN, &[card(6, knockout, BoutPhase::Over, &[])]);
        let last = &day.log.moments()[4];
        assert_eq!((last.label.as_str(), last.tier), ("Bm2 by KO/TKO", 1));
        day.board(6 * MIN, &[card(6, knockout, BoutPhase::Over, &[])]);
        assert_eq!(day.log.moments().len(), 5);
    }

    #[test]
    fn the_clock_reads_as_the_sport_says_it() {
        let clock = |before: Game, after: Game| {
            let mut day = Day::default();
            day.board(0, &[before]);
            day.board(15_000, &[after]);
            day.only().clock.clone()
        };
        let goal = |g: Game| scored(g, Side::Home, 1);
        let g = soccer_at("s", 67);
        assert_eq!(clock(g.clone(), goal(g)).as_deref(), Some("67'"));
        let b = at_clock(baseball_game("b"), 9, 0);
        assert_eq!(clock(b.clone(), goal(b)).as_deref(), Some("Top 9th"));
        // The goal that ended it came with the final.
        let mut h = at_clock(game("h"), 4, 30);
        h.sport = Sport::Hockey;
        let mut over = goal(h.clone());
        over.status = GameStatus::Final;
        assert_eq!(clock(h, over).as_deref(), Some("OT"));
    }

    #[test]
    fn a_full_log_drops_the_smaller_moments_first() {
        let mut day = Day::default();
        let mut now = 0;
        let mut g = at_clock(game("g1"), 2, 60);
        day.board(now, std::slice::from_ref(&g));
        // A touchdown in five, the rest field goals that add to the lead.
        for n in 0..=MAX_MOMENTS {
            now += 2 * MIN;
            g = scored(g, Side::Away, if n % 5 == 0 { 7 } else { 3 });
            day.board(now, std::slice::from_ref(&g));
        }
        assert_eq!(day.log.moments().len(), KEEP_MOMENTS);
        let big = day.labels().iter().filter(|l| **l != "Field goal").count();
        assert_eq!(big, MAX_MOMENTS / 5 + 1, "every touchdown is still there");
        day.tick(now + 1_000);
        assert_eq!(day.log.moments().len(), KEEP_MOMENTS, "and none comes back");
    }

    /// A game that starts at `start`, with a touchdown a minute after `now`.
    fn a_score(day: &mut Day, now: Millis, id: &str, start: Millis, others: &[Game]) -> Game {
        let g = Game {
            starts_at: Some(start),
            ..game(id)
        };
        let with = |g: &Game| [others, std::slice::from_ref(g)].concat();
        day.board(now, &with(&g));
        let g = scored(g, Side::Away, 7);
        day.board(now + MIN, &with(&g));
        g
    }

    #[test]
    fn a_day_lasts_until_a_game_of_the_next_one_starts() {
        let mut day = Day::default();
        // Seven hours behind UTC, so 19:00 on Saturday is 02:00 on Sunday in UTC.
        day.log.set_offset(-7 * 3600);
        let midnight = SATURDAY + 31 * HOUR;
        let late = a_score(&mut day, midnight - HOUR, "late", midnight - 2 * HOUR, &[]);
        assert_eq!(day.log.moments().len(), 1);
        // Overseas, a Sunday game starts while Saturday's last one is still on.
        let sunday = midnight + HOUR;
        let late = std::slice::from_ref(&late);
        let early = a_score(&mut day, sunday, "early", sunday, late);
        assert_eq!(day.log.moments().len(), 2, "both days, while both are on");
        let done = Game {
            status: GameStatus::Final,
            ..late[0].clone()
        };
        day.board(sunday + 5 * MIN, &[done.clone(), early.clone()]);
        assert_eq!(day.only().game_id, "early", "last night's list is over");

        // Without a new game, last night's list is there in the morning.
        let mut day = Day::default();
        day.log.set_offset(-7 * 3600);
        a_score(&mut day, midnight - HOUR, "late", midnight - 2 * HOUR, &[]);
        let next = Game {
            starts_at: Some(midnight + 13 * HOUR),
            status: GameStatus::Scheduled,
            ..game("next")
        };
        day.board(midnight + 9 * HOUR, &[done.clone(), next]);
        assert_eq!(day.only().game_id, "late");
        day.board(midnight + 25 * HOUR, &[done]);
        assert!(day.log.moments().is_empty(), "two days on, it is old");
    }

    #[test]
    fn an_app_opened_after_midnight_is_still_in_last_nights_games() {
        let mut day = Day::default();
        let midnight = SATURDAY;
        a_score(&mut day, midnight + HOUR, "late", midnight - HOUR, &[]);
        let next = midnight + 13 * HOUR;
        a_score(&mut day, next, "next", next, &[]);
        assert_eq!(day.only().game_id, "next");
    }
}
