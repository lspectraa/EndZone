//! Which games every saved stream names, remembered between passes (ez-039).
//!
//! The shell asks once a second, for every stream, and a playlist can have thousands. The answer
//! only changes when a stream's own text changes or the board does, and the parts of the board that
//! matching reads (names, networks, fight cards) stay the same from poll to poll. Scores, clocks and
//! states are not among them, so they are applied when a question is asked.

use super::matching::{self, best_of, MatchRank, Slate, Title};
use crate::fight::FightCard;
use crate::model::{Game, GameStatus, Source, SourceKind, Team};
use crate::tracked::Tracked;
use std::collections::{BTreeSet, HashMap};

/// What [`matching`] reads from a game to rank a title against it.
#[derive(PartialEq)]
struct GameText {
    id: String,
    schools: [SchoolText; 2],
    networks: Vec<String>,
    /// Two cards of a promotion are told apart by which one is on or next, so a card's own state
    /// and start count too.
    card: Option<(FightCard, GameStatus, Option<u64>)>,
}

#[derive(PartialEq)]
struct SchoolText {
    id: String,
    names: [String; 4],
    aliases: Vec<String>,
}

impl SchoolText {
    fn names_of(t: &Team) -> [&String; 4] {
        [&t.name, &t.short_name, &t.location, &t.abbr]
    }

    fn new(t: &Team) -> Self {
        Self {
            id: t.id.clone(),
            names: Self::names_of(t).map(String::clone),
            aliases: t.aliases.clone(),
        }
    }

    fn same(&self, t: &Team) -> bool {
        self.id == t.id && self.names.each_ref() == Self::names_of(t) && self.aliases == t.aliases
    }
}

impl GameText {
    fn new(g: &Game) -> Self {
        Self {
            id: g.id.clone(),
            schools: [SchoolText::new(&g.away), SchoolText::new(&g.home)],
            networks: g.broadcasts.iter().map(|b| b.name.clone()).collect(),
            card: g.card().map(|c| (c.clone(), g.status, g.starts_at)),
        }
    }

    fn same(&self, g: &Game) -> bool {
        let card = match (&self.card, g.card()) {
            (Some((had, status, at)), Some(now)) => {
                had == now && *status == g.status && *at == g.starts_at
            }
            (had, now) => had.is_none() && now.is_none(),
        };
        card && self.id == g.id
            && self.schools[0].same(&g.away)
            && self.schools[1].same(&g.home)
            && self
                .networks
                .iter()
                .eq(g.broadcasts.iter().map(|b| &b.name))
    }
}

/// One stream's text as it was read, and the games it names.
struct Row {
    id: String,
    label: String,
    hint: Option<String>,
    match_text: String,
    kind: SourceKind,
    /// Places on the board, in order. Every other game ranks 0.
    ranks: Vec<(usize, MatchRank)>,
}

impl Row {
    fn new(s: &Source, slate: &Slate) -> Self {
        Self {
            id: s.id.clone(),
            label: s.label.clone(),
            hint: s.broadcast_hint.clone(),
            match_text: s.match_text.clone(),
            kind: s.kind.clone(),
            ranks: slate.ranks(&Title::of(s)),
        }
    }

    fn same(&self, s: &Source) -> bool {
        self.id == s.id
            && self.label == s.label
            && self.hint == s.broadcast_hint
            && self.match_text == s.match_text
            && self.kind == s.kind
    }
}

/// The answers for one board and one list of streams. [`MatchBook::sync`] brings it up to date and
/// has to be called before a question whenever either may have changed.
#[derive(Default)]
pub struct MatchBook {
    board: Vec<GameText>,
    /// One for each source, in the same order.
    rows: Vec<Row>,
    /// The list the rows were last compared with.
    stamp: Option<u64>,
    /// Two of the streams have the same address.
    copies: bool,
}

impl MatchBook {
    pub fn sync(&mut self, sources: &Tracked<Vec<Source>>, games: &[&Game]) {
        let board_same =
            self.board.len() == games.len() && self.board.iter().zip(games).all(|(b, g)| b.same(g));
        let rows_same = self.stamp == Some(sources.stamp())
            || (self.rows.len() == sources.len()
                && self.rows.iter().zip(sources.iter()).all(|(r, s)| r.same(s)));
        self.stamp = Some(sources.stamp());
        if board_same && rows_same {
            return;
        }
        let slate = Slate::new(games.iter().copied());
        let mut had: HashMap<String, Row> = if board_same {
            self.rows.drain(..).map(|r| (r.id.clone(), r)).collect()
        } else {
            self.board = games.iter().map(|g| GameText::new(g)).collect();
            HashMap::new()
        };
        self.rows = sources
            .iter()
            .map(|s| match had.remove(&s.id).filter(|r| r.same(s)) {
                Some(row) => row,
                None => Row::new(s, &slate),
            })
            .collect();
        if !rows_same {
            self.copies = !matching::duplicate_source_ids(sources, &BTreeSet::new()).is_empty();
        }
    }

