//! MMA: a card of bouts as one game (ez-038).
//!
//! ESPN sends one event for a card and one competition for each bout. EndZone shows the card as one
//! [`Game`](crate::model::Game): one tile, one stream. The bouts are on
//! [`Game::fight_card`](crate::model::Game::fight_card), and the game's own status, round and clock
//! are worked out from them ([`FightCard::roll_up`]).
//!
//! ADR-018: why a card is one game, and what the director does with it. See
//! docs/adrs/018-fight-cards.md.
//!
//! # Where the feed's words are matched
//!
//! In this file and nowhere else:
//! - [`STATUS_NAMES`]: a bout's status names.
//! - [`PLAY_TYPES`]: the plays listed under a bout. [`method_of`] reads the three that say how it ended.
//! - [`BoutFeed::phase`] and [`BoutFeed::status_over`]: what the two say together.
//! - [`seconds_left`]: which way the clock runs.
//!
//! **No live bout has been captured yet.** The first capture is planned for the UFC Fight Night on
//! January 16, 2027. What it has to settle is marked `CHECK 2027-01-16` below. A correction is a
//! row in a table or a line in one of these functions, and its test in this file.

use crate::model::{GameStatus, Millis};
use serde::{Deserialize, Serialize};

/// Seconds in a round, in both promotions.
pub const ROUND_SECS: u32 = 5 * 60;

/// Rounds in a bout when the feed does not say. One PFL bout in the captures says 0.
const DEFAULT_ROUNDS: u8 = 3;

/// The first of the championship rounds, the ones only a five-round bout has.
pub const CHAMPIONSHIP_ROUND: u8 = 4;

// ---- the feed's words ----

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StatusWord {
    NotStarted,
    InPlay,
    Over,
    CalledOff,
}

/// `competitions[].status.type.name` on the site scoreboard.
///
/// | Name | `state` | In a capture |
/// |---|---|---|
/// | `STATUS_SCHEDULED` | `pre` | Yes: every bout still to come (2026-12-24) |
/// | `STATUS_FINAL` | `post` | Yes: all 635 finished bouts of 2026 |
/// | `STATUS_IN_PROGRESS` | `in` | **No.** The name ESPN's other boards use. CHECK 2027-01-16 |
/// | `STATUS_CANCELED`, `STATUS_POSTPONED` | `post` | No. The names ESPN's other boards use |
///
/// **A name that is not here is read by its `state`** ([`status_word`]): `in` is a bout in play,
/// `post` is over and anything else has not started. So a new name for a live bout still puts the
/// card on, and the plays below still say whether it is a walkout, a round or the minute between
/// two. `STATUS_FIGHTERS_WALKING`, `STATUS_FIGHTERS_INTRODUCTION` and `STATUS_END_OF_ROUND` are in
/// other people's code and were in no capture. They are left out on purpose and take that rule.
const STATUS_NAMES: &[(&str, StatusWord)] = &[
    ("STATUS_SCHEDULED", StatusWord::NotStarted),
    ("STATUS_IN_PROGRESS", StatusWord::InPlay),
    ("STATUS_FINAL", StatusWord::Over),
    ("STATUS_CANCELED", StatusWord::CalledOff),
    ("STATUS_POSTPONED", StatusWord::CalledOff),
];

fn status_word(name: &str, state: &str) -> StatusWord {
    STATUS_NAMES
        .iter()
        .find(|(known, _)| *known == name)
        .map(|(_, word)| *word)
        .unwrap_or(match state {
            "in" => StatusWord::InPlay,
            "post" => StatusWord::Over,
            _ => StatusWord::NotStarted,
        })
}

/// What a play says about the bout it is listed under.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayWord {
    /// Before the first round: the fighters are coming out.
    Opening,
    RoundStart,
    RoundEnd,
    /// The bout is over, or its result is in.
    Over,
    Knockdown,
    /// Something else that only happens inside a round.
    Action,
}

/// `competitions[].details[].type` on the site scoreboard: the id, the text, and what it says.
///
/// All of these are in the finished UFC bouts of 2026. The list under a bout is newest first, holds
/// no times, and stops at the newest 10 plays, so rounds are never counted from it: the round is
/// `status.period`. PFL sends no plays at all. A type that is not here is ignored.
/// CHECK 2027-01-16: that they arrive while the bout is on, and how late.
const PLAY_TYPES: &[(&str, &str, PlayWord)] = &[
    ("1", "Fight Open", PlayWord::Opening),
    ("2", "Walkout", PlayWord::Opening),
    ("3", "Tale of the tape", PlayWord::Opening),
    ("4", "Staredown", PlayWord::Opening),
    ("5", "Round Start", PlayWord::RoundStart),
    ("6", "Round Pause", PlayWord::Action),
    ("7", "Pause Reason Eye Poke", PlayWord::Action),
    ("8", "Pause Reason Low Blow", PlayWord::Action),
    ("9", "Pause Reason Generic", PlayWord::Action),
    ("10", "Pause Reason Doctor", PlayWord::Action),
    ("11", "Round Unpause", PlayWord::Action),
    ("12", "Takedown Attempt", PlayWord::Action),
    ("13", "Takedown", PlayWord::Action),
    ("15", "Reversal", PlayWord::Action),
    ("16", "Submission Attempt", PlayWord::Action),
    ("17", "Knockdown", PlayWord::Knockdown),
    ("18", "Round End", PlayWord::RoundEnd),
    ("19", "Fight Over", PlayWord::Over),
    ("20", "Unofficial Winner Submission", PlayWord::Over),
    ("21", "Unofficial Winner Kotko", PlayWord::Over),
    ("22", "Unofficial Winner Decision", PlayWord::Over),
    ("23", "Results", PlayWord::Over),
];

