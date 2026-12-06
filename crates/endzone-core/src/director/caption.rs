//! Deterministic "Why we're here" captions.
//!
//! Structure (UI NOTES "The director caption"):
//! 1. Kicker: reason chip + fixed "Why we're here".
//! 2. Headline: ≤ 70 chars, leads with the team abbreviation, includes down & distance or score
//!    plus time left.
//! 3. Context: what makes the moment matter, or what is coming up on a delayed stream.
//!
//! The card also carries the stream's content type and the short reason string the director uses
//! in toasts ("Live — CWT two-minute drill").
//!
//! Numbers come from data only: win probability is printed only when the feed supplied it, never
//! the estimate. [`CaptionWriter`] is an optional hook for a later phrasing pass;
//! [`accept_rephrase`] rejects any rewrite that introduces a number the data didn't have or breaks
//! the length rule. Nothing in this crate calls an LLM.

use super::content::ContentType;
use super::inputs::Swing;
use super::situations::{Reason, SituationEval};
use crate::model::{BaseballState, Game, InningHalf, Side, Sport};
use serde::{Deserialize, Serialize};

pub const KICKER: &str = "Why we're here";
pub const HEADLINE_MAX: usize = 70;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caption {
    pub reason: Reason,
    pub reason_label: String,
    pub kicker: String,
    pub headline: String,
    pub context: String,
    /// Live gameplay, a highlight, or unknown (SPEC §3.8 reason strings carry it).
    #[serde(default = "unknown_content")]
    pub content: ContentType,
    /// Short reason with the content type, as used in toasts.
    #[serde(default)]
    pub reason_text: String,
    /// Same card without scores, margins or win probability, for spoiler-free mode. Baseball
    /// captions carry one; older snapshots and football captions don't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spoiler_safe: Option<SpoilerSafe>,
}

fn unknown_content() -> ContentType {
    ContentType::Unknown
}

/// Spoiler-free wording of a caption.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpoilerSafe {
    pub reason_label: String,
    pub headline: String,
    pub context: String,
}

/// Facts available to the caption builder: the state the stream shows.
#[derive(Debug, Clone, Copy)]
pub struct CaptionFacts<'a> {
    pub game: &'a Game,
    pub eval: &'a SituationEval,
    pub content: ContentType,
    /// The reason is in the freshest data but not on this delayed stream yet.
    pub coming_up: bool,
    /// A favorite team is playing.
    pub favorite: bool,
    /// Home win probability from the feed (never an estimate).
    pub feed_wp: Option<f32>,
    pub swing: Option<Swing>,
    /// This game has the largest WP swing on the slate.
    pub biggest_swing: bool,
    /// Baseball: the side held hitless and whether nobody has reached.
    pub hitless: Option<(Side, bool)>,
}

