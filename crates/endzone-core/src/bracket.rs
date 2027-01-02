//! Playoff brackets (ez-090).
//!
//! A bracket is drawn from the games of a tournament that are on the boards the app already reads:
//! the teams, the seeds, the scores and the round in the headline. Which game feeds which comes
//! from the feed's own record of a game ([`BracketSpot`]). Until every one of those is read, or
//! when one cannot be, it is worked out from the seeds.
//!
//! Nothing here knows a sport. A tournament is a row in [`TOURNAMENTS`].
//! ADR-020, see docs/adrs/020-playoff-bracket.md.
//!
//! The other leagues' brackets and the projections (ez-091) are drawn by [`crate::playoffs`], as
//! the same [`BracketView`].

use crate::championship::Note;
use crate::engine::GameView;
use crate::model::{Game, GameId, GameStatus, Millis, SeasonType, Side, Sport, Team};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;

/// One round of a tournament.
#[derive(Debug)]
pub struct Round {
    pub name: &'static str,
    /// How a headline names this round. One of these word runs is enough. The rounds are tried in
    /// order, so a later round's words may also be in the tournament's own name.
    pub says: &'static [&'static [&'static str]],
    pub games: usize,
}

/// A tournament EndZone can draw. To add one, add a row to [`TOURNAMENTS`].
#[derive(Debug)]
pub struct Tournament {
    pub id: &'static str,
    pub sport: Sport,
    /// The feed's own number for it (`tournamentId`). `None`: the feed has none, so its games are
    /// known by the headline and no structure is asked for.
    pub feed_id: Option<u32>,
    /// The words of the headline that name the tournament.
    pub says: &'static [&'static str],
    pub title: &'static str,
    pub short: &'static str,
    /// First round first. The last one has one game.
    pub rounds: &'static [Round],
    /// The seeds that can come out of each part of the bracket, top to bottom. Empty when the
    /// board has no seeds or the pairs are drawn again after a round (the NFL).
    pub lines: &'static [&'static [u8]],
}

pub const TOURNAMENTS: &[Tournament] = &[Tournament {
    id: "cfp",
    sport: Sport::CollegeFootball,
    feed_id: Some(98),
    says: &["college", "football", "playoff"],
    title: "College Football Playoff",
    short: "CFP",
    rounds: &[
        Round {
            name: "First Round",
            says: &[&["first", "round"]],
            games: 4,
        },
        Round {
            name: "Quarterfinals",
            says: &[&["quarterfinal"], &["quarterfinals"]],
            games: 4,
        },
        Round {
            name: "Semifinals",
            says: &[&["semifinal"], &["semifinals"]],
            games: 2,
        },
        Round {
            name: "National Championship",
            says: &[&["championship"]],
            games: 1,
        },
    ],
    lines: &[&[4, 5, 12], &[1, 8, 9], &[3, 6, 11], &[2, 7, 10]],
}];

/// Where the feed says a game is in its bracket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BracketSpot {
    /// The feed's number for the matchup. It is the same every year.
    pub id: String,
    /// 1 is the first round.
    pub round: u8,
    /// Place in the round from the top, from 1.
    pub location: u8,
    /// The matchup the winner goes to. `None` on the last game.
    pub next: Option<String>,
}

/// A bracket as the screen shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BracketView {
    pub id: String,
    pub sport: Sport,
    pub title: String,
    /// "CFP".
    pub short: String,
    pub rounds: Vec<RoundView>,
    /// The round being played or up next, as a place in `rounds`.
    pub current: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundView {
    pub name: String,
    pub matchups: Vec<Matchup>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Matchup {
    /// "r2-1": round and place, both from 1.
    pub id: String,
    /// The game on the board. Absent while the feed does not have it yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game_id: Option<GameId>,
    /// "Rose Bowl Game", from the headline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<String>,
    /// The matchup the winner goes to. Absent on the last game, and while it is not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
    pub status: GameStatus,
    /// The game's [`GameView::clock_label`]: "Q4 1:58", "FINAL".
    #[serde(default)]
    pub clock_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starts_at: Option<u64>,
    /// [`GameView::score_pending`]: the stream is behind the feed, so there is no score here yet.
    #[serde(default)]
    pub score_pending: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub broadcasts: Vec<String>,
    /// Top and bottom. A team with a bye, then the winners of the round before from the top.
    pub slots: [Slot; 2],
    /// The conference, league or region it is in. Absent once those have met (ez-091).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Absent for a single game (ez-091). The teams' scores are their wins then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series: Option<Series>,
}

/// A best-of series. The matchup's other fields are about the game that is on, or the next one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Series {
    pub best_of: u8,
    /// Which game of the series that is. Absent when none is on the schedule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game: Option<u8>,
    /// The score of the game that is on, top and bottom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<[u16; 2]>,
}

