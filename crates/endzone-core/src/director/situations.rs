//! Situation rules: the director-table triggers for each sport the app tags, and the
//! close / late / garbage definitions (SPEC §3.1, §3.2, §5).
//!
//! Curated from the 2026-11-18 situation research. Every threshold lives in
//! [`super::config::SituationRules`] with its basis (official / convention / heuristic /
//! suggested default); this module only evaluates them against a game state. Soccer and college
//! basketball are scored from the scoreboard (clock, halves, stoppage, margin); the other sports
//! the favorites list names need boards the app does not read yet (see docs/OPEN_QUESTIONS.md).
//!
//! A trigger whose input no feed carries (hockey strength and empty net, onside kicks) is
//! evaluated through a stub provider in [`super::inputs`] that returns `None`, so it never fires.

use super::config::DirectorConfig;
use super::inputs::{self, Stage};
use crate::fight::{Billing, BoutPhase, FightCard, Segment, CHAMPIONSHIP_ROUND};
use crate::model::{BaseballState, Game, GameStatus, InningHalf, Side, Sport};
use serde::{Deserialize, Serialize};

/// Why a game is (or would be) featured: the situation trigger behind its score, or one of the
/// non-situation reasons. Each has a label and an icon in the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    // P1 sudden-death deciders.
    OtTwoPointRound,
    Shootout,
    PlayoffOvertime,
    WalkOff,
    // P2.
    TwoMinuteDrill,
    OnePossessionLate,
    LastShot,
    // P3.
    EmptyNet,
    LateHighLeverage,
    // P4.
    Overtime,
    ExtraInnings,
    // P5.
    TwoPointTry,
    OnsideKick,
    FiveOnThree,
    // P6 and the sport-tuned scoring-chance triggers.
    PowerPlay,
    GoalToGo,
    RedZone,
    FourthDown,
    HighLeverage,
    TyingRunUp,
    // P7.
    NoHitter,
    // P8.
    CloseLate,
    // A bout is on, by the strongest thing about it (ez-038).
    Knockdown,
    ChampionshipRounds,
    TitleFight,
    MainEvent,
    FightOn,
    // P9.
    Upset,
    Ranked,
    // Not a situation trigger.
    /// The next bout of a card has not started its first round.
    Walkouts,
    /// A scoring play, lead change or other exciting play the feed reported (the big-moment path, `moments.rs`).
    BigMoment,
    /// A win-probability swing just happened (RecentSwingBonus) with no trigger active.
    WpSwing,
    /// A favorite team is playing (UserTeamBonus) with no trigger active.
    FavoriteTeam,
    /// Nothing specific is happening; the best game available.
    BestAvailable,
    Pinned,
}

impl Reason {
    pub const ALL: [Reason; 35] = [
        Reason::OtTwoPointRound,
        Reason::Shootout,
        Reason::PlayoffOvertime,
        Reason::WalkOff,
        Reason::TwoMinuteDrill,
        Reason::OnePossessionLate,
        Reason::LastShot,
        Reason::EmptyNet,
        Reason::LateHighLeverage,
        Reason::Overtime,
        Reason::ExtraInnings,
        Reason::TwoPointTry,
        Reason::OnsideKick,
        Reason::FiveOnThree,
        Reason::PowerPlay,
        Reason::GoalToGo,
        Reason::RedZone,
        Reason::FourthDown,
        Reason::HighLeverage,
        Reason::TyingRunUp,
        Reason::NoHitter,
        Reason::CloseLate,
        Reason::Knockdown,
        Reason::ChampionshipRounds,
        Reason::TitleFight,
        Reason::MainEvent,
        Reason::FightOn,
        Reason::Upset,
        Reason::Ranked,
        Reason::Walkouts,
        Reason::BigMoment,
        Reason::WpSwing,
        Reason::FavoriteTeam,
        Reason::BestAvailable,
        Reason::Pinned,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Reason::OtTwoPointRound => "OT two-point round",
            Reason::Shootout => "Shootout",
            Reason::PlayoffOvertime => "Playoff overtime",
            Reason::WalkOff => "Walk-off chance",
            Reason::TwoMinuteDrill => "Two-minute drill",
            Reason::OnePossessionLate => "One possession, final 2:00",
            Reason::LastShot => "Last shot",
            Reason::EmptyNet => "Empty net",
            Reason::LateHighLeverage => "High leverage, late",
            Reason::Overtime => "Overtime",
            Reason::ExtraInnings => "Extra innings",
            Reason::TwoPointTry => "Two-point try",
            Reason::OnsideKick => "Onside kick",
            Reason::FiveOnThree => "5-on-3",
            Reason::PowerPlay => "Power play",
            Reason::GoalToGo => "Goal to go",
            Reason::RedZone => "Red zone",
            Reason::FourthDown => "4th down",
            Reason::HighLeverage => "High leverage",
            Reason::TyingRunUp => "Tying run up",
            Reason::NoHitter => "No-hit watch",
            Reason::CloseLate => "Close & late",
            Reason::Knockdown => "Knockdown",
            Reason::ChampionshipRounds => "Championship rounds",
            Reason::TitleFight => "Title fight",
            Reason::MainEvent => "Main event",
            Reason::FightOn => "Fight on",
            Reason::Upset => "Upset alert",
            Reason::Ranked => "Ranked matchup",
            Reason::Walkouts => "Walkouts",
            Reason::BigMoment => "Big moment",
            Reason::WpSwing => "Win-prob swing",
            Reason::FavoriteTeam => "Your team",
            Reason::BestAvailable => "Best available",
            Reason::Pinned => "Pinned by you",
        }
    }

    /// Priority tier from the SPEC's cross-sport list (1 = sudden death … 9 = static). Sport-tuned
    /// scoring-chance triggers sit in tier 6. Non-situation reasons have no tier.
    ///
    /// The fight reasons share one, whatever they score: a bout is one situation from its first
    /// round to its last. A knockdown that is a minute old is not "the situation ended", which would
    /// let any stronger game cut in without the switch barrier.
    pub fn tier(self) -> Option<u8> {
        Some(match self {
            Reason::OtTwoPointRound
            | Reason::Shootout
            | Reason::PlayoffOvertime
            | Reason::WalkOff => 1,
            Reason::TwoMinuteDrill | Reason::OnePossessionLate | Reason::LastShot => 2,
            Reason::EmptyNet | Reason::LateHighLeverage => 3,
            Reason::Overtime | Reason::ExtraInnings => 4,
            Reason::TwoPointTry | Reason::OnsideKick | Reason::FiveOnThree => 5,
            Reason::PowerPlay
            | Reason::GoalToGo
            | Reason::RedZone
            | Reason::FourthDown
            | Reason::HighLeverage
            | Reason::TyingRunUp => 6,
            Reason::NoHitter => 7,
            Reason::CloseLate
            | Reason::Knockdown
            | Reason::ChampionshipRounds
            | Reason::TitleFight
            | Reason::MainEvent
            | Reason::FightOn => 8,
            Reason::Upset | Reason::Ranked => 9,
            Reason::Walkouts
            | Reason::BigMoment
            | Reason::WpSwing
            | Reason::FavoriteTeam
            | Reason::BestAvailable
            | Reason::Pinned => return None,
        })
    }

    /// One play can score here: football close to the goal line or on a deciding down, or a hockey
    /// man advantage. Baseball's tying run at the plate is not one, because in a one-run game that
    /// is most of the last three innings.
    fn scoring_chance(self) -> bool {
        matches!(
            self,
            Reason::RedZone
                | Reason::GoalToGo
                | Reason::FourthDown
                | Reason::TwoPointTry
                | Reason::OnsideKick
                | Reason::PowerPlay
                | Reason::FiveOnThree
        )
    }

    /// Triggers that are part of this one's own definition, so they do not add a secondary
    /// contribution on top of it (a two-minute drill in the red zone is already a red-zone trip).
    pub fn subsumes(self, other: Reason) -> bool {
        use Reason::*;
        match self {
            OtTwoPointRound => matches!(
                other,
                Overtime | CloseLate | TwoPointTry | RedZone | GoalToGo
            ),
            Shootout | PlayoffOvertime => matches!(other, Overtime | CloseLate),
            WalkOff => matches!(
                other,
                CloseLate | LateHighLeverage | HighLeverage | TyingRunUp
            ),
            TwoMinuteDrill => matches!(other, RedZone | GoalToGo | FourthDown | CloseLate),
            OnePossessionLate => other == CloseLate,
            LastShot => matches!(other, OnePossessionLate | CloseLate),
            EmptyNet => other == CloseLate,
            LateHighLeverage => matches!(other, HighLeverage | TyingRunUp | CloseLate),
            Overtime | ExtraInnings => other == CloseLate,
            GoalToGo => other == RedZone,
            FiveOnThree => other == PowerPlay,
            _ => false,
        }
    }
}

