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
use crate::model::{Game, Side};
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

fn ordinal(n: u8) -> String {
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
pub fn time_left(g: &Game) -> String {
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

/// Build the deterministic caption for `reason`.
pub fn build(reason: Reason, f: &CaptionFacts<'_>) -> Caption {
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
    };
    Caption {
        reason,
        reason_label: reason.label().to_string(),
        kicker: KICKER.to_string(),
        headline,
        context,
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
        Some(c) if accept_rephrase(&base, &c) => c,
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