/// Who comes to an open slot, when it is not the winner of the two it names (ez-091).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Comes {
    /// The loser of the two it names (the NBA play-in).
    Loser,
    /// The NFL draws its second round again: the lowest seed still in, and the other winners.
    LowestSeed,
    OtherWinner,
    /// The best team from outside the big conferences, when the ranking has none (a projected
    /// College Football Playoff).
    OtherConference,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    /// Absent until it is known who plays here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<Team>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u8>,
    /// In place of a number: "A1", "WC2" (the NHL, ez-091).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Absent before the game and while its score is pending.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub score: Option<u16>,
    #[serde(default)]
    pub won: bool,
    /// The two teams whose winner comes here. One entry: the name of that game, when the two are not
    /// known yet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub awaits: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comes: Option<Comes>,
}

/// A game that was on no board for this long is out of its bracket. The slate drops a final after
/// six hours and the next poll brings it back, so a game can be gone for one poll.
const GONE_AFTER_MS: Millis = 10 * 60_000;

/// A tournament game and how the screen shows it.
#[derive(Debug, Clone)]
struct Member {
    /// Place in the table.
    tournament: usize,
    game: Arc<Game>,
    view: Arc<GameView>,
    seen: Millis,
}

/// The brackets of the games on the boards. The engine brings it up to date once a tick.
#[derive(Debug, Clone)]
pub struct BracketBook {
    tournaments: &'static [Tournament],
    members: Vec<Member>,
    spots: BTreeMap<GameId, BracketSpot>,
    opened: bool,
    views: Vec<Arc<BracketView>>,
}

impl Default for BracketBook {
    fn default() -> Self {
        Self::new(TOURNAMENTS)
    }
}

impl BracketBook {
    pub fn new(tournaments: &'static [Tournament]) -> Self {
        Self {
            tournaments,
            members: Vec::new(),
            spots: BTreeMap::new(),
            opened: false,
            views: Vec::new(),
        }
    }

    /// The user opened a bracket, so the structure is worth reading.
    pub fn open(&mut self) {
        self.opened = true;
    }

    /// The games whose place in the bracket is still to be read. None before a bracket is opened.
    pub fn unread(&self) -> impl Iterator<Item = &Arc<Game>> {
        self.members
            .iter()
            .filter(|m| self.opened && self.tournaments[m.tournament].feed_id.is_some())
            .map(|m| &m.game)
            .filter(|g| !self.spots.contains_key(&g.id))
    }

    pub fn learn(&mut self, game: &str, spot: BracketSpot) {
        self.spots.insert(game.to_string(), spot);
        self.draw();
    }

    /// Every bracket with a game on the boards, in table order. An unchanged one keeps its `Arc`.
    pub fn views(&self) -> &[Arc<BracketView>] {
        &self.views
    }

    /// Take in the games as they are drawn now.
    pub fn update<'a>(
        &mut self,
        now: Millis,
        drawn: impl Iterator<Item = (&'a Arc<Game>, &'a Arc<GameView>)>,
    ) {
        let mut changed = false;
        for (game, view) in drawn.filter(|(_, view)| !view.off_board) {
            let Some(tournament) = self.tournaments.iter().position(|t| t.holds(game)) else {
                continue;
            };
            let member = Member {
                tournament,
                game: game.clone(),
                view: view.clone(),
                seen: now,
            };
            match self.members.iter_mut().find(|m| m.view.id == view.id) {
                Some(was) => {
                    changed |= !Arc::ptr_eq(&was.view, view);
                    *was = member;
                }
                None => {
                    changed = true;
                    self.members.push(member);
                }
            }
        }
        let known = self.members.len();
        self.members
            .retain(|m| now.saturating_sub(m.seen) < GONE_AFTER_MS);
        if changed || self.members.len() != known {
            self.draw();
        }
    }

    fn draw(&mut self) {
        let drawn: Vec<BracketView> = self
            .tournaments
            .iter()
            .enumerate()
            .filter_map(|(at, t)| {
                let games: Vec<&Member> =
                    self.members.iter().filter(|m| m.tournament == at).collect();
                (!games.is_empty()).then(|| t.draw(&games, &self.spots))
            })
            .collect();
        self.views = drawn
            .into_iter()
            .map(|new| match self.views.iter().find(|was| ***was == new) {
                Some(same) => same.clone(),
                None => Arc::new(new),
            })
            .collect();
    }
}