/// One active trigger and the points it contributes.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTrigger {
    pub reason: Reason,
    pub score: f32,
}

/// Everything the scorer needs from one game state.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SituationEval {
    /// Active triggers, strongest first (ties in taxonomy order).
    pub triggers: Vec<ActiveTrigger>,
    /// One score in that sport's terms.
    pub close: bool,
    /// The sport's late window.
    pub late: bool,
    /// Close and late (the sport's own definition).
    pub close_late: bool,
    /// The sport's garbage / blowout entry condition holds now: the margin line that made it.
    pub garbage_line: Option<i32>,
    /// The leader's margin (absolute).
    pub margin: i32,
}

impl SituationEval {
    pub fn primary(&self) -> Option<&ActiveTrigger> {
        self.triggers.first()
    }

    pub fn has(&self, r: Reason) -> bool {
        self.triggers.iter().any(|t| t.reason == r)
    }

    /// Strongest tier active (1 is strongest).
    pub fn top_tier(&self) -> Option<u8> {
        self.triggers.iter().filter_map(|t| t.reason.tier()).min()
    }

    /// The next play can decide the game, so a big moment is coming up (ez-080): a situation of
    /// `tier` or stronger, or a scoring chance in a close game late. A scoring chance earlier in the
    /// game is not one, since on a full slate some game nearly always has one.
    pub fn decides_next(&self, tier: u8) -> bool {
        self.top_tier().is_some_and(|t| t <= tier)
            || (self.close_late && self.triggers.iter().any(|t| t.reason.scoring_chance()))
    }
}

/// Inputs from outside the game state.
#[derive(Debug, Clone, Copy, Default)]
pub struct EvalCtx {
    /// The last play was a score or a try: the ball is dead until the next snap even if the feed
    /// still shows the scoring drive's down and distance.
    pub dead_ball_after_score: bool,
    /// Home win probability (feed, or the documented estimate). Drives tension and the upset test.
    pub home_wp: Option<f32>,
    /// Home win probability from the feed only. The garbage rules that use a win probability
    /// (pro football 95%, baseball low leverage + 95%) read only this: an estimate from margin and time
    /// can't see possession or field position, so it never declares garbage time.
    pub feed_wp: Option<f32>,
    /// Leverage index (no feed has one; the documented approximation).
    pub leverage_index: Option<f32>,
    pub stage: Stage,
    /// Baseball: the side being held hitless and whether nobody has reached at all.
    pub hitless: Option<(Side, bool)>,
    /// MMA: somebody was knocked down in the last [`super::config::FightRules::knockdown_ms`].
    pub knockdown: bool,
}

/// Evaluate every director-table trigger for `g`.
pub fn evaluate(g: &Game, ctx: &EvalCtx, cfg: &DirectorConfig) -> SituationEval {
    let margin = g.margin(Side::Home).abs();
    let mut out = SituationEval {
        margin,
        ..Default::default()
    };
    if g.status != GameStatus::InProgress {
        return out;
    }
    let mut t: Vec<ActiveTrigger> = Vec::new();
    match g.sport {
        Sport::CollegeFootball | Sport::ProFootball => football(g, ctx, cfg, &mut out, &mut t),
        Sport::Basketball => basketball(g, cfg, &mut out, &mut t),
        Sport::CollegeBasketball => college_basketball(g, cfg, &mut out, &mut t),
        Sport::Hockey => hockey(g, ctx, cfg, &mut out, &mut t),
        Sport::Soccer => soccer(g, cfg, &mut out, &mut t),
        Sport::Baseball => {
            if let Some(b) = g.diamond() {
                baseball(g, b, ctx, cfg, &mut out, &mut t);
            }
        }
        Sport::Mma => t.extend(fight(g, ctx, cfg)),
    }
    // P9 static situations (every sport).
    let p = &cfg.priorities;
    if upset_in_progress(g, ctx.home_wp, cfg) {
        t.push(ActiveTrigger {
            reason: Reason::Upset,
            score: p.p9_upset,
        });
    }
    if g.home.rank.is_some() || g.away.rank.is_some() {
        t.push(ActiveTrigger {
            reason: Reason::Ranked,
            score: p.p9_ranked,
        });
    }
    t.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.reason.cmp(&b.reason))
    });
    out.triggers = t;
    out
}

/// P8 score for a close-and-late game: the minimum at the start of the late window, the maximum
/// as it runs out (`progress` 0..1).
fn close_late_score(cfg: &DirectorConfig, progress: f32) -> f32 {
    let p = &cfg.priorities;
    p.p8_close_late_min + (p.p8_close_late_max - p.p8_close_late_min) * progress.clamp(0.0, 1.0)
}

fn clock_progress(clock_secs: u32, window: u32) -> f32 {
    1.0 - clock_secs.min(window) as f32 / window.max(1) as f32
}

fn push(t: &mut Vec<ActiveTrigger>, reason: Reason, score: f32) {
    t.push(ActiveTrigger { reason, score });
}

