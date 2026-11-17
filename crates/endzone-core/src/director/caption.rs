//! Deterministic "Why we're here" captions.
//!
//! Structure (UI NOTES "The director caption"):
//! 1. Kicker: reason chip + fixed "Why we're here".
//! 2. Headline: ≤ 70 chars, leads with the team abbreviation, includes down & distance or score
//!    plus time left.
//! 3. Context: lock state, a stat, or what happens next.
//!
//! Numbers come from data only. [`CaptionWriter`] is an optional hook for a later phrasing pass;
//! [`accept_rephrase`] rejects any rewrite that introduces a number the data didn't have or
//! breaks the length rule. Nothing in this crate calls an LLM.

use super::signals::{current_home_wp, Signals};
use super::Reason;
use crate::model::{BaseballState, Game, InningHalf, Side};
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
    /// Same card without scores, margins or win probability, for spoiler-free mode. Baseball
    /// captions carry one; older snapshots and football captions don't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spoiler_safe: Option<SpoilerSafe>,
}

/// Spoiler-free wording of a caption.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpoilerSafe {
    pub reason_label: String,
    pub headline: String,
    pub context: String,
}

/// Facts available to the caption builder.
#[derive(Debug, Clone, Copy)]
pub struct CaptionFacts<'a> {
    pub game: &'a Game,
    pub signals: &'a Signals,
    /// Red-zone lock currently engaged for this game.
    pub lock_on: bool,
    /// This game has the largest WP swing on the slate.
    pub biggest_swing: bool,
    /// Scoring team's WP before → after the latest score, if known.
    pub score_wp: Option<(f32, f32)>,
    /// Side that scored last (for "Just scored").
    pub scoring_side: Option<Side>,
    /// Points of the last score (6 for a TD before the try, 3 FG, 2 safety).
    pub score_kind: Option<&'static str>,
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