/// A play by its type's id, or by its text when the id is new. `None`: not a play this app knows.
pub fn play_word(id: &str, text: &str) -> Option<PlayWord> {
    PLAY_TYPES
        .iter()
        .find(|(known, _, _)| *known == id)
        .or_else(|| {
            PLAY_TYPES
                .iter()
                .find(|(_, known, _)| known.eq_ignore_ascii_case(text.trim()))
        })
        .map(|(_, _, word)| *word)
}

/// How a bout ended, by the play that names it. The three "Unofficial Winner" rows of
/// [`PLAY_TYPES`].
pub fn method_of(id: &str) -> Option<Method> {
    match id {
        "20" => Some(Method::Submission),
        "21" => Some(Method::Knockout),
        "22" => Some(Method::Decision),
        _ => None,
    }
}

/// Seconds left in a round, from `status.clock`, which is seconds **into** it.
///
/// Every finished bout fits: a knockout 58 seconds in has `clock: 58.0`, and a bout that went the
/// distance has 300. CHECK 2027-01-16: if the clock of a bout that is on counts down instead,
/// return it as it is, here only.
pub fn seconds_left(clock: u32) -> u32 {
    ROUND_SECS.saturating_sub(clock)
}

/// What the feed says about one bout.
#[derive(Debug, Clone, Copy, Default)]
pub struct BoutFeed<'a> {
    /// `status.type.name`.
    pub status_name: &'a str,
    /// `status.type.state`: `pre`, `in` or `post`.
    pub state: &'a str,
    /// `status.period`: the round.
    pub period: u8,
    /// `status.clock`: seconds into the round.
    pub clock: u32,
    /// `details[]`, newest first, as the feed sends them. Empty for PFL.
    pub plays: &'a [PlayWord],
}

impl BoutFeed<'_> {
    /// The status says it is over, so its result is official. With no winner it was a draw or a no
    /// contest, as in all eight of 2026. CHECK 2027-01-16: that the winner is flagged by then. If it
    /// comes later, a result with no winner has to wait for the "Results" play.
    pub fn status_over(&self) -> bool {
        status_word(self.status_name, self.state) == StatusWord::Over
    }

    /// Where the bout is.
    ///
    /// The status decides that a bout is over or called off. Otherwise its plays decide, even when
    /// the status still says scheduled: no bout to come has any. An ending anywhere in the list
    /// ends the bout, because the feed sometimes adds a correction after it. With no plays (PFL,
    /// or a UFC bout whose plays are late) the status, the round and the clock are all there is:
    /// - in play with no round yet: the fighters are coming out;
    /// - in play with the round's five minutes gone: between rounds, until the next one starts or
    ///   the bout is over;
    /// - any other bout in play is in a round, so a fight is never missed for want of a play.
    pub fn phase(&self) -> BoutPhase {
        let word = status_word(self.status_name, self.state);
        match word {
            StatusWord::CalledOff => return BoutPhase::CalledOff,
            StatusWord::Over => return BoutPhase::Over,
            StatusWord::NotStarted | StatusWord::InPlay => {}
        }
        if self.plays.contains(&PlayWord::Over) {
            return BoutPhase::Over;
        }
        let newest = self.plays.iter().find_map(|play| match play {
            PlayWord::Opening => Some(BoutPhase::Walkouts),
            PlayWord::RoundStart => Some(BoutPhase::InRound),
            PlayWord::RoundEnd => Some(BoutPhase::BetweenRounds),
            PlayWord::Over | PlayWord::Knockdown | PlayWord::Action => None,
        });
        if let Some(phase) = newest {
            return phase;
        }
        // A busy round can push its own start off the list of 10.
        if !self.plays.is_empty() {
            return BoutPhase::InRound;
        }
        if word == StatusWord::NotStarted {
            BoutPhase::Scheduled
        } else if self.period == 0 {
            BoutPhase::Walkouts
        } else if seconds_left(self.clock) == 0 {
            BoutPhase::BetweenRounds
        } else {
            BoutPhase::InRound
        }
    }
}

