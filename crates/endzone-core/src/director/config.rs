//! Every tunable of the featured-game algorithm, in one place (SPEC §6).
//!
//! Defaults are the SPEC's suggested defaults. Where the SPEC gives a range ("+5 to +10"), the
//! default is one value inside that range and the doc comment says so. Situation thresholds come
//! from the 2026-11-18 situation research; each one is labelled with its basis:
//! **official** (a rulebook), **convention** (a published stats definition), **heuristic** (a
//! published rule of thumb) or **suggested default** (a number chosen for EndZone, to tune).
//! Nothing outside this module hard-codes an algorithm number.
//!
//! The struct serializes as camelCase JSON, so the whole table can be externalized. The user-facing
//! subset (favorites, hysteresis, highlight discount, anticipation, pin/break policies, no-hit watch)
//! is written by `session::Prefs::engine_config`.

use crate::model::{MsBounds, Sport};
use serde::{Deserialize, Serialize};

/// What to do when the featured game goes to break (open question 3). Product policy, not scoring.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeaturedBreakPolicy {
    /// Swap in the best live game (default).
    #[default]
    SwapToNextBest,
    /// Keep the big tile on the game and show a "back after break" slate.
    HoldSlate,
}

/// What pinning pauses (open question 4). Product policy, not scoring.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PinMode {
    /// Pinning pauses the director for that tile only; unpinning resumes (default).
    #[default]
    PauseForTile,
    /// Pinning turns the director off until it is switched back on.
    TurnDirectorOff,
}

/// A team the user starred (SPEC §2.2 `favoriteTeams`). `key` is `"<sport favorite id>:<team id>"`
/// (see [`Sport::favorite_id`]) so the same number in two sports is two teams.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteTeamRef {
    pub key: String,
    /// Optional priority weight (SPEC §2.2, default 1.0). Scales the user-team bonus before the cap.
    #[serde(default = "one")]
    pub weight: f32,
}

fn one() -> f32 {
    1.0
}

/// How much the user wants one sport's games (ez-085). See [`MultiplierConfig`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SportMultiplier {
    pub sport: Sport,
    pub multiplier: f32,
}

/// How much the user wants one team's games (ez-085). `key` is the same key a favorite team has.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMultiplier {
    pub key: String,
    pub multiplier: f32,
}

/// The user's own multipliers on the finished FeatureScore (ez-085). A game's multiplier is its
/// sport's times its teams': see [`Self::for_game`] and ADR-010.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MultiplierConfig {
    pub sports: Vec<SportMultiplier>,
    pub teams: Vec<TeamMultiplier>,
}

impl MultiplierConfig {
    /// 0 is "only when nothing else is on".
    pub const MIN: f32 = 0.0;
    pub const MAX: f32 = 3.0;
    /// No change. What a sport or a team without a setting has.
    pub const NEUTRAL: f32 = 1.0;

    /// A usable multiplier: inside the bounds, and neutral when it is not a number.
    pub fn clamp(x: f32) -> f32 {
        if x.is_finite() {
            x.clamp(Self::MIN, Self::MAX)
        } else {
            Self::NEUTRAL
        }
    }

    /// The multiplier of a game of `sport` between the teams with these ids.
    ///
    /// Sport and team multiply, so a 0x sport stays out whatever its teams have. Of two teams
    /// with a setting, the higher one counts: a team the user wants to see is worth watching
    /// whoever it plays. A team at 1x has no setting, so 0x against such a team is 0x.
    pub fn for_game(&self, sport: Sport, teams: [&str; 2]) -> f32 {
        let of_sport = self
            .sports
            .iter()
            .find(|s| s.sport == sport)
            .map_or(Self::NEUTRAL, |s| Self::clamp(s.multiplier));
        let of_teams = self
            .teams
            .iter()
            .filter(|t| {
                t.key
                    .strip_prefix(sport.favorite_id())
                    .and_then(|rest| rest.strip_prefix(':'))
                    .is_some_and(|id| teams.contains(&id))
            })
            .map(|t| Self::clamp(t.multiplier))
            .filter(|m| *m != Self::NEUTRAL)
            .reduce(f32::max)
            .unwrap_or(Self::NEUTRAL);
        of_sport * of_teams
    }
}

/// Base scores for the cross-sport priority list (SPEC §3.1 table).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PriorityScores {
    /// P1 sudden-death decider (shootout, college 3rd-OT+ two-point round, playoff hockey OT, walk-off).
    pub p1_sudden_death: f32,
    /// P2 one-possession game in the final 2:00, or a two-minute drill with the trailing team in
    /// the red zone or on 4th down.
    pub p2_final_two_minutes: f32,
    /// P3 hockey pulled goalie down one, baseball LI >= 2.0 with the tying/winning run involved.
    pub p3_late_leverage: f32,
    /// P4 any other overtime or extra innings.
    pub p4_overtime: f32,
    /// P5 two-point try that ties/takes the lead, onside kick, hockey 5-on-3 in a close game.
    pub p5_big_single_play: f32,
    /// P6 hockey power play in a one-goal game (VAR/red card are soccer, not modelled).
    pub p6_power_play: f32,
    /// P7 no-hitter / perfect-game watch: 25 at the first watched inning, rising to 40
    /// (SPEC "25–40, higher from 7th inning").
    pub p7_no_hitter_min: f32,
    pub p7_no_hitter_max: f32,
    /// Points the no-hit score rises per inning after the first watched one.
    pub p7_no_hitter_per_inning: f32,
    /// P8 close and late with no higher trigger: 15 at the start of the late window, 35 at the
    /// end (SPEC "15–35, scaled by remaining time").
    pub p8_close_late_min: f32,
    pub p8_close_late_max: f32,
    /// P9 upset in progress (top of SPEC's "10–20").
    pub p9_upset: f32,
    /// P9 a ranked team is playing. The spec's range is 10–20; the product uses 4 so a
    /// ranking does not pull the feature off a close game.
    pub p9_ranked: f32,
    /// Sport-tuned variants for football director-table triggers the cross-sport list does not
    /// name (SPEC §3.1 "their priority score (or a sport-tuned variant)"): goal to go and 4th down
    /// in a one-score game are single decisive snaps (P5 tier, like a two-point try or a 5-on-3);
    /// the red zone is a scoring chance (P6 tier, football's power play).
    pub football_goal_to_go: f32,
    pub football_red_zone: f32,
    pub football_fourth_down: f32,
    /// Sport-tuned variants for baseball director-table triggers: LI >= 2.0 without the late
    /// tying run (P6 tier) and the tying/go-ahead run up from the 7th (P6 tier).
    pub baseball_high_leverage: f32,
    pub baseball_tying_run_up: f32,
}

impl Default for PriorityScores {
    fn default() -> Self {
        Self {
            p1_sudden_death: 100.0,
            p2_final_two_minutes: 85.0,
            p3_late_leverage: 70.0,
            p4_overtime: 55.0,
            p5_big_single_play: 45.0,
            p6_power_play: 35.0,
            p7_no_hitter_min: 25.0,
            p7_no_hitter_max: 40.0,
            p7_no_hitter_per_inning: 5.0,
            p8_close_late_min: 15.0,
            p8_close_late_max: 35.0,
            p9_upset: 20.0,
            p9_ranked: 4.0,
            football_goal_to_go: 45.0,
            football_red_zone: 35.0,
            football_fourth_down: 45.0,
            baseball_high_leverage: 35.0,
            baseball_tying_run_up: 35.0,
        }
    }
}

