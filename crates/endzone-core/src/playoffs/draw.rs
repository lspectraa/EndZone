//! Draws a playoff bracket: the seeds in their places ([`super::format`]), and the games that were
//! played on top. Without games it is the projection.

use super::format::{Entry, Field, Half, League, Node, Places, Seat, REGIONS};
use crate::bracket::{
    known, matchup_id, winner, BracketSpot, BracketView, Comes, Matchup, RoundView, Series, Slot,
};
use crate::championship::Note;
use crate::engine::GameView;
use crate::model::{Game, GameId, GameStatus, Side, Team};
use std::collections::BTreeMap;
use std::sync::Arc;

/// A game and how the screen shows it: as the app's own board does, where the stream can be behind
/// the feed, else as it was read for the bracket.
pub(super) struct Played {
    pub game: Arc<Game>,
    pub view: Arc<GameView>,
}

impl Played {
    fn note(&self) -> &str {
        self.game.note.as_deref().unwrap_or_default()
    }

    fn teams(&self) -> impl Iterator<Item = (&Team, u16)> {
        let v = &self.view;
        [(&v.away, v.away_score), (&v.home, v.home_score)]
            .into_iter()
            .filter(|(t, _)| known(t))
    }

    fn started(&self) -> bool {
        match self.view.status {
            GameStatus::Scheduled | GameStatus::Postponed => false,
            GameStatus::Delayed => self.view.period > 0,
            _ => true,
        }
    }

    /// Played to the end, on screen.
    fn settled(&self) -> bool {
        self.view.status == GameStatus::Final && !self.view.score_pending
    }

    fn winner(&self) -> Option<&str> {
        Some(match winner(&self.view).filter(|_| self.settled())? {
            Side::Home => &self.view.home.id,
            Side::Away => &self.view.away.id,
        })
    }
}

/// The games two teams play in one round, in the order they start.
struct Tie<'a> {
    round: usize,
    best_of: u8,
    /// The away team of the first game first. One while the other is not known.
    teams: Vec<&'a Team>,
    games: Vec<&'a Played>,
}

impl<'a> Tie<'a> {
    fn has(&self, team: &str) -> bool {
        self.teams.iter().any(|t| t.id == team)
    }

    fn started(&self) -> bool {
        self.games.iter().any(|g| g.started())
    }

    /// Wins that are on screen.
    fn wins(&self, team: &str) -> u8 {
        let won = self.games.iter().filter(|g| g.winner() == Some(team));
        won.count() as u8
    }

    fn winner(&self) -> Option<&'a str> {
        let need = self.best_of / 2 + 1;
        let mut teams = self.teams.iter().map(|t| t.id.as_str());
        teams.find(|t| self.wins(t) >= need)
    }

    /// The game that stands for the tie: the one that is on, the next one, or the last one.
    fn focus(&self) -> &'a Played {
        let last = || self.games.iter().rfind(|g| g.started());
        let found = if self.winner().is_some() {
            last()
        } else {
            let on = self.games.iter().find(|g| g.started() && !g.settled());
            let next = || {
                self.games
                    .iter()
                    .find(|g| g.view.status == GameStatus::Scheduled)
            };
            on.or_else(next).or_else(last)
        };
        found.unwrap_or(&self.games[0])
    }
}

fn ties<'a>(league: &League, games: &'a [Played]) -> Vec<Tie<'a>> {
    let when = |g: &&Played| (g.view.starts_at.unwrap_or(u64::MAX), g.view.id.clone());
    let mut sorted: Vec<&Played> = games.iter().collect();
    // One with both teams first, so a game with one of them joins their tie.
    sorted.sort_by_key(|g| (std::cmp::Reverse(g.teams().count()), when(g)));
    let mut ties: Vec<Tie> = Vec::new();
    for g in sorted {
        let teams: Vec<&Team> = g.teams().map(|(t, _)| t).collect();
        let (Some(round), false) = (league.round_of(g.note()), teams.is_empty()) else {
            continue;
        };
        let same = ties
            .iter_mut()
            .find(|t| t.round == round && teams.iter().all(|team| t.has(&team.id)));
        match same {
            Some(tie) => tie.games.push(g),
            None => ties.push(Tie {
                round,
                best_of: league.rounds[round].best_of,
                teams,
                games: vec![g],
            }),
        }
    }
    for tie in &mut ties {
        tie.games.sort_by_key(when);
    }
    ties
}