// ---- the card ----

/// A promotion whose cards are on the board. Each has a scoreboard of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Promotion {
    Ufc,
    Pfl,
}

impl Promotion {
    pub const ALL: [Promotion; 2] = [Promotion::Ufc, Promotion::Pfl];

    pub fn label(self) -> &'static str {
        match self {
            Promotion::Ufc => "UFC",
            Promotion::Pfl => "PFL",
        }
    }

    /// From a league's slug or short name ("ufc", "UFC"), or the first word of a card's name.
    pub fn from_label(label: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|p| p.label().eq_ignore_ascii_case(label.trim()))
    }
}

/// A part of the card. Each has its own start time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Segment {
    EarlyPrelims,
    Prelims,
    Main,
}

/// The two bouts a card is sold on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Billing {
    Main,
    CoMain,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoutPhase {
    #[default]
    Scheduled,
    /// The fighters are coming out: walkouts, the tale of the tape, the staredown.
    Walkouts,
    InRound,
    /// The minute between two rounds, or the wait for the judges after the last one.
    BetweenRounds,
    Over,
    CalledOff,
}

impl BoutPhase {
    /// The first round has started and the bout is not over.
    pub fn fighting(self) -> bool {
        matches!(self, BoutPhase::InRound | BoutPhase::BetweenRounds)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Method {
    Submission,
    /// Knockout or technical knockout. The feed does not tell them apart.
    Knockout,
    Decision,
}

/// An official result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoutResult {
    /// The winner's place in [`Bout::fighters`]. Absent for a draw or a no contest: the feed does
    /// not say which of the two it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub winner: Option<u8>,
    /// Absent when the feed did not say, which is most PFL bouts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<Method>,
    pub round: u8,
    /// Seconds into that round.
    pub at_secs: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fighter {
    /// ESPN's athlete id, which is what a starred fighter is saved under. Empty: not announced.
    pub id: String,
    pub name: String,
    /// "Machado Garry" for Ian Machado Garry. The whole name when the feed has only one.
    pub last_name: String,
    /// "37-12-0": wins, losses, draws.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    /// The flag of the fighter's country.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bout {
    pub id: String,
    pub segment: Segment,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub billing: Option<Billing>,
    /// The first-named fighter, then the other one.
    pub fighters: [Fighter; 2],
    /// "Lightweight", "Women's Flyweight".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<String>,
    /// Rounds scheduled.
    pub rounds: u8,
    /// A belt is on the line, as far as the feed shows it. See [`is_title_bout`].
    #[serde(default, skip_serializing_if = "is_false")]
    pub title: bool,
    /// The start of its segment. The feed has no time for a single bout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starts_at: Option<Millis>,
    #[serde(default)]
    pub phase: BoutPhase,
    /// The round that is on, or the last one. 0 before the first.
    #[serde(default)]
    pub round: u8,
    /// Seconds left in the round. 0 unless one is on.
    #[serde(default)]
    pub clock_secs: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<BoutResult>,
    /// Feed ids of the knockdowns still in the bout's play list. The plays have no times, so the
    /// slate notes when a new one arrives. Not on the UI snapshot.
    #[serde(skip)]
    pub knockdowns: Vec<String>,
}

fn is_false(v: &bool) -> bool {
    !*v
}

impl Bout {
    /// "Oliveira vs. Lopes".
    pub fn matchup(&self) -> String {
        let [a, b] = &self.fighters;
        format!("{} vs. {}", a.last_name, b.last_name)
    }
}

/// Rounds in a bout, from `format.regulation.periods`.
pub fn scheduled_rounds(periods: Option<u8>) -> u8 {
    periods.filter(|n| *n > 0).unwrap_or(DEFAULT_ROUNDS)
}

/// A title bout: one of the two holds a belt and it is over five rounds.
///
/// Best effort. The site scoreboard has no field for it. It does list a champion's belt, so a
/// defense is found, and a vacant title, an interim title and every PFL title are missed.
pub fn is_title_bout(rounds: u8, holds_belt: bool) -> bool {
    holds_belt && rounds >= 5
}

/// The segment of each bout, from the start times the feed lists them under.
///
/// The site scoreboard does not name the segments, but all the bouts of one have the same time:
/// the last time is the main card, the one before it the prelims, anything earlier the early
/// prelims. A card under one time is all main card.
pub fn segments(starts: &[Option<Millis>]) -> Vec<Segment> {
    let mut times: Vec<Millis> = starts.iter().flatten().copied().collect();
    times.sort_unstable();
    times.dedup();
    starts
        .iter()
        .map(|start| {
            let later = start.map_or(0, |at| times.iter().filter(|t| **t > at).count());
            match later {
                0 => Segment::Main,
                1 => Segment::Prelims,
                _ => Segment::EarlyPrelims,
            }
        })
        .collect()
}

/// One card. It is on the UI snapshot too ([`GameView::fight_card`](crate::engine::GameView)).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FightCard {
    pub promotion: Promotion,
    /// "UFC Fight Night: Rodriguez vs. Garcia".
    pub name: String,
    /// "UFC Fight Night", "UFC 336", "PFL Lyon".
    pub short_name: String,
    /// "American Airlines Center · Dallas, TX".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub venue: Option<String>,
    /// In the order they are fought: the main event is last.
    pub bouts: Vec<Bout>,
    /// The place in `bouts` of the bout the card is at: the one that is on, else the next one,
    /// else (all over) the main event. Absent when the stream has not caught up with the feed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<u8>,
    /// It is on, or starts within half a day. The poller knows the time and sets this on every read
    /// ([`crate::session`]). A card is on the board for weeks, and its network is taken for a
    /// stream of it only on the day ([`crate::sources::matching`]).
    #[serde(skip)]
    pub today: bool,
}

impl FightCard {
    /// `None` with no bouts: the card has not been announced.
    pub fn new(
        promotion: Promotion,
        name: String,
        short_name: String,
        venue: Option<String>,
        mut bouts: Vec<Bout>,
    ) -> Option<Self> {
        for bout in &mut bouts {
            bout.billing = None;
        }
        let main = main_event_of(&bouts)?;
        bouts[main].billing = Some(Billing::Main);
        if let Some(co) = bouts[..main]
            .iter_mut()
            .rfind(|b| b.phase != BoutPhase::CalledOff)
            .filter(|b| b.segment == Segment::Main)
        {
            co.billing = Some(Billing::CoMain);
        }
        let mut card = Self {
            promotion,
            name,
            short_name,
            venue,
            bouts,
            at: None,
            today: false,
        };
        card.at = card
            .on()
            .or_else(|| card.next())
            .or(Some(main))
            .and_then(|i| u8::try_from(i).ok());
        Some(card)
    }

