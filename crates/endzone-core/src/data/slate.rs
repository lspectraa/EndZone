//! Slate state: merges scoreboard polls, play-by-play and win probability into one view and emits
//! [`SlateEvent`]s that drive the break detector and the director.

use super::PlaysUpdate;
use crate::model::{
    Game, GameId, GameStatus, Millis, Play, PlayType, Pregame, Side, WinProbPoint,
    MAX_STREAM_DELAY_MS,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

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
}

impl SlateEvent {
    pub fn game_id(&self) -> &str {
        match self {
            SlateEvent::Play { play, .. } => &play.game_id,
            SlateEvent::ScoreboardSnap { game_id, .. }
            | SlateEvent::Score { game_id, .. }
            | SlateEvent::PeriodEnd { game_id, .. }
            | SlateEvent::Status { game_id, .. } => game_id,
        }
    }

    pub fn at(&self) -> Millis {
        match self {
            SlateEvent::Play { at, .. }
            | SlateEvent::ScoreboardSnap { at, .. }
            | SlateEvent::Score { at, .. }
            | SlateEvent::PeriodEnd { at, .. }
            | SlateEvent::Status { at, .. } => *at,
        }
    }
}

#[derive(Debug, Clone, Default)]
struct GameTrack {
    plays: Vec<Play>,
    /// Home WP after each play, stamped with the play's time.
    wp: Vec<(Millis, f32)>,
    /// When the game was first seen as final, so a long-finished game can be dropped.
    final_since: Option<Millis>,
    last_score_at: Option<Millis>,
    /// Engine time of the latest play or scoreboard-implied snap.
    last_activity_at: Option<Millis>,
    last_scoring_side: Option<Side>,
    last_scoring_type: Option<PlayType>,
    last_scoring_wp: Option<(f32, f32)>,
    /// Scores in order, so a delayed stream can still see an earlier one.
    score_log: Vec<LastScore>,
}

#[derive(Debug, Clone)]
struct GameSample {
    at: Millis,
    game: Game,
}

#[derive(Debug, Clone, Default)]
pub struct Slate {
    games: BTreeMap<GameId, Game>,
    order: Vec<GameId>,
    tracks: HashMap<GameId, GameTrack>,
    /// Scoreboard pictures, oldest first, kept for [`MAX_STREAM_DELAY_MS`].
    history: HashMap<GameId, Vec<GameSample>>,
}

/// Summary of the most recent score in a game, for "Just scored" captions.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LastScore {
    pub at: Millis,
    pub side: Side,
    pub play_type: Option<PlayType>,
    /// Scoring team's WP before → after, when known.
    pub wp: Option<(f32, f32)>,
}

