//! Input providers for the featured-game scorer (SPEC §2).
//!
//! Each provider takes what the feeds carry and says where a value came from. Where no feed
//! carries an input yet, the provider is an explicit **stub**: it is named here, documented in
//! [`super::config`], and listed in docs/OPEN_QUESTIONS.md. There is no fallback to any other
//! scorer when a signal is missing.

use super::config::DirectorConfig;
use crate::data::slate::Slate;
use crate::fight::FightCard;
use crate::model::{BaseballState, Game, InningHalf, Millis, SeasonType, Side, Sport};
use serde::{Deserialize, Serialize};

/// Where a win probability came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WpSource {
    Feed,
    /// STUB: estimated from margin and time left (`WinProbConfig::estimate_when_missing`).
    Estimated,
}

/// Home win probability for `g`: the feed's value, else (stub) an estimate from margin and time
/// left when `estimate_when_missing` is on, else unknown. A fight card has none: it has no score,
/// and an estimate would call every bout dead even.
pub fn home_wp(g: &Game, cfg: &DirectorConfig) -> Option<(f32, WpSource)> {
    if g.sport == Sport::Mma {
        return None;
    }
    if let Some(wp) = g.win_prob {
        return Some((wp.home, WpSource::Feed));
    }
    cfg.win_prob.estimate_when_missing.then(|| {
        (
            estimate_home_wp(g, g.margin(Side::Home) as f32, cfg),
            WpSource::Estimated,
        )
    })
}

fn logistic(z: f32) -> f32 {
    1.0 / (1.0 + (-1.7 * z).exp())
}

/// Share of regulation left (a small floor in overtime and at 0:00 so the estimate stays finite).
fn share_left(g: &Game) -> f32 {
    let total = (u32::from(g.sport.periods()) * g.sport.period_secs()).max(1) as f32;
    (g.regulation_secs_left() as f32 / total).max(0.02)
}

/// Innings of batting left for both sides, in innings (baseball only).
fn innings_left(g: &Game, b: &BaseballState) -> f32 {
    let half_left: f32 = match b.half {
        InningHalf::Top | InningHalf::Middle => 1.0,
        InningHalf::Bottom | InningHalf::End => 0.5,
    };
    (f32::from(g.sport.periods().saturating_sub(g.period)) + half_left).max(0.3)
}

/// STUB win-probability model: the home side's chance with home margin `margin`, treating the
/// final margin as normal around the current one with a spread that shrinks with time left.
/// Used for tension when the feed has none, and for the leverage approximation below.
pub fn estimate_home_wp(g: &Game, margin: f32, cfg: &DirectorConfig) -> f32 {
    let w = &cfg.win_prob;
    let sd = match g.sport {
        Sport::Baseball => match g.diamond() {
            Some(b) => w.baseball_sd_per_inning * innings_left(g, b).sqrt(),
            None => w.baseball_sd_per_inning * 3.0,
        },
        Sport::CollegeFootball | Sport::ProFootball => w.football_sd * share_left(g).sqrt(),
        Sport::Basketball => w.basketball_sd * share_left(g).sqrt(),
        Sport::CollegeBasketball => w.college_basketball_sd * share_left(g).sqrt(),
        Sport::Hockey => w.hockey_sd * share_left(g).sqrt(),
        Sport::Soccer => w.soccer_sd * share_left(g).sqrt(),
        Sport::Mma => return 0.5,
    };
    logistic(margin / sd.max(0.05)).clamp(0.0, 1.0)
}