/// "Use the highest active priority as the base, then add smaller contributions from secondary
/// active situations" (SPEC §3.1, §7). Triggers implied by the primary one (a two-minute drill
/// in the red zone is already a red-zone trip) do not count again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SecondaryConfig {
    /// Share of each secondary trigger's score that is added. Suggested default.
    pub share: f32,
    /// Most points secondary situations can add. Suggested default.
    pub cap: f32,
}

impl Default for SecondaryConfig {
    fn default() -> Self {
        Self {
            share: 0.10,
            cap: 10.0,
        }
    }
}

/// Continuous modifiers inside SituationScore (SPEC §3.1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ModifierConfig {
    /// Win-probability tension: up to this many points, `max × (1 − |2·wp − 1|)`.
    pub tension_max: f32,
    /// Leverage index: up to this many points for high LI.
    pub leverage_max: f32,
    /// LI at or below this adds nothing (1.0 is an average situation by definition).
    pub leverage_floor: f32,
    /// LI at which the full bonus is reached. Suggested default.
    pub leverage_full: f32,
}

impl Default for ModifierConfig {
    fn default() -> Self {
        Self {
            tension_max: 15.0,
            leverage_max: 20.0,
            leverage_floor: 1.0,
            leverage_full: 3.0,
        }
    }
}

/// SportBaseWeight (SPEC §3.3).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SportWeightConfig {
    pub default: f32,
    /// The user's first favorite sport.
    pub primary_favorite: f32,
    /// Any other favorite sport.
    pub secondary_favorite: f32,
}

impl Default for SportWeightConfig {
    fn default() -> Self {
        Self {
            default: 1.0,
            primary_favorite: 1.3,
            secondary_favorite: 1.15,
        }
    }
}

/// PlayoffMultiplier (SPEC §3.4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlayoffConfig {
    pub regular: f32,
    pub playoff: f32,
    /// Loser is out.
    pub elimination: f32,
    /// Series clinch opportunity or a deciding game.
    pub clinch_or_decider: f32,
    /// Flat bonus for a "high implication" game (SPEC "+10–20"; middle of the range). No feed
    /// carries this yet: see `inputs::stakes` (stub).
    pub high_implication_bonus: f32,
}

impl Default for PlayoffConfig {
    fn default() -> Self {
        Self {
            regular: 1.0,
            playoff: 1.6,
            elimination: 2.2,
            clinch_or_decider: 2.5,
            high_implication_bonus: 15.0,
        }
    }
}

/// LivenessMultiplier (SPEC §3.2).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LivenessConfig {
    /// Multiplier for a game in garbage / blowout time (SPEC "0.1 (or 0.05)").
    pub garbage: f32,
}

impl Default for LivenessConfig {
    fn default() -> Self {
        Self { garbage: 0.1 }
    }
}

/// The watermark reader's confidence thresholds and smoothing (SPEC §6 "visual recognition
/// confidence thresholds", §7 "use confidence thresholds and temporal smoothing").
/// `breaks::watermark` reads the cues per frame; `WatermarkTracker` applies these.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WatermarkConfig {
    /// A cue's running confidence must reach this before its state is reported (Settings →
    /// Director "Watermark confidence"). Suggested default.
    pub enter: f32,
    /// A reported state holds until its confidence falls below this. Always kept at least 0.1
    /// under `enter` (hysteresis). Suggested default.
    pub exit: f32,
    /// Weight of the newest frame in the running confidence (exponential average). 0.5 means a
    /// cue seen on two frames in a row reaches 0.75. Suggested default.
    pub smoothing: f32,
    /// A new state must be wanted this long before it is reported (SPEC "1–2 s of consistent
    /// signal"). Suggested default.
    pub hold_ms: u64,
    /// No frame for this long (or three commercial-check intervals, if longer): the reading is
    /// Unknown again.
    pub stale_ms: u64,
}

impl WatermarkConfig {
    /// Settings bounds for [`WatermarkConfig::enter`].
    pub const CONFIDENCE_MIN: f32 = 0.5;
    pub const CONFIDENCE_MAX: f32 = 0.95;
    pub const CONFIDENCE_DEFAULT: f32 = 0.7;

    /// `(enter, exit)` with both in range and `exit` at least 0.1 under `enter`.
    pub fn thresholds(&self) -> (f32, f32) {
        let enter = if self.enter.is_finite() {
            self.enter.clamp(0.2, 1.0)
        } else {
            Self::CONFIDENCE_DEFAULT
        };
        let exit = if self.exit.is_finite() {
            self.exit
        } else {
            0.4
        };
        (enter, exit.clamp(0.05, enter - 0.1))
    }
}

impl Default for WatermarkConfig {
    fn default() -> Self {
        Self {
            enter: Self::CONFIDENCE_DEFAULT,
            exit: 0.4,
            smoothing: 0.5,
            hold_ms: 1_000,
            stale_ms: 5_000,
        }
    }
}

/// ContentTypeMultiplier and the stream classifier (SPEC §2.5, §3, §3.8).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContentConfig {
    pub live_gameplay: f32,
    /// The highlight discount.
    pub highlight_or_replay: f32,
    /// No usable reading (a provider window, an embed, or a decoded stream the reader can't
    /// place yet). SPEC "treated conservatively (slight discount)".
    pub unknown: f32,
    /// SPEC "0.1 or excluded".
    pub other: f32,
    /// Other / non-content (a commercial, a studio shot) is excluded outright. Product contract:
    /// the director never features a commercial.
    pub exclude_other: bool,
    /// A new classification must hold this long before it replaces the old one (SPEC "1–2 s of
    /// consistent signal"). A commercial from the break detector applies at once.
    pub smoothing_ms: u64,
    pub watermark: WatermarkConfig,
    /// The featured game on a replay or highlight: its content degraded (SPEC §4.4), but the
    /// barrier is waived only once the replay has lasted this long. An in-game replay (a few
    /// seconds) is part of the broadcast; a highlight package is not live action. A lost
    /// picture (Unknown) still waives at once. Suggested default.
    pub replay_waiver_ms: u64,
    /// The featured game on a replay or highlight: a challenger must also be within the
    /// barrier of the featured game's live-picture score. Otherwise its return to live play
    /// would clear the barrier straight back, and one replay would cost two cuts.
    pub replay_rebound_guard: bool,
}

impl Default for ContentConfig {
    fn default() -> Self {
        Self {
            live_gameplay: 1.0,
            highlight_or_replay: 0.55,
            unknown: 0.75,
            other: 0.1,
            exclude_other: true,
            smoothing_ms: 1_500,
            watermark: WatermarkConfig::default(),
            replay_waiver_ms: 8_000,
            replay_rebound_guard: true,
        }
    }
}

