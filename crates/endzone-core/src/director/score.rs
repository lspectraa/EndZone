//! The FeatureScore (SPEC §3):
//!
//! ```text
//! FeatureScore =
//!   (SituationScore × SportBaseWeight × PlayoffMultiplier × LivenessMultiplier × ContentTypeMultiplier)
//!   + UserTeamBonus + UserSportBonus + AnticipationBonus + RecentSwingBonus + UpsetOrRankedBonus
//!   (+ the §3.4 flat "high implication" bonus)
//! ```
//!
//! Every function here is pure and deterministic: the same inputs give the same breakdown, and the
//! breakdown is what the rail and the replay report show, so each point can be explained.

use super::config::{DirectorConfig, MultiplierConfig};
use super::inputs::Swing;
use super::situations::{ActiveTrigger, Reason, SituationEval};
use crate::model::{Game, GameStatus, Side, Sport};
use serde::{Deserialize, Serialize};

/// SituationScore and its parts (SPEC §3.1).
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SituationParts {
    /// Highest active priority's score.
    pub base: f32,
    /// Smaller contributions from secondary situations not implied by the primary.
    pub secondary: f32,
    /// Win-probability tension.
    pub tension: f32,
    /// Leverage-index points.
    pub leverage: f32,
    pub total: f32,
    pub primary: Option<ActiveTrigger>,
}

/// Win-probability tension: `tension_max × (1 − |2·wp − 1|)`.
pub fn tension(home_wp: Option<f32>, cfg: &DirectorConfig) -> f32 {
    home_wp.map_or(0.0, |wp| {
        cfg.modifiers.tension_max * (1.0 - (2.0 * wp.clamp(0.0, 1.0) - 1.0).abs())
    })
}

/// Leverage points: 0 at or below the floor LI, `leverage_max` at the full LI, linear between.
pub fn leverage_points(li: Option<f32>, cfg: &DirectorConfig) -> f32 {
    let m = &cfg.modifiers;
    li.map_or(0.0, |li| {
        let span = (m.leverage_full - m.leverage_floor).max(1e-3);
        m.leverage_max * ((li - m.leverage_floor) / span).clamp(0.0, 1.0)
    })
}

/// SituationScore: highest active priority + capped secondary contributions + tension + leverage.
pub fn situation_score(
    eval: &SituationEval,
    home_wp: Option<f32>,
    li: Option<f32>,
    cfg: &DirectorConfig,
) -> SituationParts {
    let primary = eval.primary().copied();
    let base = primary.map_or(0.0, |p| p.score);
    let secondary = primary.map_or(0.0, |p| {
        let sum: f32 = eval
            .triggers
            .iter()
            .skip(1)
            .filter(|t| !p.reason.subsumes(t.reason))
            .map(|t| t.score * cfg.secondary.share)
            .sum();
        sum.min(cfg.secondary.cap)
    });
    let tension = tension(home_wp, cfg);
    let leverage = leverage_points(li, cfg);
    SituationParts {
        base,
        secondary,
        tension,
        leverage,
        total: base + secondary + tension + leverage,
        primary,
    }
}

/// UserTeamBonus (SPEC §3.5): base when a favorite plays, plus the larger of the close-and-late
/// extra and the trailing-or-tied-in-high-leverage extra, scaled by the favorite's weight and
/// capped. A starred fighter gets the base only: a card has no score to be level or behind in.
pub fn user_team_bonus(
    favorites: &[(Side, f32)],
    g: &Game,
    eval: &SituationEval,
    cfg: &DirectorConfig,
) -> f32 {
    let Some(weight) = favorites.iter().map(|(_, w)| *w).reduce(f32::max) else {
        return 0.0;
    };
    let u = &cfg.user;
    let mut extra: f32 = 0.0;
    if eval.close_late {
        extra = extra.max(u.team_close_late);
    }
    let high_leverage = eval
        .primary()
        .is_some_and(|p| p.score >= u.high_leverage_score);
    let behind_or_level = g.sport != Sport::Mma && favorites.iter().any(|(s, _)| g.margin(*s) <= 0);
    if high_leverage && behind_or_level {
        extra = extra.max(u.team_trailing_high_leverage);
    }
    ((u.team_base + extra) * weight).min(u.team_cap)
}

