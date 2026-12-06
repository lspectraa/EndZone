//! Polling budget (research §2.1).
//!
//! Polling 8 games' play-by-play every 15 s for 4 hours is ~7,680 calls, most of a monthly paid
//! tier. So: one scoreboard call per interval covers every game; play-by-play (and win
//! probability) are fetched only for high-leverage games, capped per cycle; when the remaining
//! monthly budget can't sustain the plan, intervals stretch and the per-cycle cap shrinks.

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
    /// Calls available this month (shared plan quota).
    pub monthly_call_budget: u32,
    /// Fraction of the budget held back for later slates.
    pub reserve_fraction: f32,
    /// Whether play-by-play is available at all (e.g. the user's tier).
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
            monthly_call_budget: 30_000,
            reserve_fraction: 0.10,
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
    /// Interval stretch factor applied because of the budget (1.0 = none).
    pub stretch: f32,
}

impl PollPlan {
    pub fn calls(&self) -> u32 {
        u32::from(self.scoreboard) + self.plays.len() as u32 + self.win_prob.len() as u32
    }
}

#[derive(Debug, Clone)]
pub struct PollPlanner {
    pub cfg: BudgetConfig,
    used_this_month: u32,
    last_scoreboard: Option<Millis>,
    last_plays: HashMap<GameId, Millis>,
    play_polls: HashMap<GameId, u32>,
    /// Scoreboard calls one refresh costs. One built-in board until the session says otherwise.
    boards: u32,
    /// How many times as often a watched game's play-by-play is fetched. 1 keeps the interval.
    watched_plays_rate: u32,
}

impl PollPlanner {
    pub fn new(cfg: BudgetConfig, used_this_month: u32) -> Self {
        Self {
            cfg,
            used_this_month,
            last_scoreboard: None,
            last_plays: HashMap::new(),
            play_polls: HashMap::new(),
            boards: 1,
            watched_plays_rate: 1,
        }
    }

    /// Play-by-play for a game on a tile is fetched `rate` times as often as the setting.
    /// ESPN uses 2. A rate below 1 is treated as 1.
    pub fn set_watched_plays_rate(&mut self, rate: u32) {
        self.watched_plays_rate = rate.max(1);
    }

    pub fn used_this_month(&self) -> u32 {
        self.used_this_month
    }

    /// The next `plan` includes a scoreboard, even if the interval has not elapsed.
    pub fn request_scoreboard_now(&mut self) {
        self.last_scoreboard = None;
    }

    /// Count calls `plan` didn't know about (extra scoreboards for other sports).
    pub fn charge(&mut self, calls: u32) {
        self.used_this_month += calls;
    }

    /// How many scoreboard calls one refresh makes. Extra sport boards are charged
    /// separately, but the interval has to leave room for them.
    pub fn set_boards(&mut self, boards: u32) {
        self.boards = boards.max(1);
    }

    /// Calls still spendable (after the reserve).
    pub fn spendable(&self) -> u32 {
        let reserve = (self.cfg.monthly_call_budget as f32 * self.cfg.reserve_fraction) as u32;
        self.cfg
            .monthly_call_budget
            .saturating_sub(reserve)
            .saturating_sub(self.used_this_month)
    }

    /// Calls per hour of the unstretched plan with `play_games` games on play-by-play.
    pub fn base_calls_per_hour(&self, play_games: usize) -> f32 {
        let sb = 3_600_000.0 / self.cfg.scoreboard_interval_ms.max(1) as f32;
        if !self.cfg.plays_enabled {
            return sb;
        }
        // Watched games can be polled faster. Assume every play slot is one, so the
        // stretch still covers that rate.
        let rate = self.watched_plays_rate.max(1) as f32;
        let per_game = 3_600_000.0 / self.cfg.plays_interval_ms.max(1) as f32 * rate;
        let wp = per_game / self.cfg.wp_every_n.max(1) as f32;
        sb + play_games as f32 * (per_game + wp)
    }

    /// Stretch factor so the plan fits `spendable()` over `hours_left` of live football.
    pub fn stretch_for(&self, hours_left: f32) -> f32 {
        if hours_left <= 0.0 {
            return 1.0;
        }
        let allowed_per_hour = self.spendable() as f32 / hours_left;
        if allowed_per_hour <= 0.0 {
            return f32::INFINITY;
        }
        let need = self.base_calls_per_hour(self.cfg.max_play_games);
        (need / allowed_per_hour).max(1.0)
    }