/// UserTeamBonus and UserSportBonus (SPEC §3.5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UserBonusConfig {
    /// A favorite team is playing (or the highlight is of the team).
    pub team_base: f32,
    /// Extra when the game is close and late.
    pub team_close_late: f32,
    /// Extra when the favorite trails or is tied in a high-leverage situation. The two extras
    /// do not stack: the larger applies (the SPEC's worked example counts "favorite + close/late
    /// + trailing" as +35).
    pub team_trailing_high_leverage: f32,
    pub team_cap: f32,
    /// A trigger at least this strong counts as "high leverage" for the extra (P6 and up).
    pub high_leverage_score: f32,
    /// Additive favorite-sport bonus (SPEC "+5 to +15, or use the SportBaseWeight multiplier").
    /// 0 by default because the multiplier form is used, as in the SPEC's worked example.
    pub sport_bonus: f32,
    /// Optional "must feature my team if close and late" override (SPEC §3.5). Off by default.
    pub must_feature_close_late: bool,
}

impl Default for UserBonusConfig {
    fn default() -> Self {
        Self {
            team_base: 20.0,
            team_close_late: 15.0,
            team_trailing_high_leverage: 10.0,
            team_cap: 50.0,
            high_leverage_score: 35.0,
            sport_bonus: 0.0,
            must_feature_close_late: false,
        }
    }
}

/// AnticipationBonus: delayed-stream lookahead (SPEC §3.6).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AnticipationConfig {
    pub enabled: bool,
    /// Bonus when a P1 / P2 / P3 trigger is in the freshest data but not yet on the stream
    /// (SPEC "+30 to +50").
    pub p1_bonus: f32,
    pub p2_bonus: f32,
    pub p3_bonus: f32,
    /// Full bonus while the moment reaches the stream within this long.
    pub full_lead_ms: u64,
    /// The scorer looks at most this far ahead of a stream, and the bonus fades to 0 here. A
    /// stream minutes behind the data is not cut to minutes early.
    pub max_lead_ms: u64,
    /// Smaller proactive bonus when the game is approaching a known trigger window (clock nearing
    /// the final 2:00, 3rd down in the red zone, the pull-the-goalie window).
    pub proactive_bonus: f32,
}

impl Default for AnticipationConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            p1_bonus: 50.0,
            p2_bonus: 40.0,
            p3_bonus: 30.0,
            full_lead_ms: 60_000,
            max_lead_ms: 120_000,
            proactive_bonus: 10.0,
        }
    }
}

/// RecentSwingBonus: the "just happened" cue (SPEC §3.1 / §3.7, counted once).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SwingConfig {
    /// Swing in win probability (0..1) within the window that counts (SPEC ">= 10 points").
    pub min_swing: f32,
    /// Plays looked back (SPEC "within last 3 plays").
    pub window_plays: usize,
    /// Bonus at `min_swing`.
    pub min_bonus: f32,
    /// Bonus at `full_swing` and above.
    pub max_bonus: f32,
    pub full_swing: f32,
    /// A swing whose last point is older than this no longer "just happened".
    pub fresh_ms: u64,
}

impl Default for SwingConfig {
    fn default() -> Self {
        Self {
            min_swing: 0.10,
            window_plays: 3,
            min_bonus: 10.0,
            max_bonus: 15.0,
            full_swing: 0.30,
            fresh_ms: 150_000,
        }
    }
}

/// UpsetOrRankedBonus (SPEC §3.7) and the P9 static situations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpsetConfig {
    /// Underdog leading late.
    pub bonus: f32,
    /// Highly ranked team in a close game. Smaller than [`Self::bonus`]: a ranking is
    /// context, and a close game is the reason to watch.
    pub ranked_bonus: f32,
    /// Pregame win probability at or below which a team is a significant underdog. Heuristic.
    pub underdog_max_pregame_wp: f32,
    /// Rank at or above which a team is "highly ranked" for the bonus. Suggested default.
    pub highly_ranked: u8,
}

impl Default for UpsetConfig {
    fn default() -> Self {
        Self {
            bonus: 10.0,
            ranked_bonus: 4.0,
            underdog_max_pregame_wp: 0.35,
            highly_ranked: 10,
        }
    }
}

/// Switching logic (SPEC §4.4). Stickiness and margin together are the switch barrier. It counts in
/// full right after a cut, so two close games cannot trade places, and eases the longer a game has
/// been featured (ez-082). See docs/adr/ADR-010-featured-game-algorithm.md
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HysteresisConfig {
    /// Stickiness bonus the featured item keeps (SPEC "+5 to +10"; top of the range).
    pub stickiness: f32,
    /// A challenger must beat the featured item (with its stickiness) by this much (SPEC "e.g. +12").
    pub margin: f32,
    /// The barrier is whole for this long after a cut. Suggested default.
    pub ease_after_ms: u64,
    /// It then falls in a straight line for this long. Suggested default.
    pub ease_over_ms: u64,
    /// How many points it falls by. Points and not a share: a user who asked for a wide margin still
    /// has most of it. 0 never eases. Suggested default.
    pub ease_points: f32,
    /// It never falls below this, so two games that swing by a few points stay put. Suggested default.
    pub ease_floor: f32,
    /// The game a cut just left has to clear the whole barrier to come straight back, for this long.
    /// Suggested default.
    pub return_guard_ms: u64,
}

impl Default for HysteresisConfig {
    fn default() -> Self {
        Self {
            stickiness: 10.0,
            margin: 12.0,
            ease_after_ms: 15_000,
            ease_over_ms: 30_000,
            ease_points: 18.0,
            ease_floor: 4.0,
            return_guard_ms: 90_000,
        }
    }
}

/// Win-probability input (SPEC §2.1 `winProb`, §7 missing fields).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WinProbConfig {
    /// STUB: when the feed has no win probability for a game, estimate it from margin and time
    /// left (see `inputs::home_wp`). The estimate feeds tension and the pro football 95% garbage rule
    /// only; captions never print an estimated number.
    pub estimate_when_missing: bool,
    /// Football: spread of the final margin over a full game (points). Suggested default.
    pub football_sd: f32,
    /// Basketball: spread of the final margin over a full game (points). Suggested default.
    pub basketball_sd: f32,
    /// Hockey: spread of the final margin over a full game (goals). Suggested default.
    pub hockey_sd: f32,
    /// Baseball: spread of the final margin per remaining inning, scaled by sqrt(innings).
    pub baseball_sd_per_inning: f32,
    /// College basketball: spread of the final margin over a full 40-minute game (points).
    /// Suggested default.
    pub college_basketball_sd: f32,
    /// Soccer: spread of the final goal margin over 90 minutes (goals). Suggested default.
    pub soccer_sd: f32,
}

impl Default for WinProbConfig {
    fn default() -> Self {
        Self {
            estimate_when_missing: true,
            football_sd: 13.5,
            basketball_sd: 12.0,
            hockey_sd: 1.9,
            baseball_sd_per_inning: 1.9,
            college_basketball_sd: 11.0,
            soccer_sd: 1.6,
        }
    }
}

/// Leverage-index input (SPEC §2.1 `leverageIndex`, §3.1, §7).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LeverageConfig {
    /// STUB: no feed in the repo carries a leverage index. When true, approximate it from the
    /// expected win-probability swing of the next score (SPEC §7; see `inputs::leverage_index`).
    pub approximate_when_missing: bool,
    /// Baseball: swing that counts as LI 1.0, calibrated so a mid-game tie with a runner on second
    /// is about 1.4 and a bottom-9th tie with a runner on third about 5 (FanGraphs ranges).
    pub baseball_reference_swing: f32,
}

