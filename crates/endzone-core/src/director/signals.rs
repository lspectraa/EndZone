//! Director signals (research §2.2) and the weighted, explainable scorer.
//!
//! Every signal is a number in `0.0..=1.0` computed from data only. The leverage score is a
//! weighted sum clamped to 0..100; the dominant weighted contribution names the [`Reason`].

use super::Reason;
use crate::data::slate::Slate;
use crate::model::{BaseballState, Game, GameStatus, InningHalf, Millis, PlayType, Side};
use serde::{Deserialize, Serialize};

/// How long after a score the "Just scored" signal stays on (covers the try).
pub const JUST_SCORED_WINDOW_MS: Millis = 120_000;
/// WP swings older than this (no new plays) count half.
pub const SWING_STALE_MS: Millis = 150_000;
/// Number of plays looked back for a win-probability swing.
pub const SWING_WINDOW_PLAYS: usize = 3;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Weights {
    pub red_zone: f32,
    pub close_late: f32,
    pub wp_swing: f32,
    pub upset: f32,
    pub just_scored: f32,
    /// Static boost when either team is ranked (scaled by rank).
    pub ranked: f32,
    /// Static boost for the user's favourite teams.
    pub favorite: f32,
    /// Anticipation outside the red zone: a drive in field-goal range, 3rd/4th down there, or a
    /// two-minute drive past midfield. Adds leverage but never names the reason (the caption
    /// stays on a reason the chip can state truthfully).
    #[serde(default)]
    pub scoring_threat: f32,
    /// Baseball's red zone: runners in scoring position, scaled by the chance a run scores and
    /// by how much the game is still at stake. Names the "Scoring position" reason.
    #[serde(default = "default_scoring_position")]
    pub scoring_position: f32,
    /// Baseball: a no-hit (or perfect-game) bid from the 6th inning on. Names "No-hit watch".
    /// 0 turns the watch off.
    #[serde(default = "default_no_hitter")]
    pub no_hitter: f32,
    /// Baseball: the bottom of the 9th or later with the winning run at the plate or on base.
    /// Adds leverage; the caption says "walk-off" under whichever reason leads.
    #[serde(default = "default_walk_off")]
    pub walk_off: f32,
    /// Baseball anticipation: a full count with runners going, or the tying / go-ahead run at
    /// the plate late. Adds leverage but never names the reason.
    #[serde(default = "default_pressure")]
    pub pressure: f32,
}

fn default_scoring_position() -> f32 {
    Weights::default().scoring_position
}
fn default_no_hitter() -> f32 {
    Weights::default().no_hitter
}
fn default_walk_off() -> f32 {
    Weights::default().walk_off
}
fn default_pressure() -> f32 {
    Weights::default().pressure
}

impl Default for Weights {
    fn default() -> Self {
        Self {
            red_zone: 55.0,
            close_late: 25.0,
            wp_swing: 20.0,
            upset: 20.0,
            just_scored: 10.0,
            ranked: 6.0,
            favorite: 10.0,
            scoring_threat: 50.0,
            scoring_position: 50.0,
            no_hitter: 30.0,
            walk_off: 30.0,
            pressure: 20.0,
        }
    }
}

/// Raw signals for one game.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signals {
    pub red_zone: f32,
    pub close_late: f32,
    pub wp_swing: f32,
    pub upset: f32,
    pub just_scored: f32,
    pub ranked: f32,
    pub favorite: f32,
    /// 0..1: how close a score looks outside the red zone (see [`Weights::scoring_threat`]).
    pub scoring_threat: f32,
    /// Largest WP change (0..1) in the swing window, for captions.
    pub swing_abs: f32,
    /// Signed home-WP change behind `swing_abs` (positive = home rose).
    pub swing_home_delta: f32,
    /// "Close & late": one score in that sport's late window.
    pub is_close_and_late: bool,
    /// Underdog leading in the second half (or WP past 50%).
    pub is_upset: bool,
    /// Baseball, 0..1: runners in scoring position, weighted by run chance and stakes.
    #[serde(default)]
    pub scoring_position: f32,
    /// Baseball, 0..1: a no-hit bid, stronger each inning from the 6th.
    #[serde(default)]
    pub no_hitter: f32,
    /// Baseball: the no-hit bid is also perfect (nobody has reached).
    #[serde(default)]
    pub is_perfect: bool,
    /// Baseball: the side being held hitless.
    #[serde(default)]
    pub hitless_side: Option<Side>,
    /// Baseball, 0..1: walk-off spot (bottom 9th+, winning run at the plate or on base).
    #[serde(default)]
    pub walk_off: f32,
    /// Baseball, 0..1: full count with runners on, or the tying/go-ahead run up late.
    #[serde(default)]
    pub pressure: f32,
}

/// Score for one game: leverage 0..100 and the dominant reason.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Score {
    pub leverage: f32,
    pub reason: Reason,
    pub signals: Signals,
}

fn clamp01(x: f32) -> f32 {
    x.clamp(0.0, 1.0)
}