    /// The last bout of the night that has not been called off.
    pub fn main_event(&self) -> Option<&Bout> {
        self.bouts.get(main_event_of(&self.bouts)?)
    }

    /// The bout the card is at ([`FightCard::at`]).
    pub fn current(&self) -> Option<&Bout> {
        self.bouts.get(usize::from(self.at?))
    }

    /// The share of the card that is over, 0 to 1. Bouts that were called off are not on it.
    pub fn share_over(&self) -> f64 {
        let of = |wanted: fn(BoutPhase) -> bool| {
            self.bouts.iter().filter(|b| wanted(b.phase)).count() as f64
        };
        of(|p| p == BoutPhase::Over) / of(|p| p != BoutPhase::CalledOff).max(1.0)
    }

    /// The bout that is on: one with a round fought, else one whose fighters are coming out. With
    /// two of them (the feed was slow to close the first) it is the later one.
    fn on(&self) -> Option<usize> {
        let last = |wanted: fn(BoutPhase) -> bool| self.bouts.iter().rposition(|b| wanted(b.phase));
        last(BoutPhase::fighting).or_else(|| last(|p| p == BoutPhase::Walkouts))
    }

    /// The next bout to come: the first one after the last that is over.
    fn next(&self) -> Option<usize> {
        let to_come = |i: &usize| self.bouts[*i].phase == BoutPhase::Scheduled;
        let done = self
            .bouts
            .iter()
            .rposition(|b| b.phase == BoutPhase::Over)
            .map_or(0, |i| i + 1);
        (done..self.bouts.len())
            .find(to_come)
            .or_else(|| (0..done).find(to_come))
    }

    /// The card as one game: its status, the round, and the seconds left in it. `event_name` and
    /// `event_state` are the event's own `status.type`, read by the same [`STATUS_NAMES`].
    ///
    /// | The bouts | The card |
    /// |---|---|
    /// | None has started | `Scheduled` |
    /// | One is in a round or between two | `InProgress`, with that round |
    /// | The fighters are coming out | `InProgress`, round 0 |
    /// | One is over and the next has not opened | `Intermission` |
    /// | The main event is over, its result is not in | `InProgress`: the winner is still to be named |
    /// | The main event's result is in | `Final` |
    /// | All called off | `Postponed` |
    ///
    /// The event only fills in what the bouts leave out: it can say the card is over or off, and
    /// that it is under way when no bout has started. It never says a round is on.
    pub fn roll_up(&self, event_name: &str, event_state: &str) -> (GameStatus, u8, u32) {
        let event = status_word(event_name, event_state);
        let main = self
            .main_event()
            .filter(|b| b.phase != BoutPhase::CalledOff);
        let main = match (event, main) {
            (StatusWord::Over, _) => return (GameStatus::Final, 0, 0),
            (StatusWord::CalledOff, _) | (_, None) => return (GameStatus::Postponed, 0, 0),
            (StatusWord::NotStarted | StatusWord::InPlay, Some(main)) => main,
        };
        if let Some(bout) = self.on().map(|i| &self.bouts[i]) {
            let round = if bout.phase.fighting() { bout.round } else { 0 };
            return (GameStatus::InProgress, round, bout.clock_secs);
        }
        if main.phase == BoutPhase::Over {
            return match main.result {
                Some(_) => (GameStatus::Final, 0, 0),
                None => (GameStatus::InProgress, main.round, 0),
            };
        }
        if self.bouts.iter().any(|b| b.phase == BoutPhase::Over) {
            (GameStatus::Intermission, 0, 0)
        } else if event == StatusWord::InPlay {
            (GameStatus::InProgress, 0, 0)
        } else {
            (GameStatus::Scheduled, 0, 0)
        }
    }