fn football(
    g: &Game,
    ctx: &EvalCtx,
    cfg: &DirectorConfig,
    out: &mut SituationEval,
    t: &mut Vec<ActiveTrigger>,
) {
    let r = &cfg.rules.football;
    let p = &cfg.priorities;
    let s = &g.situation;
    let margin = out.margin;
    let final_period = g.sport.periods();
    let ot = g.period > final_period;
    let in_final = g.period == final_period;
    out.close = margin <= r.close_margin;
    out.late = ot || (in_final && g.clock_secs <= r.late_secs);
    out.close_late = ot || (out.late && out.close);
    // A live snap is coming: someone has the ball and it is not a try or the dead ball after a
    // score.
    let live_ball = s.possession.is_some() && !s.is_try && !ctx.dead_ball_after_score;
    let offense_margin = s.possession.map(|o| g.margin(o));
    let red_zone =
        live_ball && (s.is_red_zone || s.yards_to_goal.is_some_and(|y| y <= r.red_zone_yards));
    let goal_to_go = live_ball && s.goal_to_go;
    let fourth_down = live_ball
        && s.down == Some(4)
        && out.close
        && s.yards_to_goal
            .is_some_and(|y| y <= r.fourth_down_max_yards_to_goal);
    if g.sport == Sport::CollegeFootball
        && ot
        && g.period - final_period >= r.cfb_two_point_round_from_ot
    {
        push(t, Reason::OtTwoPointRound, p.p1_sudden_death);
    } else if ot {
        push(t, Reason::Overtime, p.p4_overtime);
    }
    // Two-minute drill (Q4): trailing or tied offense in a one-score game, in the red zone or on
    // 4th down. The two-minute window itself is the official 2:00 mark.
    let drill = live_ball
        && in_final
        && g.clock_secs <= r.two_minute_secs
        && out.close
        && offense_margin.is_some_and(|m| m <= 0);
    if drill && (red_zone || fourth_down) {
        push(t, Reason::TwoMinuteDrill, p.p2_final_two_minutes);
    }
    // A try where two points would tie or take the lead. The feed has no try type, so any try
    // in that spot counts.
    if s.is_try && offense_margin.is_some_and(|m| m == -2 || m == -1) {
        push(t, Reason::TwoPointTry, p.p5_big_single_play);
    }
    if inputs::onside_kick(g) == Some(true) {
        push(t, Reason::OnsideKick, p.p5_big_single_play);
    }
    if goal_to_go {
        push(t, Reason::GoalToGo, p.football_goal_to_go);
    }
    if red_zone {
        push(t, Reason::RedZone, p.football_red_zone);
    }
    if fourth_down {
        push(t, Reason::FourthDown, p.football_fourth_down);
    }
    if out.close_late {
        let progress = if ot {
            1.0
        } else {
            clock_progress(g.clock_secs, r.late_secs)
        };
        push(t, Reason::CloseLate, close_late_score(cfg, progress));
    }
    out.garbage_line = match g.sport {
        Sport::CollegeFootball => {
            let over = match g.period {
                2 => Some(r.cfb_garbage_over_q2),
                3 => Some(r.cfb_garbage_over_q3),
                4 => Some(r.cfb_garbage_over_q4),
                _ => None,
            };
            over.filter(|o| margin > *o).map(|o| o + 1)
        }
        _ => {
            let by_margin =
                (in_final && margin >= r.pro_garbage_margin).then_some(r.pro_garbage_margin);
            let by_wp = ctx
                .feed_wp
                .filter(|wp| wp.max(1.0 - wp) >= r.pro_garbage_wp && !ot && margin > 0)
                .map(|_| margin);
            match (by_margin, by_wp) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        }
    };
}

/// The bout a card is at, as one trigger: its round, its place on the card and a fresh knockdown,
/// added up ([`super::config::FightRules`]). The reason is the strongest of them. The minute between
/// two rounds keeps the reason and most of the score, so the feature stays put. Between two bouts
/// the card is an intermission and has no trigger at all.
fn fight(g: &Game, ctx: &EvalCtx, cfg: &DirectorConfig) -> Option<ActiveTrigger> {
    let bout = g.card().and_then(FightCard::current)?;
    let r = &cfg.rules.fight;
    if g.walkouts() {
        return Some(ActiveTrigger {
            reason: Reason::Walkouts,
            score: r.walkouts,
        });
    }
    let championship = bout.round >= CHAMPIONSHIP_ROUND;
    let mut score = if !championship {
        r.in_round + r.per_round * f32::from(bout.round.saturating_sub(1))
    } else if bout.round < bout.rounds {
        r.championship_round
    } else {
        r.last_championship_round
    };
    score += match bout.billing {
        Some(Billing::Main) => r.main_event,
        Some(Billing::CoMain) => r.co_main,
        None => 0.0,
    };
    for (counts, points) in [
        (bout.title, r.title),
        (bout.rounds >= 5, r.five_rounds),
        (ctx.knockdown, r.knockdown),
    ] {
        if counts {
            score += points;
        }
    }
    score *= match bout.segment {
        Segment::Main => 1.0,
        Segment::Prelims => r.prelims,
        Segment::EarlyPrelims => r.early_prelims,
    };
    if bout.phase != BoutPhase::InRound {
        score *= r.between_rounds;
    }
    let reason = if ctx.knockdown {
        Reason::Knockdown
    } else if championship {
        Reason::ChampionshipRounds
    } else if bout.title {
        Reason::TitleFight
    } else if bout.billing == Some(Billing::Main) {
        Reason::MainEvent
    } else {
        Reason::FightOn
    };
    Some(ActiveTrigger { reason, score })
}

/// The clutch lines both basketball games share, from that sport's own numbers.
struct Clutch {
    close_margin: i32,
    late_secs: u32,
    one_possession_margin: i32,
    last_two_secs: u32,
    last_shot_secs: u32,
}

/// Overtime, the last two minutes, the last shot and close & late, for either basketball game.
fn hoops_clutch(
    g: &Game,
    cfg: &DirectorConfig,
    r: &Clutch,
    out: &mut SituationEval,
    t: &mut Vec<ActiveTrigger>,
) {
    let p = &cfg.priorities;
    let margin = out.margin;
    let final_period = g.sport.periods();
    let ot = g.period > final_period;
    let end_period = ot || g.period == final_period;
    out.close = margin <= r.close_margin;
    out.late = end_period && g.clock_secs <= r.late_secs;
    out.close_late = out.late && out.close;
    if ot {
        push(t, Reason::Overtime, p.p4_overtime);
    }
    let last_two =
        end_period && g.clock_secs <= r.last_two_secs && margin <= r.one_possession_margin;
    let trailing_ball = g.situation.possession.is_some_and(|o| g.margin(o) <= 0);
    if last_two && g.clock_secs <= r.last_shot_secs && trailing_ball {
        push(t, Reason::LastShot, p.p2_final_two_minutes);
    } else if last_two {
        push(t, Reason::OnePossessionLate, p.p2_final_two_minutes);
    }
    if out.close_late {
        push(
            t,
            Reason::CloseLate,
            close_late_score(cfg, clock_progress(g.clock_secs, r.late_secs)),
        );
    }
}