/// One place of the bracket, filled in.
#[derive(Default)]
struct Place<'a> {
    slots: [Slot; 2],
    tie: Option<&'a Tie<'a>>,
}

impl Place<'_> {
    fn side_of(&self, team: &str) -> Option<usize> {
        self.slots
            .iter()
            .position(|s| s.team.as_ref().is_some_and(|t| t.id == team))
    }

    fn decided(&self) -> bool {
        self.slots.iter().any(|s| s.won)
    }
}

struct Board<'a> {
    league: &'a League,
    field: &'a Field,
    nodes: Vec<Vec<Node>>,
    /// Which tie is played where.
    at: BTreeMap<(usize, usize), &'a Tie<'a>>,
    places: BTreeMap<(usize, usize), Place<'a>>,
    /// The places in the order they were filled in: a team's last one is its latest tie.
    filled: Vec<(usize, usize)>,
}

/// The bracket of `field`, with the `games` of it that the feed has.
pub(super) fn draw(league: &League, field: &Field, games: &[Played]) -> BracketView {
    let ties = ties(league, games);
    let mut board = Board {
        league,
        field,
        nodes: league.nodes(field),
        at: BTreeMap::new(),
        places: BTreeMap::new(),
        filled: Vec::new(),
    };
    for round in 0..board.nodes.len() {
        board.seat_ties(round, &ties);
        // The last play-in game waits for the two others, which are in the same round.
        let mut order: Vec<usize> = (0..board.nodes[round].len()).collect();
        order.sort_by_key(|place| {
            let from = board.nodes[round][*place].pair.from;
            from.iter()
                .any(|e| matches!(e, Entry::Winner(r, _) | Entry::Loser(r, _) if *r == round))
        });
        for place in order {
            let filled = board.fill((round, place));
            board.places.insert((round, place), filled);
            board.filled.push((round, place));
        }
    }
    board.view()
}

/// Every tie that two seeds make has its teams on a scoreboard, so the bracket is set.
pub(super) fn is_set(league: &League, field: &Field, games: &[Played]) -> bool {
    let seeded = |n: &&Node| n.pair.from.iter().all(|e| matches!(e, Entry::Seed(..)));
    let ties = ties(league, games);
    league.nodes(field).iter().enumerate().all(|(round, row)| {
        let set = ties
            .iter()
            .filter(|t| t.round == round && t.teams.len() == 2);
        set.count() >= row.iter().filter(seeded).count()
    })
}

/// When the last game was played, once there is a champion.
pub(super) fn champion_at(bracket: &BracketView) -> Option<u64> {
    let last = bracket.rounds.last()?.matchups.last()?;
    last.slots.iter().any(|s| s.won).then_some(last.starts_at)?
}

/// A game whose two teams are known.
pub(super) fn has_teams(league: &League, games: &[Played]) -> bool {
    games
        .iter()
        .any(|g| league.round_of(g.note()).is_some() && g.teams().count() == 2)
}

impl<'a> Board<'a> {
    /// The teams that can come out of an entry.
    fn can_be(&self, half: Option<usize>, entry: Entry, team: &str) -> bool {
        match entry {
            Entry::Seed(seed, other) => half
                .and_then(|h| self.field.seat(h, seed, other))
                .is_some_and(|s| s.team.id == team),
            Entry::Winner(round, place) | Entry::Loser(round, place) => {
                match self.at.get(&(round, place)) {
                    Some(tie) if tie.teams.len() == 2 => tie.has(team),
                    _ => {
                        let node = &self.nodes[round][place];
                        node.pair
                            .from
                            .iter()
                            .any(|e| self.can_be(node.half, *e, team))
                    }
                }
            }
            Entry::Lowest | Entry::Other => self
                .field
                .seat_of(team)
                .is_some_and(|(h, _)| Some(h) == half),
            Entry::Open => true,
        }
    }