impl Default for LeverageConfig {
    fn default() -> Self {
        Self {
            approximate_when_missing: true,
            baseball_reference_swing: 0.036,
        }
    }
}

/// Football close / late / garbage thresholds and director-table triggers (pro and college).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FootballRules {
    /// Close: one score, margin 8 or less. Convention.
    pub close_margin: i32,
    /// Late: last 5:00 of Q4, plus OT. Suggested default (the 2:00 mark itself is official).
    pub late_secs: u32,
    /// Two-minute warning / Two-Minute Timeout at 2:00 of Q2 and Q4. Official.
    pub two_minute_secs: u32,
    /// Red zone: inside the opponent's 20. Convention.
    pub red_zone_yards: u8,
    /// 4th down counts inside the opponent's 40 in a one-score game. The feed has no play call,
    /// so "going for it, or a 45+ yard kick" is approximated by field position. Heuristic.
    pub fourth_down_max_yards_to_goal: u8,
    /// College overtime: from this OT period every series is a single two-point try. Official.
    pub cfb_two_point_round_from_ot: u8,
    /// Pro football garbage: lead of 17 or more in Q4. Suggested default (no official definition).
    pub pro_garbage_margin: i32,
    /// Pro football garbage: leader win probability of 95% or more. Suggested default.
    pub pro_garbage_wp: f32,
    /// College garbage: margin over 38 in Q2, over 28 in Q3, over 22 in Q4. Common college
    /// analytics convention.
    pub cfb_garbage_over_q2: i32,
    pub cfb_garbage_over_q3: i32,
    pub cfb_garbage_over_q4: i32,
}

impl Default for FootballRules {
    fn default() -> Self {
        Self {
            close_margin: 8,
            late_secs: 300,
            two_minute_secs: 120,
            red_zone_yards: 20,
            fourth_down_max_yards_to_goal: 40,
            cfb_two_point_round_from_ot: 3,
            pro_garbage_margin: 17,
            pro_garbage_wp: 0.95,
            cfb_garbage_over_q2: 38,
            cfb_garbage_over_q3: 28,
            cfb_garbage_over_q4: 22,
        }
    }
}

/// Basketball thresholds. The app's `Basketball` sport is the four-quarter pro game.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BasketballRules {
    /// Clutch: within 5 in the last 5:00 of Q4 or OT. Convention.
    pub close_margin: i32,
    pub late_secs: u32,
    /// Last Two Minute trigger: lead of 3 or less in the last 2:00. Official.
    pub one_possession_margin: i32,
    pub last_two_secs: u32,
    /// End-of-game possession: 24 s or less, trailing or tied team has the ball. Heuristic.
    pub last_shot_secs: u32,
    /// Garbage (Q4 only, margin part only): 25+ with more than 9:00 left, 20+ with more than
    /// 6:00 left, 10+ under 6:00. Convention, margin-only form is a suggested default.
    pub garbage_early_secs: u32,
    pub garbage_early_margin: i32,
    pub garbage_mid_secs: u32,
    pub garbage_mid_margin: i32,
    pub garbage_late_margin: i32,
}

impl Default for BasketballRules {
    fn default() -> Self {
        Self {
            close_margin: 5,
            late_secs: 300,
            one_possession_margin: 3,
            last_two_secs: 120,
            last_shot_secs: 24,
            garbage_early_secs: 540,
            garbage_early_margin: 25,
            garbage_mid_secs: 360,
            garbage_mid_margin: 20,
            garbage_late_margin: 10,
        }
    }
}

/// Hockey thresholds (top pro league rules).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HockeyRules {
    /// Close: one-goal game or tied. Convention.
    pub close_margin: i32,
    /// Late: last 6:00 of the 3rd, plus OT and the shootout. Suggested default (anchored on the
    /// model-optimal goalie pull at about 6:10).
    pub late_secs: u32,
    /// Blowout: lead of 3 or more. Convention.
    pub blowout_margin: i32,
    /// Pull-the-goalie window used by the proactive anticipation bonus: down one with this much
    /// of the 3rd left or less. Suggested default. The empty net itself is
    /// `inputs::hockey_strength`.
    pub pull_window_secs: u32,
}

impl Default for HockeyRules {
    fn default() -> Self {
        Self {
            close_margin: 1,
            late_secs: 360,
            blowout_margin: 3,
            pull_window_secs: 480,
        }
    }
}

/// College basketball thresholds: two 20-minute halves, 5-minute overtimes and a 30-second shot
/// clock. (Its media timeouts are break detection, see `Sport::media_timeout_marks`.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CollegeBasketballRules {
    /// Clutch: within 5 in the last 5:00 of the 2nd half or OT. Convention (same line as the
    /// pro game).
    pub close_margin: i32,
    pub late_secs: u32,
    /// Last two minutes: lead of 3 or less. Convention.
    pub one_possession_margin: i32,
    pub last_two_secs: u32,
    /// End-of-game possession: one shot clock (30 s, official) or less, trailing or tied team
    /// has the ball. Heuristic.
    pub last_shot_secs: u32,
    /// Safe lead, 2nd half only: (lead − 3, plus 0.5 when the leader has the ball, minus 0.5
    /// when not)² above the seconds left. Convention (the long-standing college "safe lead"
    /// rule of thumb).
    pub safe_lead_points: f32,
    pub safe_lead_ball: f32,
}

impl Default for CollegeBasketballRules {
    fn default() -> Self {
        Self {
            close_margin: 5,
            late_secs: 300,
            one_possession_margin: 3,
            last_two_secs: 120,
            last_shot_secs: 30,
            safe_lead_points: 3.0,
            safe_lead_ball: 0.5,
        }
    }
}

impl CollegeBasketballRules {
    /// The smallest lead that is safe with `secs` left (`leader_ball`: the leader has it).
    pub fn safe_lead(&self, secs: u32, leader_ball: Option<bool>) -> i32 {
        let ball = match leader_ball {
            Some(true) => self.safe_lead_ball,
            Some(false) => -self.safe_lead_ball,
            None => 0.0,
        };
        // (lead − points + ball)² > secs  ⇔  lead > points − ball + √secs.
        let edge = self.safe_lead_points - ball + (secs as f32).sqrt();
        (edge.floor() as i32 + 1).max(1)
    }
}

/// Soccer thresholds: two 45-minute halves with stoppage time, two 15-minute halves of extra
/// time in a knockout match, then the shootout. Restricted to the scoreboard: no feed here has
/// shots, chances or possession in real time, so there are no scoring-chance triggers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SoccerRules {
    /// Close: a one-goal game or tied. Convention.
    pub close_margin: i32,
    /// Late: the last 15 minutes of the 2nd half, its stoppage time and extra time. Suggested
    /// default.
    pub late_secs: u32,
    /// Blowout: three goals up in the 2nd half. Convention.
    pub blowout_margin: i32,
    /// Also garbage: two goals up with this little of the 2nd half left. Suggested default.
    pub two_goal_secs: u32,
    /// Approach window: a close game this close to the late window (anticipation bonus).
    /// Suggested default.
    pub approach_secs: u32,
}

impl Default for SoccerRules {
    fn default() -> Self {
        Self {
            close_margin: 1,
            late_secs: 900,
            blowout_margin: 3,
            two_goal_secs: 300,
            approach_secs: 300,
        }
    }
}