fn basketball(g: &Game, cfg: &DirectorConfig, out: &mut SituationEval, t: &mut Vec<ActiveTrigger>) {
    let r = &cfg.rules.basketball;
    let clutch = Clutch {
        close_margin: r.close_margin,
        late_secs: r.late_secs,
        one_possession_margin: r.one_possession_margin,
        last_two_secs: r.last_two_secs,
        last_shot_secs: r.last_shot_secs,
    };
    hoops_clutch(g, cfg, &clutch, out, t);
    let margin = out.margin;
    let final_period = g.sport.periods();
    let line = if g.clock_secs > r.garbage_early_secs {
        r.garbage_early_margin
    } else if g.clock_secs > r.garbage_mid_secs {
        r.garbage_mid_margin
    } else {
        r.garbage_late_margin
    };
    out.garbage_line = (g.period == final_period && margin >= line).then_some(line);
}

/// College basketball: the pro clutch lines on two halves with a 30-second shot clock, and the
/// safe-lead rule for garbage time in the 2nd half.
fn college_basketball(
    g: &Game,
    cfg: &DirectorConfig,
    out: &mut SituationEval,
    t: &mut Vec<ActiveTrigger>,
) {
    let r = &cfg.rules.college_basketball;
    let clutch = Clutch {
        close_margin: r.close_margin,
        late_secs: r.late_secs,
        one_possession_margin: r.one_possession_margin,
        last_two_secs: r.last_two_secs,
        last_shot_secs: r.last_shot_secs,
    };
    hoops_clutch(g, cfg, &clutch, out, t);
    let leader = if g.home_score > g.away_score {
        Some(Side::Home)
    } else if g.away_score > g.home_score {
        Some(Side::Away)
    } else {
        None
    };
    let leader_ball = leader.and_then(|l| g.situation.possession.map(|p| p == l));
    let line = r.safe_lead(g.clock_secs, leader_ball);
    out.garbage_line =
        (g.period == g.sport.periods() && leader.is_some() && out.margin >= line).then_some(line);
}

/// Soccer from the scoreboard: close is a goal or level, late is the last 15 minutes of the
/// 2nd half with its stoppage time, extra time is overtime and the shootout is sudden death.
fn soccer(g: &Game, cfg: &DirectorConfig, out: &mut SituationEval, t: &mut Vec<ActiveTrigger>) {
    let r = &cfg.rules.soccer;
    let p = &cfg.priorities;
    let margin = out.margin;
    let regulation = g.sport.periods();
    let shootout = g.shootout();
    let extra_time = g.period > regulation && !shootout;
    let second_half = g.period == regulation;
    out.close = margin <= r.close_margin;
    out.late = shootout || extra_time || (second_half && g.clock_secs <= r.late_secs);
    out.close_late = out.late && out.close;
    if shootout {
        push(t, Reason::Shootout, p.p1_sudden_death);
    } else if extra_time {
        push(t, Reason::Overtime, p.p4_overtime);
    }
    if out.close_late {
        // Stoppage time is the end of the window: the clock already reads 0 left in the half.
        let progress = if g.period > regulation {
            1.0
        } else {
            clock_progress(g.clock_secs, r.late_secs)
        };
        push(t, Reason::CloseLate, close_late_score(cfg, progress));
    }
    let blowout = second_half && margin >= r.blowout_margin;
    let two_late = second_half && g.clock_secs <= r.two_goal_secs && margin >= 2;
    out.garbage_line = if blowout {
        Some(r.blowout_margin)
    } else if two_late {
        Some(2)
    } else {
        None
    };
}

fn hockey(
    g: &Game,
    ctx: &EvalCtx,
    cfg: &DirectorConfig,
    out: &mut SituationEval,
    t: &mut Vec<ActiveTrigger>,
) {
    let r = &cfg.rules.hockey;
    let p = &cfg.priorities;
    let margin = out.margin;
    let final_period = g.sport.periods();
    let past_regulation = g.period > final_period;
    out.close = margin <= r.close_margin;
    out.late = past_regulation || (g.period == final_period && g.clock_secs <= r.late_secs);
    out.close_late = past_regulation || (out.late && out.close);
    if past_regulation {
        if ctx.stage.is_postseason() {
            // Playoff overtime: 5-on-5 sudden death, any shot can end it.
            push(t, Reason::PlayoffOvertime, p.p1_sudden_death);
        } else if g.period > final_period + 1 {
            // Regular season: one overtime period, then the shootout.
            push(t, Reason::Shootout, p.p1_sudden_death);
        } else {
            push(t, Reason::Overtime, p.p4_overtime);
        }
    }
    if let Some(st) = inputs::hockey_strength(g, cfg) {
        let trailing_pulled = st
            .empty_net_side
            .is_some_and(|s| g.margin(s) < 0 && margin <= 2);
        if trailing_pulled && margin == 1 {
            push(t, Reason::EmptyNet, p.p3_late_leverage);
        }
        if st.five_on_three && out.close {
            push(t, Reason::FiveOnThree, p.p5_big_single_play);
        }
        if st.power_play && out.close {
            push(t, Reason::PowerPlay, p.p6_power_play);
        }
    }
    if out.close_late {
        let progress = if past_regulation {
            1.0
        } else {
            clock_progress(g.clock_secs, r.late_secs)
        };
        push(t, Reason::CloseLate, close_late_score(cfg, progress));
    }
    out.garbage_line = (margin >= r.blowout_margin).then_some(r.blowout_margin);
}

/// The batting side trails or is tied and the tying or go-ahead run is at the plate or on base.
fn tying_run_up(g: &Game, b: &BaseballState) -> bool {
    let Some(bat) = b.half.batting() else {
        return false;
    };
    let m = g.margin(bat);
    m <= 0 && b.outs < 3 && i32::from(b.runners_on()) + 1 >= -m
}