    /// Which slot each team of a tie has here, or `None` when it is not their tie.
    fn sides(&self, node: &Node, teams: &[&Team]) -> Option<Vec<usize>> {
        let fits =
            |team: &Team, side: usize| self.can_be(node.half, node.pair.from[side], &team.id);
        match teams {
            [only] => (0..2).find(|side| fits(only, *side)).map(|s| vec![s]),
            [a, b] if fits(a, 0) && fits(b, 1) => Some(vec![0, 1]),
            [a, b] if fits(b, 0) && fits(a, 1) => Some(vec![1, 0]),
            _ => None,
        }
    }

    /// Give every tie of a round its place.
    fn seat_ties(&mut self, round: usize, ties: &'a [Tie<'a>]) {
        let mut left = Vec::new();
        for tie in ties.iter().filter(|t| t.round == round) {
            let note = Note::read(tie.games[0].note());
            let half = tie
                .teams
                .iter()
                .find_map(|t| self.field.seat_of(&t.id))
                .map(|(h, _)| h);
            let free = self.nodes[round].iter().enumerate().find(|(place, node)| {
                !self.at.contains_key(&(round, *place))
                    && match node.pair.play_in {
                        Some(p) => node.half == half && note.says(p.says),
                        None => self.sides(node, &tie.teams).is_some(),
                    }
            });
            match free.map(|(place, _)| place) {
                Some(place) => {
                    self.at.insert((round, place), tie);
                }
                None => left.push((half, tie)),
            }
        }
        // The feed has a pair the seeds do not make. It is shown all the same, in a free place of
        // its half and without lines.
        for (half, tie) in left {
            let free = self.nodes[round].iter().enumerate().find(|(place, node)| {
                !self.at.contains_key(&(round, *place))
                    && (node.half.is_none() || half.is_none() || node.half == half)
            });
            if let Some((place, _)) = free {
                self.at.insert((round, place), tie);
            }
        }
    }

    /// The latest place a team is in, of those filled in so far.
    fn latest(&self, team: &str) -> Option<(&Node, &Place<'a>, usize)> {
        self.filled.iter().rev().find_map(|at| {
            let place = &self.places[at];
            Some((&self.nodes[at.0][at.1], place, place.side_of(team)?))
        })
    }

    /// A team with the seed it plays on with: the one it won in the play-in, else its own.
    fn carried(&self, team: &Team) -> Slot {
        let (seed, label) = match self.latest(&team.id) {
            Some((node, place, side)) => {
                let slot = &place.slots[side];
                let won = node.pair.play_in.and_then(|p| p.seed);
                (won.filter(|_| slot.won).or(slot.seed), slot.label.clone())
            }
            None => match self.field.seat_of(&team.id) {
                Some((_, seat)) => (seat.seed, seat.label.clone()),
                None => (None, None),
            },
        };
        Slot {
            team: Some(team.clone()),
            seed,
            label,
            ..Slot::default()
        }
    }

    /// The last tie this team was in is not over on screen. The feed can have it in the next one
    /// while the stream of that game is still behind.
    fn held_back(&self, team: &str) -> bool {
        self.latest(team)
            .is_some_and(|(_, place, _)| !place.decided())
    }

    /// Who the bracket itself puts in a slot, before any tie is looked at.
    fn expected(&self, (round, place): (usize, usize), side: usize) -> Slot {
        let node = &self.nodes[round][place];
        match node.pair.from[side] {
            Entry::Seed(seed, other) => node
                .half
                .and_then(|h| self.field.seat(h, seed, other))
                .map_or_else(
                    || Slot {
                        seed: Some(seed),
                        comes: self.league.nobody(),
                        ..Slot::default()
                    },
                    seated,
                ),
            Entry::Winner(r, p) => self.out_of((r, p), true),
            Entry::Loser(r, p) => self.out_of((r, p), false),
            Entry::Lowest | Entry::Other => self.drawn_again((round, place), side),
            Entry::Open => Slot::default(),
        }
    }

    /// The winner or the loser of an earlier tie, or the two it is between.
    fn out_of(&self, from: (usize, usize), winner: bool) -> Slot {
        let Some(place) = self.places.get(&from) else {
            return Slot::default();
        };
        let comes = (!winner).then_some(Comes::Loser);
        if place.decided() {
            let team = place.slots.iter().find(|s| s.won == winner);
            return team
                .and_then(|s| s.team.as_ref())
                .map(|t| self.carried(t))
                .unwrap_or_default();
        }
        let teams: Vec<String> = place
            .slots
            .iter()
            .filter_map(|s| s.team.as_ref().map(|t| t.abbr.clone()))
            .collect();
        let title = self.nodes[from.0][from.1].pair.play_in.map(|p| p.title);
        Slot {
            awaits: match (teams.len(), title) {
                (2, _) => teams,
                (_, Some(title)) => vec![title.to_string()],
                _ => Vec::new(),
            },
            comes,
            ..Slot::default()
        }
    }

    /// The NFL's second round. Once the first one is over the lowest seed left goes to the team
    /// that had a bye, and the two others meet.
    fn drawn_again(&self, (round, place): (usize, usize), side: usize) -> Slot {
        let node = &self.nodes[round][place];
        let lowest = node.pair.from[side] == Entry::Lowest;
        let before: Vec<&Place> = self.nodes[round - 1]
            .iter()
            .enumerate()
            .filter(|(_, n)| n.half == node.half)
            .filter_map(|(p, _)| self.places.get(&(round - 1, p)))
            .collect();
        let mut left: Vec<&Slot> = before
            .iter()
            .filter_map(|p| p.slots.iter().find(|s| s.won))
            .collect();
        if left.len() < before.len() {
            return Slot {
                comes: Some(if lowest {
                    Comes::LowestSeed
                } else {
                    Comes::OtherWinner
                }),
                ..Slot::default()
            };
        }
        left.sort_by_key(|s| s.seed);
        let found = if lowest { left.last() } else { left.get(side) };
        found
            .and_then(|s| s.team.as_ref())
            .map(|t| self.carried(t))
            .unwrap_or_default()
    }

    fn fill(&self, at: (usize, usize)) -> Place<'a> {
        let mut slots = [0, 1].map(|side| self.expected(at, side));
        let Some(tie) = self.at.get(&at).copied() else {
            return Place { slots, tie: None };
        };
        let node = &self.nodes[at.0][at.1];
        let teams = &tie.teams;
        let started = tie.started();
        // The better team of a play-in game is at home, whatever the seeds are after it.
        let seeded = node.pair.from.iter().all(|e| matches!(e, Entry::Seed(..)));
        let sides = if node.pair.play_in.is_some() && seeded && teams.len() == 2 {
            vec![1, 0]
        } else {
            self.sides(node, teams)
                .unwrap_or_else(|| (0..teams.len()).collect())
        };
        for (team, side) in teams.iter().zip(sides) {
            if !started && self.held_back(&team.id) {
                continue;
            }
            let mut slot = self.carried(team);
            if let (Entry::Seed(seed, _), Some(_)) = (node.pair.from[side], node.pair.play_in) {
                slot.seed = Some(seed);
            }
            slots[side] = slot;
        }
        // Two winners of the same round: the better seed is on top.
        if node.pair.from == [Entry::Other; 2] {
            if let [Some(a), Some(b)] = [0, 1].map(|i| slots[i].seed) {
                if b < a {
                    slots.swap(0, 1);
                }
            }
        }
        let won = tie.winner();
        for slot in &mut slots {
            let Some(team) = slot.team.as_ref().filter(|t| tie.has(&t.id)) else {
                continue;
            };
            slot.won = won == Some(team.id.as_str());
            slot.score = if tie.best_of > 1 {
                started.then(|| u16::from(tie.wins(&team.id)))
            } else {
                let g = tie.focus();
                g.teams()
                    .find(|(t, _)| t.id == team.id)
                    .map(|(_, score)| score)
                    .filter(|_| g.started() && !g.view.score_pending)
            };
        }
        Place {
            slots,
            tie: Some(tie),
        }
    }

    /// Where the winner of each place goes, as far as it is known.
    fn lines(&self) -> BTreeMap<(usize, usize), (usize, usize)> {
        let mut lines = BTreeMap::new();
        for (to, place) in &self.places {
            let node = &self.nodes[to.0][to.1];
            for (entry, slot) in node.pair.from.iter().zip(&place.slots) {
                let team = slot.team.as_ref().map(|t| t.id.as_str());
                let held = |at: &(usize, usize)| {
                    let from = self.places.get(at);
                    team.is_some_and(|t| from.is_some_and(|p| p.side_of(t).is_some()))
                };
                let from = match entry {
                    // Also within the play-in, where the screen has no line to draw.
                    Entry::Winner(r, p) => Some((*r, *p)).filter(|at| team.is_none() || held(at)),
                    Entry::Lowest | Entry::Other | Entry::Open => (0..self.nodes[to.0 - 1].len())
                        .map(|p| (to.0 - 1, p))
                        .find(held),
                    Entry::Seed(..) | Entry::Loser(..) => None,
                };
                if let Some(from) = from {
                    lines.insert(from, *to);
                }
            }
        }
        lines
    }

    /// The first round with a tie still to finish, else the one after the last that was played.
    fn current(&self) -> usize {
        let ties = || self.places.iter().filter(|(_, p)| p.tie.is_some());
        ties()
            .find(|(_, p)| !p.decided())
            .map(|((round, _), _)| *round)
            .or_else(|| ties().map(|((round, _), _)| round + 1).max())
            .unwrap_or(0)
            .min(self.nodes.len() - 1)
    }

    fn view(&self) -> BracketView {
        let lines = self.lines();
        let rounds = self
            .nodes
            .iter()
            .enumerate()
            // A field of 64 has no opening round.
            .filter(|(_, row)| !row.is_empty())
            .map(|(round, row)| RoundView {
                name: self.round_name(round),
                matchups: row
                    .iter()
                    .enumerate()
                    .map(|(place, node)| {
                        let at = (round, place);
                        self.matchup(at, node, lines.get(&at).map(|to| matchup_id(*to)))
                    })
                    .collect(),
            })
            .collect::<Vec<_>>();
        let skipped = self.nodes.len() - rounds.len();
        BracketView {
            id: self.league.id.to_string(),
            sport: self.league.sport,
            title: self.league.title.to_string(),
            short: self.league.short.to_string(),
            current: self.current().saturating_sub(skipped),
            rounds,
        }
    }

    /// The opening round of the college tournament had four games until 2026, under another name.
    fn round_name(&self, round: usize) -> String {
        let first_four = matches!(self.league.places, Places::Lines)
            && round == 0
            && self.nodes[0].len() == REGIONS;
        if first_four {
            return "First Four".into();
        }
        self.league.rounds[round].name.into()
    }

    fn matchup(&self, at: (usize, usize), node: &Node, next: Option<String>) -> Matchup {
        let place = &self.places[&at];
        let best_of = self.league.rounds[at.0].best_of;
        let focus = place.tie.map(|t| t.focus());
        let view = focus.map(|g| g.view.as_ref());
        // Between two games of a series, with the next one not on the schedule yet.
        let resting = best_of > 1
            && place.tie.is_some_and(|t| t.winner().is_none())
            && focus.is_some_and(|g| g.settled());
        let points = view
            .zip(focus)
            .filter(|(v, g)| best_of > 1 && g.started() && !g.settled() && !v.score_pending)
            .and_then(|(_, g)| {
                let of = |slot: &Slot| {
                    let team = slot.team.as_ref()?;
                    g.teams().find(|(t, _)| t.id == team.id).map(|(_, s)| s)
                };
                Some([of(&place.slots[0])?, of(&place.slots[1])?])
            });
        Matchup {
            id: matchup_id(at),
            game_id: view.map(|v| v.id.clone()),
            site: node.pair.play_in.map(|p| p.title.to_string()),
            next,
            status: match view {
                Some(v) if !resting => v.status,
                _ => GameStatus::Scheduled,
            },
            clock_label: view
                .filter(|v| best_of == 1 || v.status != GameStatus::Final || v.score_pending)
                .map(|v| v.clock_label.clone())
                .unwrap_or_default(),
            starts_at: view.filter(|_| !resting).and_then(|v| v.starts_at),
            score_pending: view.is_some_and(|v| v.score_pending),
            broadcasts: view.map(|v| v.broadcasts.clone()).unwrap_or_default(),
            slots: place.slots.clone(),
            group: node
                .half
                .map(|h| self.field.halves[h].name.clone())
                .filter(|name| !name.is_empty()),
            series: (best_of > 1).then(|| Series {
                best_of,
                game: focus
                    .filter(|_| !resting && place.slots.iter().all(|s| !s.won))
                    .and_then(|g| Note::read(g.note()).game()),
                points,
            }),
        }
    }
}