/// Baseball thresholds (top pro league rules).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BaseballRules {
    /// Late: 7th inning on. Convention.
    pub late_inning: u8,
    /// Close: a one-run game. Convention.
    pub close_runs: i32,
    /// Save situation: a lead of 3 or less (or the tying run on deck, at bat or on base). Official
    /// scoring rule.
    pub save_lead: i32,
    /// Blowout: lead of 5 or more from the 7th. Suggested default.
    pub blowout_inning: u8,
    pub blowout_margin: i32,
    /// Blowout: LI below 0.85 ("low leverage", convention) with a 95% win probability (suggested).
    pub blowout_leverage: f32,
    pub blowout_wp: f32,
    /// High leverage: LI 2.0 or more. Convention.
    pub high_leverage: f32,
    /// Start the no-hit watch in this inning. Suggested default.
    pub no_hit_from_inning: u8,
    /// Turn the no-hit watch off (Settings → Baseball).
    pub no_hit_watch: bool,
}

impl Default for BaseballRules {
    fn default() -> Self {
        Self {
            late_inning: 7,
            close_runs: 1,
            save_lead: 3,
            blowout_inning: 7,
            blowout_margin: 5,
            blowout_leverage: 0.85,
            blowout_wp: 0.95,
            high_leverage: 2.0,
            no_hit_from_inning: 6,
            no_hit_watch: true,
        }
    }
}

/// Fight scoring. ADR-018: a card is scored by the bout that is on, on the same scale as
/// [`PriorityScores`]: a first round is the floor of P8, the championship rounds run from P6 to P4,
/// and a late round of a title main event is near P2. Every number is a suggested default from the
/// ez-037 research. See docs/adrs/018-fight-cards.md.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FightRules {
    /// A bout in its first round.
    pub in_round: f32,
    /// Added for each round after the first, before the championship rounds.
    pub per_round: f32,
    /// A championship round ([`crate::fight::CHAMPIONSHIP_ROUND`]) that is not the last one.
    pub championship_round: f32,
    /// A championship round that is the last one. The step is by round and not by the clock,
    /// because no live bout has shown yet which way the feed's clock runs.
    pub last_championship_round: f32,
    /// Added for the main event, the co-main, a title bout, and any bout over five rounds.
    pub main_event: f32,
    pub co_main: f32,
    pub title: f32,
    pub five_rounds: f32,
    /// Added for this long after a knockdown.
    pub knockdown: f32,
    pub knockdown_ms: u64,
    /// The whole score of a card whose next bout has not started its first round. Below
    /// [`DirectorConfig::min_feature_score`].
    pub walkouts: f32,
    /// Between two rounds, and while the judges' scores are read out, the bout keeps this share.
    pub between_rounds: f32,
    /// Share a bout before the main card keeps.
    pub prelims: f32,
    pub early_prelims: f32,
}

impl Default for FightRules {
    fn default() -> Self {
        Self {
            in_round: 15.0,
            per_round: 3.0,
            championship_round: 35.0,
            last_championship_round: 55.0,
            main_event: 10.0,
            co_main: 5.0,
            title: 10.0,
            five_rounds: 5.0,
            knockdown: 15.0,
            knockdown_ms: 60_000,
            walkouts: 5.0,
            between_rounds: 0.7,
            prelims: 0.85,
            early_prelims: 0.75,
        }
    }
}

/// Per-sport situation tables (SPEC §5, §6 "the exact numbers from SITUATIONS.md").
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SituationRules {
    pub football: FootballRules,
    pub basketball: BasketballRules,
    pub hockey: HockeyRules,
    pub baseball: BaseballRules,
    pub college_basketball: CollegeBasketballRules,
    pub soccer: SoccerRules,
    pub fight: FightRules,
}

/// The big-moment path (ADR-011, 2026-11-23; ez-048): a scoring play, lead change or other
/// exciting play the feed reports cuts to its game before the delayed stream shows it, then
/// holds there. Product policy on top of the FeatureScore, not part of the SPEC formula.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BigMomentConfig {
    pub enabled: bool,
    /// Stay on a game this long after its big moment reaches the stream (Settings → "Big-moment
    /// hold"). Normal cuts wait; only a stronger moment elsewhere may preempt. Suggested default.
    pub hold_ms: u64,
    /// Land the cut this long before the play starts on the stream. What is over
    /// [`BigMomentConfig::MIN_LEAD_MS`] covers the tick, drawing the switch, and a stream delay
    /// that is a little off. A lower value counts as that minimum. Suggested default.
    pub pre_roll_ms: u64,
    /// A play takes at most about this long. It stands in for the start of a play when a board is
    /// all that says when it happened (every sport but football). Suggested default.
    pub play_ms: u64,
    /// A moment the director only learns about after the stream has shown it still cuts (and is
    /// logged as late) up to this long after it aired. Later than that it is let go.
    pub late_window_ms: u64,
    /// Football field goals and safeties count as big moments (tier 3).
    pub football_field_goals: bool,
    /// A featured game whose own situation is this tier or stronger (1 sudden death, 2 final
    /// two minutes of a one-score game) is only left for a decisive (tier 1) moment.
    pub protect_situation_tier: u8,
    /// The held game's stream shows a replay or highlight when the hold would end (usually the
    /// replay of the moment): keep holding until it is back to live play, at most this long
    /// past the hold. 0 ends the hold on time. Suggested default.
    pub replay_hold_max_ms: u64,
}

impl BigMomentConfig {
    /// A switch for an exciting play is on screen at least this long before the play starts on the
    /// stream (ez-082).
    pub const MIN_LEAD_MS: u64 = 10_000;

    /// How long before the play starts on the stream the cut lands.
    pub fn lead_ms(&self) -> u64 {
        self.pre_roll_ms.max(Self::MIN_LEAD_MS)
    }

    /// Settings bounds for [`BigMomentConfig::hold_ms`].
    pub const HOLD: MsBounds = MsBounds {
        min: 0,
        max: 120_000,
        default: 15_000,
    };
}

impl Default for BigMomentConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            hold_ms: Self::HOLD.default,
            pre_roll_ms: 15_000,
            play_ms: 12_000,
            late_window_ms: 30_000,
            football_field_goals: true,
            protect_situation_tier: 2,
            replay_hold_max_ms: 20_000,
        }
    }
}

/// Imminent signals: a scoring chance raises a game's priority without a hard preemption (an
/// additive FeatureScore bonus; the switch barrier is unchanged).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImminentConfig {
    pub enabled: bool,
    /// Football goal to go. Suggested default.
    pub goal_to_go: f32,
    /// Football red zone (inside the 20) or 4th down in range. Suggested default.
    pub red_zone: f32,
    /// Hockey power play or 5-on-3 in a close game (`inputs::hockey_strength`). Suggested default.
    pub power_play: f32,
    /// Baseball: a runner on third with fewer than two outs, or the bases loaded, in a close
    /// game. Suggested default.
    pub scoring_position: f32,
    /// Any close game, added on top of the largest scoring-chance signal.
    pub close: f32,
    /// Any sport: close and late, inside the max with the scoring-chance signals.
    pub close_late: f32,
}

impl Default for ImminentConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            goal_to_go: 10.0,
            red_zone: 5.0,
            power_play: 8.0,
            scoring_position: 6.0,
            close: 8.0,
            close_late: 12.0,
        }
    }
}