    /// The card with nothing of how it is going, for a stream that has not caught up with the feed.
    pub fn unplayed(&self) -> Self {
        let mut card = self.clone();
        card.at = None;
        for bout in &mut card.bouts {
            if bout.phase != BoutPhase::CalledOff {
                bout.phase = BoutPhase::Scheduled;
            }
            bout.round = 0;
            bout.clock_secs = 0;
            bout.result = None;
            bout.knockdowns.clear();
        }
        card
    }
}

/// The last bout that has not been called off. With none left, the last one listed.
fn main_event_of(bouts: &[Bout]) -> Option<usize> {
    bouts
        .iter()
        .rposition(|b| b.phase != BoutPhase::CalledOff)
        .or(bouts.len().checked_sub(1))
}

/// The last name the short form of a name leaves ("I. Machado Garry" is "Machado Garry"). A fighter
/// with one name keeps it.
pub fn last_name(name: &str, short: &str) -> String {
    let last = short
        .split_once(". ")
        .map_or(short, |(_, rest)| rest)
        .trim();
    if last.is_empty() { name.trim() } else { last }.to_string()
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;

    pub(crate) fn fighter(id: &str, name: &str) -> Fighter {
        Fighter {
            id: id.into(),
            name: name.into(),
            last_name: name.rsplit(' ').next().unwrap_or(name).into(),
            record: Some("10-2-0".into()),
            flag: None,
        }
    }

    /// A three-round bout still to come. Its fighters are `{id}a` and `{id}b`.
    pub(crate) fn bout(id: &str, segment: Segment) -> Bout {
        Bout {
            id: id.into(),
            segment,
            billing: None,
            fighters: [
                fighter(&format!("{id}a"), &format!("Alan A{id}")),
                fighter(&format!("{id}b"), &format!("Bert B{id}")),
            ],
            weight: Some("Lightweight".into()),
            rounds: 3,
            title: false,
            starts_at: None,
            phase: BoutPhase::Scheduled,
            round: 0,
            clock_secs: 0,
            result: None,
            knockdowns: vec![],
        }
    }

    /// Early prelims e1 and e2, prelims p1 and p2, the co-main m1 and the main event m2 over five.
    pub(crate) fn six_bouts() -> Vec<Bout> {
        let mut bouts: Vec<Bout> = [
            ("e1", Segment::EarlyPrelims),
            ("e2", Segment::EarlyPrelims),
            ("p1", Segment::Prelims),
            ("p2", Segment::Prelims),
            ("m1", Segment::Main),
            ("m2", Segment::Main),
        ]
        .into_iter()
        .map(|(id, segment)| bout(id, segment))
        .collect();
        bouts[5].rounds = 5;
        bouts
    }

    pub(crate) fn card(bouts: Vec<Bout>) -> FightCard {
        FightCard::new(
            Promotion::Ufc,
            "UFC 900: Am2 vs. Bm2".into(),
            "UFC 900".into(),
            None,
            bouts,
        )
        .expect("a card has a bout")
    }

    /// Put a bout in a phase. An ended one gets an official result.
    pub(crate) fn set(bout: &mut Bout, phase: BoutPhase, round: u8, clock_secs: u32) {
        bout.phase = phase;
        bout.round = round;
        bout.clock_secs = clock_secs;
        bout.result = (phase == BoutPhase::Over).then_some(BoutResult {
            winner: Some(0),
            method: Some(Method::Decision),
            round,
            at_secs: ROUND_SECS,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{bout, card, set, six_bouts};
    use super::*;
    use BoutPhase::{BetweenRounds, CalledOff, InRound, Over, Scheduled, Walkouts};
    use PlayWord as P;

    fn live(period: u8, clock: u32, plays: &[PlayWord]) -> BoutPhase {
        BoutFeed {
            status_name: "STATUS_IN_PROGRESS",
            state: "in",
            period,
            clock,
            plays,
        }
        .phase()
    }

    fn by_status(name: &str, state: &str) -> BoutPhase {
        BoutFeed {
            status_name: name,
            state,
            period: 1,
            clock: 60,
            plays: &[],
        }
        .phase()
    }

    #[test]
    fn every_status_name_in_the_table_reads_as_written() {
        assert_eq!(by_status("STATUS_SCHEDULED", "pre"), Scheduled);
        assert_eq!(by_status("STATUS_IN_PROGRESS", "in"), InRound);
        assert_eq!(by_status("STATUS_FINAL", "post"), Over);
        assert_eq!(by_status("STATUS_CANCELED", "post"), CalledOff);
        assert_eq!(by_status("STATUS_POSTPONED", "post"), CalledOff);
    }

    #[test]
    fn a_status_name_nobody_has_seen_is_read_by_its_state() {
        for name in [
            "STATUS_SOMETHING_NEW",
            "STATUS_END_OF_ROUND",
            "STATUS_FIGHTERS_WALKING",
            "",
        ] {
            assert_eq!(by_status(name, "in"), InRound, "{name}");
            assert_eq!(by_status(name, "post"), Over, "{name}");
            assert_eq!(by_status(name, "pre"), Scheduled, "{name}");
            assert_eq!(by_status(name, ""), Scheduled, "{name}");
        }
        // The plays still say what kind of play it is.
        let feed = BoutFeed {
            status_name: "STATUS_FIGHTERS_WALKING",
            state: "in",
            period: 1,
            clock: 0,
            plays: &[P::Opening],
        };
        assert_eq!(feed.phase(), Walkouts);
    }

    #[test]
    fn plays_are_known_by_id_and_by_text() {
        for (id, text, word) in PLAY_TYPES {
            assert_eq!(play_word(id, ""), Some(*word), "{id}");
            assert_eq!(play_word("999", text), Some(*word), "{text}");
            assert_eq!(play_word("999", &text.to_uppercase()), Some(*word));
        }
        assert_eq!(play_word("999", "Glove Touch"), None);
        assert_eq!(play_word("", ""), None);
        assert_eq!(method_of("20"), Some(Method::Submission));
        assert_eq!(method_of("21"), Some(Method::Knockout));
        assert_eq!(method_of("22"), Some(Method::Decision));
        assert_eq!(method_of("19"), None);
    }

    #[test]
    fn the_newest_play_that_marks_a_phase_decides() {
        assert_eq!(live(1, 0, &[P::Opening, P::Opening]), Walkouts);
        assert_eq!(live(1, 3, &[P::RoundStart, P::Opening]), InRound);
        assert_eq!(
            live(1, 200, &[P::Knockdown, P::Action, P::RoundStart]),
            InRound
        );
        assert_eq!(
            live(1, 300, &[P::RoundEnd, P::Action, P::RoundStart]),
            BetweenRounds
        );
        assert_eq!(live(2, 0, &[P::RoundStart, P::RoundEnd]), InRound);
        assert_eq!(live(3, 300, &[P::Over, P::RoundEnd]), Over);
        // Ten plays into a round its start is off the list.
        assert_eq!(live(1, 250, &[P::Action; 10]), InRound);
        // A correction after the end does not put the bout back on.
        assert_eq!(live(3, 300, &[P::Action, P::Over, P::RoundEnd]), Over);
        assert_eq!(live(3, 300, &[P::RoundStart, P::Over]), Over);
    }

    #[test]
    fn plays_open_a_bout_whose_status_still_says_scheduled() {
        let feed = |plays| BoutFeed {
            status_name: "STATUS_SCHEDULED",
            state: "pre",
            period: 0,
            clock: 0,
            plays,
        };
        assert_eq!(feed(&[]).phase(), Scheduled);
        assert_eq!(feed(&[P::Opening]).phase(), Walkouts);
        assert_eq!(feed(&[P::RoundStart, P::Opening]).phase(), InRound);
    }

    #[test]
    fn without_plays_the_status_the_round_and_the_clock_decide() {
        assert_eq!(live(0, 0, &[]), Walkouts);
        assert_eq!(live(1, 0, &[]), InRound);
        assert_eq!(live(2, 299, &[]), InRound);
        assert_eq!(live(2, 300, &[]), BetweenRounds);
        assert_eq!(live(2, 301, &[]), BetweenRounds);
    }

    #[test]
    fn the_feeds_clock_is_time_into_the_round() {
        assert_eq!(seconds_left(0), 300);
        assert_eq!(seconds_left(58), 242);
        assert_eq!(seconds_left(300), 0);
        assert_eq!(seconds_left(9_999), 0);
    }

    #[test]
    fn segments_come_from_the_start_times() {
        use Segment::{EarlyPrelims, Main, Prelims};
        let of = |starts: &[u64]| segments(&starts.iter().map(|s| Some(*s)).collect::<Vec<_>>());
        assert_eq!(of(&[5, 5, 5]), [Main, Main, Main]);
        assert_eq!(of(&[1, 1, 5]), [Prelims, Prelims, Main]);
        assert_eq!(of(&[1, 3, 5]), [EarlyPrelims, Prelims, Main]);
        assert_eq!(
            of(&[0, 1, 3, 5]),
            [EarlyPrelims, EarlyPrelims, Prelims, Main]
        );
        assert_eq!(segments(&[Some(1), None]), [Main, Main]);
        assert!(segments(&[]).is_empty());
    }

    #[test]
    fn a_card_is_billed_on_its_last_two_main_card_bouts() {
        let billed = |c: &FightCard| -> Vec<(String, Billing)> {
            c.bouts
                .iter()
                .filter_map(|b| Some((b.id.clone(), b.billing?)))
                .collect()
        };
        let names = |a: &str, b: &str| {
            vec![
                (a.to_string(), Billing::CoMain),
                (b.to_string(), Billing::Main),
            ]
        };
        assert_eq!(billed(&card(six_bouts())), names("m1", "m2"));
        // The main event falls through on the day.
        let mut bouts = six_bouts();
        bouts[5].phase = CalledOff;
        let c = card(bouts);
        assert_eq!(c.main_event().unwrap().id, "m1");
        // The bout before it is a prelim, not a co-main.
        assert_eq!(billed(&c), [("m1".to_string(), Billing::Main)]);
        assert_eq!(
            billed(&card(vec![bout("x", Segment::Main)])),
            [("x".to_string(), Billing::Main)]
        );
        let none = FightCard::new(Promotion::Pfl, "PFL".into(), "PFL".into(), None, vec![]);
        assert!(none.is_none(), "nothing announced");
    }

    /// The status, the round, the clock and the bout the card is at.
    fn rolled(change: impl FnOnce(&mut Vec<Bout>)) -> (GameStatus, u8, u32, String) {
        let mut bouts = six_bouts();
        change(&mut bouts);
        let c = card(bouts);
        let (status, round, clock) = c.roll_up("STATUS_SCHEDULED", "pre");
        let at = c.current().map(|b| b.id.clone()).unwrap_or_default();
        (status, round, clock, at)
    }

    #[test]
    fn a_card_rolls_up_from_its_bouts() {
        use GameStatus as G;
        let at = |id: &str| id.to_string();
        assert_eq!(rolled(|_| {}), (G::Scheduled, 0, 0, at("e1")));
        assert_eq!(
            rolled(|b| set(&mut b[0], Walkouts, 0, 0)),
            (G::InProgress, 0, 0, at("e1")),
            "the show is on, no round yet"
        );
        assert_eq!(
            rolled(|b| set(&mut b[0], InRound, 1, 242)),
            (G::InProgress, 1, 242, at("e1"))
        );
        assert_eq!(
            rolled(|b| set(&mut b[0], BetweenRounds, 1, 0)),
            (G::InProgress, 1, 0, at("e1")),
            "the minute between rounds is not a break"
        );
        assert_eq!(
            rolled(|b| set(&mut b[0], Over, 2, 0)),
            (G::Intermission, 0, 0, at("e2")),
            "one is over and the next has not opened"
        );
        assert_eq!(
            rolled(|b| {
                set(&mut b[0], Over, 2, 0);
                set(&mut b[1], Walkouts, 0, 0);
            }),
            (G::InProgress, 0, 0, at("e2"))
        );
        // The feed is slow to close the first one.
        assert_eq!(
            rolled(|b| {
                set(&mut b[0], BetweenRounds, 3, 0);
                set(&mut b[1], InRound, 1, 280);
            }),
            (G::InProgress, 1, 280, at("e2"))
        );
    }

    #[test]
    fn a_card_is_final_once_the_main_events_result_is_in() {
        use GameStatus as G;
        let all_over = |b: &mut Vec<Bout>| b.iter_mut().for_each(|b| set(b, Over, 3, 0));
        assert_eq!(rolled(all_over), (G::Final, 0, 0, "m2".into()));
        // "Fight Over" is in and the judges have not been read out.
        assert_eq!(
            rolled(|b| {
                all_over(b);
                b[5].result = None;
            }),
            (G::InProgress, 3, 0, "m2".into())
        );
        // A bout that fell through and was left on the list does not hold the card open.
        assert_eq!(
            rolled(|b| {
                all_over(b);
                b[2] = bout("p1", Segment::Prelims);
            })
            .0,
            G::Final
        );
        assert_eq!(
            card(
                six_bouts()
                    .into_iter()
                    .map(|mut b| {
                        set(&mut b, Over, 1, 0);
                        b
                    })
                    .take(5)
                    .chain([bout("m2", Segment::Main)])
                    .collect()
            )
            .roll_up("STATUS_IN_PROGRESS", "in")
            .0,
            G::Intermission,
            "the main event is still to come"
        );
    }

    #[test]
    fn the_event_fills_in_what_its_bouts_leave_out() {
        use GameStatus as G;
        let unplayed = card(six_bouts());
        assert_eq!(unplayed.roll_up("STATUS_FINAL", "post"), (G::Final, 0, 0));
        assert_eq!(
            unplayed.roll_up("STATUS_CANCELED", "post"),
            (G::Postponed, 0, 0)
        );
        assert_eq!(
            unplayed.roll_up("STATUS_SOMETHING_NEW", "in"),
            (G::InProgress, 0, 0),
            "under way, and no round is on"
        );
        let mut bouts = six_bouts();
        set(&mut bouts[0], Over, 1, 0);
        assert_eq!(
            card(bouts).roll_up("STATUS_IN_PROGRESS", "in").0,
            G::Intermission,
            "the bouts are nearer the truth"
        );
    }

    #[test]
    fn a_bout_that_is_called_off_is_skipped() {
        use GameStatus as G;
        assert_eq!(
            rolled(|b| {
                set(&mut b[0], Over, 1, 0);
                b[1].phase = CalledOff;
            }),
            (G::Intermission, 0, 0, "p1".into())
        );
        assert_eq!(
            rolled(|b| b.iter_mut().for_each(|b| b.phase = CalledOff)),
            (G::Postponed, 0, 0, "m2".into()),
            "nothing is left on it"
        );
    }

    #[test]
    fn the_unplayed_card_gives_nothing_away() {
        let mut bouts = six_bouts();
        set(&mut bouts[0], Over, 2, 0);
        set(&mut bouts[1], InRound, 3, 40);
        bouts[1].knockdowns = vec!["k1".into()];
        let hidden = card(bouts).unplayed();
        assert_eq!(hidden.at, None);
        for b in &hidden.bouts {
            assert_eq!((b.phase, b.round, b.clock_secs), (Scheduled, 0, 0));
            assert!(b.result.is_none() && b.knockdowns.is_empty());
        }
        assert_eq!(hidden.bouts[5].billing, Some(Billing::Main));
    }

    #[test]
    fn a_last_name_is_what_the_short_name_leaves() {
        for (name, short, last) in [
            ("Charles Oliveira", "C. Oliveira", "Oliveira"),
            ("Ian Machado Garry", "I. Machado Garry", "Machado Garry"),
            ("Raul Rosas Jr.", "R. Rosas Jr.", "Rosas Jr."),
            ("J.P. Saint Louis", "J.P. Saint Louis", "Saint Louis"),
            ("Yizha", "Yizha", "Yizha"),
            ("Diego Lopes", "", "Diego Lopes"),
        ] {
            assert_eq!(last_name(name, short), last);
        }
    }

    #[test]
    fn a_card_survives_a_save_and_a_load() {
        let mut bouts = six_bouts();
        set(&mut bouts[0], Over, 2, 0);
        set(&mut bouts[1], InRound, 1, 100);
        let c = card(bouts);
        let json = serde_json::to_string(&c).unwrap();
        assert!(json.contains("\"promotion\":\"ufc\"") && json.contains("\"in_round\""));
        assert!(!json.contains("knockdowns"));
        assert_eq!(serde_json::from_str::<FightCard>(&json).unwrap(), c);
    }

    /// The UI's tests read the same file (`src/lib/fightCard.test.ts`), so a field that is renamed on
    /// one side only fails a test on the other.
    #[test]
    fn the_ui_reads_the_card_the_core_sends() {
        let file = include_str!("../../../src/test/fightCard.json");
        let ui: serde_json::Value = serde_json::from_str(file).unwrap();
        let read: FightCard = serde_json::from_value(ui.clone()).unwrap();
        assert_eq!(serde_json::to_value(&read).unwrap(), ui);
        let built = FightCard::new(
            read.promotion,
            read.name.clone(),
            read.short_name.clone(),
            read.venue.clone(),
            read.bouts.clone(),
        );
        assert_eq!(built, Some(read), "its billing and the bout it is at");
    }

    #[test]
    fn the_ui_knows_every_word_a_card_can_hold() {
        fn words<T: Serialize>(all: &[T]) -> Vec<String> {
            let word = |t| serde_json::to_string(t).unwrap().replace('"', "'");
            all.iter().map(word).collect()
        }
        let types = include_str!("../../../src/types.ts");
        let all = [
            words(&Promotion::ALL),
            words(&[Segment::EarlyPrelims, Segment::Prelims, Segment::Main]),
            words(&[Billing::Main, Billing::CoMain]),
            words(&[Scheduled, Walkouts, InRound, BetweenRounds, Over, CalledOff]),
            words(&[Method::Submission, Method::Knockout, Method::Decision]),
        ];
        for union in all.map(|words| words.join(" | ")) {
            assert!(types.contains(&union), "{union}");
        }
    }
}