fn baseball(
    g: &Game,
    b: &BaseballState,
    ctx: &EvalCtx,
    cfg: &DirectorConfig,
    out: &mut SituationEval,
    t: &mut Vec<ActiveTrigger>,
) {
    let r = &cfg.rules.baseball;
    let p = &cfg.priorities;
    let inning = g.period;
    let margin = out.margin;
    let late = inning >= r.late_inning;
    let bat = b.half.batting();
    let in_play = b.half.in_play() && b.outs < 3;
    // Close: a one-run game, a save-situation lead in the 9th or later, or the tying run on deck,
    // at the plate or on base.
    let tying_on_deck = bat.is_some_and(|s| {
        let m = g.margin(s);
        m < 0 && i32::from(b.runners_on()) + 2 >= -m
    });
    out.close = margin <= r.close_runs
        || (inning >= g.sport.periods() && margin <= r.save_lead)
        || (in_play && tying_on_deck);
    out.late = late;
    out.close_late = late && out.close;
    let li = ctx.leverage_index;
    let high_li = in_play && li.is_some_and(|l| l >= r.high_leverage);
    let tying = late && in_play && tying_run_up(g, b);
    // Walk-off chance: bottom of the 9th or later, home not ahead, winning run on base or up.
    let walk_off = in_play
        && b.half == InningHalf::Bottom
        && inning >= g.sport.periods()
        && g.margin(Side::Home) <= 0
        && i32::from(b.runners_on()) >= -g.margin(Side::Home);
    if walk_off {
        push(t, Reason::WalkOff, p.p1_sudden_death);
    }
    if high_li && tying {
        push(t, Reason::LateHighLeverage, p.p3_late_leverage);
    }
    if g.extra_innings() {
        push(t, Reason::ExtraInnings, p.p4_overtime);
    }
    if high_li {
        push(t, Reason::HighLeverage, p.baseball_high_leverage);
    }
    if tying {
        push(t, Reason::TyingRunUp, p.baseball_tying_run_up);
    }
    if r.no_hit_watch && inning >= r.no_hit_from_inning && ctx.hitless.is_some() {
        let extra = f32::from(inning - r.no_hit_from_inning) * p.p7_no_hitter_per_inning;
        push(
            t,
            Reason::NoHitter,
            (p.p7_no_hitter_min + extra).min(p.p7_no_hitter_max),
        );
    }
    if out.close_late {
        let half = match b.half {
            InningHalf::Top | InningHalf::Middle => 0.0,
            InningHalf::Bottom | InningHalf::End => 0.5,
        };
        let progress = (f32::from(inning - r.late_inning) + half) / 2.5;
        push(t, Reason::CloseLate, close_late_score(cfg, progress));
    }
    let by_margin =
        (inning >= r.blowout_inning && margin >= r.blowout_margin).then_some(r.blowout_margin);
    let by_li = match (li, ctx.feed_wp) {
        (Some(l), Some(wp))
            if l < r.blowout_leverage && wp.max(1.0 - wp) >= r.blowout_wp && margin > 0 =>
        {
            Some(margin)
        }
        _ => None,
    };
    out.garbage_line = match (by_margin, by_li) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
}

/// The pregame underdog is leading in the second half (SITUATIONS "upset in progress").
pub fn upset_in_progress(g: &Game, home_wp: Option<f32>, cfg: &DirectorConfig) -> bool {
    let Some((dog, p0)) = inputs::underdog(g) else {
        return false;
    };
    if p0 > cfg.upset.underdog_max_pregame_wp {
        return false;
    }
    let second_half = if g.sport.is_baseball() {
        g.period >= 5
    } else {
        let total = u32::from(g.sport.periods()) * g.sport.period_secs();
        g.period > g.sport.periods() || g.regulation_secs_left() * 2 <= total
    };
    let dog_wp = home_wp.map(|wp| if dog == Side::Home { wp } else { 1.0 - wp });
    second_half && (g.margin(dog) > 0 || dog_wp.is_some_and(|w| w > 0.5))
}

