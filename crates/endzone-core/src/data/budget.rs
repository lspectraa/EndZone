//! Polling cadence.
//!
//! One scoreboard call per interval covers every game on a board. Play-by-play (and win
//! probability) are fetched only for high-leverage games, capped per cycle. ESPN does not
//! charge for calls, so the intervals the user set are the intervals that run.

use crate::model::{GameId, Millis, MsBounds};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A game that scored this recently gets play-by-play polls (to catch the try and the swing).
pub const JUST_SCORED_WINDOW_MS: Millis = 120_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetConfig {
    pub scoreboard_interval_ms: u64,
    pub plays_interval_ms: u64,
    /// Fetch win probability every N play polls of a game (1 = every time).
    pub wp_every_n: u32,
    /// Max games whose play-by-play is fetched per cycle.
    pub max_play_games: usize,
    /// Whether play-by-play is available at all.
    pub plays_enabled: bool,
    /// Director FeatureScore at which a game is worth play-by-play (and win-probability) calls on
    /// its own: about a scoring-chance trigger in a live game.
    #[serde(default = "default_high_score")]
    pub high_score: f32,
}

fn default_high_score() -> f32 {
    50.0
}

impl BudgetConfig {
    /// Settings bounds for [`BudgetConfig::scoreboard_interval_ms`] ("Scoreboard poll").
    pub const SCOREBOARD_INTERVAL: MsBounds = MsBounds {
        min: 5_000,
        max: 120_000,
        default: 15_000,
    };
    /// Settings bounds for [`BudgetConfig::plays_interval_ms`] ("Play-by-play poll").
    pub const PLAYS_INTERVAL: MsBounds = MsBounds {
        min: 5_000,
        max: 120_000,
        default: 15_000,
    };
}

impl Default for BudgetConfig {
    fn default() -> Self {
        Self {
            scoreboard_interval_ms: Self::SCOREBOARD_INTERVAL.default,
            plays_interval_ms: Self::PLAYS_INTERVAL.default,
            wp_every_n: 2,
            max_play_games: 3,
            plays_enabled: true,
            high_score: default_high_score(),
        }
    }
}

/// What the planner needs to know about each game.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GamePriority {
    pub game_id: GameId,
    /// Director FeatureScore (unbounded).
    pub score: f32,
    pub in_red_zone: bool,
    pub close_and_late: bool,
    pub just_scored: bool,
    pub featured: bool,
    pub in_break: bool,
    pub live: bool,
    /// The game is on a tile, so the user is watching it.
    #[serde(default)]
    pub watching: bool,
}

impl GamePriority {
    /// Worth spending play-by-play calls on.
    pub fn is_high_leverage(&self, high_score: f32) -> bool {
        self.live
            && (self.featured
                || self.in_red_zone
                || self.close_and_late
                || self.just_scored
                || self.score >= high_score)
    }