    /// Decide which calls to make at `now`. `hours_left` is the expected live time remaining.
    pub fn plan(&mut self, now: Millis, games: &[GamePriority], hours_left: f32) -> PollPlan {
        let stretch = self.stretch_for(hours_left);
        if !stretch.is_finite() {
            return PollPlan {
                stretch,
                ..Default::default()
            };
        }
        // Play-by-play may stretch with the budget. A healthy budget keeps the scoreboard
        // within a minute, unless the user asked for a slower poll than that. Once the
        // allowance cannot pay one scoreboard a minute for every board, slow it further
        // and skip play-by-play. Otherwise the tail of the month is a hard stop.
        let sb_floor_per_hour = 60.0 * self.boards as f32;
        let allowed_per_hour = if hours_left > 0.0 {
            self.spendable() as f32 / hours_left
        } else {
            f32::INFINITY
        };
        let tight = allowed_per_hour > 0.0 && allowed_per_hour < sb_floor_per_hour;
        let user_sb = self.cfg.scoreboard_interval_ms;
        let sb_every = if tight {
            let raw = (self.boards as f32 * 3_600_000.0 / allowed_per_hour).ceil() as Millis;
            // Never faster than once a minute, and never faster than the user's poll.
            raw.max(60_000).max(user_sb)
        } else {
            let stretched = (user_sb as f32 * stretch) as Millis;
            stretched.min(user_sb.max(60_000))
        };
        let pl_every = (self.cfg.plays_interval_ms as f32 * stretch) as Millis;
        let watched_every = (pl_every / u64::from(self.watched_plays_rate.max(1))).max(1);
        // Under budget pressure, also shrink the cap (at least 1 game).
        let cap = if stretch > 1.0 {
            ((self.cfg.max_play_games as f32 / stretch).ceil() as usize).max(1)
        } else {
            self.cfg.max_play_games
        };

        let scoreboard = self
            .last_scoreboard
            .is_none_or(|t| now.saturating_sub(t) >= sb_every);
        if scoreboard {
            self.last_scoreboard = Some(now);
        }

        let mut plays = Vec::new();
        let mut win_prob = Vec::new();
        if self.cfg.plays_enabled && !tight {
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
        let plan = PollPlan {
            scoreboard,
            plays,
            win_prob,
            stretch,
        };
        self.used_this_month += plan.calls();
        plan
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
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        let plan = p.plan(0, &slate(), 4.0);
        assert!(plan.scoreboard);
        // Only high-leverage games, capped at 3, ranked featured > red zone > close&late > score.
        assert_eq!(plan.plays, vec!["g0", "g3", "g5"]);
        assert_eq!(plan.calls(), 1 + 3 + 3);
    }

    #[test]
    fn low_leverage_games_never_get_play_by_play() {
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        let games: Vec<GamePriority> = (0..8).map(|i| gp(&format!("g{i}"), 10.0)).collect();
        let plan = p.plan(0, &games, 4.0);
        assert!(plan.scoreboard);
        assert!(plan.plays.is_empty());
    }

    #[test]
    fn a_watched_game_is_polled_for_plays_twice_as_often() {
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        p.set_watched_plays_rate(2);
        let mut s = slate();
        s[0].watching = true;
        p.plan(0, &s, 4.0);
        let early = p.plan(7_500, &s, 4.0);
        assert!(!early.scoreboard);
        assert_eq!(early.plays, vec!["g0".to_string()]);
        assert!(p.plan(14_999, &s, 4.0).plays.is_empty());
        let rest = p.plan(15_000, &s, 4.0);
        assert!(rest.scoreboard);
        assert_eq!(
            rest.plays,
            vec!["g0".to_string(), "g3".to_string(), "g5".to_string()]
        );
    }

    #[test]
    fn watching_alone_does_not_shorten_the_play_interval() {
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        let mut s = slate();
        s[0].watching = true;
        p.plan(0, &s, 4.0);
        assert!(p.plan(7_500, &s, 4.0).plays.is_empty());
    }

    #[test]
    fn respects_intervals() {
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        let s = slate();
        p.plan(0, &s, 4.0);
        let mid = p.plan(5_000, &s, 4.0);
        assert!(!mid.scoreboard && mid.plays.is_empty());
        let next = p.plan(15_000, &s, 4.0);
        assert!(next.scoreboard);
        assert_eq!(next.plays.len(), 3);
        // wp every 2nd play poll
        assert!(next.win_prob.is_empty());
    }

    #[test]
    fn saturday_fits_far_below_naive_polling() {
        // Naive: 8 games every 15 s for 4 h = 7,680 calls (research §2.1).
        let naive = 8 * 4 * 240;
        assert_eq!(naive, 7_680);
        let mut p = PollPlanner::new(BudgetConfig::default(), 0);
        let s = slate();
        let mut t = 0;
        while t < 4 * 3_600_000 {
            p.plan(t, &s, 4.0 - t as f32 / 3_600_000.0);
            t += 5_000;
        }
        let used = p.used_this_month();
        // scoreboard 960 + 3 games × 960 plays + 3 × 480 wp = 5,280 max.
        assert!(used <= 5_280, "used {used}");
        assert!(used < naive);
    }

    #[test]
    fn scoreboard_refreshes_within_a_minute_when_the_budget_stretches() {
        let cfg = BudgetConfig {
            monthly_call_budget: 5_000,
            ..Default::default()
        };
        let mut p = PollPlanner::new(cfg, 4_000);
        assert!(
            p.stretch_for(4.0) > 4.0,
            "this fixture has to stretch the 15s plan past a minute"
        );
        let s = slate();
        assert!(p.plan(0, &s, 4.0).scoreboard);
        assert!(!p.plan(30_000, &s, 4.0).scoreboard);
        assert!(p.plan(60_000, &s, 4.0).scoreboard);
    }

    #[test]
    fn stretches_when_budget_is_low() {
        let cfg = BudgetConfig {
            monthly_call_budget: 5_000,
            ..Default::default()
        };
        // 4,000 already used: spendable = 5,000 - 500 reserve - 4,000 = 500 for 4 h.
        let mut p = PollPlanner::new(cfg, 4_000);
        assert_eq!(p.spendable(), 500);
        let stretch = p.stretch_for(4.0);
        assert!(stretch > 1.0);
        let plan = p.plan(0, &slate(), 4.0);
        assert!(plan.stretch > 1.0);
        assert!(plan.plays.len() < 3, "cap shrinks under pressure");
        let mut t = 0;
        let start = p.used_this_month();
        while t < 4 * 3_600_000 {
            p.plan(t, &slate(), (4.0 - t as f32 / 3_600_000.0).max(0.01));
            t += 5_000;
        }
        // Stays near the spendable budget (allow slack for the first-cycle burst).
        assert!(
            p.used_this_month() - start <= 700,
            "{}",
            p.used_this_month() - start
        );
    }

    #[test]
    fn exhausted_budget_stops_polling() {
        let cfg = BudgetConfig {
            monthly_call_budget: 1_000,
            ..Default::default()
        };
        let mut p = PollPlanner::new(cfg, 1_000);
        let plan = p.plan(0, &slate(), 2.0);
        assert_eq!(plan.calls(), 0);
    }

    #[test]
    fn a_user_interval_is_followed_and_can_change_between_plans() {
        let mut p = PollPlanner::new(
            BudgetConfig {
                scoreboard_interval_ms: 90_000,
                ..Default::default()
            },
            0,
        );
        let s = slate();
        assert!(p.plan(0, &s, 4.0).scoreboard);
        // Slower than the one-minute cap the budget stretch keeps: still followed.
        assert!(!p.plan(60_000, &s, 4.0).scoreboard);
        assert!(p.plan(90_000, &s, 4.0).scoreboard);
        // Live change: a faster scoreboard and play-by-play apply on the next plan.
        p.cfg.scoreboard_interval_ms = 5_000;
        p.cfg.plays_interval_ms = 5_000;
        assert!(p.plan(95_000, &s, 4.0).scoreboard);
        let plan = p.plan(100_000, &s, 4.0);
        assert!(plan.scoreboard);
        assert_eq!(plan.plays.len(), 3);
    }

    #[test]
    fn plays_disabled_tier_polls_scoreboard_only() {
        let cfg = BudgetConfig {
            plays_enabled: false,
            ..Default::default()
        };
        let mut p = PollPlanner::new(cfg, 0);
        let plan = p.plan(0, &slate(), 4.0);
        assert!(plan.scoreboard);
        assert!(plan.plays.is_empty());
    }

    #[test]
    fn a_tight_budget_keeps_a_slow_scoreboard() {
        let cfg = BudgetConfig {
            monthly_call_budget: 150,
            reserve_fraction: 0.0,
            ..Default::default()
        };
        let run = |boards: u32| {
            let mut p = PollPlanner::new(cfg.clone(), 0);
            p.set_boards(boards);
            let s = slate();
            let end = 3 * 3_600_000;
            let mut t = 0;
            let mut late = 0u32;
            while t < end {
                let plan = p.plan(t, &s, 3.0);
                if plan.scoreboard {
                    if boards > 1 {
                        p.charge(boards - 1);
                    }
                    if t >= end - 30 * 60_000 {
                        late += 1;
                    }
                }
                t += 1_000;
            }
            assert!(
                p.used_this_month() <= 150,
                "boards {boards} used {}",
                p.used_this_month()
            );
            assert!(
                late >= 1,
                "boards {boards} had no scoreboard in the last 30 min"
            );
        };
        run(1);
        run(3);
    }
}