impl Slate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn games(&self) -> impl Iterator<Item = &Game> {
        self.order.iter().filter_map(|id| self.games.get(id))
    }

    pub fn game(&self, id: &str) -> Option<&Game> {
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
        self.history.get(id)?.first().map(|s| (s.at, &s.game))
    }

    /// The scoreboard picture a stream delayed until `at` would be showing.
    pub fn game_as_of(&self, id: &str, at: Millis) -> Option<&Game> {
        self.history
            .get(id)?
            .iter()
            .rev()
            .find(|s| s.at <= at)
            .map(|s| &s.game)
    }

    /// The last board at or before `at` that is not final. Used while a stream is still
    /// in the game and the live feed has already moved on.
    pub fn open_as_of(&self, id: &str, at: Millis) -> Option<&Game> {
        self.history
            .get(id)?
            .iter()
            .rev()
            .find(|s| s.at <= at && s.game.status != GameStatus::Final)
            .map(|s| &s.game)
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

    pub fn last_score(&self, id: &str) -> Option<LastScore> {
        let t = self.tracks.get(id)?;
        Some(LastScore {
            at: t.last_score_at?,
            side: t.last_scoring_side?,
            play_type: t.last_scoring_type,
            wp: t.last_scoring_wp,
        })
    }

    /// Latest score that had already happened by `at`.
    pub fn last_score_as_of(&self, id: &str, at: Millis) -> Option<LastScore> {
        let t = self.tracks.get(id)?;
        if let Some(s) = t.score_log.iter().rev().find(|s| s.at <= at) {
            return Some(*s);
        }
        let ls = LastScore {
            at: t.last_score_at?,
            side: t.last_scoring_side?,
            play_type: t.last_scoring_type,
            wp: t.last_scoring_wp,
        };
        (ls.at <= at).then_some(ls)
    }

    /// Engine time of the latest play / snap seen for a game.
    pub fn last_activity(&self, id: &str) -> Option<Millis> {
        self.tracks.get(id).and_then(|t| t.last_activity_at)
    }

    pub fn apply_pregame(&mut self, rows: &[Pregame]) {
        for r in rows {
            if let Some(g) = self.games.get_mut(&r.game_id) {
                g.pregame = Some(r.clone());
            }
        }
    }

    /// Merge a scoreboard poll. Returns events derived from differences with the last poll.
    pub fn apply_scoreboard(&mut self, now: Millis, games: Vec<Game>) -> Vec<SlateEvent> {
        let mut ev = Vec::new();
        for mut g in games {
            let id = g.id.clone();
            if let Some(prev) = self.games.get(&id) {
                // Keep fresher fields the scoreboard may lack.
                if g.pregame.is_none() {
                    g.pregame = prev.pregame.clone();
                }
                if g.win_prob.is_none() {
                    g.win_prob = prev.win_prob;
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
                        // Only record if play-by-play didn't already (avoid double counting).
                        if t.last_score_at
                            .is_none_or(|a| now.saturating_sub(a) > 60_000)
                        {
                            t.last_score_at = Some(now);
                            t.last_scoring_side = Some(side);
                            t.last_scoring_type = None;
                            t.last_scoring_wp = None;
                            t.log_score(LastScore {
                                at: now,
                                side,
                                play_type: None,
                                wp: None,
                            });
                        }
                    }
                }
                if g.period > prev.period && prev.period > 0 {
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
                let moved = g.situation.down != prev.situation.down
                    || g.situation.distance != prev.situation.distance
                    || g.situation.yards_to_goal != prev.situation.yards_to_goal
                    || g.situation.possession != prev.situation.possession;
                let clock_ran = g.period == prev.period && g.clock_secs < prev.clock_secs;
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
            let status = g.status;
            self.games.insert(id.clone(), g);
            let track = self.tracks.entry(id.clone()).or_default();
            if status == crate::model::GameStatus::Final {
                track.final_since.get_or_insert(now);
            } else {
                track.final_since = None;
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
            if p.wallclock.is_none() {
                p.wallclock = Some(at);
            }
            if p.is_scoring() {
                let side = p.offense.or_else(|| scoring_side(t.plays.last(), &p));
                t.last_score_at = Some(at);
                t.last_scoring_side = side;
                t.last_scoring_type = Some(p.play_type);
                t.last_scoring_wp = None;
                if let Some(side) = side {
                    t.log_score(LastScore {
                        at,
                        side,
                        play_type: Some(p.play_type),
                        wp: None,
                    });
                }
            }
            t.last_activity_at = Some(t.last_activity_at.map_or(at, |a| a.max(at)));
            t.plays.push(p.clone());
            ev.push(SlateEvent::Play { at, play: p });
        }
        if let (Some(sit), Some(g)) = (up.situation, self.games.get_mut(game_id)) {
            g.situation = sit;
        }
        if !up.win_probs.is_empty() {
            self.apply_win_probs(game_id, &up.win_probs);
        }
        self.remember(game_id, now);
        ev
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
            g.win_prob = Some(crate::model::WinProb::new(last.1));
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
            g.win_prob = Some(crate::model::WinProb::new(home));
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
            if let Some(last) = t.score_log.last_mut() {
                last.wp = Some((before, after));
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
        h.retain(|s| s.at >= floor);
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
        self.games.get_mut(id)
    }
}

impl GameTrack {
    fn log_score(&mut self, score: LastScore) {
        let floor = score.at.saturating_sub(MAX_STREAM_DELAY_MS);
        self.score_log.push(score);
        self.score_log.retain(|s| s.at >= floor);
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::cfbd::CfbdAdapter;
    use crate::data::DataAdapter;
    use crate::model::test_support::game;
    use crate::model::GameStatus;
    use crate::secret::Secret;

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

    #[test]
    fn plays_dedupe_and_track_scores() {
        let a = CfbdAdapter::new(Secret::new("k"));
        let sb = a
            .parse_scoreboard(include_str!("../../fixtures/cfbd/scoreboard.json"))
            .unwrap();
        let mut s = Slate::new();
        s.apply_scoreboard(0, sb);
        let body = include_str!("../../fixtures/cfbd/live_plays.json");
        let now = crate::data::parse::parse_iso8601_ms("2026-11-14T23:50:00Z").unwrap();
        let ev = s.apply_plays(now, "901", a.parse_plays("901", body).unwrap());
        assert_eq!(ev.len(), 6);
        // Second identical poll yields nothing new.
        assert!(s
            .apply_plays(now, "901", a.parse_plays("901", body).unwrap())
            .is_empty());
        let ls = s.last_score("901").unwrap();
        assert_eq!(ls.side, Side::Away);
        assert_eq!(ls.play_type, Some(PlayType::Touchdown));

        let wp = a
            .parse_win_prob("901", include_str!("../../fixtures/cfbd/wp.json"))
            .unwrap();
        s.apply_win_probs("901", &wp);
        assert_eq!(s.wp_history("901").len(), 4);
        let (before, after) = s.last_score("901").unwrap().wp.unwrap();
        // Away (CWT) WP: 1 - 0.35 = 0.65 → 1 - 0.12 = 0.88
        assert!((before - 0.65).abs() < 1e-5 && (after - 0.88).abs() < 1e-5);
        assert!((s.game("901").unwrap().win_prob.unwrap().home - 0.12).abs() < 1e-6);
        // The play feed's situation replaced the scoreboard's.
        assert_eq!(s.game("901").unwrap().situation.yards_to_goal, Some(75));
    }
}