    fn rank_key(&self) -> (u8, i64) {
        let tier = if self.featured {
            0
        } else if self.in_red_zone && !self.in_break {
            1
        } else if self.just_scored {
            2
        } else if self.close_and_late && !self.in_break {
            3
        } else if !self.in_break {
            4
        } else {
            5
        };
        (tier, -(self.score * 100.0) as i64)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PollPlan {
    pub scoreboard: bool,
    pub plays: Vec<GameId>,
    pub win_prob: Vec<GameId>,
}

impl PollPlan {
    pub fn calls(&self) -> u32 {
        u32::from(self.scoreboard) + self.plays.len() as u32 + self.win_prob.len() as u32
    }
}

#[derive(Debug, Clone)]
pub struct PollPlanner {
    pub cfg: BudgetConfig,
    last_scoreboard: Option<Millis>,
    last_plays: HashMap<GameId, Millis>,
    play_polls: HashMap<GameId, u32>,
    /// How many times as often a watched game's play-by-play is fetched. 1 keeps the interval.
    watched_plays_rate: u32,
}

impl PollPlanner {
    pub fn new(cfg: BudgetConfig) -> Self {
        Self {
            cfg,
            last_scoreboard: None,
            last_plays: HashMap::new(),
            play_polls: HashMap::new(),
            watched_plays_rate: 1,
        }
    }

    /// Play-by-play for a game on a tile is fetched `rate` times as often as the setting.
    /// ESPN uses 2. A rate below 1 is treated as 1.
    pub fn set_watched_plays_rate(&mut self, rate: u32) {
        self.watched_plays_rate = rate.max(1);
    }

    /// The next `plan` includes a scoreboard, even if the interval has not elapsed.
    pub fn request_scoreboard_now(&mut self) {
        self.last_scoreboard = None;
    }

    /// Decide which calls to make at `now`.
    pub fn plan(&mut self, now: Millis, games: &[GamePriority]) -> PollPlan {
        let sb_every = self.cfg.scoreboard_interval_ms;
        let pl_every = self.cfg.plays_interval_ms;
        let watched_every = (pl_every / u64::from(self.watched_plays_rate.max(1))).max(1);
        let cap = self.cfg.max_play_games;

        let scoreboard = self
            .last_scoreboard
            .is_none_or(|t| now.saturating_sub(t) >= sb_every);
        if scoreboard {
            self.last_scoreboard = Some(now);
        }

        let mut plays = Vec::new();
        let mut win_prob = Vec::new();
        if self.cfg.plays_enabled {
            let mut cands: Vec<&GamePriority> = games
                .iter()
                .filter(|g| g.is_high_leverage(self.cfg.high_score))
                .collect();
            cands.sort_by_key(|g| (g.rank_key(), g.game_id.clone()));
            for g in cands.into_iter().take(cap) {
                let every = if g.watching { watched_every } else { pl_every };
                let due = self
                    .last_plays
                    .get(&g.game_id)
                    .is_none_or(|t| now.saturating_sub(*t) >= every);
                if !due {
                    continue;
                }
                self.last_plays.insert(g.game_id.clone(), now);
                let n = self.play_polls.entry(g.game_id.clone()).or_insert(0);
                if (*n).is_multiple_of(self.cfg.wp_every_n.max(1)) {
                    win_prob.push(g.game_id.clone());
                }
                *n += 1;
                plays.push(g.game_id.clone());
            }
        }
        PollPlan {
            scoreboard,
            plays,
            win_prob,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gp(id: &str, lev: f32) -> GamePriority {
        GamePriority {
            game_id: id.into(),
            score: lev,
            in_red_zone: false,
            close_and_late: false,
            just_scored: false,
            featured: false,
            in_break: false,
            live: true,
            watching: false,
        }
    }

    fn slate() -> Vec<GamePriority> {
        let mut v: Vec<GamePriority> = (0..8).map(|i| gp(&format!("g{i}"), 20.0)).collect();
        v[0].featured = true;
        v[3].in_red_zone = true;
        v[5].close_and_late = true;
        v[6].score = 75.0;
        v
    }

    #[test]
    fn one_scoreboard_call_covers_all_games() {
        let mut p = PollPlanner::new(BudgetConfig::default());
        let plan = p.plan(0, &slate());
        assert!(plan.scoreboard);
        // Only high-leverage games, capped at 3, ranked featured > red zone > close&late > score.
        assert_eq!(plan.plays, vec!["g0", "g3", "g5"]);
        assert_eq!(plan.calls(), 1 + 3 + 3);
    }

    #[test]
    fn low_leverage_games_never_get_play_by_play() {
        let mut p = PollPlanner::new(BudgetConfig::default());
        let games: Vec<GamePriority> = (0..8).map(|i| gp(&format!("g{i}"), 10.0)).collect();
        let plan = p.plan(0, &games);
        assert!(plan.scoreboard);
        assert!(plan.plays.is_empty());
    }

    #[test]
    fn a_watched_game_is_polled_for_plays_twice_as_often() {
        let mut p = PollPlanner::new(BudgetConfig::default());
        p.set_watched_plays_rate(2);
        let mut s = slate();
        s[0].watching = true;
        p.plan(0, &s);
        let early = p.plan(7_500, &s);
        assert!(!early.scoreboard);
        assert_eq!(early.plays, vec!["g0".to_string()]);
        assert!(p.plan(14_999, &s).plays.is_empty());
        let rest = p.plan(15_000, &s);
        assert!(rest.scoreboard);
        assert_eq!(
            rest.plays,
            vec!["g0".to_string(), "g3".to_string(), "g5".to_string()]
        );
    }

    #[test]
    fn watching_alone_does_not_shorten_the_play_interval() {
        let mut p = PollPlanner::new(BudgetConfig::default());
        let mut s = slate();
        s[0].watching = true;
        p.plan(0, &s);
        assert!(p.plan(7_500, &s).plays.is_empty());
    }

    #[test]
    fn respects_intervals() {
        let mut p = PollPlanner::new(BudgetConfig::default());
        let s = slate();
        p.plan(0, &s);
        let mid = p.plan(5_000, &s);
        assert!(!mid.scoreboard && mid.plays.is_empty());
        let next = p.plan(15_000, &s);
        assert!(next.scoreboard);
        assert_eq!(next.plays.len(), 3);
        // wp every 2nd play poll
        assert!(next.win_prob.is_empty());
    }

    #[test]
    fn a_saturday_stays_on_the_user_intervals() {
        // Naive: 8 games every 15 s for 4 h = 7,680 calls. The planner still polls one
        // scoreboard plus three high-leverage games, and it does not slow down.
        let naive = 8 * 4 * 240;
        assert_eq!(naive, 7_680);
        let mut p = PollPlanner::new(BudgetConfig::default());
        let s = slate();
        let mut used = 0u32;
        let mut t = 0;
        while t < 4 * 3_600_000 {
            used += p.plan(t, &s).calls();
            t += 5_000;
        }
        // scoreboard 960 + 3 games × 960 plays + 3 × 480 wp = 5,280.
        assert_eq!(used, 5_280);
        assert!(used < naive);
    }

    #[test]
    fn a_user_interval_is_followed_and_can_change_between_plans() {
        let mut p = PollPlanner::new(BudgetConfig {
            scoreboard_interval_ms: 90_000,
            ..Default::default()
        });
        let s = slate();
        assert!(p.plan(0, &s).scoreboard);
        assert!(!p.plan(60_000, &s).scoreboard);
        assert!(p.plan(90_000, &s).scoreboard);
        // Live change: a faster scoreboard and play-by-play apply on the next plan.
        p.cfg.scoreboard_interval_ms = 5_000;
        p.cfg.plays_interval_ms = 5_000;
        assert!(p.plan(95_000, &s).scoreboard);
        let plan = p.plan(100_000, &s);
        assert!(plan.scoreboard);
        assert_eq!(plan.plays.len(), 3);
    }

    #[test]
    fn plays_disabled_polls_scoreboard_only() {
        let cfg = BudgetConfig {
            plays_enabled: false,
            ..Default::default()
        };
        let mut p = PollPlanner::new(cfg);
        let plan = p.plan(0, &slate());
        assert!(plan.scoreboard);
        assert!(plan.plays.is_empty());
    }
}