/// How late the clock is, for this sport. The last minutes of a period are not the same
/// length in football, hockey and basketball.
fn late_factor(g: &Game) -> f32 {
    if let Some(b) = g.diamond() {
        return baseball_late_factor(g.period, b.half);
    }
    let final_period = g.sport.periods();
    if g.period > final_period {
        return 1.0;
    }
    if g.period < final_period {
        if g.sport.is_football() && g.period == 2 && g.clock_secs <= 120 {
            return 0.35;
        }
        return if g.period + 1 == final_period {
            0.15
        } else {
            0.05
        };
    }
    let window = g.sport.late_secs().max(1) as f32;
    if g.clock_secs as f32 >= window {
        0.2
    } else {
        0.4 + 0.6 * (1.0 - g.clock_secs as f32 / window)
    }
}

/// Home WP now, from the feed or estimated from the margin and time left.
pub fn current_home_wp(g: &Game) -> f32 {
    if let Some(wp) = g.win_prob {
        return wp.home;
    }
    if let Some(b) = g.diamond() {
        // Each run matters more as the outs run out. Rough, data-only fallback.
        let half_left: f32 = match b.half {
            InningHalf::Top | InningHalf::Middle => 1.0,
            InningHalf::Bottom | InningHalf::End => 0.5,
        };
        let innings_left =
            f32::from(g.sport.periods().saturating_sub(g.period)) + half_left.max(0.25);
        let margin = g.margin(Side::Home) as f32;
        let sd = 1.9 * innings_left.max(0.3).sqrt();
        return clamp01(1.0 / (1.0 + (-1.7 * margin / sd).exp()));
    }
    // Crude logistic-ish fallback: each point of margin is worth more as time runs out.
    let margin = g.margin(Side::Home) as f32;
    let reg = u32::from(g.sport.periods())
        .saturating_mul(g.sport.period_secs())
        .max(1);
    let frac_left = g.regulation_secs_left() as f32 / reg as f32;
    let k = 0.04 + 0.12 * (1.0 - frac_left);
    clamp01(0.5 + margin * k / 2.0)
}

fn underdog(g: &Game) -> Option<(Side, f32)> {
    let pg = g.pregame.as_ref()?;
    if pg.home_wp < 0.5 {
        Some((Side::Home, pg.home_wp))
    } else if pg.home_wp > 0.5 {
        Some((Side::Away, 1.0 - pg.home_wp))
    } else {
        None
    }
}