/// How far a stream's picture runs behind the data feed when nothing has measured it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LatencyConfig {
    /// Assumed stream delay for a tile with no learned or user-set delay (Settings → "Default
    /// stream delay"). A tile's own delay (picture clock, or −/+ in Sources) always wins. 0
    /// assumes the stream is level with the feed, which is what the app did before.
    pub default_stream_delay_ms: u64,
}

impl LatencyConfig {
    /// Settings bounds for [`LatencyConfig::default_stream_delay_ms`].
    pub const DEFAULT_DELAY: MsBounds = MsBounds {
        min: 0,
        max: 180_000,
        default: 0,
    };
}

impl Default for LatencyConfig {
    fn default() -> Self {
        Self {
            default_stream_delay_ms: Self::DEFAULT_DELAY.default,
        }
    }
}

/// The phone's screens (ADR-012): which of the engine's tiles a phone decodes (`slots.rs`). The
/// swap margin is not here: it is the director's own [`HysteresisConfig::margin`] (Settings →
/// "Switch margin", `directorMargin`), so the phone and the desktop share one knob.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SlotConfig {
    /// A tile that just came on screen can't be replaced for this long; also the Keep window.
    /// Suggested default.
    pub protect_ms: u64,
    /// A tile in a break (likely break, commercial, halftime, intermission, delay) keeps its
    /// screen until the break is this old. A commercial runs about two and a half minutes:
    /// don't drop a tile just before it returns. Suggested default.
    pub break_grace_ms: u64,
    /// A tile back from a commercial keeps its screen while the next commercial check has not
    /// confirmed the game yet, at most this long after the return. Suggested default.
    pub return_grace_ms: u64,
    /// A tile the user removed stays off screen this long, including one that was the program or
    /// the audio tile (a stream that won't play). Suggested default.
    pub remove_ms: u64,
}

impl SlotConfig {
    /// A phone decodes at most this many tiles at once (Spectra's decision 6).
    pub const MAX_SCREENS: u8 = 4;
    /// Bounds for [`SlotConfig::protect_ms`].
    pub const PROTECT: MsBounds = MsBounds {
        min: 0,
        max: 120_000,
        default: 20_000,
    };
    /// Bounds for [`SlotConfig::break_grace_ms`].
    pub const BREAK_GRACE: MsBounds = MsBounds {
        min: 0,
        max: 600_000,
        default: 180_000,
    };
    /// Bounds for [`SlotConfig::return_grace_ms`].
    pub const RETURN_GRACE: MsBounds = MsBounds {
        min: 0,
        max: 120_000,
        default: 30_000,
    };
    /// Bounds for [`SlotConfig::remove_ms`].
    pub const REMOVE: MsBounds = MsBounds {
        min: 0,
        max: 1_800_000,
        default: 300_000,
    };
}

impl Default for SlotConfig {
    fn default() -> Self {
        Self {
            protect_ms: Self::PROTECT.default,
            break_grace_ms: Self::BREAK_GRACE.default,
            return_grace_ms: Self::RETURN_GRACE.default,
            remove_ms: Self::REMOVE.default,
        }
    }
}

/// The desktop's Auto layout style (`auto_layout.rs`). Whether one game stands out is decided by
/// the director's own [`HysteresisConfig::margin`] (Settings → "Switch margin",
/// `directorMargin`). How soon that new shape appears is [`AutoLayoutConfig::settle_ms`]
/// (Settings → Director → "Auto layout wait").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoLayoutConfig {
    /// While the same games stay in play, a new style (grid or 1 + n) shows only after it has
    /// been wanted this long, so a brief lead can't resize the board. A change in which games are
    /// in play applies at once.
    pub settle_ms: u64,
    /// One game over the whole stage, for a standout or a big moment (ez-080).
    pub focus: AutoFocusConfig,
}

impl AutoLayoutConfig {
    /// Bounds for [`AutoLayoutConfig::settle_ms`]. Eight seconds: long enough that a one-play
    /// swing does not resize the grid, short enough that a real lead still takes the main tile.
    pub const SETTLE: MsBounds = MsBounds {
        min: 0,
        max: 60_000,
        default: 8_000,
    };
}

impl Default for AutoLayoutConfig {
    fn default() -> Self {
        Self {
            settle_ms: Self::SETTLE.default,
            focus: AutoFocusConfig::default(),
        }
    }
}

/// When Auto shows the featured game alone (`auto_layout.rs`, ez-080). The leads count on top of
/// the switch margin, so Focus always asks for more than 1 + n does, whatever that setting is.
/// Every number is a suggested default, measured on the synthetic slates (ADR-010, update
/// 2026-12-31). See docs/adr/ADR-010-featured-game-algorithm.md
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoFocusConfig {
    /// Settings → Director → "Focus on one game".
    pub enabled: bool,
    /// A standout leads every other game in play by more than the switch margin plus this.
    pub enter_lead: f32,
    /// In Focus, the standout stays one while its lead is more than the switch margin plus this.
    pub exit_lead: f32,
    /// A standout scores at least this. A quiet game among blowouts is not worth the whole screen.
    pub min_score: f32,
    /// A situation of this tier or stronger is a big moment coming up: P1–P3, the line that the
    /// delayed-stream lookahead draws too, and any overtime (P4).
    pub situation_tier: u8,
    /// So is a play the feed reported and the stream has not shown, of this tier or stronger
    /// (`moments.rs`: 2 is a touchdown, a goal, a home run or a lead change).
    pub play_tier: u8,
    /// Either counts from this long before the stream reaches it (the start of the play, when it is
    /// one), until the stream has shown it. Focus itself never starts in the last
    /// [`BigMomentConfig::MIN_LEAD_MS`] before the play. `rest_ms` fits in between.
    pub lead_ms: u64,
    /// Focus lasts at least this long, unless its game leaves the feature or goes off the air.
    pub hold_ms: u64,
    /// After Focus, the usual layout lasts at least this long.
    pub rest_ms: u64,
}

impl Default for AutoFocusConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            enter_lead: 30.0,
            exit_lead: 15.0,
            min_score: 60.0,
            situation_tier: 4,
            play_tier: 2,
            lead_ms: 30_000,
            hold_ms: 20_000,
            rest_ms: 15_000,
        }
    }
}

/// Picture sampling by director score (ez-006, Spectra 2026-12-13; `sampling.rs`). Each tick
/// the decoded tiles are ranked by FeatureScore: the upper half (rounded up) samples at the
/// commercial-check interval, the lower half at `slow_factor` times it. The featured, pinned
/// and heard tiles always sample at the full rate. A commercial call needs the same number of
/// missing samples either way, so on the lower half it takes about twice as long (≈ 8 s → ≈ 16 s
/// at the default 1 s check), and so does a return.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SamplingConfig {
    pub enabled: bool,
    /// The lower half's interval is this many commercial-check intervals. 1 turns the split off.
    pub slow_factor: u8,
    /// FeatureScore points a tile keeps for its current half, so a game near the cut line does
    /// not flip back and forth: a challenger has to beat it by more than this.
    pub margin: f32,
}

impl Default for SamplingConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            slow_factor: 2,
            margin: 5.0,
        }
    }
}