fn seated(seat: &Seat) -> Slot {
    Slot {
        team: Some(seat.team.clone()),
        seed: seat.seed,
        label: seat.label.clone(),
        ..Slot::default()
    }
}

/// The college tournament's field from its own games: the region is in the headline and the seed is
/// the rank on the board. `spots` say which regions meet. `None` until all four have every line.
pub(super) fn regions(
    league: &League,
    games: &[Played],
    spots: &BTreeMap<GameId, BracketSpot>,
) -> Option<Field> {
    // Region, and where the structure records put it: eight first-round games each, in order.
    let mut halves: Vec<(Half, Option<u8>)> = Vec::new();
    for g in games {
        let round = league.round_of(g.note()).filter(|r| *r < 2);
        let (Some(round), Some(name)) = (round, region(g.note())) else {
            continue;
        };
        let at = match halves.iter().position(|(h, _)| h.name == name) {
            Some(at) => at,
            None => {
                halves.push((
                    Half {
                        name,
                        seats: BTreeMap::new(),
                    },
                    None,
                ));
                halves.len() - 1
            }
        };
        let (half, drawn) = &mut halves[at];
        if round == 1 {
            let spot = spots
                .get(&g.game.id)
                .and_then(|s| s.location.checked_sub(1));
            *drawn = drawn.or(spot.map(|location| location / 8));
        }
        for (team, _) in g.teams() {
            let Some(seed) = team.rank else { continue };
            let known = half.seats.values().any(|s| s.team.id == team.id);
            let other = u8::from(half.seats.contains_key(&(seed, 0)));
            if !known {
                half.seats.insert(
                    (seed, other),
                    Seat {
                        team: team.clone(),
                        seed: Some(seed),
                        label: None,
                    },
                );
            }
        }
    }
    let full = |h: &Half| (1..=16).all(|seed| h.seats.contains_key(&(seed, 0)));
    if halves.len() != REGIONS || !halves.iter().all(|(h, _)| full(h)) {
        return None;
    }
    let mut order: Vec<u8> = halves.iter().filter_map(|(_, at)| *at).collect();
    order.sort_unstable();
    let paired = order == [0, 1, 2, 3];
    if paired {
        halves.sort_by_key(|(_, at)| *at);
    } else {
        halves.sort_by(|(a, _), (b, _)| a.name.cmp(&b.name));
    }
    Some(Field {
        halves: halves.into_iter().map(|(h, _)| h).collect(),
        paired,
    })
}

/// "West" from "… - West Region - 1st Round".
fn region(note: &str) -> Option<String> {
    let part = note
        .split(" - ")
        .find_map(|p| p.trim().strip_suffix(" Region"))?;
    Some(part.trim().to_string())
}

/// A first-round game of each region whose place in the bracket has not been read.
pub(super) fn unplaced(
    league: &League,
    games: &[Played],
    spots: &BTreeMap<GameId, BracketSpot>,
) -> Vec<GameId> {
    let mut by_region: BTreeMap<String, Option<GameId>> = BTreeMap::new();
    for g in games
        .iter()
        .filter(|g| league.round_of(g.note()) == Some(1))
    {
        let Some(name) = region(g.note()) else {
            continue;
        };
        let asked = by_region
            .entry(name)
            .or_insert_with(|| Some(g.game.id.clone()));
        if spots.contains_key(&g.game.id) {
            *asked = None;
        }
    }
    by_region.into_values().flatten().collect()
}