/// Leverage index for `g` (SPEC §2.1 `leverageIndex`).
///
/// STUB: no adapter in the repo ingests a leverage index, so there is no feed value. With
/// `LeverageConfig::approximate_when_missing` on (default), it is approximated as the expected
/// win-probability swing of the next score (SPEC §7), relative to an average situation:
/// - clocked sports: half the WP gap between "the home side scores next" and "the away side scores
///   next", over the same gap at a tied kickoff;
/// - baseball: the WP value of one run for the batting side times the chance a run scores from
///   this base/out state, over a calibrated reference swing;
/// - a fight card: none, because nothing in it scores.
pub fn leverage_index(g: &Game, cfg: &DirectorConfig) -> Option<f32> {
    if !cfg.leverage.approximate_when_missing || g.sport == Sport::Mma {
        return None;
    }
    let m = g.margin(Side::Home) as f32;
    if let Some(b) = g.diamond() {
        let bat = b.half.batting()?;
        if b.outs >= 3 {
            return None;
        }
        let sign = if bat == Side::Home { 1.0 } else { -1.0 };
        let wp_bat = |delta: f32| {
            let home = estimate_home_wp(g, m + sign * delta, cfg);
            if bat == Side::Home {
                home
            } else {
                1.0 - home
            }
        };
        let run_value = (wp_bat(1.0) - wp_bat(0.0)).abs();
        let swing = run_value * run_chance(b);
        return Some(swing / cfg.leverage.baseball_reference_swing.max(1e-4));
    }
    let unit = match g.sport {
        Sport::CollegeFootball | Sport::ProFootball => 7.0,
        Sport::Basketball | Sport::CollegeBasketball => 3.0,
        Sport::Hockey | Sport::Soccer => 1.0,
        Sport::Baseball | Sport::Mma => 1.0,
    };
    let swing = (estimate_home_wp(g, m + unit, cfg) - estimate_home_wp(g, m - unit, cfg)) / 2.0;
    let sd_full = match g.sport {
        Sport::CollegeFootball | Sport::ProFootball => cfg.win_prob.football_sd,
        Sport::Basketball => cfg.win_prob.basketball_sd,
        Sport::CollegeBasketball => cfg.win_prob.college_basketball_sd,
        Sport::Soccer => cfg.win_prob.soccer_sd,
        Sport::Hockey | Sport::Baseball | Sport::Mma => cfg.win_prob.hockey_sd,
    };
    let reference = (logistic(unit / sd_full) - logistic(-unit / sd_full)) / 2.0;
    Some(swing.abs() / reference.max(1e-4))
}

/// Chance at least one more run scores this half from the base/out state (league-neutral
/// run-environment table, rounded). Index: bit 0 = 1st, bit 1 = 2nd, bit 2 = 3rd; column = outs.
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

/// How much is riding on a game beyond its own state (SPEC §2.4, §3.4).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    #[default]
    Regular,
    Playoff,
    /// Loser is out.
    Elimination,
    /// Series clinch opportunity or a deciding game.
    ClinchOrDecider,
}

impl Stage {
    pub fn is_postseason(self) -> bool {
        self != Stage::Regular
    }

    pub fn multiplier(self, cfg: &DirectorConfig) -> f32 {
        match self {
            Stage::Regular => cfg.playoff.regular,
            Stage::Playoff => cfg.playoff.playoff,
            Stage::Elimination => cfg.playoff.elimination,
            Stage::ClinchOrDecider => cfg.playoff.clinch_or_decider,
        }
    }
}

/// Stakes of a game.
///
/// From the feed: the season type (a scoreboard's season type, or the pregame row's). Pro
/// football's postseason is single elimination by rule, so a postseason pro-football game is an
/// elimination game. STUB: series state (elimination / clinch / deciding game in a series) and
/// "high implication" (seeding, rivalry) are in no feed, so other sports' postseason games are
/// plain playoff games and `high_implication` is always false.
pub fn stakes(g: &Game) -> (Stage, bool) {
    let stage = match g.season() {
        Some(SeasonType::Postseason) if g.sport == Sport::ProFootball => Stage::Elimination,
        Some(SeasonType::Postseason) => Stage::Playoff,
        _ => Stage::Regular,
    };
    (stage, false)
}

/// Hockey on-ice strength (SPEC §2.1 `strength`, `emptyNet`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HockeyStrength {
    pub power_play: bool,
    pub five_on_three: bool,
    /// The side that pulled its goalie.
    pub empty_net_side: Option<Side>,
}

/// How a last-play text would say that a goalie is off for an extra skater. "Goalie Stopped" and
/// "Puck Frozen - Goalie" are ordinary whistles, so "goalie" alone says nothing.
const PULLED_GOALIE: [&str; 8] = [
    "pulled goalie",
    "goalie pulled",
    "pulled the goalie",
    "goaltender pulled",
    "extra attacker",
    "empty net",
    "6-on-5",
    "6 on 5",
];

