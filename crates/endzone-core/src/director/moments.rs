//! Big moments (ADR-011, 2026-11-23; exciting plays ez-048): the scoring plays, lead
//! changes and other high-impact plays the director cuts to, read from the slate's score
//! log, play-by-play and last-play text.
//!
//! The FeatureScore ranks *situations* (a drive in the red zone, a close game late). A score is
//! not a situation, and the dead ball after it switches the scoring game's own triggers off, so
//! without this module a touchdown in a game that is not featured never moved the director.
//! Here every logged score is classified per sport and given a tier:
//!
//! | Tier | Football | Hockey | Baseball | Basketball |
//! |---|---|---|---|---|
//! | 1 decisive | go-ahead or tying score in OT or the final 2:00; a turnover, blocked kick or safety in that window | any overtime goal; go-ahead or tying goal in the late window | walk-off; go-ahead or tying run from the 9th | go-ahead or tying basket in the final 2:00 |
//! | 2 | any other touchdown; any go-ahead or tying score; interception, fumble, blocked kick, turnover on downs | any other goal | home run; go-ahead or tying run; triple play | go-ahead or tying basket in the late window |
//! | 3 | field goal, safety; big sack, 4th-down stop, explosive play | — | a run late in a close game | — |
//!
//! Soccer also treats a red card as a tier-2 moment. Anything else (a basket that doesn't
//! change the lead, an early run that doesn't, a routine sack) is not a big moment. Pure
//! functions of the slate: no clock, no randomness.

use super::config::DirectorConfig;
use crate::data::slate::{LastScore, Slate};
use crate::model::{Game, GameId, Millis, Play, PlayType, Side, Sport};
use serde::{Deserialize, Serialize};

/// Two log entries for the same side this close together can be one moment (the scoreboard saw the
/// score, then play-by-play posted the play with an earlier clock). See `same_score`.
pub const SAME_MOMENT_MS: Millis = 45_000;

/// What kind of play a big moment is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MomentKind {
    Touchdown,
    FieldGoal,
    Safety,
    Goal,
    HomeRun,
    Run,
    Basket,
    Interception,
    Fumble,
    BlockedKick,
    TurnoverOnDowns,
    FourthDownStop,
    Sack,
    Explosive,
    TriplePlay,
    RedCard,
}

impl MomentKind {
    pub fn label(self) -> &'static str {
        match self {
            MomentKind::Touchdown => "touchdown",
            MomentKind::FieldGoal => "field goal",
            MomentKind::Safety => "safety",
            MomentKind::Goal => "goal",
            MomentKind::HomeRun => "home run",
            MomentKind::Run => "run",
            MomentKind::Basket => "basket",
            MomentKind::Interception => "interception",
            MomentKind::Fumble => "fumble",
            MomentKind::BlockedKick => "blocked kick",
            MomentKind::TurnoverOnDowns => "turnover on downs",
            MomentKind::FourthDownStop => "fourth-down stop",
            MomentKind::Sack => "sack",
            MomentKind::Explosive => "explosive play",
            MomentKind::TriplePlay => "triple play",
            MomentKind::RedCard => "red card",
        }
    }

    /// A score, as opposed to a non-scoring exciting play (ez-048).
    pub fn scoring(self) -> bool {
        matches!(
            self,
            MomentKind::Touchdown
                | MomentKind::FieldGoal
                | MomentKind::Safety
                | MomentKind::Goal
                | MomentKind::HomeRun
                | MomentKind::Run
                | MomentKind::Basket
        )
    }

    /// A takeaway or blocked kick: the defense made the play.
    pub fn is_takeaway(self) -> bool {
        matches!(
            self,
            MomentKind::Interception
                | MomentKind::Fumble
                | MomentKind::BlockedKick
                | MomentKind::TurnoverOnDowns
                | MomentKind::FourthDownStop
                | MomentKind::Sack
        )
    }
}

/// A pass or rush of this many yards is an explosive play (ez-048).
pub const EXPLOSIVE_YARDS: u16 = 40;
/// A sack that loses this many yards is a big sack (ez-048).
pub const BIG_SACK_YARDS: u16 = 8;

/// One big moment in the data.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BigMoment {
    pub game_id: GameId,
    /// Data time of the play (the stream shows it one stream delay later).
    pub at: Millis,
    /// Data time the play started, or the earliest it can have ([`started_by`]).
    #[serde(default)]
    pub starts_at: Millis,
    pub side: Side,
    pub kind: MomentKind,
    /// The scoring side took the lead.
    pub go_ahead: bool,
    /// The scoring side tied the game.
    pub tying: bool,
    /// Walk-off (baseball) or a score that ends overtime.
    pub walk_off: bool,
    /// 1 decisive, 2 lead change / touchdown / goal / home run, 3 any other big score.
    pub tier: u8,
}

impl BigMoment {
    /// "Go-ahead touchdown", "Tying goal", "Walk-off run", "Home run".
    pub fn label(&self) -> String {
        let kind = self.kind.label();
        let text = if self.walk_off {
            format!("walk-off {kind}")
        } else if self.go_ahead {
            format!("go-ahead {kind}")
        } else if self.tying {
            format!("tying {kind}")
        } else {
            kind.to_string()
        };
        let mut c = text.chars();
        match c.next() {
            Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
            None => text,
        }
    }