/// Optional phrasing pass (e.g. a future LLM). Must not invent numbers.
pub trait CaptionWriter {
    fn rephrase(&self, caption: &Caption, facts: &CaptionFacts<'_>) -> Option<Caption>;
}

pub fn ordinal(n: u8) -> String {
    match n {
        1 => "1st".into(),
        2 => "2nd".into(),
        3 => "3rd".into(),
        n => format!("{n}th"),
    }
}

/// "2:11"
pub fn clock(secs: u32) -> String {
    format!("{}:{:02}", secs / 60, secs % 60)
}

fn pct(x: f32) -> u32 {
    (x.clamp(0.0, 1.0) * 100.0).round() as u32
}

/// Time-left phrase: final period "2:11 left"; earlier "8:15 left in the 3rd" (or "in the 1st
/// half"); OT "in OT". Baseball: the inning, "Bot 8th". Soccer: the minute, "67'", "90+3'",
/// "105' in extra time".
pub fn time_left(g: &Game) -> String {
    if let Some(b) = g.diamond() {
        return inning_words(g, b);
    }
    let n = g.sport.periods();
    if g.sport == Sport::Soccer {
        return if g.shootout() {
            "shootout".into()
        } else if g.period > n {
            format!("{} in extra time", g.minute_label())
        } else {
            g.minute_label()
        };
    }
    if g.period > n {
        return if g.sport == Sport::Hockey && g.period > n + 1 {
            "shootout".into()
        } else {
            "in OT".into()
        };
    }
    if g.period == n {
        format!("{} left", clock(g.clock_secs))
    } else if n == 2 {
        format!(
            "{} left in the {} half",
            clock(g.clock_secs),
            ordinal(g.period)
        )
    } else {
        format!("{} left in the {}", clock(g.clock_secs), ordinal(g.period))
    }
}

/// Field position from the offense's view: "the IWS 4", "midfield", "own 38".
pub fn spot(g: &Game, offense: Side) -> Option<String> {
    let y = g.situation.yards_to_goal?;
    let def = &g.team(offense.other()).abbr;
    Some(match y {
        50 => "midfield".into(),
        y if y < 50 => format!("the {def} {y}"),
        y => format!("own {}", 100 - u16::from(y)),
    })
}

/// "1st & Goal" / "3rd & 4"
pub fn down_distance(g: &Game) -> Option<String> {
    let d = g.situation.down?;
    let dist = if g.situation.goal_to_go {
        "Goal".to_string()
    } else {
        g.situation.distance?.to_string()
    };
    Some(format!("{} & {}", ordinal(d), dist))
}

fn margin_phrase(g: &Game, side: Side) -> String {
    match g.margin(side) {
        0 => "tied".into(),
        m if m > 0 => format!("up {m}"),
        m => format!("down {}", -m),
    }
}

fn score_line(g: &Game) -> String {
    format!(
        "{} {} – {} {}",
        g.away.abbr, g.away_score, g.home.abbr, g.home_score
    )
}

fn ranked_name(name: &str, rank: Option<u8>) -> String {
    match rank {
        Some(r) => format!("#{r} {name}"),
        None => name.to_string(),
    }
}

/// Join parts with " · ", dropping trailing optional parts until it fits.
fn fit(required: &str, optional: &[String]) -> String {
    let mut out = required.to_string();
    for part in optional {
        let next = format!("{out} · {part}");
        if next.chars().count() <= HEADLINE_MAX {
            out = next;
        }
    }
    truncate(&out)
}

fn truncate(s: &str) -> String {
    if s.chars().count() <= HEADLINE_MAX {
        return s.to_string();
    }
    let mut t: String = s.chars().take(HEADLINE_MAX - 1).collect();
    t.push('…');
    t
}

fn situation_head(g: &Game, offense: Side) -> String {
    let abbr = &g.team(offense).abbr;
    match (down_distance(g), spot(g, offense)) {
        (Some(dd), Some(sp)) => format!("{abbr} {dd} at {sp}"),
        (Some(dd), None) => format!("{abbr} {dd}"),
        _ if g.situation.is_try => format!("{abbr} try"),
        _ => format!("{abbr} ball"),
    }
}

/// "Bot 8th", "Top 10th".
pub fn inning_words(g: &Game, b: &BaseballState) -> String {
    format!("{} {}", b.half.short(), ordinal(g.period.max(1)))
}

fn outs_words(outs: u8) -> String {
    match outs {
        0 => "no outs".into(),
        1 => "1 out".into(),
        n => format!("{n} outs"),
    }
}

/// Innings `side` has finished batting.
fn innings_batted(g: &Game, b: &BaseballState, side: Side) -> u8 {
    let done_this_inning = match side {
        Side::Away => b.half != InningHalf::Top,
        Side::Home => b.half == InningHalf::End,
    };
    g.period.saturating_sub(1) + u8::from(done_this_inning)
}

fn safe(label: &str, headline: String, context: &str) -> Option<SpoilerSafe> {
    Some(SpoilerSafe {
        reason_label: label.to_string(),
        headline: truncate(&headline),
        context: context.to_string(),
    })
}

/// "CWT win prob 65%" from the feed, if the feed has it.
fn wp_line(f: &CaptionFacts<'_>, side: Side) -> Option<String> {
    f.feed_wp.map(|home| {
        let wp = if side == Side::Home { home } else { 1.0 - home };
        format!("{} win prob {}%", f.game.team(side).abbr, pct(wp))
    })
}

fn swing_words(f: &CaptionFacts<'_>, unit: &str) -> String {
    match f.swing {
        _ if f.biggest_swing => "Biggest win-prob swing on the slate right now".to_string(),
        Some(s) => format!("Win prob moved {} pts in the last few {unit}", pct(s.abs)),
        None => "Win prob just moved".to_string(),
    }
}

/// "IWS win prob 31% → 55%", from feed points only.
fn swing_head(f: &CaptionFacts<'_>) -> Option<String> {
    let (home, s) = (f.feed_wp?, f.swing?);
    let rose_home = s.home_delta >= 0.0;
    let side = if rose_home { Side::Home } else { Side::Away };
    let now_wp = if rose_home { home } else { 1.0 - home };
    let before = (now_wp - s.abs).clamp(0.0, 1.0);
    Some(format!(
        "{} win prob {}% → {}%",
        f.game.team(side).abbr,
        pct(before),
        pct(now_wp)
    ))
}

fn upset_head(g: &Game, with_spread: bool) -> String {
    let dog = match g.pregame.as_ref().map(|p| p.home_wp) {
        Some(h) if h >= 0.5 => Side::Away,
        _ => Side::Home,
    };
    let fav = dog.other();
    let spread = if with_spread {
        g.pregame
            .as_ref()
            .and_then(|p| p.spread)
            .map(|s| s.abs().round() as u32)
    } else {
        None
    };
    let verb = match g.margin(dog) {
        m if m > 0 => "leads",
        0 => "is tied with",
        _ => "is hanging with",
    };
    let scores = format!("{}–{}", g.score(dog), g.score(fav));
    let long = |dog_name: &str, fav_name: &str| match spread {
        Some(s) => format!("{dog_name}, a {s}-pt underdog, {verb} {fav_name} {scores}"),
        None => format!("Underdog {dog_name} {verb} {fav_name} {scores}"),
    };
    let full = long(
        &g.team(dog).name,
        &ranked_name(&g.team(fav).name, g.team(fav).rank),
    );
    if full.chars().count() <= HEADLINE_MAX {
        full
    } else {
        truncate(&long(
            &g.team(dog).abbr,
            &ranked_name(&g.team(fav).abbr, g.team(fav).rank),
        ))
    }
}

/// Build the deterministic caption for `reason`.
pub fn build(reason: Reason, f: &CaptionFacts<'_>) -> Caption {
    let (headline, mut context, spoiler_safe) = match f.game.diamond() {
        Some(b) => build_baseball(reason, f, b),
        None => {
            let (h, c) = build_clocked(reason, f);
            (h, c, None)
        }
    };
    if f.coming_up {
        context = format!("Coming up on this stream: {}", reason.label());
    }
    let reason_text = super::reason_text(f.content, reason, f.game, f.favorite, f.coming_up);
    Caption {
        reason,
        reason_label: reason.label().to_string(),
        kicker: KICKER.to_string(),
        headline,
        context,
        content: f.content,
        reason_text,
        spoiler_safe,
    }
}

/// Football, basketball, hockey and soccer wording: down and distance, score and time left.
fn build_clocked(reason: Reason, f: &CaptionFacts<'_>) -> (String, String) {
    let g = f.game;
    let football = g.sport.is_football();
    let offense = g.situation.possession.unwrap_or(Side::Away);
    let drive_head = || {
        fit(
            &situation_head(g, offense),
            &[margin_phrase(g, offense), time_left(g)],
        )
    };
    let score_head = || fit(&score_line(g), &[time_left(g)]);
    match reason {
        Reason::TwoMinuteDrill => (
            drive_head(),
            "Trailing team driving in the final two minutes".into(),
        ),
        Reason::GoalToGo | Reason::RedZone => (
            drive_head(),
            wp_line(f, offense).unwrap_or_else(|| {
                if f.eval.close {
                    "Scoring chance in a one-score game".into()
                } else {
                    "Scoring chance".into()
                }
            }),
        ),
        Reason::FourthDown => (drive_head(), "This snap decides the drive".into()),
        Reason::TwoPointTry => (
            drive_head(),
            "A conversion here ties it or takes the lead".into(),
        ),
        Reason::OtTwoPointRound => (
            if football { drive_head() } else { score_head() },
            "Two-point rounds: every snap can decide it".into(),
        ),
        Reason::Overtime if g.sport == Sport::Hockey => {
            (score_head(), "Overtime: next goal wins".into())
        }
        Reason::Overtime if g.sport == Sport::Soccer => {
            (score_head(), "Extra time: one goal can decide it".into())
        }
        Reason::Overtime => (
            if football { drive_head() } else { score_head() },
            "Overtime: every possession counts".into(),
        ),
        Reason::PlayoffOvertime => (score_head(), "Playoff overtime: next goal wins".into()),
        Reason::Shootout => (score_head(), "Shootout under way".into()),
        Reason::OnePossessionLate => (
            score_head(),
            "One possession either way in the final two minutes".into(),
        ),
        Reason::LastShot => {
            let side = g.situation.possession.unwrap_or(offense);
            (
                score_head(),
                format!(
                    "{} has the ball, {}",
                    g.team(side).abbr,
                    margin_phrase(g, side)
                ),
            )
        }
        Reason::EmptyNet => (score_head(), "Extra attacker on".into()),
        Reason::PowerPlay | Reason::FiveOnThree => {
            (score_head(), "Power play in a close game".into())
        }
        Reason::OnsideKick => (drive_head(), "Onside kick".into()),
        Reason::CloseLate => {
            let head = if football { drive_head() } else { score_head() };
            let ctx = match f.feed_wp {
                Some(home) => {
                    let pts = ((home - 0.5).abs() * 100.0).round() as u32;
                    let wp = wp_line(f, offense).unwrap_or_default();
                    if pts <= 10 {
                        format!(
                            "Win prob within {pts} pts of 50% · {}",
                            wp.replace(" win prob", "")
                        )
                    } else {
                        wp
                    }
                }
                None if g.sport == Sport::Soccer && f.eval.margin == 0 => "Level, late".into(),
                None if g.sport == Sport::Soccer => "One-goal game, late".into(),
                None => "One-score game, late".into(),
            };
            (head, ctx)
        }
        Reason::Upset => {
            let ctx = match down_distance(g) {
                Some(dd) if football => format!(
                    "{} at {} · {}",
                    dd,
                    spot(g, offense).unwrap_or_default(),
                    time_left(g)
                ),
                _ => time_left(g),
            };
            (upset_head(g, true), ctx)
        }
        Reason::Ranked => {
            let head = fit(
                &format!(
                    "{} {} – {} {}",
                    ranked_name(&g.away.abbr, g.away.rank),
                    g.away_score,
                    ranked_name(&g.home.abbr, g.home.rank),
                    g.home_score
                ),
                &[time_left(g)],
            );
            (head, "Ranked team in action".into())
        }
        Reason::WpSwing => (
            swing_head(f)
                .map(|h| fit(&h, &[score_line(g), time_left(g)]))
                .unwrap_or_else(score_head),
            swing_words(f, "plays"),
        ),
        Reason::FavoriteTeam => (score_head(), "Your team is playing".into()),
        Reason::BigMoment => (score_head(), "Big moment on this stream".into()),
        Reason::Pinned => (
            fit(&score_line(g), &["you pinned this game".to_string()]),
            "Director paused for this tile · press Enter again or Esc to resume".into(),
        ),
        // Baseball reasons never reach a clocked game.
        Reason::WalkOff
        | Reason::LateHighLeverage
        | Reason::ExtraInnings
        | Reason::HighLeverage
        | Reason::TyingRunUp
        | Reason::NoHitter
        | Reason::BestAvailable => (score_head(), "Best game on the board right now".into()),
    }
}

/// Baseball captions: inning, outs, runners and count instead of down and distance.
fn build_baseball(
    reason: Reason,
    f: &CaptionFacts<'_>,
    b: &BaseballState,
) -> (String, String, Option<SpoilerSafe>) {
    let g = f.game;
    let inning = inning_words(g, b);
    let bat = b.half.batting();
    let matchup = format!("{} at {}", g.away.abbr, g.home.abbr);
    let count = (b.balls, b.strikes) != (0, 0);
    let count_words = format!("{}-{} count", b.balls, b.strikes);
    let mut safe_opt = vec![inning.clone()];
    if count {
        safe_opt.push(count_words.clone());
    }
    let batting_line = |side: Side| {
        format!(
            "{} batting · {} · {}",
            g.team(side).abbr,
            outs_words(b.outs),
            b.bases_words()
        )
    };
    let walk_off = |side: Side| {
        let need = (-g.margin(side)).max(0) as u8 + 1;
        if b.runners_on() >= need {
            "Walk-off chance: the winning run is on base".to_string()
        } else {
            "Walk-off chance: the winning run is at the plate".to_string()
        }
    };
    // Who represents what: the tying or go-ahead run at the plate, on base or on deck.
    let run_up = |side: Side| {
        let deficit = -g.margin(side);
        if deficit > 0 && i32::from(b.runners_on()) + 1 >= deficit {
            Some("The tying run is at the plate or on base".to_string())
        } else if deficit > 0 && i32::from(b.runners_on()) + 2 == deficit {
            Some("The tying run is on deck".to_string())
        } else if deficit == 0 {
            Some("The go-ahead run is at the plate".to_string())
        } else {
            None
        }
    };
    let quiet = |label: &str, ctx: &str| {
        (
            fit(&score_line(g), std::slice::from_ref(&inning)),
            ctx.to_string(),
            safe(
                label,
                format!("{matchup} · {inning}"),
                "Director thinks this one is worth a look",
            ),
        )
    };
    match (reason, bat) {
        (Reason::WalkOff, Some(side)) => (
            fit(
                &batting_line(side),
                &[margin_phrase(g, side), inning.clone()],
            ),
            walk_off(side),
            safe(
                reason.label(),
                fit(&batting_line(side), &safe_opt),
                "Every pitch matters from here",
            ),
        ),
        (
            Reason::LateHighLeverage
            | Reason::HighLeverage
            | Reason::TyingRunUp
            | Reason::CloseLate
            | Reason::ExtraInnings,
            Some(side),
        ) => {
            let ctx = if f.eval.has(Reason::WalkOff) {
                walk_off(side)
            } else if reason == Reason::ExtraInnings {
                "Extra innings: any run can decide it".to_string()
            } else {
                run_up(side)
                    .or_else(|| wp_line(f, side))
                    .unwrap_or_else(|| "A run could score on the next pitch".to_string())
            };
            let label = if reason == Reason::CloseLate {
                Reason::CloseLate.label()
            } else {
                "Big spot"
            };
            (
                fit(
                    &batting_line(side),
                    &[margin_phrase(g, side), inning.clone()],
                ),
                ctx,
                safe(
                    label,
                    fit(&batting_line(side), &safe_opt),
                    "Every pitch matters from here",
                ),
            )
        }
        (Reason::NoHitter, _) => {
            let (x, perfect) = f.hitless.unwrap_or((Side::Home, false));
            let field = &g.team(x.other()).abbr;
            let n = innings_batted(g, b, x);
            let kind = if perfect { "perfect game" } else { "no-hitter" };
            let mut opt = vec![];
            if bat == Some(x) {
                opt.push(format!(
                    "{} batting, {}",
                    g.team(x).abbr,
                    outs_words(b.outs)
                ));
            }
            opt.push(inning.clone());
            let ctx = if perfect {
                format!("No {} batter has reached base", g.team(x).abbr)
            } else {
                format!("{} has no hits", g.team(x).abbr)
            };
            let safe_head = match bat {
                Some(side) => format!(
                    "{} batting · {} · {inning}",
                    g.team(side).abbr,
                    outs_words(b.outs)
                ),
                None => format!("{matchup} · {inning}"),
            };
            (
                fit(&format!("{field} {kind} through {n}"), &opt),
                ctx,
                safe(
                    "Late innings",
                    safe_head,
                    "Director thinks this one is worth a look",
                ),
            )
        }
        (Reason::WpSwing, _) => (
            swing_head(f)
                .map(|h| fit(&h, &[score_line(g), inning.clone()]))
                .unwrap_or_else(|| fit(&score_line(g), std::slice::from_ref(&inning))),
            swing_words(f, "pitches"),
            safe(
                "Momentum swing",
                format!("{matchup} · {inning}"),
                "Something just changed in this game",
            ),
        ),
        (Reason::Upset, _) => {
            let ctx = match g.pregame.as_ref().map(|p| p.home_wp) {
                Some(h) => {
                    let dog = if h >= 0.5 { Side::Away } else { Side::Home };
                    let dog_wp = if dog == Side::Home { h } else { 1.0 - h };
                    format!(
                        "{} was {}% before first pitch · {inning}",
                        g.team(dog).abbr,
                        pct(dog_wp)
                    )
                }
                None => inning.clone(),
            };
            (
                upset_head(g, false),
                ctx,
                safe(
                    "Worth a look",
                    format!("{matchup} · {inning}"),
                    "Director thinks this one is worth a look",
                ),
            )
        }
        (Reason::Pinned, _) => (
            fit(&score_line(g), &["you pinned this game".to_string()]),
            "Director paused for this tile · press Enter again or Esc to resume".to_string(),
            safe(
                Reason::Pinned.label(),
                format!("{matchup} · you pinned this game"),
                "Director paused for this tile · press Enter again or Esc to resume",
            ),
        ),
        (Reason::FavoriteTeam, _) => quiet("Your team", "Your team is playing"),
        (Reason::Ranked, _) => quiet("Worth a look", "Ranked team in action"),
        _ => quiet("Worth a look", "Best game on the board right now"),
    }
}

/// Every run of digits in `s`.
fn numbers(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() {
            cur.push(c);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Accept a rephrased caption only if it keeps the reason, fits the length rule and uses no
/// number that the deterministic caption didn't already contain.
pub fn accept_rephrase(original: &Caption, candidate: &Caption) -> bool {
    if candidate.reason != original.reason
        || candidate.headline.chars().count() > HEADLINE_MAX
        || candidate.headline.trim().is_empty()
    {
        return false;
    }
    let allowed: Vec<String> = numbers(&format!("{} {}", original.headline, original.context));
    numbers(&format!("{} {}", candidate.headline, candidate.context))
        .iter()
        .all(|n| allowed.contains(n))
}

/// Apply an optional writer with validation; falls back to the deterministic caption.
pub fn with_writer(
    base: Caption,
    writer: Option<&dyn CaptionWriter>,
    facts: &CaptionFacts<'_>,
) -> Caption {
    match writer.and_then(|w| w.rephrase(&base, facts)) {
        // A rephrase never touches the spoiler-free wording, the content type or the reason text.
        Some(c) if accept_rephrase(&base, &c) => Caption {
            spoiler_safe: base.spoiler_safe.clone(),
            content: base.content,
            reason_text: base.reason_text.clone(),
            ..c
        },
        _ => base,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{cbb_game, game, soccer_at};
    use crate::model::{Pregame, WinProb};

    fn facts<'a>(g: &'a Game, e: &'a SituationEval) -> CaptionFacts<'a> {
        CaptionFacts {
            game: g,
            eval: e,
            content: ContentType::LiveGameplay,
            coming_up: false,
            favorite: false,
            feed_wp: g.win_prob.map(|w| w.home),
            swing: None,
            biggest_swing: false,
            hitless: None,
        }
    }

    fn rz() -> Game {
        let mut g = game("g");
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

    fn baseball(f: impl FnOnce(&mut Game, &mut BaseballState)) -> Game {
        let mut g = crate::model::test_support::baseball_game("b");
        let mut b = g.baseball.take().unwrap();
        f(&mut g, &mut b);
        g.situation.possession = b.half.batting();
        g.baseball = Some(b);
        g
    }

    #[test]
    fn red_zone_caption_matches_the_mockup_headline_and_uses_feed_wp_only() {
        let g = rz();
        let e = SituationEval::default();
        let c = build(Reason::GoalToGo, &facts(&g, &e));
        assert_eq!(
            c.headline,
            "CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left"
        );
        assert_eq!(c.context, "CWT win prob 65%");
        assert_eq!(c.kicker, "Why we're here");
        assert_eq!(c.reason_label, "Goal to go");
        assert_eq!(c.reason_text, "Live — CWT goal to go");
        // No feed probability: no number is invented.
        let mut f = facts(&g, &e);
        f.feed_wp = None;
        assert_eq!(build(Reason::RedZone, &f).context, "Scoring chance");
    }

    #[test]
    fn two_minute_drill_highlight_and_coming_up() {
        let mut g = rz();
        g.situation.goal_to_go = false;
        g.situation.down = Some(3);
        g.situation.distance = Some(6);
        g.situation.yards_to_goal = Some(12);
        let e = SituationEval::default();
        let mut f = facts(&g, &e);
        f.content = ContentType::HighlightOrReplay;
        f.favorite = true;
        let c = build(Reason::TwoMinuteDrill, &f);
        assert_eq!(c.headline, "CWT 3rd & 6 at the IWS 12 · down 3 · 2:11 left");
        assert_eq!(
            c.reason_text,
            "Highlight — CWT two-minute drill (your team)"
        );
        assert_eq!(c.content, ContentType::HighlightOrReplay);
        f.coming_up = true;
        let c = build(Reason::TwoMinuteDrill, &f);
        assert_eq!(c.context, "Coming up on this stream: Two-minute drill");
        assert!(c.reason_text.ends_with("· coming up"));
    }

    #[test]
    fn close_late_own_territory_and_midfield() {
        let mut g = rz();
        g.situation.goal_to_go = false;
        g.situation.down = Some(3);
        g.situation.distance = Some(4);
        g.situation.yards_to_goal = Some(50);
        g.clock_secs = 108;
        g.win_prob = Some(WinProb::new(0.54));
        let e = SituationEval::default();
        let c = build(Reason::CloseLate, &facts(&g, &e));
        assert_eq!(c.headline, "CWT 3rd & 4 at midfield · down 3 · 1:48 left");
        assert_eq!(c.context, "Win prob within 4 pts of 50% · CWT 46%");
        g.situation.yards_to_goal = Some(62);
        g.win_prob = None;
        let c = build(Reason::CloseLate, &facts(&g, &e));
        assert!(c.headline.contains("at own 38"), "{}", c.headline);
        assert_eq!(c.context, "One-score game, late");
    }

    #[test]
    fn upset_caption_uses_names_and_spread() {
        let mut g = game("u");
        g.home.name = "Lakeshire".into();
        g.home.abbr = "LKS".into();
        g.away.name = "Ember Ridge".into();
        g.away.abbr = "ERU".into();
        g.away.rank = Some(6);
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
        let e = SituationEval::default();
        let c = build(Reason::Upset, &facts(&g, &e));
        assert_eq!(
            c.headline,
            "Lakeshire, a 24-pt underdog, leads #6 Ember Ridge 17–10"
        );
    }

    #[test]
    fn wp_swing_caption_needs_feed_points() {
        let mut g = rz();
        g.period = 3;
        g.clock_secs = 200;
        g.home_score = 24;
        g.away_score = 24;
        g.win_prob = Some(WinProb::new(0.55));
        let e = SituationEval::default();
        let mut f = facts(&g, &e);
        f.swing = Some(Swing {
            abs: 0.24,
            home_delta: 0.24,
        });
        f.biggest_swing = true;
        let c = build(Reason::WpSwing, &f);
        assert_eq!(
            c.headline,
            "IWS win prob 31% → 55% · CWT 24 – IWS 24 · 3:20 left in the 3rd"
        );
        assert_eq!(c.context, "Biggest win-prob swing on the slate right now");
    }

    #[test]
    fn pinned_and_hockey_and_basketball_captions() {
        let g = rz();
        let e = SituationEval::default();
        let c = build(Reason::Pinned, &facts(&g, &e));
        assert_eq!(c.headline, "CWT 17 – IWS 20 · you pinned this game");
        assert_eq!(c.reason_label, "Pinned by you");
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.period = 5;
        h.home_score = 2;
        h.away_score = 2;
        let c = build(Reason::Shootout, &facts(&h, &e));
        assert_eq!(c.headline, "CWT 2 – IWS 2 · shootout");
        let mut b = game("b");
        b.sport = Sport::Basketball;
        b.period = 4;
        b.clock_secs = 18;
        b.home_score = 101;
        b.away_score = 99;
        b.situation.possession = Some(Side::Away);
        let c = build(Reason::LastShot, &facts(&b, &e));
        assert_eq!(c.context, "CWT has the ball, down 2");
    }

    fn bot8() -> Game {
        baseball(|g, b| {
            g.period = 8;
            g.away_score = 4;
            g.home_score = 3;
            g.win_prob = Some(WinProb::new(0.46));
            b.half = InningHalf::Bottom;
            b.outs = 1;
            b.balls = 2;
            b.strikes = 1;
            b.on_second = true;
            b.on_third = true;
        })
    }

    #[test]
    fn baseball_big_spot_caption_and_its_spoiler_free_twin() {
        let g = bot8();
        let e = SituationEval::default();
        let c = build(Reason::LateHighLeverage, &facts(&g, &e));
        assert_eq!(
            c.headline,
            "LKS batting · 1 out · runners on 2nd & 3rd · down 1 · Bot 8th"
        );
        assert_eq!(c.context, "The tying run is at the plate or on base");
        let safe = c.spoiler_safe.as_ref().unwrap();
        assert_eq!(safe.reason_label, "Big spot");
        for text in [&safe.headline, &safe.context, &safe.reason_label] {
            assert!(!text.contains("down") && !text.contains('%'), "{text}");
            assert!(!text.contains('4') && !text.contains("3–"), "{text}");
        }
    }

    #[test]
    fn walk_off_and_no_hit_captions() {
        let g = baseball(|g, b| {
            g.period = 9;
            g.away_score = 2;
            g.home_score = 2;
            b.half = InningHalf::Bottom;
            b.outs = 2;
            b.on_second = true;
        });
        let e = SituationEval::default();
        let c = build(Reason::WalkOff, &facts(&g, &e));
        assert_eq!(
            c.headline,
            "LKS batting · 2 outs · runner on 2nd · tied · Bot 9th"
        );
        assert_eq!(c.context, "Walk-off chance: the winning run is on base");
        assert_eq!(
            c.spoiler_safe.unwrap().context,
            "Every pitch matters from here"
        );

        let nh = baseball(|g, b| {
            g.period = 8;
            g.away_score = 2;
            b.half = InningHalf::Bottom;
            b.outs = 1;
            b.away_hits = 6;
        });
        let mut f = facts(&nh, &e);
        f.hitless = Some((Side::Home, true));
        let c = build(Reason::NoHitter, &f);
        assert_eq!(
            c.headline,
            "ERU perfect game through 7 · LKS batting, 1 out · Bot 8th"
        );
        assert_eq!(c.context, "No LKS batter has reached base");
        let safe = c.spoiler_safe.unwrap();
        assert!(!safe.headline.contains("perfect") && !safe.headline.contains("hit"));
        assert_eq!(time_left(&nh), "Bot 8th");
    }

    #[test]
    fn a_baseball_upset_names_the_pregame_odds_not_a_point_spread() {
        let mut g = bot8();
        g.pregame = Some(Pregame {
            game_id: "b".into(),
            home_wp: 0.7,
            spread: Some(-1.5),
            season_type: None,
        });
        let e = SituationEval::default();
        let c = build(Reason::Upset, &facts(&g, &e));
        assert_eq!(c.headline, "Underdog Ember Ridge leads Lakeshire 4–3");
        assert_eq!(c.context, "ERU was 30% before first pitch · Bot 8th");
    }

    #[test]
    fn football_captions_have_no_spoiler_free_twin() {
        let g = rz();
        let e = SituationEval::default();
        assert!(build(Reason::RedZone, &facts(&g, &e))
            .spoiler_safe
            .is_none());
    }

    #[test]
    fn headlines_never_exceed_70_chars() {
        let mut g = rz();
        g.away.abbr = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".into();
        g.home.abbr = "ZYXWVUTSRQPONMLKJIHGFEDCBA".into();
        g.away.name = "A Very Long Fictional University Of Somewhere Far".into();
        g.home.name = "Another Extremely Long Fictional College Name".into();
        g.pregame = Some(Pregame {
            game_id: "g".into(),
            home_wp: 0.1,
            spread: Some(21.0),
            season_type: None,
        });
        let e = SituationEval::default();
        let mut f = facts(&g, &e);
        f.swing = Some(Swing {
            abs: 0.3,
            home_delta: 0.3,
        });
        let b = bot8();
        for r in Reason::ALL {
            for game in [&g, &b] {
                let mut ff = f;
                ff.game = game;
                let c = build(r, &ff);
                assert!(
                    c.headline.chars().count() <= HEADLINE_MAX,
                    "{r:?}: {}",
                    c.headline
                );
                assert!(!c.headline.is_empty() && !c.context.is_empty(), "{r:?}");
            }
        }
    }

    struct Inventive;
    impl CaptionWriter for Inventive {
        fn rephrase(&self, c: &Caption, _f: &CaptionFacts<'_>) -> Option<Caption> {
            Some(Caption {
                headline: format!("{} with 99 yards of momentum", c.headline),
                ..c.clone()
            })
        }
    }

    struct Polite;
    impl CaptionWriter for Polite {
        fn rephrase(&self, c: &Caption, _f: &CaptionFacts<'_>) -> Option<Caption> {
            Some(Caption {
                headline: "CWT goal-to-go at the IWS 4, down 3 with 2:11 left".into(),
                ..c.clone()
            })
        }
    }

    #[test]
    fn writer_cannot_invent_numbers() {
        let g = rz();
        let e = SituationEval::default();
        let f = facts(&g, &e);
        let base = build(Reason::GoalToGo, &f);
        assert_eq!(with_writer(base.clone(), Some(&Inventive), &f), base);
        let ok = with_writer(base.clone(), Some(&Polite), &f);
        assert_eq!(
            ok.headline,
            "CWT goal-to-go at the IWS 4, down 3 with 2:11 left"
        );
        assert_eq!(with_writer(base.clone(), None, &f), base);
    }

    #[test]
    fn soccer_and_college_basketball_say_minutes_and_halves() {
        let mut s = soccer_at("s", 67);
        s.home_score = 1;
        s.away_score = 1;
        assert_eq!(time_left(&s), "67'");
        let e = SituationEval {
            close: true,
            late: true,
            close_late: true,
            ..Default::default()
        };
        let c = build(Reason::CloseLate, &facts(&s, &e));
        assert_eq!(c.headline, "MDW 1 – HBR 1 · 67'");
        assert_eq!(c.context, "Level, late");
        let mut added = soccer_at("s", 90);
        added.soccer.as_mut().unwrap().added_secs = 150;
        assert_eq!(time_left(&added), "90+3'");
        let mut et = soccer_at("s", 90);
        et.period = 3;
        et.clock_secs = 600;
        assert_eq!(time_left(&et), "95' in extra time");
        let c = build(Reason::Overtime, &facts(&et, &e));
        assert_eq!(c.context, "Extra time: one goal can decide it");
        et.period = 5;
        assert_eq!(time_left(&et), "shootout");
        let mut c = cbb_game("c");
        c.clock_secs = 495;
        assert_eq!(time_left(&c), "8:15 left in the 1st half");
        c.period = 2;
        assert_eq!(time_left(&c), "8:15 left");
        c.period = 3;
        assert_eq!(time_left(&c), "in OT");
    }
}