/// How long a final stays on its tile before the shell takes it down (ADR-016).
/// The engine stores the deadline. It does not remove the tile. `src/lib/finals.ts`
/// `FINAL_AUTO_CLOSE_MS` is the same 60_000.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FinalsConfig {
    pub auto_close_ms: u64,
}

impl FinalsConfig {
    /// Bounds for [`FinalsConfig::auto_close_ms`]. One minute, between one minute and 30.
    pub const AUTO_CLOSE: MsBounds = MsBounds {
        min: 60_000,
        max: 1_800_000,
        default: 60_000,
    };
}

impl Default for FinalsConfig {
    fn default() -> Self {
        Self {
            auto_close_ms: Self::AUTO_CLOSE.default,
        }
    }
}

/// Safeguards the director keeps around the score (product contracts, not scoring).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SafeguardConfig {
    /// A scoring play in the data holds the featured stream until it has been on screen this long.
    pub score_on_stream_grace_ms: u64,
    /// The featured tile stays through a LIKELY_BREAK while its scorebug is on screen if the
    /// stoppage's break prior is at most this; it leaves when the bug goes. 0 turns this off.
    pub likely_hold_max_prior: f32,
    /// Minimum gap between repeated suggestion toasts for the same tile and reason.
    pub suggestion_cooldown_ms: u64,
}

impl Default for SafeguardConfig {
    fn default() -> Self {
        Self {
            score_on_stream_grace_ms: 6_000,
            likely_hold_max_prior: 0.85,
            suggestion_cooldown_ms: 30_000,
        }
    }
}

/// Ordinary cuts wait for play to stop on the featured stream (ez-058, ADR-010 update 2026-12-29).
/// Big moments, breaks, and a picture that no longer shows the game never wait. Every number is a
/// suggested default, to tune on real slates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StoppageConfig {
    pub enabled: bool,
    /// The longest a cut waits. It then goes ahead in the middle of a play.
    pub max_wait_ms: u64,
    /// A game whose stream is showing a spot of this tier or stronger is cut to at once (1 sudden
    /// death, 2 the final two minutes of a one-score game): it could end during the wait.
    pub urgent_tier: u8,
    /// The game clock on the picture has read the same time this long: it is stopped.
    pub clock_stopped_ms: u64,
    /// Football play-by-play stamps a play at the snap. The ball is dead from this long after it.
    /// In six pro games on 2026-12-27, 90% of incomplete passes took 8 s or less.
    pub play_ms: u64,
    /// The next snap can come from here on. In the same games 2% came sooner.
    pub next_snap_ms: u64,
    /// A board with a new down, count or whistle shows a stoppage for this long. In fourteen
    /// hockey games 95% of faceoffs were 23 s or more after the whistle, and a pitcher has 15 s
    /// or more for the next pitch.
    pub board_ms: u64,
    /// Play stays dead this long after a score: the try and the kickoff, or the faceoff (37 s or
    /// more after 95% of goals in those games). Basketball plays on at once and uses `board_ms`.
    pub after_score_ms: u64,
}

impl Default for StoppageConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_wait_ms: 25_000,
            urgent_tier: 2,
            clock_stopped_ms: 3_000,
            play_ms: 8_000,
            next_snap_ms: 24_000,
            board_ms: 12_000,
            after_score_ms: 30_000,
        }
    }
}

fn default_manual_hold_ms() -> u64 {
    30_000
}

/// The director: runtime policy plus every featured-game tunable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DirectorConfig {
    pub enabled: bool,
    pub pin_mode: PinMode,
    pub on_featured_break: FeaturedBreakPolicy,
    /// Starred teams (SPEC §2.2).
    pub favorite_teams: Vec<FavoriteTeamRef>,
    /// Favorite sports, most favorite first (SPEC §2.2 "ranked").
    pub favorite_sports: Vec<Sport>,
    /// The user's sport and team multipliers (ez-085).
    pub multipliers: MultiplierConfig,
    pub priorities: PriorityScores,
    pub secondary: SecondaryConfig,
    pub modifiers: ModifierConfig,
    pub sport_weight: SportWeightConfig,
    pub playoff: PlayoffConfig,
    pub liveness: LivenessConfig,
    pub content: ContentConfig,
    pub user: UserBonusConfig,
    pub anticipation: AnticipationConfig,
    pub swing: SwingConfig,
    pub upset: UpsetConfig,
    pub hysteresis: HysteresisConfig,
    /// Items below this FeatureScore are not featured unless they are a favorite team's game
    /// (SPEC §4.3 "e.g. 10").
    pub min_feature_score: f32,
    pub win_prob: WinProbConfig,
    pub leverage: LeverageConfig,
    pub rules: SituationRules,
    pub safeguards: SafeguardConfig,
    pub stoppage: StoppageConfig,
    pub big_moment: BigMomentConfig,
    /// How long a game the user picked stays featured before the director may cut away.
    /// A commercial on that tile still leaves at once. Suggested default.
    #[serde(default = "default_manual_hold_ms")]
    pub manual_hold_ms: u64,
    pub imminent: ImminentConfig,
    pub latency: LatencyConfig,
    /// The phone's 4-screen layer (`slots.rs`).
    pub slots: SlotConfig,
    /// The desktop's Auto layout style (`auto_layout.rs`).
    pub auto_layout: AutoLayoutConfig,
    /// When a final leaves the grid on its own (ADR-016).
    #[serde(default)]
    pub finals: FinalsConfig,
    /// Which decoded tiles sample the picture at the reduced rate (`sampling.rs`, ez-006).
    #[serde(default)]
    pub sampling: SamplingConfig,
}

impl Default for DirectorConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            pin_mode: PinMode::default(),
            on_featured_break: FeaturedBreakPolicy::default(),
            favorite_teams: vec![],
            favorite_sports: vec![],
            multipliers: MultiplierConfig::default(),
            priorities: PriorityScores::default(),
            secondary: SecondaryConfig::default(),
            modifiers: ModifierConfig::default(),
            sport_weight: SportWeightConfig::default(),
            playoff: PlayoffConfig::default(),
            liveness: LivenessConfig::default(),
            content: ContentConfig::default(),
            user: UserBonusConfig::default(),
            anticipation: AnticipationConfig::default(),
            swing: SwingConfig::default(),
            upset: UpsetConfig::default(),
            hysteresis: HysteresisConfig::default(),
            min_feature_score: 10.0,
            win_prob: WinProbConfig::default(),
            leverage: LeverageConfig::default(),
            rules: SituationRules::default(),
            safeguards: SafeguardConfig::default(),
            stoppage: StoppageConfig::default(),
            big_moment: BigMomentConfig::default(),
            manual_hold_ms: default_manual_hold_ms(),
            imminent: ImminentConfig::default(),
            latency: LatencyConfig::default(),
            slots: SlotConfig::default(),
            auto_layout: AutoLayoutConfig::default(),
            finals: FinalsConfig::default(),
            sampling: SamplingConfig::default(),
        }
    }
}

impl DirectorConfig {
    /// Points a challenger needs over the featured item's FeatureScore right after a cut
    /// (stickiness + margin).
    pub fn switch_barrier(&self) -> f32 {
        self.hysteresis.stickiness + self.hysteresis.margin
    }