/// The game is nearing a known trigger window (SPEC §3.6 predictive layer): the clock entering the
/// final 2:00 of a one-score football game with the trailing side driving, 3rd down in the red
/// zone of a one-score Q4 game (4th down next), the last 3:00 of a one-possession basketball game,
/// a hockey team down one inside the pull-the-goalie window, or a close soccer game about to
/// enter its last 15 minutes.
pub fn approaching_window(g: &Game, eval: &SituationEval, cfg: &DirectorConfig) -> bool {
    // Already in a P1/P2 situation: nothing left to approach.
    if g.status != GameStatus::InProgress || eval.top_tier().is_some_and(|t| t <= 2) {
        return false;
    }
    let margin = eval.margin;
    match g.sport {
        Sport::CollegeFootball | Sport::ProFootball => {
            let r = &cfg.rules.football;
            let s = &g.situation;
            if g.period != g.sport.periods() || margin > r.close_margin || s.possession.is_none() {
                return false;
            }
            let trailing = s.possession.is_some_and(|o| g.margin(o) <= 0);
            let nearing_two = g.clock_secs > r.two_minute_secs
                && g.clock_secs <= r.two_minute_secs + 60
                && trailing
                && s.yards_to_goal.is_some_and(|y| y <= 50);
            let third_in_red = s.down == Some(3)
                && !s.is_try
                && s.yards_to_goal.is_some_and(|y| y <= r.red_zone_yards);
            nearing_two || third_in_red
        }
        Sport::Basketball => {
            let r = &cfg.rules.basketball;
            g.period >= g.sport.periods()
                && g.clock_secs > r.last_two_secs
                && g.clock_secs <= r.last_two_secs + 60
                && margin <= r.one_possession_margin
        }
        Sport::CollegeBasketball => {
            let r = &cfg.rules.college_basketball;
            g.period >= g.sport.periods()
                && g.clock_secs > r.last_two_secs
                && g.clock_secs <= r.last_two_secs + 60
                && margin <= r.one_possession_margin
        }
        Sport::Hockey => {
            let r = &cfg.rules.hockey;
            g.period == g.sport.periods() && margin == 1 && g.clock_secs <= r.pull_window_secs
        }
        Sport::Soccer => {
            // A close 2nd half about to enter the late window.
            let r = &cfg.rules.soccer;
            g.period == g.sport.periods()
                && margin <= r.close_margin
                && g.clock_secs > r.late_secs
                && g.clock_secs <= r.late_secs + r.approach_secs
        }
        // A bout can end at any time, so nothing about it is approaching.
        Sport::Baseball | Sport::Mma => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{baseball_game, cbb_game, game, soccer_at};
    use crate::model::{Pregame, WinProb};

    fn eval(g: &Game) -> SituationEval {
        evaluate(g, &EvalCtx::default(), &DirectorConfig::default())
    }

    fn reasons(e: &SituationEval) -> Vec<Reason> {
        e.triggers.iter().map(|t| t.reason).collect()
    }

    fn q4(clock: u32, home: u16, away: u16) -> Game {
        let mut g = game("f");
        g.period = 4;
        g.clock_secs = clock;
        g.home_score = home;
        g.away_score = away;
        g
    }

    #[test]
    fn two_minute_drill_needs_the_trailing_team_in_the_red_zone_or_on_4th_down() {
        let mut g = q4(105, 24, 20);
        g.situation.possession = Some(Side::Away);
        g.situation.down = Some(3);
        g.situation.distance = Some(6);
        g.situation.yards_to_goal = Some(12);
        let e = eval(&g);
        assert_eq!(e.primary().unwrap().reason, Reason::TwoMinuteDrill);
        assert_eq!(e.primary().unwrap().score, 85.0);
        assert!(e.has(Reason::RedZone) && e.has(Reason::CloseLate));
        // The leader with the ball is not a two-minute drill.
        g.situation.possession = Some(Side::Home);
        assert!(!eval(&g).has(Reason::TwoMinuteDrill));
        // Outside the red zone on 2nd down: close and late only.
        g.situation.possession = Some(Side::Away);
        g.situation.down = Some(2);
        g.situation.yards_to_goal = Some(45);
        assert_eq!(reasons(&eval(&g)), vec![Reason::CloseLate]);
        // 4th down at the 35 counts.
        g.situation.down = Some(4);
        g.situation.yards_to_goal = Some(35);
        assert_eq!(eval(&g).primary().unwrap().reason, Reason::TwoMinuteDrill);
    }

    #[test]
    fn close_late_scales_from_15_to_35_over_the_last_five_minutes() {
        let at = |clock| {
            eval(&q4(clock, 21, 17))
                .triggers
                .iter()
                .find(|t| t.reason == Reason::CloseLate)
                .map(|t| t.score)
        };
        assert_eq!(at(300), Some(15.0));
        assert_eq!(at(150), Some(25.0));
        assert_eq!(at(0), Some(35.0));
        assert_eq!(at(301), None);
        // Nine points is two scores.
        assert!(eval(&q4(60, 26, 17)).triggers.is_empty());
    }

    #[test]
    fn football_overtime_and_the_college_two_point_rounds() {
        let mut g = q4(0, 28, 28);
        g.period = 5;
        assert_eq!(eval(&g).primary().unwrap().reason, Reason::Overtime);
        g.period = 7; // 3rd OT
        assert_eq!(eval(&g).primary().unwrap().reason, Reason::OtTwoPointRound);
        assert_eq!(eval(&g).primary().unwrap().score, 100.0);
        g.sport = Sport::ProFootball;
        assert_eq!(eval(&g).primary().unwrap().reason, Reason::Overtime);
    }

    /// What Auto counts as a big moment coming up (ez-080).
    #[test]
    fn the_next_play_decides_a_close_game_late_and_any_overtime() {
        let tier = DirectorConfig::default().auto_layout.focus.situation_tier;
        let next = |g: &Game| eval(g).decides_next(tier);
        // A red-zone trip in the 1st quarter is a scoring chance, not the game.
        let mut g = game("f");
        g.period = 1;
        g.home_score = 7;
        g.away_score = 7;
        g.situation.possession = Some(Side::Away);
        g.situation.down = Some(1);
        g.situation.distance = Some(10);
        g.situation.yards_to_goal = Some(12);
        assert!(eval(&g).has(Reason::RedZone) && !next(&g));
        // The same trip with 4:00 left in a one-score game is.
        g.period = 4;
        g.clock_secs = 240;
        assert!(eval(&g).has(Reason::RedZone) && next(&g));
        // So is a 4th down there, and a plain 2nd down in midfield is not.
        g.situation.yards_to_goal = Some(38);
        g.situation.down = Some(4);
        g.situation.distance = Some(2);
        assert!(eval(&g).has(Reason::FourthDown) && next(&g));
        g.situation.down = Some(2);
        assert!(eval(&g).has(Reason::CloseLate) && !next(&g));
        // Three scores apart, nothing decides it.
        g.home_score = 28;
        g.situation.yards_to_goal = Some(4);
        assert!(!next(&g));

        // The two-minute drill, overtime and the two-point rounds, by tier alone.
        let mut drill = q4(105, 24, 20);
        drill.situation.possession = Some(Side::Away);
        drill.situation.down = Some(3);
        drill.situation.yards_to_goal = Some(12);
        assert!(eval(&drill).has(Reason::TwoMinuteDrill) && next(&drill));
        let mut ot = q4(0, 28, 28);
        ot.period = 5;
        assert!(eval(&ot).has(Reason::Overtime) && next(&ot));
        assert!(
            !eval(&ot).decides_next(3),
            "overtime is P4: a stricter config leaves it out"
        );
        ot.period = 7;
        assert!(next(&ot));
    }

    #[test]
    fn red_zone_goal_to_go_and_dead_balls() {
        let mut g = game("rz");
        g.period = 1;
        g.situation.possession = Some(Side::Home);
        g.situation.down = Some(1);
        g.situation.goal_to_go = true;
        g.situation.yards_to_goal = Some(4);
        assert_eq!(reasons(&eval(&g)), vec![Reason::GoalToGo, Reason::RedZone]);
        let ctx = EvalCtx {
            dead_ball_after_score: true,
            ..Default::default()
        };
        assert!(evaluate(&g, &ctx, &DirectorConfig::default())
            .triggers
            .is_empty());
        g.situation.is_try = true;
        assert!(eval(&g).triggers.is_empty());
        // Field position means nothing in hockey.
        g.sport = Sport::Hockey;
        g.situation.is_try = false;
        assert!(!eval(&g).has(Reason::RedZone));
    }

    #[test]
    fn two_point_try_that_ties_or_takes_the_lead() {
        let mut g = q4(200, 20, 18);
        g.situation.possession = Some(Side::Away);
        g.situation.is_try = true;
        assert!(eval(&g).has(Reason::TwoPointTry));
        g.away_score = 13;
        assert!(!eval(&g).has(Reason::TwoPointTry));
    }

    #[test]
    fn garbage_lines_follow_each_sport() {
        // College: over 28 in Q3.
        let mut g = game("g");
        g.period = 3;
        g.home_score = 35;
        g.away_score = 6;
        assert_eq!(eval(&g).garbage_line, Some(29));
        g.away_score = 7;
        assert_eq!(eval(&g).garbage_line, None);
        // Pro football: 17 in Q4, or a 95% leader (suggested defaults).
        g.sport = Sport::ProFootball;
        g.period = 4;
        g.home_score = 24;
        g.away_score = 7;
        assert_eq!(eval(&g).garbage_line, Some(17));
        g.period = 3;
        g.home_score = 21;
        assert_eq!(eval(&g).garbage_line, None);
        let ctx = EvalCtx {
            home_wp: Some(0.96),
            ..Default::default()
        };
        assert_eq!(
            evaluate(&g, &ctx, &DirectorConfig::default()).garbage_line,
            None,
            "an estimated win probability never declares garbage time"
        );
        let ctx = EvalCtx {
            feed_wp: Some(0.96),
            ..ctx
        };
        assert_eq!(
            evaluate(&g, &ctx, &DirectorConfig::default()).garbage_line,
            Some(14)
        );
        // Hockey: three goals any time.
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.home_score = 3;
        assert_eq!(eval(&h).garbage_line, Some(3));
        // Basketball: 10 under 6:00 of Q4.
        let mut b = game("b");
        b.sport = Sport::Basketball;
        b.period = 4;
        b.clock_secs = 300;
        b.home_score = 90;
        b.away_score = 80;
        assert_eq!(eval(&b).garbage_line, Some(10));
        b.clock_secs = 500;
        assert_eq!(eval(&b).garbage_line, None);
    }

    #[test]
    fn basketball_last_two_minutes_and_last_shot() {
        let mut b = game("b");
        b.sport = Sport::Basketball;
        b.period = 4;
        b.clock_secs = 90;
        b.home_score = 100;
        b.away_score = 98;
        assert_eq!(
            eval(&b).primary().unwrap().reason,
            Reason::OnePossessionLate
        );
        b.clock_secs = 20;
        b.situation.possession = Some(Side::Away);
        assert_eq!(eval(&b).primary().unwrap().reason, Reason::LastShot);
        b.situation.possession = Some(Side::Home);
        assert_eq!(
            eval(&b).primary().unwrap().reason,
            Reason::OnePossessionLate
        );
        b.period = 2;
        assert!(eval(&b).triggers.is_empty());
    }

    #[test]
    fn hockey_power_play_five_on_three_and_empty_net() {
        use crate::model::{OnIce, Skaters};
        let on_ice = |away, home| {
            let side = |(skaters, goalie)| OnIce { skaters, goalie };
            Some(Skaters {
                away: side(away),
                home: side(home),
            })
        };
        let p = DirectorConfig::default().priorities;
        let mut h = game("h");
        h.sport = Sport::Hockey;
        (h.period, h.clock_secs) = (2, 700);
        (h.home_score, h.away_score) = (2, 1);
        assert!(eval(&h).triggers.is_empty());
        h.situation.power_play = Some(true);
        let e = eval(&h);
        assert_eq!(reasons(&e), vec![Reason::PowerPlay]);
        assert_eq!(e.triggers[0].score, p.p6_power_play);
        h.situation.skaters = on_ice((3, true), (5, true));
        let e = eval(&h);
        assert_eq!(e.primary().unwrap().reason, Reason::FiveOnThree);
        assert_eq!(e.primary().unwrap().score, p.p5_big_single_play);
        // Not in a game that is not close.
        h.home_score = 4;
        assert!(eval(&h).triggers.is_empty());
        // One down with the goalie off beats close and late. Two down does not count.
        h.situation.skaters = on_ice((6, false), (5, true));
        (h.period, h.clock_secs) = (3, 80);
        (h.home_score, h.away_score) = (2, 1);
        let e = eval(&h);
        assert_eq!(e.primary().unwrap().reason, Reason::EmptyNet);
        assert_eq!(e.primary().unwrap().score, p.p3_late_leverage);
        assert!(e.has(Reason::CloseLate));
        h.home_score = 3;
        assert!(!eval(&h).has(Reason::EmptyNet));
    }

    #[test]
    fn hockey_overtime_shootout_and_playoff_overtime() {
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.home_score = 2;
        h.away_score = 2;
        h.period = 4;
        assert_eq!(eval(&h).primary().unwrap().reason, Reason::Overtime);
        h.period = 5;
        assert_eq!(eval(&h).primary().unwrap().reason, Reason::Shootout);
        h.period = 4;
        let ctx = EvalCtx {
            stage: Stage::Playoff,
            ..Default::default()
        };
        let e = evaluate(&h, &ctx, &DirectorConfig::default());
        assert_eq!(e.primary().unwrap().reason, Reason::PlayoffOvertime);
        assert_eq!(e.primary().unwrap().score, 100.0);
        // No strength feed: power plays and empty nets never fire.
        h.period = 3;
        h.clock_secs = 60;
        h.home_score = 3;
        assert_eq!(reasons(&eval(&h)), vec![Reason::CloseLate]);
    }

    fn bb(
        inning: u8,
        half: InningHalf,
        away: u16,
        home: u16,
        f: impl FnOnce(&mut BaseballState),
    ) -> Game {
        let mut g = baseball_game("bb");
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

    #[test]
    fn baseball_walk_off_tying_run_and_late_leverage() {
        let g = bb(9, InningHalf::Bottom, 4, 3, |b| b.on_first = true);
        let e = eval(&g);
        assert_eq!(e.primary().unwrap().reason, Reason::WalkOff, "{e:?}");
        // Top of the 9th: no walk-off; the tying run is up.
        let g = bb(9, InningHalf::Top, 3, 4, |_| {});
        assert!(eval(&g).has(Reason::TyingRunUp));
        assert!(!eval(&g).has(Reason::WalkOff));
        // LI 2.0+ with the tying run up from the 7th is P3.
        let ctx = EvalCtx {
            leverage_index: Some(2.4),
            ..Default::default()
        };
        let e = evaluate(&g, &ctx, &DirectorConfig::default());
        assert_eq!(e.primary().unwrap().reason, Reason::LateHighLeverage);
        assert_eq!(e.primary().unwrap().score, 70.0);
        // Early high leverage is the sport-tuned trigger only.
        let early = bb(3, InningHalf::Top, 1, 1, |b| b.on_second = true);
        let e = evaluate(&early, &ctx, &DirectorConfig::default());
        assert_eq!(reasons(&e), vec![Reason::HighLeverage]);
        // Extras.
        let x = bb(10, InningHalf::Top, 2, 2, |_| {});
        assert!(eval(&x).has(Reason::ExtraInnings));
    }

    #[test]
    fn no_hit_watch_rises_by_inning_and_can_be_turned_off() {
        let g = bb(6, InningHalf::Top, 0, 3, |b| b.away_hits = 0);
        let ctx = EvalCtx {
            hitless: Some((Side::Away, false)),
            ..Default::default()
        };
        let score = |g: &Game, cfg: &DirectorConfig| {
            evaluate(g, &ctx, cfg)
                .triggers
                .iter()
                .find(|t| t.reason == Reason::NoHitter)
                .map(|t| t.score)
        };
        let cfg = DirectorConfig::default();
        assert_eq!(score(&g, &cfg), Some(25.0));
        let mut g9 = g.clone();
        g9.period = 9;
        assert_eq!(score(&g9, &cfg), Some(40.0));
        let mut g12 = g.clone();
        g12.period = 12;
        assert_eq!(score(&g12, &cfg), Some(40.0), "capped at 40");
        let mut off = cfg.clone();
        off.rules.baseball.no_hit_watch = false;
        assert_eq!(score(&g9, &off), None);
    }

    #[test]
    fn baseball_blowout_from_the_seventh() {
        let g = bb(7, InningHalf::Top, 1, 6, |_| {});
        assert_eq!(eval(&g).garbage_line, Some(5));
        let g = bb(6, InningHalf::Top, 1, 6, |_| {});
        assert_eq!(eval(&g).garbage_line, None);
    }

    #[test]
    fn upset_and_ranked_are_static_p9() {
        let mut g = game("u");
        g.period = 3;
        g.clock_secs = 500;
        g.home_score = 17;
        g.away_score = 10;
        g.pregame = Some(Pregame {
            game_id: "u".into(),
            home_wp: 0.09,
            spread: Some(24.0),
            season_type: None,
        });
        let e = evaluate(
            &g,
            &EvalCtx {
                home_wp: Some(0.6),
                ..Default::default()
            },
            &DirectorConfig::default(),
        );
        assert_eq!(reasons(&e), vec![Reason::Upset]);
        assert_eq!(e.primary().unwrap().score, 20.0);
        g.period = 2;
        assert!(eval(&g).triggers.is_empty(), "first half");
        g.away.rank = Some(4);
        assert_eq!(reasons(&eval(&g)), vec![Reason::Ranked]);
        g.win_prob = Some(WinProb::new(0.5));
    }

    #[test]
    fn subsumption_and_tiers() {
        assert!(Reason::TwoMinuteDrill.subsumes(Reason::RedZone));
        assert!(!Reason::RedZone.subsumes(Reason::TwoMinuteDrill));
        assert!(!Reason::Overtime.subsumes(Reason::TwoPointTry));
        assert_eq!(Reason::WalkOff.tier(), Some(1));
        assert_eq!(Reason::CloseLate.tier(), Some(8));
        assert_eq!(Reason::Pinned.tier(), None);
        assert_eq!(Reason::ALL.len(), 35);
    }

    #[test]
    fn approaching_windows() {
        let cfg = DirectorConfig::default();
        let mut g = q4(170, 24, 20);
        g.situation.possession = Some(Side::Away);
        g.situation.down = Some(1);
        g.situation.yards_to_goal = Some(45);
        let e = eval(&g);
        assert!(approaching_window(&g, &e, &cfg));
        g.clock_secs = 300;
        assert!(!approaching_window(&g, &eval(&g), &cfg));
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.period = 3;
        h.clock_secs = 400;
        h.home_score = 2;
        h.away_score = 1;
        assert!(approaching_window(&h, &eval(&h), &cfg));
    }

    #[test]
    fn a_late_tied_soccer_game_ranks_as_close_and_late() {
        let tied = soccer_at("s", 80);
        let e = eval(&tied);
        assert!(e.close && e.late && e.close_late);
        assert_eq!(reasons(&e), vec![Reason::CloseLate]);
        let p = &DirectorConfig::default().priorities;
        let ten_left = e.triggers[0].score;
        assert!(ten_left > p.p8_close_late_min && ten_left < p.p8_close_late_max);
        // An hour in is not late yet; a one-goal game is still close.
        let mut mid = soccer_at("s", 60);
        mid.home_score = 1;
        let e = eval(&mid);
        assert!(e.close && !e.late && e.triggers.is_empty());
        // Stoppage time is the end of the window: full close & late.
        let mut added = soccer_at("s", 90);
        added.soccer.as_mut().unwrap().added_secs = 180;
        assert!(added.in_stoppage());
        let e = eval(&added);
        assert_eq!(e.triggers[0].reason, Reason::CloseLate);
        assert_eq!(e.triggers[0].score, p.p8_close_late_max);
        // Two goals up late is not close.
        let mut two = soccer_at("s", 80);
        two.away_score = 2;
        let e = eval(&two);
        assert!(e.late && !e.close && !e.close_late);
    }

    #[test]
    fn soccer_extra_time_shootout_and_blowouts() {
        let mut et = soccer_at("s", 90);
        et.period = 3;
        et.clock_secs = 600;
        et.home_score = 1;
        et.away_score = 1;
        let e = eval(&et);
        assert_eq!(e.primary().unwrap().reason, Reason::Overtime);
        assert!(e.close_late);
        let mut pens = et.clone();
        pens.period = 5;
        pens.clock_secs = 0;
        let e = eval(&pens);
        assert_eq!(e.primary().unwrap().reason, Reason::Shootout);
        assert_eq!(e.top_tier(), Some(1));
        assert!(!e.has(Reason::Overtime), "the shootout is not extra time");
        // Three up in the 2nd half is garbage; three up before the break is not.
        let mut three = soccer_at("s", 55);
        three.home_score = 3;
        assert_eq!(eval(&three).garbage_line, Some(3));
        let mut early = soccer_at("s", 30);
        early.home_score = 3;
        assert_eq!(eval(&early).garbage_line, None);
        // Two up with five minutes left is garbage; with twenty left it is not.
        let mut two = soccer_at("s", 86);
        two.away_score = 2;
        assert_eq!(eval(&two).garbage_line, Some(2));
        let mut two_early = soccer_at("s", 70);
        two_early.away_score = 2;
        assert_eq!(eval(&two_early).garbage_line, None);
    }

    #[test]
    fn college_basketball_halves_shot_clock_and_safe_lead() {
        let cfg = DirectorConfig::default();
        // 2nd half, 1:30 left, up two: one possession late.
        let mut g = cbb_game("c");
        g.period = 2;
        g.clock_secs = 90;
        g.home_score = 62;
        g.away_score = 60;
        let e = eval(&g);
        assert_eq!(e.primary().unwrap().reason, Reason::OnePossessionLate);
        assert!(e.close_late);
        // 25 s left, the trailing team has the ball: inside the 30-second shot clock.
        g.clock_secs = 25;
        g.situation.possession = Some(Side::Away);
        assert_eq!(eval(&g).primary().unwrap().reason, Reason::LastShot);
        let mut pro = g.clone();
        pro.sport = Sport::Basketball;
        pro.period = 4;
        assert_eq!(
            eval(&pro).primary().unwrap().reason,
            Reason::OnePossessionLate,
            "25 s is more than the pro shot clock"
        );
        // The same margin late in the 1st half is not late.
        let mut first = g.clone();
        first.period = 1;
        assert!(!eval(&first).late);
        // Overtime is P4.
        let mut ot = g.clone();
        ot.period = 3;
        ot.clock_secs = 200;
        assert!(eval(&ot).has(Reason::Overtime));
        // Safe lead with 4:00 left: (lead − 3)² > 240 → 19 safe, 18 not; the ball shifts it.
        let r = &cfg.rules.college_basketball;
        assert_eq!(r.safe_lead(240, None), 19);
        assert_eq!(r.safe_lead(240, Some(true)), 18);
        assert_eq!(r.safe_lead(240, Some(false)), 19);
        let mut rout = cbb_game("c");
        rout.period = 2;
        rout.clock_secs = 240;
        rout.home_score = 80;
        rout.away_score = 61;
        assert_eq!(eval(&rout).garbage_line, Some(19));
        rout.away_score = 62;
        assert_eq!(eval(&rout).garbage_line, None);
        // A big 1st-half lead is never garbage time.
        let mut half = rout.clone();
        half.period = 1;
        half.away_score = 40;
        assert_eq!(eval(&half).garbage_line, None);
    }

    #[test]
    fn soccer_and_college_basketball_approach_windows() {
        let cfg = DirectorConfig::default();
        let near = soccer_at("s", 72);
        let e = eval(&near);
        assert!(approaching_window(&near, &e, &cfg), "tied, 18 minutes left");
        let far = soccer_at("s", 60);
        assert!(!approaching_window(&far, &eval(&far), &cfg));
        let mut c = cbb_game("c");
        c.period = 2;
        c.clock_secs = 150;
        c.home_score = 50;
        c.away_score = 48;
        assert!(approaching_window(&c, &eval(&c), &cfg));
        c.period = 1;
        assert!(!approaching_window(&c, &eval(&c), &cfg));
    }
}