/// Compute all signals for a game at engine time `now`.
pub fn compute(g: &Game, slate: &Slate, now: Millis, favorites: &[String]) -> Signals {
    let mut s = Signals::default();
    let live = g.status == GameStatus::InProgress;
    if !live {
        return s;
    }
    let sit = &g.situation;
    let home_wp = current_home_wp(g);
    // Right after a score (or a try) the ball is dead: a try or a kickoff comes next, even if
    // the feed still shows the scoring drive's down and distance. No red-zone or scoring-threat
    // signal until the next play.
    let dead_ball_after_score = slate.last_play_as_of(&g.id, now).is_some_and(|p| {
        p.play_type.is_scoring() || matches!(p.play_type, PlayType::ExtraPoint | PlayType::TwoPoint)
    });

    // Field position is a football signal. A basket or a goal has no red zone.
    if g.sport.is_football()
        && sit.in_red_zone()
        && sit.possession.is_some()
        && !sit.is_try
        && !dead_ball_after_score
    {
        s.red_zone = match sit.yards_to_goal {
            _ if sit.goal_to_go => 1.0,
            Some(y) => 0.6 + 0.4 * (20.0 - f32::from(y.min(20))) / 20.0,
            None => 0.7,
        };
    }

    // Scoring threat outside the red zone (anticipation): field-goal range (inside the 35, a
    // kick of 52 yards or less), stronger on 3rd/4th down there, and a two-minute drive past
    // midfield before the half or the end of the game.
    if g.sport.is_football()
        && sit.possession.is_some()
        && !sit.is_try
        && !sit.in_red_zone()
        && !dead_ball_after_score
    {
        if let Some(y) = sit.yards_to_goal {
            let fg_range = y <= 35;
            let down = sit.down.unwrap_or(1);
            let mut t: f32 = 0.0;
            if fg_range {
                t = match down {
                    4 => 1.0,
                    3 => 0.6,
                    _ => 0.35 + 0.25 * f32::from(35 - y) / 15.0,
                };
            }
            let two_minute = g.sport.is_football()
                && (g.period == 2 || g.period == 4)
                && g.clock_secs <= 120
                && y <= 50;
            if two_minute {
                t = t.max(0.6);
            }
            s.scoring_threat = clamp01(t);
        }
    }

    if g.sport.is_baseball() {
        baseball_signals(g, slate, &mut s);
    }

    // Closeness × how late it is, on that sport's own scale.
    let margin = g.margin(Side::Home).unsigned_abs();
    let scale = g.sport.separated_by().max(1) as u32;
    let by_margin = 1.0 - (margin.min(scale) as f32) / scale as f32;
    let closeness = if g.win_prob.is_some() {
        let by_wp = 1.0 - (home_wp - 0.5).abs() * 2.0;
        // A three-goal lead is not close just because a win-probability model is unsure.
        by_wp.min(by_margin)
    } else {
        by_margin
    };
    let time_factor = late_factor(g);
    s.close_late = clamp01(closeness * time_factor);
    let final_period = g.sport.periods();
    let one_score = (margin as i32) <= g.sport.one_score();
    let late = g.period > final_period
        || (g.period == final_period && g.clock_secs <= g.sport.late_secs());
    // The lead has to be one score in that sport. A lopsided win probability does not
    // make a three-goal hockey lead close.
    s.is_close_and_late = if let Some(b) = g.diamond() {
        baseball_close_and_late(g, b)
    } else {
        late && one_score
    };

    // Win-probability swing over the last N plays the stream can already have seen.
    let h = slate.wp_as_of(&g.id, now);
    if h.len() >= 2 {
        let last_at = h[h.len() - 1].0;
        let last = h[h.len() - 1].1;
        let delta = h
            .iter()
            .rev()
            .skip(1)
            .take(SWING_WINDOW_PLAYS)
            .map(|(_, p)| last - p)
            .fold(0.0f32, |acc, d| if d.abs() > acc.abs() { d } else { acc });
        let swing = delta.abs();
        s.swing_home_delta = delta;
        let stale = now.saturating_sub(last_at) > SWING_STALE_MS;
        s.swing_abs = swing;
        s.wp_swing = clamp01(swing / 0.30) * if stale { 0.5 } else { 1.0 };
    }

    // Upset watch: pregame underdog leading / favoured in the second half.
    if let Some((dog, p0)) = underdog(g) {
        let dog_wp = if dog == Side::Home {
            home_wp
        } else {
            1.0 - home_wp
        };
        let second_half = if g.sport.is_baseball() {
            g.period >= 6
        } else {
            g.period >= 3
        };
        let leading = g.margin(dog) > 0;
        if second_half && (leading || dog_wp >= 0.5) && p0 <= 0.35 {
            s.is_upset = true;
            let size = if p0 <= 0.20 { 1.0 } else { 0.6 };
            s.upset = clamp01((dog_wp - p0) / 0.45) * size;
        }
    }

    // Just scored. `now` is the stream's clock, so a score still ahead of the picture doesn't count.
    if let Some(ls) = slate.last_score_as_of(&g.id, now) {
        let age = now.saturating_sub(ls.at);
        if age <= JUST_SCORED_WINDOW_MS {
            s.just_scored = 1.0 - (age as f32 / JUST_SCORED_WINDOW_MS as f32) * 0.5;
        }
    }

    // Static boosts.
    let rank_boost = |r: Option<u8>| r.map_or(0.0, |r| 1.0 - f32::from(r.saturating_sub(1)) / 25.0);
    s.ranked = rank_boost(g.home.rank).max(rank_boost(g.away.rank));
    let home_key = format!("{}:{}", g.sport.favorite_id(), g.home.id);
    let away_key = format!("{}:{}", g.sport.favorite_id(), g.away.id);
    if favorites.iter().any(|f| f == &home_key || f == &away_key) {
        s.favorite = 1.0;
    }
    s
}

/// How late a baseball game is: early innings barely count, the 9th and extras count fully.
fn baseball_late_factor(inning: u8, half: InningHalf) -> f32 {
    match inning {
        0..=3 => 0.05,
        4..=5 => 0.1,
        6 => 0.2,
        7 => 0.35,
        8 => 0.55,
        9 if matches!(half, InningHalf::Top | InningHalf::Middle) => 0.8,
        _ => 1.0,
    }
}

/// Chance at least one more run scores this half from the base/out state (league-neutral
/// run-environment table, rounded). Index: bit 0 = 1st, bit 1 = 2nd, bit 2 = 3rd.
const RUN_CHANCE: [[f32; 3]; 8] = [
    [0.27, 0.16, 0.07],
    [0.42, 0.27, 0.13],
    [0.61, 0.41, 0.22],
    [0.63, 0.41, 0.23],
    [0.85, 0.66, 0.27],
    [0.87, 0.64, 0.29],
    [0.85, 0.69, 0.27],
    [0.87, 0.67, 0.33],
];

/// Chance a run scores this half, 0..1 (0 between halves or with three outs).
pub fn run_chance(b: &BaseballState) -> f32 {
    if !b.half.in_play() || b.outs >= 3 {
        return 0.0;
    }
    let bases =
        usize::from(b.on_first) | usize::from(b.on_second) << 1 | usize::from(b.on_third) << 2;
    RUN_CHANCE[bases][usize::from(b.outs.min(2))]
}

/// "Close and late" in baseball's own sense: the 7th or later, and the batting team leads by
/// one, is tied, or has the tying run on base, at bat or on deck.
fn baseball_close_and_late(g: &Game, b: &BaseballState) -> bool {
    if g.period < 7 {
        return false;
    }
    match b.half.batting() {
        Some(bat) => {
            let m = g.margin(bat);
            m == 0 || m == 1 || (m < 0 && (-m) as u32 <= u32::from(b.runners_on()) + 2)
        }
        None => g.margin(Side::Home).abs() <= 1,
    }
}