/// Hockey strength from the feed (ez-059). `None` when nothing says who is on the ice.
///
/// - **Power play:** the flag of the game's situation resource, else the players on the ice, from
///   the game's summary ([`crate::model::Skaters`]). The flag is first because the players can be
///   a minute late when a penalty ends.
/// - **5-on-3 and empty net:** the players on the ice. A 5-on-3 ends with the power play.
/// - An empty net only counts late in the 3rd and for the side that trails. Earlier, and in a tied
///   game, a goalie leaves for a few seconds on a delayed penalty. In 41 games of December 2026 the
///   trailing side was the one without a goalie on all 112 late one-goal events.
/// - Without a summary, a last play that says the goalie is off counts in a late one-goal game. The
///   wording is not believed in any other: a goal into the empty net has it too.
pub fn hockey_strength(g: &Game, cfg: &DirectorConfig) -> Option<HockeyStrength> {
    if g.sport != Sport::Hockey {
        return None;
    }
    let ice = g.situation.skaters;
    let ahead = ice.map(|i| i.advantage().map_or(0, |(_, by)| by));
    let power_play = g.situation.power_play.or(ahead.map(|by| by > 0));
    let late = g.period == g.sport.periods() && g.clock_secs <= cfg.rules.hockey.late_secs;
    let trailing = match g.margin(Side::Home) {
        0 => None,
        m if m < 0 => Some(Side::Home),
        _ => Some(Side::Away),
    };
    let note = || {
        let text = g.last_play_text.as_deref().unwrap_or("");
        let text = text.to_ascii_lowercase();
        g.margin(Side::Home).abs() == 1 && PULLED_GOALIE.iter().any(|w| text.contains(w))
    };
    let empty_net_side = trailing.filter(|side| {
        late && match ice {
            Some(i) => !i.on(*side).goalie,
            None => note(),
        }
    });
    if power_play.is_none() && empty_net_side.is_none() {
        return None;
    }
    let power_play = power_play.unwrap_or(false);
    Some(HockeyStrength {
        power_play,
        five_on_three: power_play && ahead.is_some_and(|by| by >= 2),
        empty_net_side,
    })
}

/// STUB: no football feed marks a kickoff as onside, so the onside-kick trigger never fires.
pub fn onside_kick(_g: &Game) -> Option<bool> {
    None
}

/// The pregame underdog and its pregame win probability.
pub fn underdog(g: &Game) -> Option<(Side, f32)> {
    let pg = g.pregame.as_ref()?;
    if pg.home_wp < 0.5 {
        Some((Side::Home, pg.home_wp))
    } else if pg.home_wp > 0.5 {
        Some((Side::Away, 1.0 - pg.home_wp))
    } else {
        None
    }
}

/// A win-probability swing over the last few WP points the view has reached.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Swing {
    /// Largest |ΔWP| (0..1) in the window.
    pub abs: f32,
    /// Signed home-WP change behind it (positive = home rose).
    pub home_delta: f32,
}

/// Largest WP swing within the last `window_plays` points as of `at`, if the last point is fresh.
/// Only feed WP points count; an estimate never makes a swing.
pub fn recent_swing(slate: &Slate, id: &str, at: Millis, cfg: &DirectorConfig) -> Option<Swing> {
    let h = slate.wp_as_of(id, at);
    if h.len() < 2 {
        return None;
    }
    let (last_at, last) = h[h.len() - 1];
    if at.saturating_sub(last_at) > cfg.swing.fresh_ms {
        return None;
    }
    let delta = h
        .iter()
        .rev()
        .skip(1)
        .take(cfg.swing.window_plays.max(1))
        .map(|(_, p)| last - p)
        .fold(0.0f32, |acc, d| if d.abs() > acc.abs() { d } else { acc });
    Some(Swing {
        abs: delta.abs(),
        home_delta: delta,
    })
}

/// Excitement index: the running sum of |ΔWP| over the feed WP points as of `at` (SPEC §3.7).
pub fn excitement(slate: &Slate, id: &str, at: Millis) -> f32 {
    slate
        .wp_as_of(id, at)
        .windows(2)
        .map(|w| (w[1].1 - w[0].1).abs())
        .sum()
}

/// The team ids playing in `g`, home first. On a fight card they are the two fighters of the bout
/// that is on, or of the next one, not the main event's all night: a starred fighter's card is
/// worth more while that fighter is in the cage.
fn side_ids(g: &Game) -> [&str; 2] {
    match g.card().and_then(FightCard::current) {
        Some(b) => [&b.fighters[1].id, &b.fighters[0].id],
        None => [&g.home.id, &g.away.id],
    }
}

/// Favorite sides in `g` with their weights (SPEC §2.2).
pub fn favorite_sides(g: &Game, cfg: &DirectorConfig) -> Vec<(Side, f32)> {
    [Side::Home, Side::Away]
        .into_iter()
        .zip(side_ids(g))
        .filter_map(|(s, id)| cfg.favorite_weight(g.sport, id).map(|w| (s, w)))
        .collect()
}

/// The user's multiplier on this game's FeatureScore (ez-085).
pub fn user_multiplier(g: &Game, cfg: &DirectorConfig) -> f32 {
    cfg.multipliers.for_game(g.sport, side_ids(g))
}