    /// [`Slate::best`] for a source of the list, by its place in it.
    pub fn best_at<'a>(
        &self,
        at: usize,
        source: &Source,
        games: &[&'a Game],
        keep: impl Fn(usize, &Game) -> bool,
    ) -> Option<&'a Game> {
        let ranks = self.rows.get(at)?.ranks.iter();
        let kept =
            ranks.filter_map(|(i, r)| games.get(*i).filter(|g| keep(*i, g)).map(|g| (*r, *g)));
        best_of(source, kept)
    }

    /// [`Slate::best`] for a source of the list.
    pub fn best<'a>(
        &self,
        source: &Source,
        games: &[&'a Game],
        keep: impl Fn(&Game) -> bool,
    ) -> Option<&'a Game> {
        let at = self.rows.iter().position(|r| r.id == source.id)?;
        self.best_at(at, source, games, |_, g| keep(g))
    }

    /// Add-on streams that name no game still on the board ([`matching`] says which may go).
    pub fn stale_addon_ids(
        &self,
        sources: &[Source],
        games: &[&Game],
        keep: &BTreeSet<String>,
    ) -> Vec<String> {
        matching::stale_addon_ids(sources, games, keep, |at| {
            let mut ranks = self.rows.get(at).into_iter().flat_map(|r| &r.ranks);
            ranks.any(|(game, _)| matching::is_matchable(games[*game]))
        })
    }

    /// [`matching::duplicate_source_ids`].
    pub fn duplicate_source_ids(&self, sources: &[Source], keep: &BTreeSet<String>) -> Vec<String> {
        if !self.copies {
            return Vec::new();
        }
        matching::duplicate_source_ids(sources, keep)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Broadcast, Millis};
    use crate::titles;

    fn sync(book: &mut MatchBook, sources: &[Source], games: &[Game]) {
        // Twice: a list with a new stamp, then the same one again.
        let sources = Tracked::from(sources.to_vec());
        for _ in 0..2 {
            book.sync(&sources, &games.iter().collect::<Vec<_>>());
        }
    }

    /// Every answer of the book, against a slate made for the question.
    fn best_everywhere(book: &MatchBook, sources: &[Source], games: &[Game]) {
        let games: &[&Game] = &games.iter().collect::<Vec<_>>();
        let slate = Slate::new(games.iter().copied());
        let on = |g: &Game| g.status == GameStatus::InProgress;
        for (at, s) in sources.iter().enumerate() {
            let id = |g: Option<&Game>| g.map(|g| g.id.clone());
            let want = id(slate.best(s, on));
            assert_eq!(id(book.best(s, games, on)), want, "{s:?}");
            assert_eq!(id(book.best_at(at, s, games, |_, g| on(g))), want, "{s:?}");
        }
        let keep = BTreeSet::from([sources[4].id.clone()]);
        assert_eq!(
            book.stale_addon_ids(sources, games, &keep),
            matching::stale_addon_ids(sources, games, &keep, |at| {
                slate.best(&sources[at], matching::is_matchable).is_some()
            })
        );
        assert_eq!(
            book.duplicate_source_ids(sources, &keep),
            matching::duplicate_source_ids(sources, &keep)
        );
    }

    #[test]
    fn remembered_matches_follow_the_board_and_the_streams() {
        let mut games = titles::games();
        let mut sources = titles::sources(400, &games);
        let mut book = MatchBook::default();
        sync(&mut book, &sources, &games);
        best_everywhere(&book, &sources, &games);

        // Scores and states do not need another read, and still count at once.
        for g in &mut games {
            g.status = match g.status {
                GameStatus::InProgress => GameStatus::Final,
                GameStatus::Scheduled => GameStatus::InProgress,
                other => other,
            };
            g.home_score += 7;
        }
        sync(&mut book, &sources, &games);
        best_everywhere(&book, &sources, &games);

        // A stream renamed, one gone, one with another address, and two swapped.
        sources[10].label = "Lakeshire at Harbor Point".into();
        sources[11].match_text = "Ember (CW) at Ironwood State".into();
        sources[12].kind = SourceKind::Tuner {
            channel: "4.1".into(),
            name: "Ch 4.1".into(),
            url: "http://192.168.1.50/4".into(),
        };
        sources.remove(20);
        sources.swap(30, 31);
        sync(&mut book, &sources, &games);
        best_everywhere(&book, &sources, &games);

        // The board: a new network, a school's name, a new order and a game off the slate.
        games[3].broadcasts = vec![Broadcast {
            name: "Example Network 7".into(),
        }];
        games[8].home.short_name = "Lakeshire".into();
        games[9].away.aliases = vec!["Harbor Point".into()];
        games.swap(1, 2);
        games.remove(5);
        sync(&mut book, &sources, &games);
        best_everywhere(&book, &sources, &games);
    }

    #[test]
    fn a_cards_state_and_start_count_as_the_board_changing() {
        let mut games = titles::games();
        let sources = titles::sources(400, &games);
        let mut book = MatchBook::default();
        sync(&mut book, &sources, &games);
        for g in games.iter_mut().filter(|g| g.card().is_some()) {
            g.status = GameStatus::InProgress;
            g.starts_at = Some(1 as Millis);
            if let Some(card) = g.fight_card.as_mut() {
                card.today = !card.today;
            }
            sync(&mut book, &sources, &games_with(g, titles::games()));
        }
        sync(&mut book, &sources, &games);
        best_everywhere(&book, &sources, &games);
    }

    /// The board with this game in the place of the one with its id.
    fn games_with(g: &Game, mut games: Vec<Game>) -> Vec<Game> {
        if let Some(old) = games.iter_mut().find(|old| old.id == g.id) {
            *old = g.clone();
        }
        games
    }
}