/// Baseball-only signals: scoring position, walk-off, pressure and the no-hit watch.
fn baseball_signals(g: &Game, slate: &Slate, s: &mut Signals) {
    let Some(b) = g.diamond() else {
        return;
    };
    let late = baseball_late_factor(g.period, b.half);
    let margin = g.margin(Side::Home).unsigned_abs().min(5) as f32;
    let at_stake = 1.0 - margin / 5.0;
    let chance = run_chance(b);
    if let Some(bat) = b.half.batting() {
        if b.risp() && b.outs < 3 {
            let stake = 0.35 + 0.65 * at_stake;
            s.scoring_position = clamp01(chance / 0.87 * stake * (0.8 + 0.2 * late));
        }
        let m = g.margin(bat);
        let deficit = (-m).max(0) as u32;
        let runners = u32::from(b.runners_on());
        // Walk-off: bottom of the 9th or later, home not ahead, winning run at the plate or on.
        if b.half == InningHalf::Bottom
            && g.period >= g.sport.periods()
            && m <= 0
            && runners >= deficit
            && b.outs < 3
        {
            s.walk_off = clamp01(0.6 + 0.4 * chance / 0.87);
        }
        let mut p: f32 = 0.0;
        if b.balls == 3 && b.strikes == 2 && runners > 0 && b.outs < 3 {
            p = p.max(if b.outs == 2 { 0.8 } else { 0.6 });
        }
        // The tying or go-ahead run is up late.
        if g.period >= 7 && m <= 0 && runners + 1 >= deficit && b.outs < 3 {
            p = p.max(if m == 0 { 0.4 } else { 0.5 });
        }
        s.pressure = clamp01(p * (0.5 + 0.5 * late));
    }
    // No-hit watch from the 6th: the side held hitless; perfect if nobody has reached.
    if g.period >= 6 {
        for side in [Side::Away, Side::Home] {
            if b.hits(side) > 0 {
                continue;
            }
            let base = match g.period {
                6 => 0.45,
                7 => 0.65,
                8 => 0.85,
                _ => 1.0,
            };
            let batting_now = b.half.batting() == Some(side);
            let perfect =
                slate.reached_base(&g.id, side) == Some(false) && b.errors(side.other()) == 0;
            let v = clamp01(
                base * if batting_now { 1.0 } else { 0.6 } + if perfect { 0.15 } else { 0.0 },
            );
            if v > s.no_hitter {
                s.no_hitter = v;
                s.is_perfect = perfect;
                s.hitless_side = Some(side);
            }
        }
    }
}

/// A score looks imminent: goal to go (or inside the 3), or 4th down in field-goal range.
/// Baseball: a run is very likely in a game that is still on (third base with fewer than two
/// outs, or loaded), or a walk-off spot with runners in scoring position.
pub fn imminent(s: &Signals) -> bool {
    s.red_zone >= 0.95 || s.scoring_threat >= 1.0 || s.scoring_position >= 0.7 || s.walk_off >= 0.9
}