/// Time-left phrase: Q4 "2:11 left"; earlier "8:15 left in the 3rd"; OT "in OT".
/// Baseball: the inning, "Bot 8th".
pub fn time_left(g: &Game) -> String {
    if let Some(b) = g.diamond() {
        return inning_words(g, b);
    }
    let n = g.sport.periods();
    if g.period > n {
        return "in OT".into();
    }
    if g.period == n {
        format!("{} left", clock(g.clock_secs))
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
    let m = g.margin(side);
    match m {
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

/// Baseball captions: inning, outs, runners and count instead of down and distance.
fn build_baseball(reason: Reason, f: &CaptionFacts<'_>, b: &BaseballState) -> Caption {
    let g = f.game;
    let sig = f.signals;
    let inning = inning_words(g, b);
    let bat = b.half.batting();
    let home_wp = current_home_wp(g);
    let wp_of = |side: Side| {
        pct(if side == Side::Home {
            home_wp
        } else {
            1.0 - home_wp
        })
    };
    let matchup = format!("{} at {}", g.away.abbr, g.home.abbr);
    let at_bat = |side: Side| {
        format!(
            "{} {}, {}",
            g.team(side).abbr,
            b.bases_words(),
            outs_words(b.outs)
        )
    };
    let count = (b.balls, b.strikes) != (0, 0);
    let count_words = format!("{}-{} count", b.balls, b.strikes);
    let walk_off = || {
        bat.map(|side| {
            let need = (-g.margin(side)).max(0) as u8 + 1;
            if b.runners_on() >= need {
                "Walk-off chance: the winning run is on base".to_string()
            } else {
                "Walk-off chance: the winning run is at the plate".to_string()
            }
        })
    };
    let (headline, context, spoiler_safe) = match reason {
        Reason::ScoringPosition | Reason::RedZone => {
            let side = bat.unwrap_or(Side::Away);
            let head = fit(&at_bat(side), &[margin_phrase(g, side), inning.clone()]);
            let ctx = if sig.walk_off > 0.0 {
                walk_off().unwrap_or_default()
            } else if f.lock_on {
                "Scoring-position lock on: director stays until the inning ends or a run scores"
                    .to_string()
            } else {
                format!("{} win prob {}%", g.team(side).abbr, wp_of(side))
            };
            let safe_ctx = if f.lock_on {
                "Scoring-position lock on: director stays until the inning ends or a run scores"
            } else {
                "A run could score on the next pitch"
            };
            let mut safe_opt = vec![inning.clone()];
            if count {
                safe_opt.push(count_words.clone());
            }
            (
                head,
                ctx,
                safe(
                    Reason::ScoringPosition.label(),
                    fit(&at_bat(side), &safe_opt),
                    safe_ctx,
                ),
            )
        }
        Reason::CloseLate => match bat {
            Some(side) => {
                let req = format!(
                    "{} batting · {} · {}",
                    g.team(side).abbr,
                    outs_words(b.outs),
                    b.bases_words()
                );
                let head = fit(&req, &[margin_phrase(g, side), inning.clone()]);
                let deficit = -g.margin(side);
                let ctx = if sig.walk_off > 0.0 {
                    walk_off().unwrap_or_default()
                } else if deficit > 0 && i32::from(b.runners_on()) + 1 >= deficit {
                    "The tying run is at the plate".to_string()
                } else if deficit > 0 && i32::from(b.runners_on()) + 2 == deficit {
                    "The tying run is on deck".to_string()
                } else if deficit == 0 {
                    "The go-ahead run is at the plate".to_string()
                } else {
                    format!("{} win prob {}%", g.team(side).abbr, wp_of(side))
                };
                let mut safe_opt = vec![inning.clone()];
                if count {
                    safe_opt.push(count_words.clone());
                }
                (
                    head,
                    ctx,
                    safe(
                        Reason::CloseLate.label(),
                        fit(&req, &safe_opt),
                        "Every pitch matters from here",
                    ),
                )
            }
            None => (
                fit(&score_line(g), std::slice::from_ref(&inning)),
                format!("{} win prob {}%", g.home.abbr, wp_of(Side::Home)),
                safe(
                    Reason::CloseLate.label(),
                    format!("{matchup} · {inning}"),
                    "Between innings",
                ),
            ),
        },
        Reason::NoHitter => {
            let x = sig.hitless_side.unwrap_or(Side::Home);
            let field = &g.team(x.other()).abbr;
            let n = innings_batted(g, b, x);
            let kind = if sig.is_perfect {
                "perfect game"
            } else {
                "no-hitter"
            };
            let mut opt = vec![];
            if bat == Some(x) {
                opt.push(format!(
                    "{} batting, {}",
                    g.team(x).abbr,
                    outs_words(b.outs)
                ));
            }
            opt.push(inning.clone());
            let head = fit(&format!("{field} {kind} through {n}"), &opt);
            let ctx = if sig.is_perfect {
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
                head,
                ctx,
                safe(
                    "Late innings",
                    safe_head,
                    "Director thinks this one is worth a look",
                ),
            )
        }
        Reason::WpSwing => {
            let rose_home = sig.swing_home_delta >= 0.0;
            let side = if rose_home { Side::Home } else { Side::Away };
            let now_wp = if rose_home { home_wp } else { 1.0 - home_wp };
            let before = (now_wp - sig.swing_abs).clamp(0.0, 1.0);
            let head = fit(
                &format!(
                    "{} win prob {}% → {}%",
                    g.team(side).abbr,
                    pct(before),
                    pct(now_wp)
                ),
                &[score_line(g), inning.clone()],
            );
            let ctx = if f.biggest_swing {
                "Biggest win-prob swing on the slate right now".to_string()
            } else {
                format!(
                    "Win prob moved {} pts in the last few pitches",
                    pct(sig.swing_abs)
                )
            };
            (
                head,
                ctx,
                safe(
                    "Momentum swing",
                    format!("{matchup} · {inning}"),
                    "Something just changed in this game",
                ),
            )
        }
        Reason::Upset => {
            // Baseball has no point spread: name the underdog by its pregame win
            // probability instead of "N-pt underdog".
            let pre = g.pregame.as_ref().map(|p| p.home_wp);
            let dog = match pre {
                Some(h) if h >= 0.5 => Side::Away,
                _ => Side::Home,
            };
            let fav = dog.other();
            let verb = match g.margin(dog) {
                m if m > 0 => "leads",
                0 => "is tied with",
                _ => "is hanging with",
            };
            let scores = format!("{}–{}", g.score(dog), g.score(fav));
            let full = format!(
                "Underdog {} {verb} {} {scores}",
                g.team(dog).name,
                g.team(fav).name
            );
            let head = if full.chars().count() <= HEADLINE_MAX {
                full
            } else {
                truncate(&format!(
                    "Underdog {} {verb} {} {scores}",
                    g.team(dog).abbr,
                    g.team(fav).abbr
                ))
            };
            let ctx = match pre {
                Some(h) => {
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
                head,
                ctx,
                safe(
                    "Worth a look",
                    format!("{matchup} · {inning}"),
                    "Director thinks this one is worth a look",
                ),
            )
        }
        Reason::JustScored => {
            let side = f.scoring_side.or(bat).unwrap_or(Side::Away);
            let abbr = &g.team(side).abbr;
            let lead = match g.margin(side) {
                m if m > 0 => format!("now leads {}–{}", g.score(side), g.score(side.other())),
                0 => format!("ties it {}–{}", g.score(side), g.score(side.other())),
                _ => format!("trails {}–{}", g.score(side), g.score(side.other())),
            };
            let mut opt = vec![lead];
            if let Some((bf, af)) = f.score_wp {
                opt.push(format!("win prob {}% → {}%", pct(bf), pct(af)));
            }
            let what = f.score_kind.unwrap_or("Run");
            (
                fit(&format!("{what} {abbr}"), &opt),
                "Look-in on the run, then the director moves on".to_string(),
                safe(
                    "Worth a look",
                    format!("{matchup} · {inning}"),
                    "Director is checking in on this game",
                ),
            )
        }
        Reason::Pinned => (
            fit(&score_line(g), &["you pinned this game".to_string()]),
            "Director paused for this tile · press Enter again or Esc to resume".to_string(),
            safe(
                Reason::Pinned.label(),
                format!("{matchup} · you pinned this game"),
                "Director paused for this tile · press Enter again or Esc to resume",
            ),
        ),
    };
    Caption {
        reason,
        reason_label: reason.label().to_string(),
        kicker: KICKER.to_string(),
        headline,
        context,
        spoiler_safe,
    }
}

/// Build the deterministic caption for `reason`.
pub fn build(reason: Reason, f: &CaptionFacts<'_>) -> Caption {
    if let Some(b) = f.game.diamond() {
        return build_baseball(reason, f, b);
    }
    let (headline, context) = build_generic(reason, f);
    Caption {
        reason,
        reason_label: reason.label().to_string(),
        kicker: KICKER.to_string(),
        headline,
        context,
        spoiler_safe: None,
    }
}

/// Football (and other clocked sports) wording: down and distance, score and time left.
fn build_generic(reason: Reason, f: &CaptionFacts<'_>) -> (String, String) {
    let g = f.game;
    let offense = g.situation.possession.unwrap_or(Side::Away);
    let home_wp = current_home_wp(g);
    let (headline, context) = match reason {
        Reason::RedZone => {
            let head = fit(
                &situation_head(g, offense),
                &[margin_phrase(g, offense), time_left(g)],
            );
            let ctx = if f.lock_on {
                "Red-zone lock on: director won't cut away mid-drive".to_string()
            } else {
                format!(
                    "{} win prob {}%",
                    g.team(offense).abbr,
                    pct(if offense == Side::Home {
                        home_wp
                    } else {
                        1.0 - home_wp
                    })
                )
            };
            (head, ctx)
        }
        Reason::CloseLate => {
            let head = fit(
                &situation_head(g, offense),
                &[margin_phrase(g, offense), time_left(g)],
            );
            let pts = ((home_wp - 0.5).abs() * 100.0).round() as u32;
            let wp = pct(if offense == Side::Home {
                home_wp
            } else {
                1.0 - home_wp
            });
            let ctx = if pts <= 10 {
                format!(
                    "Win prob within {pts} pts of 50% · {} {wp}%",
                    g.team(offense).abbr
                )
            } else {
                format!("{} win prob {wp}%", g.team(offense).abbr)
            };
            (head, ctx)
        }
        Reason::WpSwing => {
            // Swing from the perspective of the team whose WP rose.
            let rose_home = f.signals.swing_home_delta >= 0.0;
            let side = if rose_home { Side::Home } else { Side::Away };
            let now_wp = if rose_home { home_wp } else { 1.0 - home_wp };
            let before = (now_wp - f.signals.swing_abs).clamp(0.0, 1.0);
            let head = fit(
                &format!(
                    "{} win prob {}% → {}%",
                    g.team(side).abbr,
                    pct(before),
                    pct(now_wp)
                ),
                &[score_line(g), time_left(g)],
            );
            let ctx = if f.biggest_swing {
                "Biggest win-prob swing on the slate right now".to_string()
            } else {
                format!(
                    "Win prob moved {} pts in the last few plays",
                    pct(f.signals.swing_abs)
                )
            };
            (head, ctx)
        }
        Reason::Upset => {
            let dog = g
                .pregame
                .as_ref()
                .map(|p| {
                    if p.home_wp < 0.5 {
                        Side::Home
                    } else {
                        Side::Away
                    }
                })
                .unwrap_or(Side::Home);
            let fav = dog.other();
            let spread = g
                .pregame
                .as_ref()
                .and_then(|p| p.spread)
                .map(|s| s.abs().round() as u32);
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
            let head = if full.chars().count() <= HEADLINE_MAX {
                full
            } else {
                truncate(&long(
                    &g.team(dog).abbr,
                    &ranked_name(&g.team(fav).abbr, g.team(fav).rank),
                ))
            };
            let ctx = match down_distance(g) {
                Some(dd) => format!(
                    "{} at {} · {}",
                    dd,
                    spot(g, offense).unwrap_or_default(),
                    time_left(g)
                ),
                None => time_left(g),
            };
            (head, ctx)
        }
        Reason::JustScored => {
            let side = f.scoring_side.unwrap_or(offense);
            let abbr = &g.team(side).abbr;
            let what = f.score_kind.unwrap_or("Score");
            let lead = match g.margin(side) {
                m if m > 0 => format!("now leads {}–{}", g.score(side), g.score(side.other())),
                0 => format!("ties it {}–{}", g.score(side), g.score(side.other())),
                _ => format!("trails {}–{}", g.score(side), g.score(side.other())),
            };
            let mut opt = vec![lead];
            if let Some((b, a)) = f.score_wp {
                opt.push(format!("win prob {}% → {}%", pct(b), pct(a)));
            }
            let head = fit(&format!("{what} {abbr}"), &opt);
            (
                head,
                "Look-in through the try, then the director moves on".to_string(),
            )
        }
        Reason::Pinned => (
            fit(&score_line(g), &["you pinned this game".to_string()]),
            "Director paused for this tile · press Enter again or Esc to resume".to_string(),
        ),
        // Baseball reasons never reach a clocked game; fall back to the score and time.
        Reason::ScoringPosition | Reason::NoHitter => (
            fit(&score_line(g), &[time_left(g)]),
            format!(
                "{} win prob {}%",
                g.team(offense).abbr,
                pct(if offense == Side::Home {
                    home_wp
                } else {
                    1.0 - home_wp
                })
            ),
        ),
    };
    (headline, context)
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
        // A rephrase never touches the spoiler-free wording.
        Some(c) if accept_rephrase(&base, &c) => Caption {
            spoiler_safe: base.spoiler_safe.clone(),
            ..c
        },
        _ => base,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::game;
    use crate::model::{Pregame, WinProb};

    fn facts<'a>(g: &'a Game, s: &'a Signals) -> CaptionFacts<'a> {
        CaptionFacts {
            game: g,
            signals: s,
            lock_on: false,
            biggest_swing: false,
            score_wp: None,
            scoring_side: None,
            score_kind: None,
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
    fn scoring_position_caption_and_its_spoiler_free_twin() {
        let g = bot8();
        let s = Signals {
            scoring_position: 0.8,
            ..Signals::default()
        };
        let c = build(Reason::ScoringPosition, &facts(&g, &s));
        assert_eq!(c.reason_label, "Scoring position");
        assert_eq!(
            c.headline,
            "LKS runners on 2nd & 3rd, 1 out · down 1 · Bot 8th"
        );
        assert_eq!(c.context, "LKS win prob 46%");
        let safe = c.spoiler_safe.as_ref().unwrap();
        assert_eq!(
            safe.headline,
            "LKS runners on 2nd & 3rd, 1 out · Bot 8th · 2-1 count"
        );
        for text in [&safe.headline, &safe.context, &safe.reason_label] {
            assert!(!text.contains("down") && !text.contains('%'), "{text}");
            assert!(!text.contains("4") && !text.contains("3–"), "{text}");
        }
        let mut f = facts(&g, &s);
        f.lock_on = true;
        assert!(build(Reason::ScoringPosition, &f)
            .context
            .starts_with("Scoring-position lock on"));
    }

    #[test]
    fn a_baseball_upset_names_the_pregame_odds_not_a_point_spread() {
        let mut g = bot8();
        g.pregame = Some(Pregame {
            game_id: "b".into(),
            home_wp: 0.7,
            spread: Some(-1.5),
        });
        let c = build(Reason::Upset, &facts(&g, &Signals::default()));
        assert_eq!(c.headline, "Underdog Ember Ridge leads Lakeshire 4–3");
        assert_eq!(c.context, "ERU was 30% before first pitch · Bot 8th");
        assert!(!c.headline.contains("pt underdog"));
        let safe = c.spoiler_safe.unwrap();
        assert!(!safe.headline.contains('4') && !safe.context.contains('%'));
    }

    #[test]
    fn walk_off_and_close_late_captions() {
        let g = baseball(|g, b| {
            g.period = 9;
            g.away_score = 2;
            g.home_score = 2;
            b.half = InningHalf::Bottom;
            b.outs = 2;
            b.on_second = true;
        });
        let s = Signals {
            walk_off: 0.8,
            is_close_and_late: true,
            ..Signals::default()
        };
        let c = build(Reason::CloseLate, &facts(&g, &s));
        assert_eq!(
            c.headline,
            "LKS batting · 2 outs · runner on 2nd · tied · Bot 9th"
        );
        assert_eq!(c.context, "Walk-off chance: the winning run is on base");
        assert_eq!(
            c.spoiler_safe.unwrap().context,
            "Every pitch matters from here"
        );
        let mut down = g.clone();
        down.away_score = 4;
        down.baseball.as_mut().unwrap().on_second = false;
        let quiet = Signals::default();
        assert_eq!(
            build(Reason::CloseLate, &facts(&down, &quiet)).context,
            "The tying run is on deck"
        );
        down.baseball.as_mut().unwrap().on_first = true;
        assert_eq!(
            build(Reason::CloseLate, &facts(&down, &quiet)).context,
            "The tying run is at the plate"
        );
    }

    #[test]
    fn no_hit_and_run_captions() {
        let g = baseball(|g, b| {
            g.period = 8;
            g.away_score = 2;
            b.half = InningHalf::Bottom;
            b.outs = 1;
            b.away_hits = 6;
        });
        let s = Signals {
            no_hitter: 0.9,
            is_perfect: true,
            hitless_side: Some(Side::Home),
            ..Signals::default()
        };
        let c = build(Reason::NoHitter, &facts(&g, &s));
        assert_eq!(
            c.headline,
            "ERU perfect game through 7 · LKS batting, 1 out · Bot 8th"
        );
        assert_eq!(c.context, "No LKS batter has reached base");
        let safe = c.spoiler_safe.unwrap();
        assert_eq!(safe.reason_label, "Late innings");
        assert!(!safe.headline.contains("perfect") && !safe.headline.contains("hit"));
        let mut f = facts(&g, &s);
        f.scoring_side = Some(Side::Away);
        f.score_kind = Some("Run");
        let run = build(Reason::JustScored, &f);
        assert_eq!(run.headline, "Run ERU · now leads 2–0");
        assert_eq!(
            run.context,
            "Look-in on the run, then the director moves on"
        );
        assert_eq!(time_left(&g), "Bot 8th");
    }

    #[test]
    fn football_captions_have_no_spoiler_free_twin() {
        let g = rz();
        let s = Signals::default();
        assert!(build(Reason::RedZone, &facts(&g, &s))
            .spoiler_safe
            .is_none());
    }

    #[test]
    fn red_zone_caption_matches_mockup() {
        let g = rz();
        let s = Signals::default();
        let mut f = facts(&g, &s);
        f.lock_on = true;
        let c = build(Reason::RedZone, &f);
        assert_eq!(
            c.headline,
            "CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left"
        );
        assert_eq!(
            c.context,
            "Red-zone lock on: director won't cut away mid-drive"
        );
        assert_eq!(c.kicker, "Why we're here");
        assert_eq!(c.reason_label, "Red zone");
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
        let s = Signals::default();
        let c = build(Reason::CloseLate, &facts(&g, &s));
        assert_eq!(c.headline, "CWT 3rd & 4 at midfield · down 3 · 1:48 left");
        assert_eq!(c.context, "Win prob within 4 pts of 50% · CWT 46%");
        g.situation.yards_to_goal = Some(62);
        let c = build(Reason::CloseLate, &facts(&g, &s));
        assert!(c.headline.contains("at own 38"), "{}", c.headline);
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
        });
        let s = Signals::default();
        let c = build(Reason::Upset, &facts(&g, &s));
        assert_eq!(
            c.headline,
            "Lakeshire, a 24-pt underdog, leads #6 Ember Ridge 17–10"
        );
    }

    #[test]
    fn just_scored_caption() {
        let mut g = rz();
        g.away_score = 23;
        let s = Signals::default();
        let mut f = facts(&g, &s);
        f.scoring_side = Some(Side::Away);
        f.score_kind = Some("Touchdown");
        f.score_wp = Some((0.65, 0.88));
        let c = build(Reason::JustScored, &f);
        assert_eq!(
            c.headline,
            "Touchdown CWT · now leads 23–20 · win prob 65% → 88%"
        );
    }

    #[test]
    fn wp_swing_caption() {
        let mut g = rz();
        g.period = 3;
        g.clock_secs = 200;
        g.home_score = 24;
        g.away_score = 24;
        g.win_prob = Some(WinProb::new(0.55));
        let s = Signals {
            swing_abs: 0.24,
            swing_home_delta: 0.24,
            ..Default::default()
        };
        let mut f = facts(&g, &s);
        f.biggest_swing = true;
        let c = build(Reason::WpSwing, &f);
        assert_eq!(
            c.headline,
            "IWS win prob 31% → 55% · CWT 24 – IWS 24 · 3:20 left in the 3rd"
        );
        assert_eq!(c.context, "Biggest win-prob swing on the slate right now");
    }

    #[test]
    fn pinned_caption() {
        let g = rz();
        let s = Signals::default();
        let c = build(Reason::Pinned, &facts(&g, &s));
        assert_eq!(c.headline, "CWT 17 – IWS 20 · you pinned this game");
        assert_eq!(c.reason_label, "Pinned by you");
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
        });
        let s = Signals {
            swing_abs: 0.3,
            ..Default::default()
        };
        for r in Reason::ALL {
            let c = build(r, &facts(&g, &s));
            assert!(
                c.headline.chars().count() <= HEADLINE_MAX,
                "{r:?}: {}",
                c.headline
            );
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
        let s = Signals::default();
        let f = facts(&g, &s);
        let base = build(Reason::RedZone, &f);
        assert_eq!(with_writer(base.clone(), Some(&Inventive), &f), base);
        let ok = with_writer(base.clone(), Some(&Polite), &f);
        assert_eq!(
            ok.headline,
            "CWT goal-to-go at the IWS 4, down 3 with 2:11 left"
        );
        assert_eq!(with_writer(base.clone(), None, &f), base);
    }
}