    /// Scoring plays cut past the hysteresis. A non-scoring exciting play does the same only
    /// when it is decisive (tier 1, the late window). Other exciting plays still hold the
    /// featured game and keep their labels (ez-048).
    pub fn preempts(&self) -> bool {
        self.kind.scoring() || self.tier == 1
    }
}

/// When the play the feed has at `at` started, in data time.
///
/// Football's play-by-play carries the snap. Every other time in the feed is when the result was
/// known, and a board is only read every so often: then the play started at most one play's length
/// before the last board that did not have it (`seen_without`).
fn started_by(
    sport: Sport,
    at: Millis,
    seen_without: Option<Millis>,
    cfg: &DirectorConfig,
) -> Millis {
    match seen_without {
        None if sport.is_football() => at,
        board => board
            .unwrap_or(at)
            .min(at)
            .saturating_sub(cfg.big_moment.play_ms),
    }
}

fn mentions_home_run(text: Option<&str>) -> bool {
    let t = text.unwrap_or("").to_ascii_lowercase();
    t.contains("home run") || t.contains("homer") || t.contains("grand slam")
}

fn yards_after(text: &str, marker: &str) -> Option<u16> {
    let rest = text.split(marker).nth(1)?;
    let digits: String = rest
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

fn play_yards(text: &str) -> Option<u16> {
    yards_after(text, "for ")
        .or_else(|| yards_after(text, " of "))
        .or_else(|| gain_yards(text))
}

/// Yards gained, not a field-position marker such as "to the 42yd line".
fn gain_yards(text: &str) -> Option<u16> {
    let words: Vec<&str> = text.split_whitespace().collect();
    for (i, word) in words.iter().enumerate() {
        if !word.contains("yd") {
            continue;
        }
        let next = words.get(i + 1).copied().unwrap_or("");
        if next.starts_with("line") {
            continue;
        }
        let prev = i
            .checked_sub(1)
            .and_then(|p| words.get(p))
            .copied()
            .unwrap_or("");
        let before = i
            .checked_sub(2)
            .and_then(|p| words.get(p))
            .copied()
            .unwrap_or("");
        if prev == "the" && matches!(before, "to" | "at" | "on") {
            continue;
        }
        let digits: String = word.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(yards) = digits.parse() {
            return Some(yards);
        }
    }
    None
}

/// A scored touchdown, not a tackle that only prevented one.
fn scoring_touchdown_text(t: &str) -> bool {
    if !t.contains("touchdown") {
        return false;
    }
    const PREVENTED: &[&str] = &[
        "prevent a touchdown",
        "prevent the touchdown",
        "touchdown saving",
        "touchdown-saving",
        "saved a touchdown",
        "saves a touchdown",
        "stops a touchdown",
        "stopped a touchdown",
    ];
    !PREVENTED.iter().any(|phrase| t.contains(phrase))
}

/// A scored safety, not the defensive back who made the play.
fn scoring_safety_text(t: &str) -> bool {
    if !t.contains("safety") {
        return false;
    }
    if t.contains("by safety") || t.contains("safety blitz") {
        return false;
    }
    t.contains("for a safety")
        || t.contains("for safety")
        || t.ends_with(" safety")
        || t.ends_with("safety")
        || t.contains("safety.")
}

/// Classify a non-scoring high-impact play from its feed text (and the play row when there
/// is one). Scoring plays stay on the score-log path so a pick-six is still a touchdown.
pub fn exciting_kind(sport: Sport, text: &str, play: Option<&Play>) -> Option<MomentKind> {
    if play.is_some_and(Play::is_scoring) {
        return None;
    }
    let t = text.to_ascii_lowercase();
    if scoring_touchdown_text(&t) || (sport.is_football() && scoring_safety_text(&t)) {
        return None;
    }
    match sport {
        Sport::CollegeFootball | Sport::ProFootball => football_exciting(&t, play),
        Sport::Baseball if t.contains("triple play") => Some(MomentKind::TriplePlay),
        Sport::Soccer if t.contains("red card") => Some(MomentKind::RedCard),
        Sport::Hockey
        | Sport::Baseball
        | Sport::Soccer
        | Sport::Basketball
        | Sport::CollegeBasketball
        | Sport::Mma => None,
    }
}

fn football_exciting(t: &str, play: Option<&Play>) -> Option<MomentKind> {
    if t.contains("intercept") {
        return Some(MomentKind::Interception);
    }
    if t.contains("fumble") {
        let takeaway = t.contains("fumble lost")
            || t.contains("opponent")
            || play.is_some_and(|p| p.play_type == PlayType::Turnover || p.change_of_possession);
        // Scoreboard text often stops at "FUMBLES" before the recovery is named.
        if takeaway || play.is_none() {
            return Some(MomentKind::Fumble);
        }
    }
    if t.contains("blocked")
        && (t.contains("punt")
            || t.contains("kick")
            || t.contains("field goal")
            || t.contains("extra point")
            || t.contains("pat")
            || t.contains("fg"))
    {
        return Some(MomentKind::BlockedKick);
    }
    if t.contains("turnover on downs") || t.contains("failed fourth") || t.contains("failed 4th") {
        return Some(MomentKind::TurnoverOnDowns);
    }
    if let Some(p) = play {
        if p.down == Some(4)
            && p.change_of_possession
            && !matches!(
                p.play_type,
                PlayType::Punt | PlayType::Kickoff | PlayType::FieldGoalGood | PlayType::Touchdown
            )
        {
            return Some(MomentKind::FourthDownStop);
        }
        if p.play_type == PlayType::Sack || t.contains("sack") {
            let loss = yards_after(t, "loss of").or_else(|| play_yards(t));
            if loss.is_some_and(|y| y >= BIG_SACK_YARDS) || p.down.is_some_and(|d| d >= 3) {
                return Some(MomentKind::Sack);
            }
        }
        if matches!(p.play_type, PlayType::Pass | PlayType::Rush)
            && play_yards(t).is_some_and(|y| y >= EXPLOSIVE_YARDS)
        {
            return Some(MomentKind::Explosive);
        }
    } else {
        if t.contains("sack") {
            let loss = yards_after(t, "loss of").or_else(|| play_yards(t));
            if loss.is_some_and(|y| y >= BIG_SACK_YARDS) {
                return Some(MomentKind::Sack);
            }
        }
        if (t.contains("pass") || t.contains("run") || t.contains("rush"))
            && play_yards(t).is_some_and(|y| y >= EXPLOSIVE_YARDS)
        {
            return Some(MomentKind::Explosive);
        }
    }
    None
}

fn football_final_window(board: &Game, cfg: &DirectorConfig) -> bool {
    let periods = board.sport.periods();
    let ot = board.period > periods;
    let in_final = board.period == periods;
    ot || (in_final && board.clock_secs <= cfg.rules.football.two_minute_secs)
}

fn exciting_side(kind: MomentKind, board: &Game, play: Option<&Play>) -> Side {
    let offense = play
        .and_then(|p| p.offense)
        .or(board.situation.possession)
        .unwrap_or(Side::Away);
    if kind.is_takeaway() {
        offense.other()
    } else {
        offense
    }
}

fn classify_exciting(
    slate: &Slate,
    game_id: &str,
    at: Millis,
    seen_without: Option<Millis>,
    text: &str,
    play: Option<&Play>,
    cfg: &DirectorConfig,
) -> Option<BigMoment> {
    let board = slate.game_at_or_after(game_id, at)?;
    let kind = exciting_kind(board.sport, text, play)?;
    let late = board.sport.is_football() && football_final_window(board, cfg);
    let tier = if late && (kind.is_takeaway() || kind == MomentKind::BlockedKick) {
        1
    } else if matches!(
        kind,
        MomentKind::Sack | MomentKind::Explosive | MomentKind::FourthDownStop
    ) {
        3
    } else {
        2
    };
    Some(BigMoment {
        game_id: game_id.to_string(),
        at,
        starts_at: started_by(board.sport, at, seen_without, cfg),
        side: exciting_side(kind, board, play),
        kind,
        go_ahead: false,
        tying: false,
        walk_off: false,
        tier,
    })
}

/// Classify one logged score. `None` when it is not a big moment for its sport.
pub fn classify(
    slate: &Slate,
    game_id: &str,
    s: &LastScore,
    cfg: &DirectorConfig,
) -> Option<BigMoment> {
    let board = slate.game_at_or_after(game_id, s.at)?;
    let points = if s.points > 0 {
        s.points
    } else {
        match s.play_type {
            Some(PlayType::Touchdown) => 6,
            Some(PlayType::FieldGoalGood) => 3,
            Some(PlayType::Safety) => 2,
            _ => 0,
        }
    };
    if points == 0 {
        return None;
    }
    // A play-by-play row without scores: fall back to the board that shows the score.
    let after = if u32::from(s.score_after.0) + u32::from(s.score_after.1) >= u32::from(points) {
        s.score_after
    } else {
        (board.away_score, board.home_score)
    };
    let score = LastScore {
        points,
        score_after: after,
        ..*s
    };
    let (away_b, home_b) = score.score_before();
    let margin = |away: u16, home: u16| -> i32 {
        let (us, them) = match s.side {
            Side::Home => (home, away),
            Side::Away => (away, home),
        };
        i32::from(us) - i32::from(them)
    };
    let before = margin(away_b, home_b);
    let now = margin(after.0, after.1);
    let go_ahead = before <= 0 && now > 0;
    let tying = before < 0 && now == 0;
    let lead_change = go_ahead || tying;
    let periods = board.sport.periods();
    let ot = board.period > periods;
    let in_final = board.period == periods;
    let r = &cfg.rules;
    let (kind, tier, walk_off) = match board.sport {
        Sport::CollegeFootball | Sport::ProFootball => {
            let kind = match s.play_type {
                Some(PlayType::Touchdown) => MomentKind::Touchdown,
                Some(PlayType::FieldGoalGood) => MomentKind::FieldGoal,
                Some(PlayType::Safety) => MomentKind::Safety,
                // A scoreboard diff: 6–8 is a touchdown (with the try folded in), 3 a field
                // goal, 2 a safety (a two-point try lands inside the slate's 60 s de-dupe of
                // the touchdown, so it is not logged on its own). A lone point is the try.
                _ => match points {
                    6..=8 => MomentKind::Touchdown,
                    3 => MomentKind::FieldGoal,
                    2 => MomentKind::Safety,
                    _ => return None,
                },
            };
            if kind != MomentKind::Touchdown && !cfg.big_moment.football_field_goals {
                return None;
            }
            let final_window = ot || (in_final && board.clock_secs <= r.football.two_minute_secs);
            let tier = if lead_change && final_window {
                1
            } else if lead_change || kind == MomentKind::Touchdown {
                2
            } else {
                3
            };
            (kind, tier, false)
        }
        Sport::Hockey => {
            let late = in_final && board.clock_secs <= r.hockey.late_secs;
            let tier = if ot || (late && lead_change) { 1 } else { 2 };
            (MomentKind::Goal, tier, ot && go_ahead)
        }
        // Every soccer goal is a big moment. Extra time, or a late goal that ties or takes the
        // lead (stoppage time included), is the strongest. Nothing ends the game on the spot.
        Sport::Soccer => {
            let late = in_final && board.clock_secs <= r.soccer.late_secs;
            let tier = if ot || (late && lead_change) { 1 } else { 2 };
            (MomentKind::Goal, tier, false)
        }
        Sport::Baseball => {
            let kind = if mentions_home_run(board.last_play_text.as_deref()) {
                MomentKind::HomeRun
            } else {
                MomentKind::Run
            };
            let inning = board.period;
            let walk_off = s.side == Side::Home && go_ahead && inning >= periods;
            let late = inning >= r.baseball.late_inning;
            let close = now.abs() <= r.baseball.close_runs;
            let tier = if walk_off || (lead_change && inning >= periods) {
                1
            } else if kind == MomentKind::HomeRun || lead_change {
                2
            } else if late && close {
                3
            } else {
                return None;
            };
            (kind, tier, walk_off)
        }
        // A card has no score. A knockdown raises its bout instead ([`super::situations`]).
        Sport::Mma => return None,
        Sport::Basketball | Sport::CollegeBasketball => {
            let end = board.period >= periods;
            let (late_secs, last_two_secs) = if board.sport == Sport::CollegeBasketball {
                let rc = &r.college_basketball;
                (rc.late_secs, rc.last_two_secs)
            } else {
                (r.basketball.late_secs, r.basketball.last_two_secs)
            };
            if !(lead_change && end && board.clock_secs <= late_secs) {
                return None;
            }
            let tier = if board.clock_secs <= last_two_secs {
                1
            } else {
                2
            };
            (MomentKind::Basket, tier, false)
        }
    };
    Some(BigMoment {
        game_id: game_id.to_string(),
        at: s.at,
        starts_at: started_by(board.sport, s.at, s.seen_without, cfg),
        side: s.side,
        kind,
        go_ahead,
        tying,
        walk_off,
        tier,
    })
}

/// `s` is the score `prev` again, not one of its own.
///
/// Football has a score twice, on the board and in the play-by-play, and its try right after it, so
/// one side's entries within [`SAME_MOMENT_MS`] are one moment. Every other sport has the board only.
/// There a side can score again that soon (ez-075), and only the same points are the same score.
fn same_score(game: &Game, prev: &LastScore, s: &LastScore) -> bool {
    soon_after(prev, s) && (game.sport.is_football() || prev.same_points(s))
}

/// Baseball: the board can count the runs of one hit in two polls. Its text is then still the same.
fn same_hit(slate: &Slate, game: &Game, prev: &LastScore, s: &LastScore) -> bool {
    let text = |s: &LastScore| {
        let board = slate.game_at_or_after(&game.id, s.at)?;
        board.last_play_text.as_deref().filter(|t| !t.is_empty())
    };
    game.sport.is_baseball()
        && soon_after(prev, s)
        && text(prev).is_some_and(|t| text(s) == Some(t))
}

fn soon_after(prev: &LastScore, s: &LastScore) -> bool {
    prev.side == s.side && s.at.saturating_sub(prev.at) <= SAME_MOMENT_MS
}

/// Big moments for `game_id` whose play happened in `from..=to`, oldest first. Two entries of the
/// same score are one moment (the earlier one, with the play type if either entry had it).
pub fn detect(
    slate: &Slate,
    game_id: &str,
    from: Millis,
    to: Millis,
    cfg: &DirectorConfig,
) -> Vec<BigMoment> {
    let Some(game) = slate.game(game_id) else {
        return Vec::new();
    };
    let mut log = slate.scores_between(game_id, from, to);
    log.sort_by_key(|s| s.at);
    let mut out: Vec<(LastScore, BigMoment)> = Vec::new();
    for s in log {
        if let Some((prev, kept)) = out.iter_mut().rev().find(|(p, _)| same_score(game, p, &s)) {
            // The later entry may know the play type the earlier one didn't.
            if prev.play_type.is_none() && s.play_type.is_some() {
                let merged = LastScore {
                    at: prev.at,
                    seen_without: prev.seen_without,
                    play_type: s.play_type,
                    ..s
                };
                if let Some(m) = classify(slate, game_id, &merged, cfg) {
                    *kept = m;
                    *prev = merged;
                }
            }
            continue;
        }
        let Some(m) = classify(slate, game_id, &s, cfg) else {
            continue;
        };
        // The rest of a hit that is a moment already adds nothing, unless it changed the lead.
        let more = !m.go_ahead && !m.tying && out.iter().any(|(p, _)| same_hit(slate, game, p, &s));
        if !more {
            out.push((s, m));
        }
    }
    let mut moments: Vec<BigMoment> = out.into_iter().map(|(_, m)| m).collect();
    // Non-scoring exciting plays (ez-048): play-by-play when the game has it, else the
    // scoreboard's last-play text. A pick-six stays a touchdown on the score path.
    if slate.plays(game_id).is_empty() {
        for (at, before, text) in slate.last_play_texts_between(game_id, from, to) {
            if let Some(m) = classify_exciting(slate, game_id, at, Some(before), &text, None, cfg) {
                moments.push(m);
            }
        }
    } else {
        for p in slate.plays_between(game_id, from, to) {
            let at = p.wallclock.unwrap_or(from);
            if let Some(m) = classify_exciting(slate, game_id, at, None, &p.text, Some(&p), cfg) {
                moments.push(m);
            }
        }
    }
    moments.sort_by_key(|m| m.at);
    moments
}

/// A board for tests and fixtures: the same game with one side's score raised by `points`.
#[cfg(test)]
pub(crate) fn scored(mut g: crate::model::Game, side: Side, points: u16) -> crate::model::Game {
    match side {
        Side::Home => g.home_score += points,
        Side::Away => g.away_score += points,
    }
    g
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{baseball_game, cbb_game, game, soccer_at};
    use crate::model::{Game, InningHalf};

    fn slate_with(g0: &Game, at: Millis, g1: Game) -> Slate {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![g0.clone()]);
        s.apply_scoreboard(at, vec![g1]);
        s
    }

    fn one(s: &Slate, id: &str) -> Option<BigMoment> {
        let mut v = detect(s, id, 0, u64::MAX, &DirectorConfig::default());
        assert!(v.len() <= 1, "{v:?}");
        v.pop()
    }

    #[test]
    fn football_touchdowns_field_goals_and_the_decisive_window() {
        let mut g = game("f");
        g.period = 2;
        g.home_score = 7;
        g.away_score = 7;
        let s = slate_with(&g, 10_000, scored(g.clone(), Side::Away, 6));
        let m = one(&s, "f").unwrap();
        assert_eq!(
            (m.kind, m.tier, m.go_ahead, m.at),
            (MomentKind::Touchdown, 2, true, 10_000)
        );
        assert_eq!(m.label(), "Go-ahead touchdown");
        // A field goal that extends a lead is tier 3; a lone point (the try) is nothing.
        let mut lead = g.clone();
        lead.away_score = 14;
        let s = slate_with(&lead, 10_000, scored(lead.clone(), Side::Away, 3));
        let m = one(&s, "f").unwrap();
        assert_eq!(
            (m.kind, m.tier, m.go_ahead),
            (MomentKind::FieldGoal, 3, false)
        );
        let s = slate_with(&lead, 10_000, scored(lead.clone(), Side::Away, 1));
        assert!(one(&s, "f").is_none());
        // A tying field goal in the final 2:00 is decisive.
        let mut late = g.clone();
        late.period = 4;
        late.clock_secs = 40;
        late.home_score = 10;
        let s = slate_with(&late, 10_000, scored(late.clone(), Side::Away, 3));
        let m = one(&s, "f").unwrap();
        assert_eq!((m.tier, m.tying), (1, true));
        assert_eq!(m.label(), "Tying field goal");
        // Field goals can be switched off.
        let mut cfg = DirectorConfig::default();
        cfg.big_moment.football_field_goals = false;
        assert!(detect(&s, "f", 0, u64::MAX, &cfg).is_empty());
    }

    #[test]
    fn hockey_every_goal_and_overtime_is_decisive() {
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.period = 2;
        h.home_score = 2;
        let s = slate_with(&h, 5_000, scored(h.clone(), Side::Away, 1));
        let m = one(&s, "h").unwrap();
        assert_eq!((m.kind, m.tier, m.go_ahead), (MomentKind::Goal, 2, false));
        h.period = 4;
        h.away_score = 2;
        let s = slate_with(&h, 5_000, scored(h.clone(), Side::Home, 1));
        let m = one(&s, "h").unwrap();
        assert_eq!((m.tier, m.walk_off), (1, true));
    }

    #[test]
    fn baseball_home_runs_lead_changes_and_walk_offs() {
        let mut b = baseball_game("b");
        b.period = 3;
        b.home_score = 0;
        b.away_score = 3;
        // An early run that doesn't touch the lead is nothing.
        let s = slate_with(&b, 5_000, scored(b.clone(), Side::Away, 1));
        assert!(one(&s, "b").is_none());
        // A solo homer is tier 2 whatever the score.
        let mut hr = scored(b.clone(), Side::Away, 1);
        hr.last_play_text = Some("Solo home run to left".into());
        let s = slate_with(&b, 5_000, hr);
        assert_eq!(one(&s, "b").unwrap().kind, MomentKind::HomeRun);
        // Bottom of the 9th, home takes the lead: walk-off.
        let mut nine = baseball_game("b");
        nine.period = 9;
        nine.home_score = 2;
        nine.away_score = 2;
        nine.baseball.as_mut().unwrap().half = InningHalf::Bottom;
        let s = slate_with(&nine, 5_000, scored(nine.clone(), Side::Home, 1));
        let m = one(&s, "b").unwrap();
        assert_eq!((m.tier, m.walk_off), (1, true));
        assert_eq!(m.label(), "Walk-off run");
    }

    #[test]
    fn basketball_only_clutch_lead_changes_count() {
        let mut k = game("k");
        k.sport = Sport::Basketball;
        k.period = 2;
        k.home_score = 50;
        k.away_score = 49;
        let s = slate_with(&k, 5_000, scored(k.clone(), Side::Away, 2));
        assert!(
            one(&s, "k").is_none(),
            "a second-quarter lead change is not a big moment"
        );
        k.period = 4;
        k.clock_secs = 200;
        let s = slate_with(&k, 5_000, scored(k.clone(), Side::Away, 2));
        assert_eq!(one(&s, "k").unwrap().tier, 2);
        k.clock_secs = 20;
        let s = slate_with(&k, 5_000, scored(k.clone(), Side::Away, 2));
        assert_eq!(one(&s, "k").unwrap().tier, 1);
        // Extending a lead late is not.
        k.away_score = 60;
        let s = slate_with(&k, 5_000, scored(k.clone(), Side::Away, 2));
        assert!(one(&s, "k").is_none());
    }

    #[test]
    fn a_scoreboard_score_and_its_play_are_one_moment() {
        let mut g = game("f");
        g.period = 2;
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![g.clone()]);
        // The board shows the touchdown at 20 s.
        s.apply_scoreboard(20_000, vec![scored(g.clone(), Side::Away, 6)]);
        // Play-by-play arrives later with the play stamped at 14 s.
        let play = crate::model::Play {
            id: "p1".into(),
            game_id: "f".into(),
            seq: 1,
            period: 2,
            clock_secs: 600,
            play_type: PlayType::Touchdown,
            offense: Some(Side::Away),
            down: None,
            distance: None,
            yards_to_goal: Some(40),
            home_score: 0,
            away_score: 6,
            text: "touchdown".into(),
            wallclock: Some(14_000),
            change_of_possession: false,
        };
        s.apply_plays(
            30_000,
            "f",
            crate::data::PlaysUpdate {
                plays: vec![play],
                ..Default::default()
            },
        );
        let v = detect(&s, "f", 0, u64::MAX, &DirectorConfig::default());
        assert_eq!(v.len(), 1, "{v:?}");
        assert_eq!((v[0].at, v[0].kind), (14_000, MomentKind::Touchdown));
    }

    fn boards(polls: &[(Millis, &Game)]) -> Vec<BigMoment> {
        let mut s = Slate::new();
        for (at, g) in polls {
            s.apply_scoreboard(*at, vec![Game::clone(g)]);
        }
        detect(&s, &polls[0].1.id, 0, u64::MAX, &DirectorConfig::default())
    }

    /// ez-075: the second one was dropped, first by the slate's log, then here.
    #[test]
    fn two_goals_within_a_minute_are_two_moments() {
        for sport in [Sport::Hockey, Sport::Soccer] {
            for second in [Side::Home, Side::Away] {
                let mut g = game("h");
                (g.sport, g.period) = (sport, 2);
                let one = scored(g.clone(), Side::Home, 1);
                let two = scored(one.clone(), second, 1);
                let v = boards(&[(0, &g), (10_000, &one), (40_000, &two)]);
                let found: Vec<_> = v.iter().map(|m| (m.at, m.side, m.tying)).collect();
                let tying = second == Side::Away;
                let goals = [(10_000, Side::Home, false), (40_000, second, tying)];
                assert_eq!(found, goals, "{sport:?}");
            }
        }
    }

    #[test]
    fn both_sides_scoring_between_two_polls_are_two_moments() {
        let mut g = game("h");
        (g.sport, g.period) = (Sport::Hockey, 2);
        let both = scored(scored(g.clone(), Side::Home, 1), Side::Away, 1);
        let v = boards(&[(0, &g), (15_000, &both)]);
        assert_eq!(v.len(), 2, "{v:?}");
        assert!(v.iter().all(|m| m.tying), "which was first is not known");
    }

    #[test]
    fn a_go_ahead_basket_right_after_another_basket_is_a_moment() {
        let mut g = game("k");
        (g.sport, g.period, g.clock_secs) = (Sport::Basketball, 4, 60);
        (g.away_score, g.home_score) = (98, 99);
        // Home adds two, then Away's three ties it and its next basket wins it.
        let up = scored(g.clone(), Side::Home, 2);
        let tied = scored(up.clone(), Side::Away, 3);
        let won = scored(tied.clone(), Side::Away, 2);
        let v = boards(&[(0, &g), (10_000, &up), (35_000, &tied), (50_000, &won)]);
        let found: Vec<_> = v.iter().map(|m| (m.at, m.label(), m.tier)).collect();
        assert_eq!(
            found,
            [
                (35_000, "Tying basket".to_string(), 1),
                (50_000, "Go-ahead basket".to_string(), 1)
            ]
        );
    }

    #[test]
    fn a_goal_that_an_old_board_hides_for_a_poll_is_one_moment() {
        let mut g = game("h");
        (g.sport, g.period) = (Sport::Hockey, 2);
        let up = scored(g.clone(), Side::Home, 1);
        let v = boards(&[(0, &g), (10_000, &up), (25_000, &g), (40_000, &up)]);
        assert_eq!(v.len(), 1, "{v:?}");
    }

    #[test]
    fn the_runs_of_one_hit_are_one_moment_until_they_change_the_lead() {
        let text = |mut g: Game, text: &str| {
            g.last_play_text = Some(text.into());
            g
        };
        let mut g = baseball_game("b");
        (g.period, g.away_score, g.home_score) = (3, 0, 4);
        let homer = "Two-run home run to left";
        let one = text(scored(g.clone(), Side::Away, 1), homer);
        let two = scored(one.clone(), Side::Away, 1);
        let v = boards(&[(0, &g), (15_000, &one), (30_000, &two)]);
        assert_eq!(v.len(), 1, "{v:?}");
        // The next batter hits one too.
        let next = text(two.clone(), "Solo home run to right");
        let next = scored(next, Side::Away, 1);
        let v = boards(&[(0, &g), (15_000, &one), (30_000, &two), (45_000, &next)]);
        assert_eq!(v.len(), 2, "{v:?}");
        // Bottom of the 9th, down one: the first run ties it, the second ends it.
        (g.period, g.away_score, g.home_score) = (9, 5, 4);
        g.baseball.as_mut().unwrap().half = InningHalf::Bottom;
        let tied = text(scored(g.clone(), Side::Home, 1), "Double to deep center");
        let won = scored(tied.clone(), Side::Home, 1);
        let v = boards(&[(0, &g), (15_000, &tied), (30_000, &won)]);
        let labels: Vec<_> = v.iter().map(BigMoment::label).collect();
        assert_eq!(labels, ["Tying run", "Walk-off run"]);
    }

    /// Football keeps its rule: the try, on the board or in the play-by-play, is part of the touchdown.
    #[test]
    fn a_touchdown_and_its_try_are_one_moment() {
        let mut g = game("f");
        g.period = 2;
        let td = scored(g.clone(), Side::Away, 6);
        let two = scored(td.clone(), Side::Away, 2);
        let v = boards(&[(0, &g), (10_000, &td), (40_000, &two)]);
        assert_eq!(v.len(), 1, "{v:?}");
        assert_eq!((v[0].at, v[0].kind), (10_000, MomentKind::Touchdown));
    }

    #[test]
    fn every_soccer_goal_is_big_and_a_late_equaliser_is_decisive() {
        let mut g = soccer_at("s", 20);
        g.home_score = 1;
        let s = slate_with(&g, 5_000, scored(g.clone(), Side::Home, 1));
        let m = one(&s, "s").unwrap();
        assert_eq!((m.kind, m.tier, m.walk_off), (MomentKind::Goal, 2, false));
        let mut late = soccer_at("s", 88);
        late.home_score = 1;
        let s = slate_with(&late, 5_000, scored(late.clone(), Side::Away, 1));
        let m = one(&s, "s").unwrap();
        assert_eq!((m.tier, m.tying), (1, true));
        let mut et = late.clone();
        et.period = 3;
        et.clock_secs = 600;
        et.away_score = 1;
        let s = slate_with(&et, 5_000, scored(et.clone(), Side::Home, 1));
        let m = one(&s, "s").unwrap();
        assert_eq!((m.tier, m.walk_off), (1, false), "no golden goal");
    }

    #[test]
    fn college_basketball_lead_changes_count_late_in_the_second_half() {
        let mut c = cbb_game("c");
        c.period = 1;
        c.clock_secs = 60;
        c.home_score = 30;
        c.away_score = 29;
        let s = slate_with(&c, 5_000, scored(c.clone(), Side::Away, 2));
        assert!(one(&s, "c").is_none(), "1st half");
        c.period = 2;
        let s = slate_with(&c, 5_000, scored(c.clone(), Side::Away, 2));
        assert_eq!(one(&s, "c").unwrap().tier, 1);
        c.clock_secs = 240;
        let s = slate_with(&c, 5_000, scored(c.clone(), Side::Away, 2));
        assert_eq!(one(&s, "c").unwrap().tier, 2);
    }

    fn football_play(
        text: &str,
        play_type: PlayType,
        down: Option<u8>,
        change_of_possession: bool,
    ) -> Play {
        Play {
            id: "p1".into(),
            game_id: "f".into(),
            seq: 1,
            period: 2,
            clock_secs: 600,
            play_type,
            offense: Some(Side::Away),
            down,
            distance: Some(10),
            yards_to_goal: Some(40),
            home_score: 7,
            away_score: 7,
            text: text.into(),
            wallclock: Some(10_000),
            change_of_possession,
        }
    }

    fn slate_with_play(g: &Game, play: Play) -> Slate {
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![g.clone()]);
        s.apply_plays(
            10_000,
            &g.id,
            crate::data::PlaysUpdate {
                plays: vec![play],
                ..Default::default()
            },
        );
        s
    }

    #[test]
    fn football_exciting_plays_beyond_touchdowns() {
        let mut g = game("f");
        g.period = 2;
        g.home_score = 7;
        g.away_score = 7;
        g.situation.possession = Some(Side::Away);

        let cases = [
            (
                "CWT pass intercepted by IWS",
                PlayType::Turnover,
                Some(2),
                true,
                MomentKind::Interception,
                2,
                "Interception",
            ),
            (
                "CWT fumble lost, recovered by IWS",
                PlayType::Turnover,
                Some(1),
                true,
                MomentKind::Fumble,
                2,
                "Fumble",
            ),
            (
                "CWT punt blocked by IWS",
                PlayType::Punt,
                Some(4),
                true,
                MomentKind::BlockedKick,
                2,
                "Blocked kick",
            ),
            (
                "CWT turnover on downs",
                PlayType::Pass,
                Some(4),
                true,
                MomentKind::TurnoverOnDowns,
                2,
                "Turnover on downs",
            ),
            (
                "CWT incomplete on 4th down",
                PlayType::Pass,
                Some(4),
                true,
                MomentKind::FourthDownStop,
                3,
                "Fourth-down stop",
            ),
            (
                "CWT QB sacked for a loss of 9 yards",
                PlayType::Sack,
                Some(2),
                false,
                MomentKind::Sack,
                3,
                "Sack",
            ),
            (
                "CWT pass complete for 45 yards",
                PlayType::Pass,
                Some(1),
                false,
                MomentKind::Explosive,
                3,
                "Explosive play",
            ),
        ];
        for (text, kind, down, cop, moment, tier, label) in cases {
            let s = slate_with_play(&g, football_play(text, kind, down, cop));
            let m = one(&s, "f").unwrap_or_else(|| panic!("{text}"));
            let side = if moment == MomentKind::Explosive {
                Side::Away
            } else {
                Side::Home
            };
            assert_eq!((m.kind, m.tier, m.side), (moment, tier, side), "{text}");
            assert_eq!(m.label(), label, "{text}");
        }

        // A routine 3-yard sack is not a big moment.
        let s = slate_with_play(
            &g,
            football_play(
                "CWT QB sacked for a loss of 3 yards",
                PlayType::Sack,
                Some(1),
                false,
            ),
        );
        assert!(one(&s, "f").is_none());

        // A pick-six stays a touchdown on the score path.
        let mut pick = football_play(
            "CWT interception return touchdown",
            PlayType::Touchdown,
            Some(2),
            true,
        );
        pick.away_score = 13;
        let mut scored_board = g.clone();
        scored_board.away_score = 13;
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![g.clone()]);
        s.apply_scoreboard(10_000, vec![scored_board]);
        s.apply_plays(
            12_000,
            "f",
            crate::data::PlaysUpdate {
                plays: vec![pick],
                ..Default::default()
            },
        );
        let m = one(&s, "f").unwrap();
        assert_eq!(m.kind, MomentKind::Touchdown);

        // A takeaway in the final two minutes is decisive.
        let mut late = g.clone();
        late.period = 4;
        late.clock_secs = 40;
        let s = slate_with_play(
            &late,
            football_play(
                "CWT pass intercepted by IWS",
                PlayType::Turnover,
                Some(2),
                true,
            ),
        );
        assert_eq!(one(&s, "f").unwrap().tier, 1);
    }

    #[test]
    fn scoreboard_last_play_text_covers_exciting_plays_without_pbp() {
        let mut g = game("f");
        g.period = 2;
        g.situation.possession = Some(Side::Away);
        let mut next = g.clone();
        next.last_play_text = Some("CWT pass intercepted by IWS".into());
        let s = slate_with(&g, 10_000, next);
        let m = one(&s, "f").unwrap();
        assert_eq!((m.kind, m.tier), (MomentKind::Interception, 2));
        assert!(!m.preempts(), "a mid-game interception does not cut away");
    }

    #[test]
    fn position_names_and_field_markers_are_not_scores_or_gains() {
        assert_eq!(
            exciting_kind(
                Sport::CollegeFootball,
                "CWT pass intercepted by safety John Smith",
                None
            ),
            Some(MomentKind::Interception)
        );
        assert_eq!(
            exciting_kind(
                Sport::CollegeFootball,
                "IWS tackled to prevent a touchdown",
                None
            ),
            None
        );
        assert_eq!(play_yards("cwt pass complete to the 42yd line"), None);
        assert_eq!(play_yards("cwt pass complete for 45 yards"), Some(45));
        assert!(scoring_safety_text("cwt safety"));
        assert!(!scoring_safety_text(
            "pass intercepted by safety john smith"
        ));
    }

    #[test]
    fn a_late_takeaway_preempts_and_a_score_still_does() {
        let mut g = game("f");
        g.period = 4;
        g.clock_secs = 90;
        g.situation.possession = Some(Side::Away);
        let mut next = g.clone();
        next.last_play_text = Some("CWT pass intercepted by IWS".into());
        let s = slate_with(&g, 10_000, next);
        let m = one(&s, "f").unwrap();
        assert_eq!(m.tier, 1);
        assert!(m.preempts());

        let scored = BigMoment {
            game_id: "f".into(),
            at: 0,
            starts_at: 0,
            side: Side::Away,
            kind: MomentKind::Touchdown,
            go_ahead: false,
            tying: false,
            walk_off: false,
            tier: 2,
        };
        assert!(scored.preempts());
    }

    #[test]
    fn other_sports_exciting_plays_from_last_play_text() {
        let mut b = baseball_game("b");
        b.last_play_text = Some("Triple play, shortstop to second to first".into());
        let mut s = Slate::new();
        s.apply_scoreboard(0, vec![baseball_game("b")]);
        s.apply_scoreboard(5_000, vec![b]);
        assert_eq!(one(&s, "b").unwrap().kind, MomentKind::TriplePlay);

        let mut soccer = soccer_at("s", 20);
        let start = soccer.clone();
        soccer.last_play_text = Some("Red card on the away keeper".into());
        let mut slate = Slate::new();
        slate.apply_scoreboard(0, vec![start]);
        slate.apply_scoreboard(5_000, vec![soccer]);
        assert_eq!(one(&slate, "s").unwrap().kind, MomentKind::RedCard);
    }
}