/// A place in the bracket: round and place in it, both from 0.
type At = (usize, usize);

/// One place of the grid.
#[derive(Default)]
struct Cell<'a> {
    game: Option<&'a Member>,
    /// Its place in the round is a guess: the feed does not say and no seed tells.
    guessed: bool,
    /// Where in the next round the winner goes.
    next: Option<usize>,
}

impl Tournament {
    fn holds(&self, g: &Game) -> bool {
        if g.sport != self.sport || g.season() != Some(SeasonType::Postseason) {
            return false;
        }
        match (self.feed_id, g.tournament_id) {
            (Some(ours), Some(theirs)) => ours == theirs,
            _ => g
                .note
                .as_deref()
                .is_some_and(|n| Note::read(n).says(self.says)),
        }
    }

    /// The round a headline names, from 0.
    fn round_of(&self, g: &Game) -> Option<usize> {
        let note = Note::read(g.note.as_deref()?);
        self.rounds
            .iter()
            .position(|r| r.says.iter().any(|words| note.says(words)))
    }

    /// A team's seed. The board sends it as the rank of a playoff team.
    fn seed(&self, team: &Team) -> Option<u8> {
        team.rank
            .filter(|seed| self.lines.iter().any(|line| line.contains(seed)))
    }

    /// Where the winner goes when the rounds are played top to bottom.
    fn onward(&self, (round, place): At) -> Option<usize> {
        let next = self.rounds.get(round + 1)?;
        Some(place * next.games / self.rounds[round].games)
    }

    /// Where the seeds put a game.
    fn seeded(&self, round: usize, g: &Game) -> Option<usize> {
        let seed = [&g.home, &g.away]
            .into_iter()
            .filter(|t| known(t))
            .find_map(|t| self.seed(t))?;
        let line = self.lines.iter().position(|l| l.contains(&seed))?;
        Some(line * self.rounds[round].games / self.lines.len())
    }

    /// Every game in its place as the feed has it. `None` unless it has them all, each in a place
    /// of its own and in the round the headline says.
    fn told_places<'a>(
        &self,
        games: &[&'a Member],
        spots: &BTreeMap<GameId, BracketSpot>,
    ) -> Option<BTreeMap<At, (&'a Member, Option<At>)>> {
        let at = |s: &BracketSpot| {
            let round = usize::from(s.round).checked_sub(1)?;
            let place = usize::from(s.location).checked_sub(1)?;
            (place < self.rounds.get(round)?.games).then_some((round, place))
        };
        let read: Vec<(&Member, &BracketSpot, At)> = games
            .iter()
            .map(|m| {
                let spot = spots.get(&m.game.id)?;
                let at = at(spot)?;
                let agrees = self.round_of(&m.game).is_none_or(|round| round == at.0);
                agrees.then_some((*m, spot, at))
            })
            .collect::<Option<_>>()?;
        let placed: BTreeMap<At, _> = read
            .iter()
            .map(|(m, spot, place)| {
                let next = read
                    .iter()
                    .find(|(_, other, to)| {
                        spot.next.as_ref() == Some(&other.id) && to.0 == place.0 + 1
                    })
                    .map(|(_, _, to)| *to);
                (*place, (*m, next))
            })
            .collect();
        (placed.len() == games.len()).then_some(placed)
    }

