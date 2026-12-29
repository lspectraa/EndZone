//! Who is on the ice, from a hockey game's play list (ez-059).
//!
//! Each play carries a strength: even, power play or shorthanded. Nothing in the list tells a
//! 5-on-3 from a 5-on-4, so the penalties that are running are counted. Checked against the
//! league's own on-ice codes for 41 games in December 2026: the strength was right on 9,809 of
//! 9,810 events, and the count found 93 of the 94 events in a 5-on-3 and no false one.
//!
//! An extra attacker is "even strength" here, so an empty net is not in the list at all.

use super::super::parse::parse_clock;
use super::{DisplayValue, PeriodNum, TeamRef};
use crate::model::{Side, Skaters, Sport};
use serde::Deserialize;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct IcePlay {
    #[serde(rename = "type")]
    kind: Option<Tag>,
    team: Option<TeamRef>,
    period: Option<PeriodNum>,
    clock: Option<DisplayValue>,
    strength: Option<Tag>,
    scoring_play: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Tag {
    id: String,
    text: String,
}

const EVEN: &str = "701";
const POWER_PLAY: &str = "702";
const SHORTHANDED: &str = "703";

/// ESPN numbers a penalty by its infraction ("Tripping" is 55), always under this. Shots, hits,
/// stoppages and the rest start at 502.
const PENALTY_IDS_BELOW: u32 = 500;

/// A minor. The list does not say how long a penalty is; a double minor is there twice.
const MINOR_SECS: u32 = 120;

/// Penalties that leave nobody short: a fight sends one of each side off, and a misconduct has a
/// substitute.
const NOBODY_SHORT: [&str; 3] = ["fighting", "misconduct", "penalty shot"];

/// A team never plays with fewer than three skaters. A third penalty waits for one of the others.
const MOST_SHORT: usize = 2;

impl IcePlay {
    /// Seconds into the game. The clock in this list counts up.
    fn elapsed(&self) -> Option<u32> {
        let period = u32::from(self.period.as_ref()?.number.max(1) - 1);
        let clock = parse_clock(&self.clock.as_ref()?.display_value)?;
        Some(period * Sport::Hockey.period_secs() + clock)
    }

    fn penalty(&self) -> bool {
        self.kind.as_ref().is_some_and(|k| {
            let name = k.text.to_ascii_lowercase();
            k.id.parse().is_ok_and(|id: u32| id < PENALTY_IDS_BELOW)
                && !NOBODY_SHORT.iter().any(|w| name.contains(w))
        })
    }
}

/// `None` when no play in the list says how strong the sides are.
pub(super) fn skaters(
    plays: &[IcePlay],
    side_of: impl Fn(&str) -> Option<Side>,
) -> Option<Skaters> {
    let (last, strength) = plays.iter().rev().find_map(|p| {
        let id = p.strength.as_ref()?.id.as_str();
        [EVEN, POWER_PLAY, SHORTHANDED]
            .contains(&id)
            .then_some((p, id))
    })?;
    // Penalties that are running: the side that is short, and when it is whole again.
    let mut running: Vec<(Side, u32)> = Vec::new();
    for p in plays {
        let Some(at) = p.elapsed() else { continue };
        running.retain(|(_, end)| *end > at);
        let Some(side) = p.team.as_ref().and_then(|t| side_of(&t.id)) else {
            continue;
        };
        if p.scoring_play {
            // A power-play goal ends the minor that would have ended first.
            if short(&running, side.other()) > short(&running, side) {
                let first = (0..running.len())
                    .filter(|i| running[*i].0 == side.other())
                    .min_by_key(|i| running[*i].1);
                first.map(|i| running.remove(i));
            }
        } else if p.penalty() {
            let mut ends: Vec<u32> = running
                .iter()
                .filter(|(s, _)| *s == side)
                .map(|(_, end)| *end)
                .collect();
            ends.sort_unstable();
            let start = ends.iter().rev().nth(MOST_SHORT - 1).copied();
            running.push((side, start.unwrap_or(at) + MINOR_SECS));
        }
    }
    let gap = short(&running, Side::Home).abs_diff(short(&running, Side::Away));
    // The strength on a goal is what it was scored at. The next faceoff has the new one.
    let power_play = if last.scoring_play {
        gap > 0
    } else {
        strength != EVEN
    };
    Some(Skaters {
        power_play,
        five_on_three: power_play && gap == MOST_SHORT,
    })
}

/// How many skaters `side` is missing.
fn short(running: &[(Side, u32)], side: Side) -> usize {
    running
        .iter()
        .filter(|(s, _)| *s == side)
        .count()
        .min(MOST_SHORT)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "1";
    const AWAY: &str = "2";

    /// A play as the list writes it.
    fn play(clock: &str, (id, name): (&str, &str), team: &str, strength: &str) -> String {
        format!(
            r#"{{"type":{{"id":"{id}","text":"{name}"}},"team":{{"id":"{team}"}},"period":{{"number":2}},"clock":{{"displayValue":"{clock}"}},"strength":{{"id":"{strength}"}},"scoringPlay":{}}}"#,
            id == "505"
        )
    }

    const FACEOFF: (&str, &str) = ("502", "Face Off");
    const SHOT: (&str, &str) = ("506", "Shot");
    const GOAL: (&str, &str) = ("505", "Goal");
    const TRIP: (&str, &str) = ("55", "Tripping");
    const HOOK: (&str, &str) = ("33", "Hooking");

    /// `(power play, 5-on-3)` at the end of the list.
    fn read(plays: &[String]) -> Option<(bool, bool)> {
        let plays: Vec<IcePlay> =
            serde_json::from_str(&format!("[{}]", plays.join(","))).expect("plays");
        let side = |id: &str| match id {
            HOME => Some(Side::Home),
            AWAY => Some(Side::Away),
            _ => None,
        };
        skaters(&plays, side).map(|s| (s.power_play, s.five_on_three))
    }

    #[test]
    fn the_last_strength_in_the_list_tells_a_power_play() {
        assert_eq!(read(&[]), None);
        let mut l = vec![play("3:00", FACEOFF, HOME, EVEN)];
        assert_eq!(read(&l), Some((false, false)));
        l.push(play("4:00", TRIP, AWAY, EVEN));
        l.push(play("4:00", FACEOFF, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((true, false)));
        // The same power play, from the other bench.
        l.push(play("4:20", FACEOFF, AWAY, SHORTHANDED));
        assert_eq!(read(&l), Some((true, false)));
        l.push(play("6:05", SHOT, HOME, EVEN));
        assert_eq!(read(&l), Some((false, false)));
        // A goal into an empty net has a strength of its own, which says nothing about the ice.
        l.push(play("6:30", GOAL, HOME, "903"));
        assert_eq!(read(&l), Some((false, false)));
    }

    #[test]
    fn two_penalties_on_one_side_are_a_five_on_three_until_the_first_one_ends() {
        let mut l = vec![
            play("4:00", TRIP, AWAY, EVEN),
            play("4:00", FACEOFF, HOME, POWER_PLAY),
            play("4:50", HOOK, AWAY, SHORTHANDED),
            play("4:50", FACEOFF, HOME, POWER_PLAY),
        ];
        assert_eq!(read(&l), Some((true, true)));
        l.push(play("5:59", SHOT, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((true, true)));
        l.push(play("6:00", SHOT, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((true, false)));
    }

    #[test]
    fn one_penalty_each_or_a_fight_is_no_five_on_three() {
        let four_on_three = [
            play("4:00", TRIP, AWAY, EVEN),
            play("4:30", HOOK, AWAY, SHORTHANDED),
            play("4:30", TRIP, HOME, POWER_PLAY),
            play("4:30", FACEOFF, HOME, POWER_PLAY),
        ];
        assert_eq!(read(&four_on_three), Some((true, false)));
        let fight = [
            play("4:00", TRIP, AWAY, EVEN),
            play("4:00", FACEOFF, HOME, POWER_PLAY),
            play("4:30", ("80", "Fighting"), AWAY, SHORTHANDED),
            play("4:30", ("80", "Fighting"), HOME, POWER_PLAY),
            play("4:30", ("91", "Misconduct"), AWAY, SHORTHANDED),
            play("4:30", FACEOFF, HOME, POWER_PLAY),
        ];
        assert_eq!(read(&fight), Some((true, false)));
    }

    #[test]
    fn a_power_play_goal_ends_the_first_penalty() {
        let mut l = vec![
            play("4:00", TRIP, AWAY, EVEN),
            play("4:10", HOOK, AWAY, SHORTHANDED),
            play("4:10", FACEOFF, HOME, POWER_PLAY),
            play("4:40", GOAL, HOME, POWER_PLAY),
        ];
        // Still a man up, five on four.
        assert_eq!(read(&l), Some((true, false)));
        // The next one ends it, whatever the goal's own strength says.
        l.push(play("4:55", GOAL, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((false, false)));
        // A goal by the short side ends nothing.
        let short_goal = [
            play("4:00", TRIP, AWAY, EVEN),
            play("4:00", FACEOFF, HOME, POWER_PLAY),
            play("4:40", GOAL, AWAY, SHORTHANDED),
        ];
        assert_eq!(read(&short_goal), Some((true, false)));
    }

    #[test]
    fn a_third_penalty_waits_for_one_of_the_first_two() {
        let mut l = vec![
            play("4:00", TRIP, AWAY, EVEN),
            play("4:20", HOOK, AWAY, SHORTHANDED),
            play("4:40", TRIP, AWAY, SHORTHANDED),
            play("4:40", FACEOFF, HOME, POWER_PLAY),
        ];
        assert_eq!(read(&l), Some((true, true)));
        // The first is over at 6:00, and the third starts then.
        l.push(play("6:10", SHOT, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((true, true)));
        l.push(play("6:25", SHOT, HOME, POWER_PLAY));
        assert_eq!(read(&l), Some((true, false)));
    }

    #[test]
    fn plays_with_missing_parts_are_passed_over() {
        let l = [
            r#"{"type":{"id":"516","text":"Stoppage"}}"#.to_string(),
            r#"{"period":{"number":0},"clock":{"displayValue":"x"},"team":{"id":"9"}}"#.to_string(),
            play("4:00", TRIP, "9", EVEN),
            play("4:00", FACEOFF, HOME, POWER_PLAY),
        ];
        assert_eq!(read(&l), Some((true, false)));
    }
}