/// The strongest P1–P3 trigger that is in the freshest data but not yet on the stream, with the
/// time until it reaches the stream.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lookahead {
    pub tier: u8,
    pub remaining_ms: u64,
}

/// AnticipationBonus (SPEC §3.6): the lookahead bonus for the trigger's tier, at full strength
/// while the moment reaches the stream within `full_lead_ms` and fading to 0 at `max_lead_ms`;
/// or the smaller proactive bonus when a trigger window is approaching. The larger applies.
pub fn anticipation_bonus(
    lookahead: Option<Lookahead>,
    approaching: bool,
    cfg: &DirectorConfig,
) -> f32 {
    let a = &cfg.anticipation;
    if !a.enabled {
        return 0.0;
    }
    let ahead = lookahead.map_or(0.0, |l| {
        let bonus = match l.tier {
            1 => a.p1_bonus,
            2 => a.p2_bonus,
            3 => a.p3_bonus,
            _ => 0.0,
        };
        let factor = if l.remaining_ms <= a.full_lead_ms {
            1.0
        } else if l.remaining_ms >= a.max_lead_ms {
            0.0
        } else {
            1.0 - (l.remaining_ms - a.full_lead_ms) as f32
                / (a.max_lead_ms - a.full_lead_ms).max(1) as f32
        };
        bonus * factor
    });
    let proactive = if approaching { a.proactive_bonus } else { 0.0 };
    ahead.max(proactive)
}

/// RecentSwingBonus (SPEC §3.1 "just happened", §3.7): a swing of at least `min_swing` within the
/// window earns `min_bonus`, rising to `max_bonus` at `full_swing`.
pub fn swing_bonus(swing: Option<Swing>, cfg: &DirectorConfig) -> f32 {
    let s = &cfg.swing;
    swing.filter(|w| w.abs >= s.min_swing).map_or(0.0, |w| {
        let span = (s.full_swing - s.min_swing).max(1e-3);
        s.min_bonus + (s.max_bonus - s.min_bonus) * ((w.abs - s.min_swing) / span).clamp(0.0, 1.0)
    })
}

/// ImminentBonus (ADR-011, 2026-11-23): a score may be one snap, shot or pitch away.
/// The largest scoring-chance signal applies: football goal to go, the red zone or 4th down in
/// range, a hockey power play (stub input), baseball's runner on third with fewer than two outs
/// (or the bases loaded) in a close game, and any close and late game. A close game in a timed
/// sport then adds its own bonus, so a one-score game outranks a ranked team that is not close.
/// Baseball does not take that extra bonus: the scoring-position signal already covers a close
/// inning, and adding it on top of every one-run game misses runs. It raises
/// priority only: there is no preemption, and a challenger with one still has to clear the full
/// switch barrier.
pub fn imminent_bonus(g: &Game, eval: &SituationEval, cfg: &DirectorConfig) -> f32 {
    let c = &cfg.imminent;
    if !c.enabled || g.status != GameStatus::InProgress {
        return 0.0;
    }
    let mut best: f32 = 0.0;
    if eval.has(Reason::GoalToGo) || eval.has(Reason::TwoMinuteDrill) {
        best = best.max(c.goal_to_go);
    }
    if eval.has(Reason::RedZone) || eval.has(Reason::FourthDown) {
        best = best.max(c.red_zone);
    }
    if eval.has(Reason::PowerPlay) || eval.has(Reason::FiveOnThree) {
        best = best.max(c.power_play);
    }
    if let Some(b) = g.diamond() {
        let loaded = b.on_first && b.on_second && b.on_third;
        let threat = b.half.in_play() && b.outs < 2 && (b.on_third || loaded);
        if threat && eval.close {
            best = best.max(c.scoring_position);
        }
    }
    if eval.close_late {
        best = best.max(c.close_late);
    }
    if eval.close && !g.sport.is_baseball() {
        best += c.close;
    }
    best
}