/// Weighted leverage and dominant reason.
pub fn score(signals: Signals, w: &Weights) -> Score {
    let parts = [
        (Reason::RedZone, w.red_zone * signals.red_zone),
        (
            Reason::ScoringPosition,
            w.scoring_position * signals.scoring_position,
        ),
        (Reason::CloseLate, w.close_late * signals.close_late),
        (Reason::WpSwing, w.wp_swing * signals.wp_swing),
        (Reason::Upset, w.upset * signals.upset),
        (Reason::NoHitter, w.no_hitter * signals.no_hitter),
        (Reason::JustScored, w.just_scored * signals.just_scored),
    ];
    let base: f32 = parts.iter().map(|(_, v)| v).sum();
    let leverage = (base
        + w.ranked * signals.ranked
        + w.favorite * signals.favorite
        + w.scoring_threat * signals.scoring_threat
        + w.walk_off * signals.walk_off
        + w.pressure * signals.pressure)
        .clamp(0.0, 100.0);
    // Ties resolve in taxonomy order (array order) for determinism.
    // With no signal at all, fall back to "Close & late" (the generic watchability reason).
    let mut reason = Reason::CloseLate;
    let mut best = 0.0f32;
    for (r, v) in parts {
        if v > best + 1e-6 {
            best = v;
            reason = r;
        }
    }
    Score {
        leverage,
        reason,
        signals,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::game;
    use crate::model::{InningHalf, Play, Pregame, Sport, WinProb};

    fn red_zone_game() -> Game {
        let mut g = game("rz");
        g.period = 4;
        g.clock_secs = 131;
        g.home_score = 20;
        g.away_score = 17;
        g.win_prob = Some(WinProb::new(0.35));
        g.situation.possession = Some(Side::Away);
        g.situation.down = Some(1);
        g.situation.goal_to_go = true;
        g.situation.yards_to_goal = Some(4);
        g
    }

    #[test]
    fn red_zone_late_and_close_scores_high_with_red_zone_reason() {
        let mut slate = Slate::new();
        let g = red_zone_game();
        slate.apply_scoreboard(0, vec![g.clone()]);
        let sig = compute(&g, &slate, 0, &[]);
        assert_eq!(sig.red_zone, 1.0);
        assert!(sig.is_close_and_late);
        let sc = score(sig, &Weights::default());
        assert_eq!(sc.reason, Reason::RedZone);
        assert!(sc.leverage > 60.0, "{}", sc.leverage);
    }

    #[test]
    fn blowout_scores_low() {
        let mut g = game("bo");
        g.period = 3;
        g.home_score = 7;
        g.away_score = 38;
        g.win_prob = Some(WinProb::new(0.02));
        let slate = Slate::new();
        let sc = score(compute(&g, &slate, 0, &[]), &Weights::default());
        assert!(sc.leverage < 10.0, "{}", sc.leverage);
    }

    #[test]
    fn not_live_means_no_signal() {
        let mut g = red_zone_game();
        g.status = GameStatus::Final;
        let sc = score(compute(&g, &Slate::new(), 0, &[]), &Weights::default());
        assert_eq!(sc.leverage, 0.0);
    }

    #[test]
    fn upset_alert_for_big_underdog_leading_second_half() {
        let mut g = game("up");
        g.period = 3;
        g.clock_secs = 500;
        g.home_score = 17;
        g.away_score = 10;
        g.win_prob = Some(WinProb::new(0.59));
        g.pregame = Some(Pregame {
            game_id: "up".into(),
            home_wp: 0.09,
            spread: Some(24.0),
        });
        let sig = compute(&g, &Slate::new(), 0, &[]);
        assert!(sig.is_upset);
        let sc = score(sig, &Weights::default());
        assert_eq!(sc.reason, Reason::Upset);
        // First half: no upset yet.
        g.period = 2;
        assert!(!compute(&g, &Slate::new(), 0, &[]).is_upset);
    }

    #[test]
    fn wp_swing_and_staleness() {
        let mut slate = Slate::new();
        let mut g = game("sw");
        g.period = 3;
        slate.apply_scoreboard(0, vec![g.clone()]);
        for wp in [0.70, 0.69, 0.45] {
            slate.push_win_prob("sw", wp);
        }
        let play = Play {
            id: "p".into(),
            game_id: "sw".into(),
            seq: 1,
            period: 3,
            clock_secs: 200,
            play_type: PlayType::Turnover,
            offense: Some(Side::Home),
            down: Some(2),
            distance: Some(6),
            yards_to_goal: Some(67),
            home_score: 24,
            away_score: 17,
            text: "pick".into(),
            wallclock: Some(10_000),
            change_of_possession: true,
        };
        slate.apply_plays(
            10_000,
            "sw",
            crate::data::PlaysUpdate {
                plays: vec![play],
                ..Default::default()
            },
        );
        g.win_prob = Some(WinProb::new(0.45));
        let fresh = compute(&g, &slate, 20_000, &[]);
        assert!((fresh.swing_abs - 0.25).abs() < 1e-5);
        assert!(fresh.wp_swing > 0.8);
        let stale = compute(&g, &slate, 10_000 + SWING_STALE_MS + 1, &[]);
        assert!((stale.wp_swing - fresh.wp_swing / 2.0).abs() < 1e-5);
    }

    #[test]
    fn a_later_feed_does_not_hide_a_swing_the_stream_has_seen() {
        let mut slate = Slate::new();
        let mut g = game("sw");
        slate.apply_scoreboard(0, vec![g.clone()]);
        slate.push_win_prob_at("sw", 0.70, 0);
        slate.push_win_prob_at("sw", 0.40, 40_000);
        let play = Play {
            id: "later".into(),
            game_id: "sw".into(),
            seq: 1,
            period: 3,
            clock_secs: 100,
            play_type: PlayType::Rush,
            offense: Some(Side::Home),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(50),
            home_score: 0,
            away_score: 0,
            text: String::new(),
            wallclock: Some(80_000),
            change_of_possession: false,
        };
        slate.apply_plays(
            80_000,
            "sw",
            crate::data::PlaysUpdate {
                plays: vec![play],
                ..Default::default()
            },
        );
        g.win_prob = Some(WinProb::new(0.40));
        let sig = compute(&g, &slate, 50_000, &[]);
        assert!(sig.swing_abs > 0.2, "swing {}", sig.swing_abs);
    }

    #[test]
    fn just_scored_decays_and_expires() {
        let mut slate = Slate::new();
        let g = game("js");
        slate.apply_scoreboard(0, vec![g.clone()]);
        let mut g2 = g.clone();
        g2.away_score = 7;
        slate.apply_scoreboard(1_000, vec![g2.clone()]);
        assert_eq!(compute(&g2, &slate, 1_000, &[]).just_scored, 1.0);
        assert!(compute(&g2, &slate, 61_000, &[]).just_scored < 1.0);
        assert_eq!(
            compute(&g2, &slate, 1_000 + JUST_SCORED_WINDOW_MS + 1, &[]).just_scored,
            0.0
        );
    }

    #[test]
    fn favorites_and_rank_boost() {
        let mut g = game("fv");
        g.home.rank = Some(1);
        let sig = compute(&g, &Slate::new(), 0, &["college_football:cwt".to_string()]);
        assert_eq!(sig.favorite, 1.0);
        let bare = compute(&g, &Slate::new(), 0, &["cwt".to_string()]);
        assert_eq!(bare.favorite, 0.0, "a bare id is not a favorite");
        let mut other = g.clone();
        other.sport = crate::model::Sport::Hockey;
        let cross = compute(&other, &Slate::new(), 0, &["pro_football:cwt".to_string()]);
        assert_eq!(cross.favorite, 0.0);
        assert_eq!(sig.ranked, 1.0);
    }

    fn fg_range(down: u8, ytg: u8) -> Game {
        let mut g = game("fg");
        g.period = 2;
        g.clock_secs = 600;
        g.situation.possession = Some(Side::Home);
        g.situation.down = Some(down);
        g.situation.distance = Some(6);
        g.situation.yards_to_goal = Some(ytg);
        g
    }

    #[test]
    fn scoring_threat_anticipates_field_goals_and_two_minute_drives() {
        let slate = Slate::new();
        let t = |g: &Game| compute(g, &slate, 0, &[]).scoring_threat;
        assert_eq!(t(&fg_range(4, 30)), 1.0, "4th down in range: kick is next");
        assert_eq!(t(&fg_range(3, 30)), 0.6);
        assert!((t(&fg_range(1, 35)) - 0.35).abs() < 1e-6);
        assert!(t(&fg_range(1, 21)) > t(&fg_range(1, 34)));
        assert_eq!(t(&fg_range(4, 36)), 0.0, "out of range");
        // Inside the 20 it's the red-zone signal's job, not this one.
        assert_eq!(t(&fg_range(4, 12)), 0.0);
        let mut drill = fg_range(1, 48);
        drill.clock_secs = 100;
        assert_eq!(t(&drill), 0.6, "two-minute drive past midfield");
        drill.period = 3;
        assert_eq!(t(&drill), 0.0);
        // Imminent: 4th down in range or goal to go; not 3rd down at the 30.
        assert!(imminent(&compute(&fg_range(4, 30), &slate, 0, &[])));
        assert!(!imminent(&compute(&fg_range(3, 30), &slate, 0, &[])));
        assert!(imminent(&compute(&red_zone_game(), &slate, 0, &[])));
        // The threat adds leverage but never names the reason.
        let sc = score(
            compute(&fg_range(4, 30), &slate, 0, &[]),
            &Weights::default(),
        );
        assert_ne!(sc.reason, Reason::RedZone);
        assert!(sc.leverage >= Weights::default().scoring_threat);
    }

    fn scoring_play(id: &str, seq: u32, play_type: PlayType, at: Millis) -> Play {
        Play {
            id: format!("{id}-{seq}"),
            game_id: id.into(),
            seq,
            period: 4,
            clock_secs: 120,
            play_type,
            offense: Some(Side::Away),
            down: Some(4),
            distance: Some(4),
            yards_to_goal: Some(4),
            home_score: 20,
            away_score: 23,
            text: "play".into(),
            wallclock: Some(at),
            change_of_possession: false,
        }
    }

    #[test]
    fn dead_ball_after_a_score_drops_red_zone_and_threat() {
        // The feed can still show the scoring drive's down and distance until the try/kickoff.
        let mut slate = Slate::new();
        let g = red_zone_game();
        slate.apply_scoreboard(0, vec![g.clone()]);
        assert_eq!(compute(&g, &slate, 0, &[]).red_zone, 1.0);
        for (seq, pt) in [(1, PlayType::Touchdown), (2, PlayType::FieldGoalGood)] {
            slate.apply_plays(
                1_000,
                &g.id,
                crate::data::PlaysUpdate {
                    plays: vec![scoring_play(&g.id, seq, pt, 1_000)],
                    ..Default::default()
                },
            );
            let sig = compute(&g, &slate, 1_000, &[]);
            assert_eq!(sig.red_zone, 0.0, "{pt:?}");
            assert_eq!(sig.scoring_threat, 0.0, "{pt:?}");
        }
        let mut fg = fg_range(4, 30);
        fg.id = g.id.clone();
        assert_eq!(compute(&fg, &slate, 1_000, &[]).scoring_threat, 0.0);
        // The next scrimmage play brings the signals back.
        slate.apply_plays(
            2_000,
            &g.id,
            crate::data::PlaysUpdate {
                plays: vec![scoring_play(&g.id, 3, PlayType::Rush, 2_000)],
                ..Default::default()
            },
        );
        assert_eq!(compute(&g, &slate, 2_000, &[]).red_zone, 1.0);
    }

    #[test]
    fn wp_fallback_from_margin() {
        let mut g = game("fb");
        g.win_prob = None;
        g.period = 4;
        g.clock_secs = 60;
        g.home_score = 21;
        g.away_score = 7;
        assert!(current_home_wp(&g) > 0.9);
    }

    #[test]
    fn hockey_and_basketball_are_close_late_in_their_final_period() {
        let slate = Slate::new();
        let mut hockey = game("h");
        hockey.sport = Sport::Hockey;
        hockey.period = 3;
        hockey.clock_secs = 200;
        hockey.home_score = 2;
        hockey.away_score = 2;
        hockey.win_prob = None;
        hockey.situation.is_red_zone = true;
        hockey.situation.possession = Some(Side::Home);
        hockey.situation.yards_to_goal = Some(4);
        hockey.situation.down = Some(1);
        let sig = compute(&hockey, &slate, 0, &[]);
        assert!(sig.is_close_and_late);
        assert_eq!(sig.red_zone, 0.0);
        assert_eq!(sig.scoring_threat, 0.0);
        hockey.home_score = 5;
        assert!(!compute(&hockey, &slate, 0, &[]).is_close_and_late);

        let mut hoops = game("b");
        hoops.sport = Sport::Basketball;
        hoops.period = 4;
        hoops.clock_secs = 90;
        hoops.home_score = 88;
        hoops.away_score = 84;
        hoops.win_prob = None;
        assert!(compute(&hoops, &slate, 0, &[]).is_close_and_late);
        hoops.period = 2;
        assert!(!compute(&hoops, &slate, 0, &[]).is_close_and_late);
    }

    fn ball_at(
        inning: u8,
        half: InningHalf,
        away: u16,
        home: u16,
        f: impl FnOnce(&mut crate::model::BaseballState),
    ) -> Game {
        let mut g = crate::model::test_support::baseball_game("bb");
        g.period = inning;
        g.away_score = away;
        g.home_score = home;
        let b = g.baseball.as_mut().unwrap();
        b.half = half;
        b.away_hits = 5;
        b.home_hits = 5;
        f(b);
        g.situation.possession = half.batting();
        g
    }

    fn sig(g: &Game) -> Signals {
        let mut slate = Slate::new();
        slate.apply_scoreboard(0, vec![g.clone()]);
        compute(g, &slate, 0, &[])
    }

    #[test]
    fn runners_in_scoring_position_are_baseballs_red_zone() {
        let loaded = ball_at(9, InningHalf::Top, 3, 3, |b| {
            b.on_first = true;
            b.on_second = true;
            b.on_third = true;
        });
        let s = sig(&loaded);
        assert!(s.scoring_position > 0.95, "{}", s.scoring_position);
        assert_eq!(s.red_zone, 0.0, "no field position in baseball");
        assert!(imminent(&s));
        let sc = score(s, &Weights::default());
        assert_eq!(sc.reason, Reason::ScoringPosition);
        assert!(sc.leverage > 60.0, "{}", sc.leverage);

        let first_only = ball_at(9, InningHalf::Top, 3, 3, |b| b.on_first = true);
        assert_eq!(sig(&first_only).scoring_position, 0.0);

        // Same runner on second: two outs in a six-run 3rd barely registers.
        let lopsided = ball_at(3, InningHalf::Top, 0, 6, |b| {
            b.on_second = true;
            b.outs = 2;
        });
        let tight = ball_at(8, InningHalf::Top, 2, 2, |b| {
            b.on_second = true;
            b.outs = 0;
        });
        assert!(sig(&lopsided).scoring_position < 0.15);
        assert!(sig(&tight).scoring_position > 0.5);
        assert!(!imminent(&sig(&lopsided)));
        // Between halves nobody is in scoring position.
        let mid = ball_at(8, InningHalf::Middle, 2, 2, |b| b.on_second = true);
        assert_eq!(sig(&mid).scoring_position, 0.0);
    }

    #[test]
    fn walk_off_spots_and_close_and_late_follow_the_baseball_definitions() {
        let tied_b9 = ball_at(9, InningHalf::Bottom, 4, 4, |b| b.on_second = true);
        let s = sig(&tied_b9);
        assert!(s.walk_off > 0.6, "{}", s.walk_off);
        assert!(s.is_close_and_late);
        assert!(imminent(&s) || s.walk_off < 0.9);
        // Top of the 9th, or the home side ahead: no walk-off.
        assert_eq!(
            sig(&ball_at(9, InningHalf::Top, 4, 4, |_| {})).walk_off,
            0.0
        );
        assert_eq!(
            sig(&ball_at(9, InningHalf::Bottom, 3, 4, |_| {})).walk_off,
            0.0
        );
        // Down two with one on: the winning run is not up yet, the tying run is.
        let down2 = ball_at(10, InningHalf::Bottom, 6, 4, |b| b.on_first = true);
        let s = sig(&down2);
        assert_eq!(s.walk_off, 0.0);
        assert!(s.is_close_and_late, "tying run on deck");
        assert!(s.pressure > 0.0);
        // Down four with one on in the 7th is not close and late; nor is a tie in the 6th.
        assert!(!sig(&ball_at(7, InningHalf::Top, 1, 5, |b| b.on_first = true)).is_close_and_late);
        assert!(!sig(&ball_at(6, InningHalf::Top, 1, 1, |_| {})).is_close_and_late);
        // A full count with runners going is pressure even early.
        let full = ball_at(4, InningHalf::Top, 1, 1, |b| {
            b.on_first = true;
            b.balls = 3;
            b.strikes = 2;
            b.outs = 2;
        });
        let s = sig(&full);
        assert!(s.pressure > 0.3, "{}", s.pressure);
        // Pressure adds leverage but never names the reason.
        let sc = score(s, &Weights::default());
        assert_ne!(sc.reason, Reason::ScoringPosition);
        // Close & late grows inning by inning.
        let at = |i: u8| sig(&ball_at(i, InningHalf::Top, 2, 2, |_| {})).close_late;
        assert!(at(3) < at(7) && at(7) < at(9));
    }

    #[test]
    fn a_late_no_hit_bid_is_watched_and_can_be_turned_off() {
        let mut slate = Slate::new();
        let mut g = crate::model::test_support::baseball_game("nh");
        slate.apply_scoreboard(0, vec![g.clone()]);
        g.period = 8;
        g.home_score = 0;
        g.away_score = 2;
        let b = g.baseball.as_mut().unwrap();
        b.half = InningHalf::Bottom;
        b.away_hits = 6;
        b.home_hits = 0;
        g.situation.possession = Some(Side::Home);
        slate.apply_scoreboard(1_000, vec![g.clone()]);
        let s = compute(&g, &slate, 1_000, &[]);
        assert_eq!(s.hitless_side, Some(Side::Home));
        assert!(s.is_perfect, "watched from the first pitch, nobody reached");
        assert!(s.no_hitter >= 0.85, "{}", s.no_hitter);
        let sc = score(s.clone(), &Weights::default());
        assert_eq!(sc.reason, Reason::NoHitter);
        let off = Weights {
            no_hitter: 0.0,
            ..Weights::default()
        };
        assert_ne!(score(s, &off).reason, Reason::NoHitter);
        // A walk ends the perfect game but not the no-hitter.
        g.baseball.as_mut().unwrap().on_first = true;
        slate.apply_scoreboard(2_000, vec![g.clone()]);
        let s = compute(&g, &slate, 2_000, &[]);
        assert!(!s.is_perfect);
        assert!(s.no_hitter > 0.8);
        // Before the 6th there is no watch.
        g.period = 5;
        assert_eq!(compute(&g, &slate, 2_000, &[]).no_hitter, 0.0);
    }

    #[test]
    fn baseball_signals_stay_off_for_football() {
        let mut slate = Slate::new();
        let g = red_zone_game();
        slate.apply_scoreboard(0, vec![g.clone()]);
        let s = compute(&g, &slate, 0, &[]);
        assert_eq!(s.scoring_position, 0.0);
        assert_eq!(s.no_hitter, 0.0);
        assert_eq!(s.walk_off, 0.0);
        assert_eq!(s.pressure, 0.0);
    }

    #[test]
    fn baseball_wp_fallback_and_favorites() {
        let mut g = ball_at(9, InningHalf::Top, 1, 4, |b| b.outs = 2);
        g.win_prob = None;
        assert!(current_home_wp(&g) > 0.9, "{}", current_home_wp(&g));
        g.period = 2;
        assert!(current_home_wp(&g) < 0.9);
        let fav = compute(&g, &Slate::new(), 0, &["baseball:lks".to_string()]);
        assert_eq!(fav.favorite, 1.0);
        let other = compute(&g, &Slate::new(), 0, &["hockey:lks".to_string()]);
        assert_eq!(other.favorite, 0.0);
    }

    #[test]
    fn three_points_in_football_is_close_and_three_goals_in_hockey_is_not() {
        let slate = Slate::new();
        let mut football = game("f");
        football.period = 4;
        football.clock_secs = 4 * 60;
        football.home_score = 24;
        football.away_score = 21;
        football.win_prob = None;
        let foot = compute(&football, &slate, 0, &[]);
        assert!(foot.is_close_and_late);
        assert!(foot.close_late > 0.4, "{}", foot.close_late);

        let mut hockey = game("h");
        hockey.sport = Sport::Hockey;
        hockey.period = 3;
        hockey.clock_secs = 4 * 60;
        hockey.home_score = 4;
        hockey.away_score = 1;
        hockey.win_prob = None;
        let ice = compute(&hockey, &slate, 0, &[]);
        assert!(!ice.is_close_and_late);
        assert!(ice.close_late < foot.close_late, "{}", ice.close_late);

        // A big lead in the third quarter is not a reason to feature the game.
        let mut blowout = game("bo2");
        blowout.period = 3;
        blowout.clock_secs = 10 * 60;
        blowout.home_score = 24;
        blowout.away_score = 3;
        blowout.win_prob = Some(WinProb::new(0.99));
        let sig = compute(&blowout, &slate, 0, &[]);
        assert!(!sig.is_close_and_late);
        assert!(sig.close_late < 0.2, "{}", sig.close_late);
    }
}