    fn empty(&self) -> Vec<Vec<Cell<'static>>> {
        self.rounds
            .iter()
            .map(|r| (0..r.games).map(|_| Cell::default()).collect())
            .collect()
    }

    fn grid<'a>(
        &self,
        games: &[&'a Member],
        spots: &BTreeMap<GameId, BracketSpot>,
    ) -> Vec<Vec<Cell<'a>>> {
        let mut grid: Vec<Vec<Cell<'a>>> = self.empty();
        if let Some(placed) = self.told_places(games, spots) {
            for (round, row) in grid.iter_mut().enumerate() {
                for (place, cell) in row.iter_mut().enumerate() {
                    let told = placed.get(&(round, place));
                    cell.game = told.map(|(m, _)| *m);
                    cell.next = told
                        .and_then(|(_, next)| next.map(|(_, place)| place))
                        .or_else(|| self.onward((round, place)));
                }
            }
            return grid;
        }
        for (round, row) in grid.iter_mut().enumerate() {
            let mut of_round: Vec<&Member> = games
                .iter()
                .copied()
                .filter(|m| self.round_of(&m.game) == Some(round))
                .collect();
            of_round.sort_by_key(|m| (m.game.starts_at.unwrap_or(u64::MAX), m.game.id.clone()));
            let mut left = Vec::new();
            for m in of_round {
                let free = self
                    .seeded(round, &m.game)
                    .filter(|place| row[*place].game.is_none());
                match free {
                    Some(place) => row[place].game = Some(m),
                    None => left.push(m),
                }
            }
            // One game and one place left: that is where it goes. Otherwise in the order they
            // start, and no line is drawn to or from them.
            let guessed = left.len() > 1 || row.iter().filter(|c| c.game.is_none()).count() > 1;
            let mut left = left.into_iter();
            for cell in row.iter_mut().filter(|c| c.game.is_none()) {
                cell.game = left.next();
                cell.guessed = guessed && cell.game.is_some();
            }
            // With a guess in the row, a place that stayed empty is a guess too.
            if row.iter().any(|c| c.guessed) {
                for cell in row.iter_mut().filter(|c| c.game.is_none()) {
                    cell.guessed = true;
                }
            }
        }
        for round in 0..self.rounds.len() {
            for place in 0..grid[round].len() {
                grid[round][place].next = self.onward((round, place)).filter(|to| {
                    let next = &grid[round + 1];
                    // Every winner goes to a game that is alone in its round.
                    let told =
                        !self.lines.is_empty() && !grid[round][place].guessed && !next[*to].guessed;
                    next.len() == 1 || told
                });
            }
        }
        grid
    }

    fn draw(&self, games: &[&Member], spots: &BTreeMap<GameId, BracketSpot>) -> BracketView {
        let grid = self.grid(games, spots);
        let mut rounds: Vec<RoundView> = Vec::new();
        for (round, row) in grid.iter().enumerate() {
            let matchups = row
                .iter()
                .enumerate()
                .map(|(place, cell)| {
                    let feeders: Vec<&Matchup> = match round.checked_sub(1) {
                        Some(before) => grid[before]
                            .iter()
                            .zip(&rounds[before].matchups)
                            .filter(|(from, _)| from.next == Some(place))
                            .map(|(_, m)| m)
                            .take(2)
                            .collect(),
                        None => Vec::new(),
                    };
                    let next = cell.next.map(|to| matchup_id((round + 1, to)));
                    self.matchup((round, place), cell.game, next, &feeders)
                })
                .collect();
            rounds.push(RoundView {
                name: self.rounds[round].name.to_string(),
                matchups,
            });
        }
        BracketView {
            id: self.id.to_string(),
            sport: self.sport,
            title: self.title.to_string(),
            short: self.short.to_string(),
            current: current(&grid),
            rounds,
        }
    }

    fn matchup(
        &self,
        at: At,
        game: Option<&Member>,
        next: Option<String>,
        feeders: &[&Matchup],
    ) -> Matchup {
        let view = game.map(|m| m.view.as_ref());
        let status = view.map_or(GameStatus::Scheduled, |v| v.status);
        let started = view.is_some_and(|v| match v.status {
            GameStatus::Scheduled | GameStatus::Postponed => false,
            GameStatus::Delayed => v.period > 0,
            _ => true,
        });
        let winner = view.and_then(winner);
        // Who the feed has in this game. The away team is the upper one until something else says.
        let mut sides: Vec<Slot> = view
            .into_iter()
            .flat_map(|v| {
                [
                    (&v.away, v.away_score, Side::Away),
                    (&v.home, v.home_score, Side::Home),
                ]
                .into_iter()
                .filter(|(team, ..)| known(team))
                .map(|(team, score, side)| Slot {
                    seed: self.seed(team),
                    score: (started && !v.score_pending).then_some(score),
                    won: winner == Some(side),
                    team: Some(team.clone()),
                    ..Slot::default()
                })
            })
            .collect();

        let from: Vec<Option<Slot>> = feeders
            .iter()
            .map(|feeder| self.winner_slot(feeder, started, &mut sides))
            .collect();
        // What is left came from nowhere in the bracket: the first round, a bye, or a round whose
        // pairs are not known.
        if let [Some(a), Some(b)] = [0, 1].map(|i| sides.get(i).and_then(|s| s.seed)) {
            if b < a {
                sides.swap(0, 1);
            }
        }
        let mut sides = sides.into_iter();
        let byes = 2 - feeders.len().min(2);
        let mut slots: Vec<Slot> = (0..byes)
            .map(|_| sides.next().unwrap_or_default())
            .collect();
        for slot in from {
            slots.push(slot.or_else(|| sides.next()).unwrap_or_default());
        }
        let bottom = slots.pop().unwrap_or_default();
        let top = slots.pop().unwrap_or_default();
        Matchup {
            id: matchup_id(at),
            game_id: view.map(|v| v.id.clone()),
            site: game.and_then(|m| site(m.game.note.as_deref()?)),
            next,
            status,
            clock_label: view.map(|v| v.clock_label.clone()).unwrap_or_default(),
            starts_at: view.and_then(|v| v.starts_at),
            score_pending: view.is_some_and(|v| v.score_pending),
            broadcasts: view.map(|v| v.broadcasts.clone()).unwrap_or_default(),
            slots: [top, bottom],
            group: None,
            series: None,
        }
    }

    /// The side that came out of `feeder`, taken from `sides`. `None` when nothing says who it is.
    ///
    /// The feed can name the winner here while the stream of that game is still behind, so until
    /// the screen shows the end of the game this says who it is between.
    fn winner_slot(&self, feeder: &Matchup, started: bool, sides: &mut Vec<Slot>) -> Option<Slot> {
        let teams: Vec<&Team> = feeder
            .slots
            .iter()
            .filter_map(|s| s.team.as_ref())
            .collect();
        let came = sides
            .iter()
            .position(|s| {
                teams
                    .iter()
                    .any(|t| Some(&t.id) == s.team.as_ref().map(|t| &t.id))
            })
            .map(|i| sides.remove(i));
        let won = feeder.slots.iter().find(|s| s.won);
        if let Some(came) = came.filter(|_| started || won.is_some()) {
            return Some(came);
        }
        if let Some(won) = won {
            return Some(Slot {
                team: won.team.clone(),
                seed: won.seed,
                ..Slot::default()
            });
        }
        match teams[..] {
            [a, b] => Some(vec![a.abbr.clone(), b.abbr.clone()]),
            _ => feeder.site.clone().map(|site| vec![site]),
        }
        .map(|awaits| Slot {
            awaits,
            ..Slot::default()
        })
    }
}