/// UpsetOrRankedBonus (SPEC §3.7): a significant underdog leading late, or a smaller bonus when a
/// highly ranked team is in a close game. The larger of the two applies.
pub fn upset_ranked_bonus(g: &Game, eval: &SituationEval, cfg: &DirectorConfig) -> f32 {
    let u = &cfg.upset;
    let dog_leading_late = super::inputs::underdog(g)
        .is_some_and(|(dog, p0)| p0 <= u.underdog_max_pregame_wp && g.margin(dog) > 0 && eval.late);
    let ranked_close = eval.close
        && [g.home.rank, g.away.rank]
            .into_iter()
            .flatten()
            .any(|r| r <= u.highly_ranked);
    let mut bonus = 0.0_f32;
    if dog_leading_late {
        bonus = bonus.max(u.bonus);
    }
    if ranked_close {
        bonus = bonus.max(u.ranked_bonus);
    }
    bonus
}

/// Every factor of one FeatureScore.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureParts {
    pub situation: SituationParts,
    pub sport_weight: f32,
    pub playoff: f32,
    pub liveness: f32,
    pub content: f32,
    pub user_team: f32,
    pub user_sport: f32,
    pub anticipation: f32,
    pub swing: f32,
    pub upset_ranked: f32,
    pub high_implication: f32,
    /// ImminentBonus (a score may be one snap away).
    pub imminent: f32,
}

/// One FeatureScore with its explanation.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureBreakdown {
    pub situation: f32,
    pub sport_weight: f32,
    pub playoff: f32,
    pub liveness: f32,
    pub content: f32,
    pub user_team: f32,
    pub user_sport: f32,
    pub anticipation: f32,
    pub swing: f32,
    pub upset_ranked: f32,
    pub high_implication: f32,
    #[serde(default)]
    pub imminent: f32,
    /// The user's multiplier on the whole score, bonuses included (ez-085). Left out of the JSON
    /// at 1x, so a user who never set one has the same snapshot as before.
    #[serde(default = "neutral", skip_serializing_if = "is_neutral")]
    pub user_multiplier: f32,
    pub total: f32,
}

fn neutral() -> f32 {
    MultiplierConfig::NEUTRAL
}

fn is_neutral(x: &f32) -> bool {
    *x == MultiplierConfig::NEUTRAL
}

impl Default for FeatureBreakdown {
    fn default() -> Self {
        combine(&FeatureParts::default())
    }
}

impl FeatureBreakdown {
    /// The same score with another ContentTypeMultiplier: what a tile showing a replay would
    /// score on a live picture. The bonuses are additive and do not change.
    pub fn with_content(&self, content: f32) -> f32 {
        let base = self.situation * self.sport_weight * self.playoff * self.liveness;
        self.total - base * (self.content - content) * self.user_multiplier
    }

    /// The same score under the user's multiplier (ez-085). It scales the finished score, so it
    /// also scales the favorite bonuses.
    pub fn times(self, multiplier: f32) -> Self {
        Self {
            user_multiplier: multiplier,
            total: self.total * multiplier,
            ..self
        }
    }

    /// The score without the lookahead bonus.
    pub fn without_anticipation(&self) -> f32 {
        self.total - self.anticipation * self.user_multiplier
    }

    /// The user set this game's sport or one of its teams to 0x.
    pub fn avoided(&self) -> bool {
        self.user_multiplier <= 0.0
    }

    /// Every number rounded to 0.1, for the snapshot.
    pub fn rounded(self) -> Self {
        let r = |x: f32| (x * 10.0).round() / 10.0;
        let r2 = |x: f32| (x * 100.0).round() / 100.0;
        Self {
            situation: r(self.situation),
            sport_weight: r2(self.sport_weight),
            playoff: r2(self.playoff),
            liveness: r2(self.liveness),
            content: r2(self.content),
            user_team: r(self.user_team),
            user_sport: r(self.user_sport),
            anticipation: r(self.anticipation),
            swing: r(self.swing),
            upset_ranked: r(self.upset_ranked),
            high_implication: r(self.high_implication),
            imminent: r(self.imminent),
            user_multiplier: r2(self.user_multiplier),
            total: r(self.total),
        }
    }
}

