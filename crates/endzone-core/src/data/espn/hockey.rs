//! Who is on the ice in a hockey game (ez-059).
//!
//! The scoreboard does not say. Two other bodies do:
//!
//! - The game's summary lists the players of each side on the ice (`onIce`) and which players are
//!   goalies (`boxscore`). That tells a power play, a 5-on-3 and a pulled goalie apart, and whose it is.
//! - The game's situation resource is about 400 bytes and has a `powerPlay` flag. Its `emptyNet` flag
//!   is not read: it was false in all 21 games that ended with a goalie pulled.
//!
//! What was compared with the league's own codes, and how often it was right, is in
//! docs/ESPN_DATA.md.

use crate::model::{OnIce, Skaters};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    header: Header,
    boxscore: Boxscore,
    on_ice: Vec<IceTeam>,
}

#[derive(Debug, Deserialize)]
struct Header {
    competitions: Vec<Competition>,
}

#[derive(Debug, Deserialize)]
struct Competition {
    competitors: Vec<Competitor>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competitor {
    id: String,
    home_away: String,
}

#[derive(Debug, Deserialize)]
struct Boxscore {
    players: Vec<TeamBox>,
}

#[derive(Debug, Deserialize)]
struct TeamBox {
    team: Id,
    statistics: Vec<Group>,
}

#[derive(Debug, Deserialize)]
struct Group {
    #[serde(default)]
    name: String,
    #[serde(default)]
    athletes: Vec<Row>,
}

#[derive(Debug, Deserialize)]
struct Row {
    athlete: Id,
}

#[derive(Debug, Deserialize)]
struct Id {
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IceTeam {
    team_id: String,
    entries: Vec<IcePlayer>,
}

#[derive(Debug, Deserialize)]
struct IcePlayer {
    athleteid: String,
}

/// Three skaters is the fewest a side plays with. Six is five and the extra one for the goalie.
/// Another number is a line change or a list that is being rewritten.
const SKATERS_ON_ICE: std::ops::RangeInclusive<usize> = 3..=6;

/// `None` when the summary does not say, or says something that cannot be.
pub(super) fn skaters(body: &str) -> Option<Skaters> {
    let s: Summary = serde_json::from_str(body).ok()?;
    let teams = &s.header.competitions.first()?.competitors;
    let side = |home_away: &str| {
        let team = &teams.iter().find(|t| t.home_away == home_away)?.id;
        let goalies: Vec<&str> = s
            .boxscore
            .players
            .iter()
            .filter(|t| t.team.id == *team)
            .flat_map(|t| &t.statistics)
            .filter(|group| group.name == "goalies")
            .flat_map(|group| &group.athletes)
            .map(|row| row.athlete.id.as_str())
            .collect();
        let on = &s.on_ice.iter().find(|t| t.team_id == *team)?.entries;
        let goalie = on.iter().any(|p| goalies.contains(&p.athleteid.as_str()));
        let skaters = on.len() - usize::from(goalie);
        // Without a list of goalies every goalie would look pulled.
        (!goalies.is_empty() && SKATERS_ON_ICE.contains(&skaters)).then_some(OnIce {
            skaters: skaters as u8,
            goalie,
        })
    };
    Some(Skaters {
        away: side("away")?,
        home: side("home")?,
    })
}

/// The flag in a game's situation resource.
pub(super) fn power_play(body: &str) -> Option<bool> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    v.get("powerPlay")?.as_bool()
}

/// Test bodies in the shape of a summary, for the poller and the shell too.
#[cfg(test)]
pub(crate) mod test_support {
    /// `away` and `home` are `(skaters, goalie on the ice)`. Players 100 to 105 and 200 to 205
    /// are skaters, 199 and 299 goalies.
    pub fn summary(away: (u32, bool), home: (u32, bool)) -> String {
        let on = |first: u32, (skaters, goalie): (u32, bool)| {
            (first..first + skaters)
                .chain(goalie.then_some(first + 99))
                .map(|id| {
                    format!(r#"{{"whereabouts":{{"id":"1","description":"In Play"}},"athleteid":"{id}"}}"#)
                })
                .collect::<Vec<_>>()
                .join(",")
        };
        let players = |team: &str, goalie: u32| {
            format!(
                r#"{{"team":{{"id":"{team}"}},"statistics":[{{"name":"forwards","athletes":[]}},{{"name":"goalies","athletes":[{{"athlete":{{"id":"{goalie}"}}}}]}}]}}"#
            )
        };
        format!(
            r#"{{"header":{{"competitions":[{{"competitors":[{{"id":"2","homeAway":"home"}},{{"id":"1","homeAway":"away"}}]}}]}},"boxscore":{{"players":[{},{}]}},"onIce":[{{"teamId":"2","entries":[{}]}},{{"teamId":"1","entries":[{}]}}]}}"#,
            players("1", 199),
            players("2", 299),
            on(200, home),
            on(100, away),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::summary;
    use super::*;
    use crate::model::Side;

    const FULL: (u32, bool) = (5, true);

    #[test]
    fn the_players_on_the_ice_are_counted_for_each_side() {
        let on = |skaters, goalie| OnIce { skaters, goalie };
        let read = |away, home| skaters(&summary(away, home)).unwrap();
        let s = read((4, true), (6, false));
        assert_eq!((s.away, s.home), (on(4, true), on(6, false)));
        assert_eq!(read(FULL, FULL).advantage(), None);
        assert_eq!(read((4, true), FULL).advantage(), Some((Side::Home, 1)));
        assert_eq!(read(FULL, (3, true)).advantage(), Some((Side::Away, 2)));
        // Four on three, and three on three in overtime.
        assert_eq!(
            read((4, true), (3, true)).advantage(),
            Some((Side::Away, 1))
        );
        assert_eq!(read((3, true), (3, true)).advantage(), None);
    }

    #[test]
    fn the_extra_attacker_for_a_pulled_goalie_is_no_power_play() {
        let read = |away, home| skaters(&summary(away, home)).unwrap().advantage();
        assert_eq!(read((6, false), FULL), None);
        // Pulled on a power play, and pulled a man short.
        assert_eq!(read((6, false), (4, true)), Some((Side::Away, 1)));
        assert_eq!(read(FULL, (5, false)), Some((Side::Away, 1)));
    }

    #[test]
    fn a_summary_that_cannot_be_right_says_nothing() {
        assert!(skaters(&summary(FULL, FULL)).is_some());
        for odd in [(0, true), (2, true), (7, true)] {
            assert_eq!(skaters(&summary(odd, FULL)), None, "{odd:?}");
        }
        let whole = summary(FULL, FULL);
        // No goalies in the box score, no list for a side, and other shapes.
        assert_eq!(skaters(&whole.replace("goalies", "others")), None);
        assert_eq!(
            skaters(&whole.replace(r#""teamId":"1""#, r#""teamId":"9""#)),
            None
        );
        assert_eq!(skaters(&whole.replace("onIce", "bench")), None);
        for body in [
            "",
            "{}",
            r#"{"onIce":7}"#,
            r#"{"onIce":null,"boxscore":{}}"#,
        ] {
            assert_eq!(skaters(body), None, "{body}");
        }
    }

    #[test]
    fn the_situation_resource_has_the_power_play_flag() {
        assert_eq!(
            power_play(r#"{"powerPlay":true,"emptyNet":false}"#),
            Some(true)
        );
        assert_eq!(power_play(r#"{"powerPlay":false}"#), Some(false));
        // A college game's has only a link to itself.
        for body in [r#"{"$ref":"x"}"#, r#"{"powerPlay":"5v4"}"#, "[]", ""] {
            assert_eq!(power_play(body), None, "{body}");
        }
    }
}