/// Baseball: the side being held hitless from the watch inning on, and whether it is perfect
/// (nobody has reached and the fielding side has no errors).
pub fn hitless_side(g: &Game, slate: &Slate, cfg: &DirectorConfig) -> Option<(Side, bool)> {
    let b = g.diamond()?;
    if g.period < cfg.rules.baseball.no_hit_from_inning {
        return None;
    }
    let mut best: Option<(Side, bool)> = None;
    for side in [Side::Away, Side::Home] {
        if b.hits(side) > 0 {
            continue;
        }
        let perfect = slate.reached_base(&g.id, side) == Some(false) && b.errors(side.other()) == 0;
        // Prefer the side batting now (its bid is on screen), then a perfect bid.
        let batting = b.half.batting() == Some(side);
        match best {
            None => best = Some((side, perfect)),
            Some(_) if batting || perfect => best = Some((side, perfect)),
            _ => {}
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{baseball_game, game};
    use crate::model::{OnIce, Pregame, Skaters, WinProb};

    #[test]
    fn feed_win_probability_wins_and_the_estimate_is_a_flagged_stub() {
        let cfg = DirectorConfig::default();
        let mut g = game("w");
        g.win_prob = Some(WinProb::new(0.3));
        assert_eq!(home_wp(&g, &cfg), Some((0.3, WpSource::Feed)));
        g.win_prob = None;
        g.period = 4;
        g.clock_secs = 60;
        g.home_score = 21;
        g.away_score = 7;
        let (wp, src) = home_wp(&g, &cfg).unwrap();
        assert_eq!(src, WpSource::Estimated);
        assert!(wp > 0.95, "{wp}");
        let off = DirectorConfig {
            win_prob: crate::director::config::WinProbConfig {
                estimate_when_missing: false,
                ..Default::default()
            },
            ..Default::default()
        };
        assert_eq!(home_wp(&g, &off), None);
    }

    #[test]
    fn leverage_approximation_is_one_at_kickoff_and_high_late_and_close() {
        let cfg = DirectorConfig::default();
        let mut g = game("l");
        g.win_prob = None;
        let kickoff = leverage_index(&g, &cfg).unwrap();
        assert!((kickoff - 1.0).abs() < 0.02, "{kickoff}");
        g.period = 4;
        g.clock_secs = 100;
        g.home_score = 20;
        g.away_score = 17;
        assert!(leverage_index(&g, &cfg).unwrap() > 1.8);
        g.home_score = 45;
        assert!(leverage_index(&g, &cfg).unwrap() < 0.1);
    }

    #[test]
    fn baseball_leverage_tracks_the_base_out_state() {
        let cfg = DirectorConfig::default();
        let mut g = baseball_game("b");
        g.period = 9;
        g.home_score = 2;
        g.away_score = 2;
        {
            let b = g.baseball.as_mut().unwrap();
            b.half = InningHalf::Bottom;
            b.on_third = true;
            b.outs = 1;
        }
        let big = leverage_index(&g, &cfg).unwrap();
        assert!(big > 4.0, "{big}");
        let mut mid = baseball_game("m");
        mid.period = 3;
        mid.home_score = 2;
        mid.away_score = 2;
        mid.baseball.as_mut().unwrap().on_second = true;
        let li = leverage_index(&mid, &cfg).unwrap();
        assert!((1.0..2.0).contains(&li), "{li}");
        // Between halves there is no batter.
        mid.baseball.as_mut().unwrap().half = InningHalf::Middle;
        assert_eq!(leverage_index(&mid, &cfg), None);
    }

    fn ice(period: u8, clock_secs: u32, home: u16, away: u16) -> Game {
        let mut g = game("h");
        g.sport = Sport::Hockey;
        (g.period, g.clock_secs) = (period, clock_secs);
        (g.home_score, g.away_score) = (home, away);
        g
    }

    /// `(skaters, goalie on the ice)` for each side.
    fn on_ice(away: (u8, bool), home: (u8, bool)) -> Option<Skaters> {
        let side = |(skaters, goalie)| OnIce { skaters, goalie };
        Some(Skaters {
            away: side(away),
            home: side(home),
        })
    }

    #[test]
    fn the_flag_tells_a_power_play_and_the_players_on_the_ice_a_five_on_three() {
        let cfg = DirectorConfig::default();
        let mut g = ice(2, 600, 1, 1);
        assert_eq!(hockey_strength(&g, &cfg), None, "nothing says who is on");
        let read = |g: &Game| {
            let s = hockey_strength(g, &cfg).unwrap();
            assert_eq!(s.empty_net_side, None);
            (s.power_play, s.five_on_three)
        };
        g.situation.power_play = Some(true);
        assert_eq!(read(&g), (true, false));
        g.situation.skaters = on_ice((5, true), (3, true));
        assert_eq!(read(&g), (true, true));
        // The penalties are over, and the players on the ice have not caught up.
        g.situation.power_play = Some(false);
        assert_eq!(read(&g), (false, false));
        // Without a flag the players tell both.
        g.situation.power_play = None;
        assert_eq!(read(&g), (true, true));
        g.situation.skaters = on_ice((4, true), (5, true));
        assert_eq!(read(&g), (true, false));
        g.situation.skaters = on_ice((5, true), (5, true));
        assert_eq!(read(&g), (false, false));
        g.sport = Sport::ProFootball;
        assert_eq!(hockey_strength(&g, &cfg), None);
    }

    #[test]
    fn an_empty_net_is_the_trailing_sides_and_only_late() {
        let cfg = DirectorConfig::default();
        let side = |mut g: Game, away, home| {
            g.situation.skaters = on_ice(away, home);
            hockey_strength(&g, &cfg).unwrap().empty_net_side
        };
        const FULL: (u8, bool) = (5, true);
        const PULLED: (u8, bool) = (6, false);
        assert_eq!(side(ice(3, 120, 2, 3), FULL, PULLED), Some(Side::Home));
        assert_eq!(side(ice(3, 360, 3, 1), PULLED, FULL), Some(Side::Away));
        // The side that is ahead, on a delayed penalty.
        assert_eq!(side(ice(3, 120, 2, 3), PULLED, FULL), None);
        // Too early, tied, and overtime.
        assert_eq!(side(ice(3, 361, 2, 3), FULL, PULLED), None);
        assert_eq!(side(ice(2, 120, 2, 3), FULL, PULLED), None);
        assert_eq!(side(ice(3, 120, 2, 2), FULL, PULLED), None);
        assert_eq!(side(ice(4, 120, 2, 2), FULL, PULLED), None);
    }

    #[test]
    fn a_pulled_goalie_in_the_last_play_counts_in_a_late_one_goal_game() {
        let cfg = DirectorConfig::default();
        let side = |mut g: Game, text: &str| {
            g.last_play_text = Some(text.into());
            hockey_strength(&g, &cfg).and_then(|s| s.empty_net_side)
        };
        for text in [
            "Coldwater goalie pulled for an extra skater",
            "Extra Attacker on for Coldwater",
            "Empty net: Coldwater",
        ] {
            assert_eq!(side(ice(3, 90, 3, 2), text), Some(Side::Away), "{text}");
        }
        for text in [
            "Goalie Stopped",
            "Puck Frozen - Goalie",
            "Net Dislodged by Goaltender",
            "",
        ] {
            assert_eq!(side(ice(3, 90, 3, 2), text), None, "{text}");
        }
        // Two up after a goal into the empty net, too early, or level.
        let goal = "R. Vale Empty Net Goal";
        assert_eq!(side(ice(3, 60, 4, 2), goal), None);
        assert_eq!(side(ice(3, 400, 3, 2), "Goalie pulled"), None);
        assert_eq!(side(ice(3, 60, 2, 2), "Goalie pulled"), None);
    }

    #[test]
    fn stakes_from_the_season_type() {
        let mut g = game("s");
        assert_eq!(stakes(&g), (Stage::Regular, false));
        g.season_type = Some(SeasonType::Postseason);
        assert_eq!(stakes(&g).0, Stage::Playoff);
        g.sport = Sport::ProFootball;
        assert_eq!(stakes(&g).0, Stage::Elimination);
        g.season_type = None;
        g.pregame = Some(Pregame {
            game_id: "s".into(),
            home_wp: 0.5,
            spread: None,
            season_type: Some(SeasonType::Postseason),
        });
        assert_eq!(stakes(&g).0, Stage::Elimination);
        let cfg = DirectorConfig::default();
        assert_eq!(Stage::Elimination.multiplier(&cfg), 2.2);
    }

    #[test]
    fn swing_needs_fresh_feed_points() {
        let cfg = DirectorConfig::default();
        let mut slate = Slate::new();
        slate.apply_scoreboard(0, vec![game("sw")]);
        slate.push_win_prob_at("sw", 0.70, 0);
        slate.push_win_prob_at("sw", 0.45, 10_000);
        let s = recent_swing(&slate, "sw", 20_000, &cfg).unwrap();
        assert!((s.abs - 0.25).abs() < 1e-5 && s.home_delta < 0.0);
        assert!(recent_swing(&slate, "sw", 10_000 + cfg.swing.fresh_ms + 1, &cfg).is_none());
        assert!((excitement(&slate, "sw", 20_000) - 0.25).abs() < 1e-5);
    }
}