/// Combine the parts into the FeatureScore (SPEC §3).
pub fn combine(p: &FeatureParts) -> FeatureBreakdown {
    let multiplied = p.situation.total * p.sport_weight * p.playoff * p.liveness * p.content;
    let total = multiplied
        + p.user_team
        + p.user_sport
        + p.anticipation
        + p.swing
        + p.upset_ranked
        + p.high_implication
        + p.imminent;
    FeatureBreakdown {
        situation: p.situation.total,
        sport_weight: p.sport_weight,
        playoff: p.playoff,
        liveness: p.liveness,
        content: p.content,
        user_team: p.user_team,
        user_sport: p.user_sport,
        anticipation: p.anticipation,
        swing: p.swing,
        upset_ranked: p.upset_ranked,
        high_implication: p.high_implication,
        imminent: p.imminent,
        user_multiplier: MultiplierConfig::NEUTRAL,
        total,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::director::situations::Reason;
    use crate::model::test_support::game;
    use crate::model::Pregame;

    fn trig(reason: Reason, score: f32) -> ActiveTrigger {
        ActiveTrigger { reason, score }
    }

    fn eval_of(triggers: Vec<ActiveTrigger>) -> SituationEval {
        SituationEval {
            triggers,
            ..Default::default()
        }
    }

    #[test]
    fn situation_score_is_the_top_priority_plus_capped_secondaries_and_modifiers() {
        let cfg = DirectorConfig::default();
        // Overtime (55) with a two-point try (45) in it: the try is a separate situation.
        let e = eval_of(vec![
            trig(Reason::Overtime, 55.0),
            trig(Reason::TwoPointTry, 45.0),
            trig(Reason::CloseLate, 35.0),
        ]);
        let s = situation_score(&e, None, None, &cfg);
        assert_eq!(s.base, 55.0);
        // 10% of 45; close-and-late is implied by overtime.
        assert!((s.secondary - 4.5).abs() < 1e-5, "{}", s.secondary);
        assert_eq!(s.total, 59.5);
        // Secondary contributions are capped.
        let many = eval_of(vec![
            trig(Reason::PlayoffOvertime, 100.0),
            trig(Reason::PowerPlay, 35.0),
            trig(Reason::FiveOnThree, 45.0),
            trig(Reason::EmptyNet, 70.0),
        ]);
        assert_eq!(situation_score(&many, None, None, &cfg).secondary, 10.0);
        // Tension: +15 at 50%, +7.5 at 25%, 0 at a sure thing.
        assert_eq!(tension(Some(0.5), &cfg), 15.0);
        assert_eq!(tension(Some(0.25), &cfg), 7.5);
        assert_eq!(tension(Some(1.0), &cfg), 0.0);
        assert_eq!(tension(None, &cfg), 0.0);
        // Leverage: 0 at LI 1, +10 at LI 2, +20 from LI 3.
        assert_eq!(leverage_points(Some(1.0), &cfg), 0.0);
        assert_eq!(leverage_points(Some(2.0), &cfg), 10.0);
        assert_eq!(leverage_points(Some(9.0), &cfg), 20.0);
        let s = situation_score(&eval_of(vec![]), Some(0.5), Some(2.0), &cfg);
        assert_eq!((s.base, s.total), (0.0, 25.0));
        assert!(s.primary.is_none());
    }

    #[test]
    fn combine_multiplies_then_adds_bonuses() {
        let parts = FeatureParts {
            situation: SituationParts {
                total: 50.0,
                ..Default::default()
            },
            sport_weight: 1.15,
            playoff: 1.6,
            liveness: 1.0,
            content: 0.75,
            user_team: 20.0,
            user_sport: 5.0,
            anticipation: 30.0,
            swing: 12.0,
            upset_ranked: 10.0,
            high_implication: 0.0,
            imminent: 0.0,
        };
        let b = combine(&parts);
        let expected = 50.0 * 1.15 * 1.6 * 1.0 * 0.75 + 20.0 + 5.0 + 30.0 + 12.0 + 10.0;
        assert!(
            (b.total - expected).abs() < 1e-3,
            "{} vs {expected}",
            b.total
        );
        // Garbage time scales the situation, not the bonuses.
        let garbage = combine(&FeatureParts {
            liveness: 0.1,
            ..parts
        });
        assert!(
            (garbage.total - (69.0 * 0.1 + 77.0)).abs() < 1e-3,
            "{}",
            garbage.total
        );
    }

    #[test]
    fn user_team_bonus_base_extras_and_cap() {
        let cfg = DirectorConfig::default();
        let mut g = game("u");
        g.home_score = 10;
        g.away_score = 14;
        let fav = [(Side::Home, 1.0)];
        let quiet = SituationEval::default();
        assert_eq!(user_team_bonus(&fav, &g, &quiet, &cfg), 20.0);
        assert_eq!(user_team_bonus(&[], &g, &quiet, &cfg), 0.0);
        // Trailing in a high-leverage spot: +10.
        let hot = eval_of(vec![trig(Reason::RedZone, 35.0)]);
        assert_eq!(user_team_bonus(&fav, &g, &hot, &cfg), 30.0);
        // Close and late as well: the larger extra (+15), not both.
        let late = SituationEval {
            close_late: true,
            ..hot.clone()
        };
        assert_eq!(user_team_bonus(&fav, &g, &late, &cfg), 35.0);
        // A weight scales it, and the cap holds.
        assert_eq!(user_team_bonus(&[(Side::Home, 2.0)], &g, &late, &cfg), 50.0);
        // Leading in a high-leverage spot: base only.
        assert_eq!(user_team_bonus(&[(Side::Away, 1.0)], &g, &hot, &cfg), 20.0);
    }

    #[test]
    fn anticipation_is_tiered_time_aware_and_has_a_smaller_proactive_form() {
        let cfg = DirectorConfig::default();
        let at = |tier, remaining_ms| {
            anticipation_bonus(Some(Lookahead { tier, remaining_ms }), false, &cfg)
        };
        assert_eq!(at(1, 10_000), 50.0);
        assert_eq!(at(2, 45_000), 40.0);
        assert_eq!(at(3, 60_000), 30.0);
        assert_eq!(at(2, 90_000), 20.0, "halfway through the fade");
        assert_eq!(at(2, 120_000), 0.0);
        assert_eq!(at(4, 0), 0.0, "only P1–P3 earn the lookahead bonus");
        assert_eq!(anticipation_bonus(None, true, &cfg), 10.0);
        assert_eq!(
            anticipation_bonus(
                Some(Lookahead {
                    tier: 2,
                    remaining_ms: 0
                }),
                true,
                &cfg
            ),
            40.0,
            "the larger form applies"
        );
        let off = DirectorConfig {
            anticipation: crate::director::config::AnticipationConfig {
                enabled: false,
                ..Default::default()
            },
            ..Default::default()
        };
        assert_eq!(
            anticipation_bonus(
                Some(Lookahead {
                    tier: 1,
                    remaining_ms: 0
                }),
                true,
                &off
            ),
            0.0
        );
    }

    #[test]
    fn swing_bonus_needs_ten_points() {
        let cfg = DirectorConfig::default();
        let s = |abs| {
            swing_bonus(
                Some(Swing {
                    abs,
                    home_delta: abs,
                }),
                &cfg,
            )
        };
        assert_eq!(s(0.09), 0.0);
        assert_eq!(s(0.10), 10.0);
        assert!((s(0.20) - 12.5).abs() < 1e-4);
        assert_eq!(s(0.45), 15.0);
        assert_eq!(swing_bonus(None, &cfg), 0.0);
    }

    #[test]
    fn upset_or_ranked_bonus() {
        let cfg = DirectorConfig::default();
        let mut g = game("u");
        g.home_score = 17;
        g.away_score = 10;
        g.pregame = Some(Pregame {
            game_id: "u".into(),
            home_wp: 0.2,
            spread: None,
            season_type: None,
        });
        let late = SituationEval {
            late: true,
            ..Default::default()
        };
        assert_eq!(upset_ranked_bonus(&g, &late, &cfg), 10.0);
        let early = SituationEval::default();
        assert_eq!(upset_ranked_bonus(&g, &early, &cfg), 0.0, "not late yet");
        g.pregame = None;
        g.away.rank = Some(3);
        let close = SituationEval {
            close: true,
            ..Default::default()
        };
        assert_eq!(upset_ranked_bonus(&g, &close, &cfg), 4.0);
        g.away.rank = Some(18);
        assert_eq!(upset_ranked_bonus(&g, &close, &cfg), 0.0);
    }
}