    /// The barrier once the featured item has been up for `featured_ms` (ez-082).
    pub fn eased_barrier(&self, featured_ms: u64) -> f32 {
        let h = &self.hysteresis;
        let whole = self.switch_barrier();
        let past = featured_ms.saturating_sub(h.ease_after_ms) as f32;
        let eased = (past / h.ease_over_ms.max(1) as f32).min(1.0);
        (whole - eased * h.ease_points.max(0.0)).max(h.ease_floor.min(whole))
    }

    /// SportBaseWeight for `sport` (SPEC §3.3).
    pub fn sport_weight(&self, sport: Sport) -> f32 {
        match self.favorite_sports.iter().position(|s| *s == sport) {
            Some(0) => self.sport_weight.primary_favorite,
            Some(_) => self.sport_weight.secondary_favorite,
            None => self.sport_weight.default,
        }
    }

    /// Favorite weight of a team (`None` when the team is not a favorite).
    pub fn favorite_weight(&self, sport: Sport, team_id: &str) -> Option<f32> {
        let key = format!("{}:{team_id}", sport.favorite_id());
        self.favorite_teams
            .iter()
            .find(|f| f.key == key)
            .map(|f| f.weight)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_spec() {
        let c = DirectorConfig::default();
        // §3.1 priority table.
        let p = &c.priorities;
        assert_eq!(
            [
                p.p1_sudden_death,
                p.p2_final_two_minutes,
                p.p3_late_leverage,
                p.p4_overtime,
                p.p5_big_single_play,
                p.p6_power_play
            ],
            [100.0, 85.0, 70.0, 55.0, 45.0, 35.0]
        );
        assert_eq!((p.p7_no_hitter_min, p.p7_no_hitter_max), (25.0, 40.0));
        assert_eq!((p.p8_close_late_min, p.p8_close_late_max), (15.0, 35.0));
        assert_eq!((p.p9_ranked, p.p9_upset), (4.0, 20.0));
        // §3 ContentTypeMultiplier.
        assert_eq!(c.content.live_gameplay, 1.0);
        assert_eq!(c.content.highlight_or_replay, 0.55);
        assert_eq!(c.content.unknown, 0.75);
        assert_eq!(c.content.other, 0.1);
        // §3.1 continuous modifiers.
        assert_eq!(
            (c.modifiers.tension_max, c.modifiers.leverage_max),
            (15.0, 20.0)
        );
        // §3.2, §3.3, §3.4.
        assert_eq!(c.liveness.garbage, 0.1);
        assert_eq!(
            (
                c.sport_weight.default,
                c.sport_weight.primary_favorite,
                c.sport_weight.secondary_favorite
            ),
            (1.0, 1.3, 1.15)
        );
        assert_eq!(
            (
                c.playoff.regular,
                c.playoff.playoff,
                c.playoff.elimination,
                c.playoff.clinch_or_decider
            ),
            (1.0, 1.6, 2.2, 2.5)
        );
        // §3.5.
        assert_eq!(
            (
                c.user.team_base,
                c.user.team_close_late,
                c.user.team_trailing_high_leverage,
                c.user.team_cap
            ),
            (20.0, 15.0, 10.0, 50.0)
        );
        // §3.6 "+30 to +50".
        assert!(c.anticipation.p3_bonus >= 30.0 && c.anticipation.p1_bonus <= 50.0);
        // §3.7.
        assert_eq!((c.upset.bonus, c.upset.ranked_bonus), (10.0, 4.0));
        assert_eq!((c.imminent.close, c.imminent.close_late), (8.0, 12.0));
        assert_eq!((c.swing.min_bonus, c.swing.max_bonus), (10.0, 15.0));
        // §4.3, §4.4.
        assert_eq!(c.min_feature_score, 10.0);
        assert_eq!(c.hysteresis.margin, 12.0);
        assert!((5.0..=10.0).contains(&c.hysteresis.stickiness));
        assert_eq!(c.switch_barrier(), 22.0);
    }

    #[test]
    fn the_barrier_is_whole_after_a_cut_and_eases_while_a_game_stays_up() {
        let mut c = DirectorConfig::default();
        let at = |c: &DirectorConfig, secs: u64| c.eased_barrier(secs * 1_000);
        assert_eq!((at(&c, 0), at(&c, 15)), (22.0, 22.0));
        assert_eq!(at(&c, 30), 13.0);
        assert_eq!((at(&c, 45), at(&c, 3_600)), (4.0, 4.0));
        // A user who asked for few cuts keeps most of a wide margin.
        c.hysteresis.margin = 40.0;
        assert_eq!((at(&c, 0), at(&c, 3_600)), (50.0, 32.0));
        // The floor never raises a barrier the user turned down.
        c.hysteresis.margin = 0.0;
        c.hysteresis.stickiness = 1.0;
        assert_eq!((at(&c, 0), at(&c, 3_600)), (1.0, 1.0));
        // Off.
        c = DirectorConfig::default();
        c.hysteresis.ease_points = 0.0;
        assert_eq!(at(&c, 3_600), 22.0);
    }

    #[test]
    fn sport_weight_follows_the_ranked_favorites() {
        let c = DirectorConfig {
            favorite_sports: vec![Sport::ProFootball, Sport::Hockey],
            ..Default::default()
        };
        assert_eq!(c.sport_weight(Sport::ProFootball), 1.3);
        assert_eq!(c.sport_weight(Sport::Hockey), 1.15);
        assert_eq!(c.sport_weight(Sport::Baseball), 1.0);
    }

    #[test]
    fn favorites_are_keyed_by_sport_and_team() {
        let c = DirectorConfig {
            favorite_teams: vec![FavoriteTeamRef {
                key: "college_football:cwt".into(),
                weight: 1.0,
            }],
            ..Default::default()
        };
        assert_eq!(c.favorite_weight(Sport::CollegeFootball, "cwt"), Some(1.0));
        assert_eq!(c.favorite_weight(Sport::Hockey, "cwt"), None);
        assert_eq!(c.favorite_weight(Sport::CollegeFootball, "iws"), None);
    }

    #[test]
    fn config_round_trips_as_json_and_old_keys_are_ignored() {
        let c = DirectorConfig::default();
        let v = serde_json::to_value(&c).unwrap();
        assert_eq!(v["hysteresis"]["margin"], 12.0);
        let back: DirectorConfig = serde_json::from_value(v).unwrap();
        assert_eq!(back, c);
        // A config saved by the old director (sensitivity, weights, switch cost) loads as defaults.
        let old: DirectorConfig = serde_json::from_str(
            r#"{"sensitivity": 7, "minDwellMs": 5000, "redZoneLock": false,
                "switchCost": 20, "weights": {"redZone": 55}}"#,
        )
        .unwrap();
        assert_eq!(old, DirectorConfig::default());
    }

    #[test]
    fn auto_close_bound_is_pinned() {
        // Same number as `FINAL_AUTO_CLOSE_MS` in src/lib/finals.ts.
        assert_eq!(FinalsConfig::AUTO_CLOSE.default, 60_000);
        assert_eq!(FinalsConfig::default().auto_close_ms, 60_000);
        const {
            assert!(FinalsConfig::AUTO_CLOSE.min <= FinalsConfig::AUTO_CLOSE.default);
            assert!(FinalsConfig::AUTO_CLOSE.default <= FinalsConfig::AUTO_CLOSE.max);
        }
        let old: DirectorConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(old.finals.auto_close_ms, 60_000);
    }
}