/// The bracket of a sport's tournament from games that are on no board: last season's, or one the
/// user has no board for (ez-091). The places come from the seeds.
pub(crate) fn from_games<'a>(
    sport: Sport,
    games: impl Iterator<Item = (&'a Arc<Game>, &'a Arc<GameView>)>,
) -> Option<BracketView> {
    let t = TOURNAMENTS.iter().find(|t| t.sport == sport)?;
    let members: Vec<Member> = games
        .filter(|(game, _)| t.holds(game))
        .map(|(game, view)| Member {
            tournament: 0,
            game: game.clone(),
            view: view.clone(),
            seen: 0,
        })
        .collect();
    let members: Vec<&Member> = members.iter().collect();
    (!members.is_empty()).then(|| t.draw(&members, &BTreeMap::new()))
}

pub(crate) fn matchup_id((round, place): At) -> String {
    format!("r{}-{}", round + 1, place + 1)
}

/// The feed fills a side that is not known yet with a team that is called "TBD".
pub(crate) fn known(team: &Team) -> bool {
    !(team.abbr.is_empty() || team.abbr.eq_ignore_ascii_case("TBD") || team.id.starts_with('-'))
}

/// Who won, as the screen has it. `None` while the stream is behind the end of the game.
pub(crate) fn winner(v: &GameView) -> Option<Side> {
    if !v.status.is_over() || v.score_pending || v.home_score == v.away_score {
        return None;
    }
    Some(if v.home_score > v.away_score {
        Side::Home
    } else {
        Side::Away
    })
}

/// The first round with a game still to finish. With none on the boards, the one after the last
/// round that was played.
fn current(grid: &[Vec<Cell<'_>>]) -> usize {
    let played = |over: fn(&GameView) -> bool| {
        move |row: &Vec<Cell<'_>>| row.iter().any(|c| c.game.is_some_and(|m| over(&m.view)))
    };
    grid.iter()
        .position(played(|v| !v.status.is_over()))
        .or_else(|| grid.iter().rposition(played(|_| true)).map(|r| r + 1))
        .unwrap_or(0)
        .min(grid.len().saturating_sub(1))
}

/// Where a headline says the game is played: "… Quarterfinal at the Rose Bowl Game Pres. by …" is
/// "Rose Bowl Game".
fn site(note: &str) -> Option<String> {
    let (_, place) = note.split_once(" at ")?;
    let place = place.strip_prefix("the ").unwrap_or(place);
    let end = [" Pres. by", " Presented by", " presented by", " - ", " – "]
        .iter()
        .filter_map(|cut| place.find(cut))
        .min()
        .unwrap_or(place.len());
    let place = place[..end].trim();
    (!place.is_empty()).then(|| place.to_string())
}

#[cfg(test)]
#[path = "bracket/tests.rs"]
mod tests;
