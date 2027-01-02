//! Each league's playoff format (ez-091): its rounds, who has a place and who meets whom.
//!
//! The same table draws the projection and the real bracket. To add a league, add a row to
//! [`LEAGUES`]. ADR-021, see docs/adrs/021-playoffs-for-every-sport.md.

use super::{SeedRow, SeedSheet};
use crate::bracket::Comes;
use crate::championship::Note;
use crate::model::{Sport, Team};
use std::collections::BTreeMap;

#[derive(Debug)]
pub(super) struct League {
    pub sport: Sport,
    pub id: &'static str,
    pub title: &'static str,
    pub short: &'static str,
    /// First round first. The last one has one tie.
    pub rounds: &'static [PlayoffRound],
    /// The parts of the field that only meet at the end: the group of a seed row, and its name on
    /// screen. One without a name for a field that is not divided. None: the four regions of the
    /// college tournament, which are not the same every year.
    pub halves: &'static [(&'static str, &'static str)],
    pub places: Places,
    /// The ties of one half, round by round.
    pub pairs: &'static [&'static [Pair]],
    pub boards: Boards,
}

#[derive(Debug)]
pub(super) struct PlayoffRound {
    pub name: &'static str,
    /// 1 is a single game.
    pub best_of: u8,
    /// How a headline names the round. One of these word runs is enough. The rounds are tried in
    /// order.
    pub says: &'static [&'static [&'static str]],
}

/// Who of the seed rows has a place.
#[derive(Debug)]
pub(super) enum Places {
    /// The first so many seeds of each half.
    Seeds(u8),
    /// The first three of each division, and the next two of the conference as wild cards (NHL).
    Divisions,
    /// The first twelve of the ranking, with one place kept for a team from outside the four big
    /// conferences (College Football Playoff).
    Ranking,
    /// Sixteen lines of four, dealt over the regions. A line with more teams plays for its places
    /// first (the college basketball tournament).
    Lines,
}

/// The scoreboards that have the games.
#[derive(Debug)]
pub(super) enum Boards {
    /// By the week of the postseason.
    Weeks(&'static [u16]),
    /// By date, from the first day of the postseason to the last.
    Dates,
    /// The whole of March and April.
    March,
}

/// Where a team in a tie comes from. In [`League::pairs`] the places are counted within the half.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Entry {
    /// A seed of the half. The second number is not 0 for the other team on the same line.
    Seed(u8, u8),
    /// The winner of a tie: its round and its place in it.
    Winner(usize, usize),
    Loser(usize, usize),
    /// The lowest seed still in, and the others: the NFL draws its second round again.
    Lowest,
    Other,
    /// Nothing says who yet.
    Open,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Pair {
    pub from: [Entry; 2],
    pub play_in: Option<PlayIn>,
}

/// A play-in game. The seeds change with its result, so it is found by its headline.
#[derive(Debug, Clone, Copy)]
pub(super) struct PlayIn {
    pub title: &'static str,
    pub says: &'static [&'static str],
    /// The seed its winner plays on as.
    pub seed: Option<u8>,
}

const fn seeds(a: u8, b: u8) -> Pair {
    pair(Entry::Seed(a, 0), Entry::Seed(b, 0))
}

/// The winners of two ties of the round before.
const fn winners(round: usize, a: usize, b: usize) -> Pair {
    pair(Entry::Winner(round, a), Entry::Winner(round, b))
}

/// A seed with a bye against the winner of a tie.
const fn bye(seed: u8, round: usize, place: usize) -> Pair {
    pair(Entry::Seed(seed, 0), Entry::Winner(round, place))
}

const fn pair(a: Entry, b: Entry) -> Pair {
    Pair {
        from: [a, b],
        play_in: None,
    }
}

const fn round(
    name: &'static str,
    best_of: u8,
    says: &'static [&'static [&'static str]],
) -> PlayoffRound {
    PlayoffRound {
        name,
        best_of,
        says,
    }
}

pub(super) const LEAGUES: &[League] = &[
    League {
        sport: Sport::CollegeFootball,
        id: "cfp",
        title: "College Football Playoff",
        short: "CFP",
        rounds: &[
            round("First Round", 1, &[&["first", "round"]]),
            round("Quarterfinals", 1, &[&["quarterfinal"], &["quarterfinals"]]),
            round("Semifinals", 1, &[&["semifinal"], &["semifinals"]]),
            round("National Championship", 1, &[&["championship"]]),
        ],
        halves: &[("", "")],
        places: Places::Ranking,
        // The places of ADR-020, so the projection looks like the bracket that follows it.
        pairs: &[
            &[seeds(5, 12), seeds(8, 9), seeds(6, 11), seeds(7, 10)],
            &[bye(4, 0, 0), bye(1, 0, 1), bye(3, 0, 2), bye(2, 0, 3)],
            &[winners(1, 0, 1), winners(1, 2, 3)],
            &[winners(2, 0, 1)],
        ],
        // The feed's number for "all bowl and playoff weeks".
        boards: Boards::Weeks(&[999]),
    },
    League {
        sport: Sport::ProFootball,
        id: "nfl",
        title: "NFL Playoffs",
        short: "NFL",
        rounds: &[
            round("Wild Card", 1, &[&["wild", "card"]]),
            round("Divisional", 1, &[&["divisional"]]),
            round("Conference Championships", 1, &[&["championship"]]),
            round("Super Bowl", 1, &[&["super", "bowl"]]),
        ],
        halves: &[("AFC", "AFC"), ("NFC", "NFC")],
        places: Places::Seeds(7),
        pairs: &[
            &[seeds(4, 5), seeds(3, 6), seeds(2, 7)],
            &[
                pair(Entry::Seed(1, 0), Entry::Lowest),
                pair(Entry::Other, Entry::Other),
            ],
            &[winners(1, 0, 1)],
        ],
        // Week 4 is the all-star game.
        boards: Boards::Weeks(&[1, 2, 3, 5]),
    },
    League {
        sport: Sport::Basketball,
        id: "nba",
        title: "NBA Playoffs",
        short: "NBA",
        rounds: &[
            round("Play-In", 1, &[&["play", "in"]]),
            round("First Round", 7, &[&["1st", "round"], &["first", "round"]]),
            round("Conference Semifinals", 7, &[&["semifinals"]]),
            round(
                "Conference Finals",
                7,
                &[
                    &["east", "finals"],
                    &["west", "finals"],
                    &["conference", "finals"],
                ],
            ),
            round("NBA Finals", 7, &[&["nba", "finals"]]),
        ],
        halves: &[("East", "East"), ("West", "West")],
        places: Places::Seeds(10),
        // The play-in is in the order of the seeds it leads to, so no lines cross.
        pairs: &[
            &[
                Pair {
                    from: [Entry::Loser(0, 2), Entry::Winner(0, 1)],
                    play_in: Some(PlayIn {
                        title: "8 seed game",
                        says: &["8th", "seed"],
                        seed: Some(8),
                    }),
                },
                Pair {
                    from: [Entry::Seed(9, 0), Entry::Seed(10, 0)],
                    play_in: Some(PlayIn {
                        title: "9 v 10 game",
                        says: &["9th", "place"],
                        seed: None,
                    }),
                },
                Pair {
                    from: [Entry::Seed(7, 0), Entry::Seed(8, 0)],
                    play_in: Some(PlayIn {
                        title: "7 seed game",
                        says: &["7th", "place"],
                        seed: Some(7),
                    }),
                },
            ],
            &[bye(1, 0, 0), seeds(4, 5), seeds(3, 6), bye(2, 0, 2)],
            &[winners(1, 0, 1), winners(1, 2, 3)],
            &[winners(2, 0, 1)],
        ],
        boards: Boards::Dates,
    },
    League {
        sport: Sport::Hockey,
        id: "nhl",
        title: "Stanley Cup Playoffs",
        short: "NHL",
        rounds: &[
            round("First Round", 7, &[&["1st", "round"], &["first", "round"]]),
            round(
                "Second Round",
                7,
                &[&["2nd", "round"], &["second", "round"]],
            ),
            round(
                "Conference Finals",
                7,
                &[
                    &["east", "final"],
                    &["west", "final"],
                    &["conference", "final"],
                ],
            ),
            round("Stanley Cup Final", 7, &[&["stanley", "cup", "final"]]),
        ],
        halves: &[("East", "East"), ("West", "West")],
        places: Places::Divisions,
        // 1 to 4 are the better division winner, the two behind it and the second wild card. 5 to
        // 8 are the other division's and the first wild card ([`divisions`]).
        pairs: &[
            &[seeds(1, 4), seeds(2, 3), seeds(6, 7), seeds(5, 8)],
            &[winners(0, 0, 1), winners(0, 2, 3)],
            &[winners(1, 0, 1)],
        ],
        boards: Boards::Dates,
    },
    League {
        sport: Sport::Baseball,
        id: "mlb",
        title: "MLB Postseason",
        short: "MLB",
        rounds: &[
            round(
                "Wild Card Series",
                3,
                &[&["alwc"], &["nlwc"], &["wild", "card"]],
            ),
            round(
                "Division Series",
                5,
                &[&["alds"], &["nlds"], &["division", "series"]],
            ),
            round(
                "Championship Series",
                7,
                &[&["alcs"], &["nlcs"], &["championship", "series"]],
            ),
            round("World Series", 7, &[&["world", "series"]]),
        ],
        halves: &[("AL", "AL"), ("NL", "NL")],
        places: Places::Seeds(6),
        pairs: &[
            &[seeds(4, 5), seeds(3, 6)],
            &[bye(1, 0, 0), bye(2, 0, 1)],
            &[winners(1, 0, 1)],
        ],
        boards: Boards::Dates,
    },
    League {
        sport: Sport::CollegeBasketball,
        id: "ncaam",
        title: "NCAA Men's Tournament",
        short: "NCAA",
        rounds: &[
            round(
                "Opening Round",
                1,
                &[&["first", "four"], &["opening", "round"]],
            ),
            round("First Round", 1, &[&["1st", "round"], &["first", "round"]]),
            round(
                "Second Round",
                1,
                &[&["2nd", "round"], &["second", "round"]],
            ),
            round("Sweet 16", 1, &[&["sweet", "16"], &["sweet", "sixteen"]]),
            round("Elite 8", 1, &[&["elite", "8"], &["elite", "eight"]]),
            round("Final Four", 1, &[&["final", "four"]]),
            round("National Championship", 1, &[&["national", "championship"]]),
        ],
        halves: &[],
        places: Places::Lines,
        pairs: &[],
        boards: Boards::March,
    },
];

/// The seeds that meet in a region of the college tournament, top to bottom.
const REGION_PAIRS: [[u8; 2]; 8] = [
    [1, 16],
    [8, 9],
    [5, 12],
    [4, 13],
    [6, 11],
    [3, 14],
    [7, 10],
    [2, 15],
];
pub(super) const REGIONS: usize = 4;
const LINES: u8 = 16;

/// The conferences whose teams do not take the place the College Football Playoff keeps for the
/// best of the others. An independent does not take it either.
const BIG_CONFERENCES: &[&str] = &["SEC", "Big Ten", "Big 12", "ACC", "FBS Indep."];
const PLAYOFF_PLACES: u8 = 12;

/// A team with a place in the playoffs.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Seat {
    pub team: Team,
    pub seed: Option<u8>,
    /// In place of a number: "A1" is the first of the Atlantic, "WC2" the second wild card.
    pub label: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct Half {
    pub name: String,
    pub seats: BTreeMap<(u8, u8), Seat>,
}

#[derive(Debug, Clone)]
pub(super) struct Field {
    pub halves: Vec<Half>,
    /// The halves that meet are next to each other.
    pub paired: bool,
}

impl Field {
    pub fn seat(&self, half: usize, seed: u8, other: u8) -> Option<&Seat> {
        self.halves.get(half)?.seats.get(&(seed, other))
    }

    /// The half a team is in, and its seat.
    pub fn seat_of(&self, team: &str) -> Option<(usize, &Seat)> {
        self.halves
            .iter()
            .enumerate()
            .find_map(|(h, half)| Some((h, half.seats.values().find(|s| s.team.id == team)?)))
    }
}

/// A tie of the whole bracket. The places of its entries are counted over the whole round.
#[derive(Debug, Clone)]
pub(super) struct Node {
    /// None once the halves have met.
    pub half: Option<usize>,
    pub pair: Pair,
}

impl League {
    pub fn of(sport: Sport) -> Option<&'static League> {
        LEAGUES.iter().find(|l| l.sport == sport)
    }

    /// The round a headline names, from 0.
    pub fn round_of(&self, note: &str) -> Option<usize> {
        let note = Note::read(note);
        self.rounds
            .iter()
            .position(|r| r.says.iter().any(|words| note.says(words)))
    }

    /// What to say of a place nobody is named for.
    pub fn nobody(&self) -> Option<Comes> {
        matches!(self.places, Places::Ranking).then_some(Comes::OtherConference)
    }

    /// Who would have which place if the season ended with this sheet. `None` when the sheet does
    /// not have every place.
    pub fn field(&self, sheet: &SeedSheet) -> Option<Field> {
        let halves = match self.places {
            Places::Seeds(last) => self.each_half(sheet, |rows| {
                (1..=last)
                    .map(|n| {
                        let row = rows.iter().find(|r| r.rank == n)?;
                        Some(((n, 0), seat(row, n)))
                    })
                    .collect()
            })?,
            Places::Divisions => self.each_half(sheet, divisions)?,
            Places::Ranking => self.each_half(sheet, |rows| Some(ranking(rows)))?,
            Places::Lines => dealt(&sheet.rows)?,
        };
        Some(Field {
            halves,
            paired: true,
        })
    }

    fn each_half(
        &self,
        sheet: &SeedSheet,
        seats: impl Fn(&[&SeedRow]) -> Option<BTreeMap<(u8, u8), Seat>>,
    ) -> Option<Vec<Half>> {
        self.halves
            .iter()
            .map(|(group, name)| {
                let mut rows: Vec<&SeedRow> = sheet
                    .rows
                    .iter()
                    .filter(|r| group.is_empty() || r.group == *group)
                    .collect();
                rows.sort_by_key(|r| r.rank);
                Some(Half {
                    name: name.to_string(),
                    seats: seats(&rows)?,
                })
            })
            .collect()
    }

    /// Every tie there will be, round by round, for this field.
    pub fn nodes(&self, field: &Field) -> Vec<Vec<Node>> {
        if matches!(self.places, Places::Lines) {
            return region_nodes(field, self.rounds.len());
        }
        let mut rounds: Vec<Vec<Node>> = self
            .pairs
            .iter()
            .map(|pairs| {
                let whole = field.halves.iter().enumerate().flat_map(|(h, _)| {
                    pairs.iter().map(move |pair| Node {
                        half: Some(h),
                        pair: Pair {
                            from: pair.from.map(|e| self.whole(e, h)),
                            ..*pair
                        },
                    })
                });
                whole.collect()
            })
            .collect();
        if field.halves.len() == 2 {
            rounds.push(vec![Node {
                half: None,
                pair: winners(rounds.len() - 1, 0, 1),
            }]);
        }
        rounds
    }

    /// An entry of a half with its place counted over the whole round.
    fn whole(&self, entry: Entry, half: usize) -> Entry {
        let at = |round: usize, place: usize| half * self.pairs[round].len() + place;
        match entry {
            Entry::Winner(round, place) => Entry::Winner(round, at(round, place)),
            Entry::Loser(round, place) => Entry::Loser(round, at(round, place)),
            other => other,
        }
    }
}

fn seat(row: &SeedRow, seed: u8) -> Seat {
    Seat {
        team: row.team.clone(),
        seed: Some(seed),
        label: None,
    }
}

/// The NHL's places in one conference, from rows in the order of their points. The better division
/// winner meets the second wild card and the other one the first.
fn divisions(rows: &[&SeedRow]) -> Option<BTreeMap<(u8, u8), Seat>> {
    let mut by_division: Vec<(&str, Vec<&SeedRow>)> = Vec::new();
    for row in rows {
        match by_division.iter_mut().find(|(d, _)| *d == row.division) {
            Some((_, of)) => of.push(row),
            None => by_division.push((&row.division, vec![row])),
        }
    }
    // The division of the best team is first.
    let [(a, first), (b, second)] = &by_division[..] else {
        return None;
    };
    let (Some(a3), Some(b3)) = (first.get(..3), second.get(..3)) else {
        return None;
    };
    let wild: Vec<&&SeedRow> = rows
        .iter()
        .filter(|r| !a3.iter().chain(b3).any(|x| x.team.id == r.team.id))
        .take(2)
        .collect();
    let labelled = |row: &SeedRow, label: String| Seat {
        team: row.team.clone(),
        seed: None,
        label: Some(label),
    };
    let mut seats = BTreeMap::new();
    for (at, division, of) in [(1, a, a3), (5, b, b3)] {
        let letter = division.chars().next()?;
        for (i, row) in (0u8..3).zip(of) {
            seats.insert((at + i, 0), labelled(row, format!("{letter}{}", i + 1)));
        }
    }
    for (at, i) in [(8, 0), (4, 1)] {
        seats.insert((at, 0), labelled(wild.get(i)?, format!("WC{}", i + 1)));
    }
    Some(seats)
}

/// The College Football Playoff from a ranking: its first twelve. With no team from outside the big
/// conferences among them, the best ranked one has the last place. When the ranking has none, that
/// place stays open.
fn ranking(rows: &[&SeedRow]) -> BTreeMap<(u8, u8), Seat> {
    let outside = |r: &&&SeedRow| !BIG_CONFERENCES.contains(&r.group.as_str());
    let (first, rest) = rows.split_at(rows.len().min(usize::from(PLAYOFF_PLACES)));
    let mut seats: BTreeMap<(u8, u8), Seat> = (1..)
        .zip(first)
        .map(|(n, row)| ((n, 0), seat(row, n)))
        .collect();
    if !first.iter().any(|r| outside(&r)) {
        seats.remove(&(PLAYOFF_PLACES, 0));
        if let Some(row) = rest.iter().find(outside) {
            seats.insert((PLAYOFF_PLACES, 0), seat(row, PLAYOFF_PLACES));
        }
    }
    seats
}

/// The college tournament from a projected field: each line of seeds is dealt over the regions, in
/// turn from the front and from the back. The best first seed's region meets the fourth's. On a
/// line with more than four teams the lowest play each other first, the best against the last.
fn dealt(rows: &[SeedRow]) -> Option<Vec<Half>> {
    let mut regions: [Half; REGIONS] = Default::default();
    for (i, half) in regions.iter_mut().enumerate() {
        half.name = format!("Region {}", i + 1);
    }
    // Where the region of each first seed is drawn: 1 and 4 in one half, 2 and 3 in the other.
    const DRAWN: [usize; REGIONS] = [0, 2, 3, 1];
    for line in 1..=LINES {
        let mut teams: Vec<&SeedRow> = rows.iter().filter(|r| r.line == Some(line)).collect();
        teams.sort_by_key(|r| r.rank);
        let games = teams.len().checked_sub(REGIONS).filter(|n| *n <= REGIONS)?;
        for place in 0..REGIONS {
            let region = if line % 2 == 1 {
                place
            } else {
                REGIONS - 1 - place
            };
            let seats = &mut regions[DRAWN[region]].seats;
            seats.insert((line, 0), seat(teams[place], line));
            if place >= REGIONS - games {
                let last = teams.len() - 1 - (place - (REGIONS - games));
                seats.insert((line, 1), seat(teams[last], line));
            }
        }
    }
    Some(regions.into())
}

/// The college tournament: a game for every line of a region with two teams on it, then four
/// regions of sixteen.
fn region_nodes(field: &Field, count: usize) -> Vec<Vec<Node>> {
    let mut rounds: Vec<Vec<Node>> = vec![Vec::new(); count];
    for (h, half) in field.halves.iter().enumerate() {
        for line in REGION_PAIRS {
            let from = line.map(|seed| {
                if !half.seats.contains_key(&(seed, 1)) {
                    return Entry::Seed(seed, 0);
                }
                rounds[0].push(Node {
                    half: Some(h),
                    pair: pair(Entry::Seed(seed, 0), Entry::Seed(seed, 1)),
                });
                Entry::Winner(0, rounds[0].len() - 1)
            });
            rounds[1].push(Node {
                half: Some(h),
                pair: pair(from[0], from[1]),
            });
        }
    }
    for round in 2..count {
        let ties = rounds[round - 1].len() / 2;
        for place in 0..ties {
            let half = (ties >= REGIONS).then(|| place * REGIONS / ties);
            let pair = if ties * 2 == REGIONS && !field.paired {
                pair(Entry::Open, Entry::Open)
            } else {
                winners(round - 1, place * 2, place * 2 + 1)
            };
            rounds[round].push(Node { half, pair });
        }
    }
    rounds
}
