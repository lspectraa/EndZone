//! Which teams and which game a headline is about. The feed's sport tag wins
//! when a school name shows up in two sports.
//!
//! Every matched team lands in `item.teams` (chips, filters, the game link). The team
//! confidence rule (ez-012) then marks which of those matches are safe to draw as a logo:
//! `item.teams_confident`, a subset of `item.teams` in the same order. A match is confident
//! when at least one occurrence of one of its matched names is not inside a longer team
//! name, is not a nickname two or more teams share, and is not a common-word abbreviation.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use super::NewsItem;
use crate::model::{CatalogTeam, Game, GameId, GameStatus, Millis, Sport, Team};
use crate::sources::matching::{cased_words, words};

const HOUR_MS: u64 = 60 * 60 * 1000;

/// Most teams one story keeps.
const MAX_TEAMS: usize = 4;

/// Abbreviations that are also ordinary words or acronyms ("MORE" is Morehead State, "USA" is
/// South Alabama). A match through one of these alone is not confident.
pub const COMMON_ABBRS: &[&str] = &[
    "MORE", "USA", "ALL", "TOP", "NEW", "WHO", "CAN", "SUN", "MON", "ONE", "TWO", "WIN", "OUT",
    "ACE", "BIG", "RED", "DAY", "FAN", "NOW", "CUP", "MAN", "CITY", "REAL", "BEST", "NEXT", "STAR",
];

/// One team of a sport's full list, as the confidence rule reads it: its names as lower-case
/// word runs and its mascot.
#[derive(Debug, Clone, PartialEq, Eq)]
struct KnownTeam {
    id: String,
    sport: Sport,
    /// Display name, abbreviation, nickname, other names and the location, each split into words.
    names: Vec<Vec<String>>,
    /// The mascot ("tigers"), split into words. Empty when not known.
    mascot: Vec<String>,
}

impl KnownTeam {
    fn new<'a>(
        id: &str,
        sport: Sport,
        names: impl IntoIterator<Item = &'a str>,
        mascot: &str,
    ) -> Self {
        let mut seen = BTreeSet::new();
        let names = names
            .into_iter()
            .map(lower_words)
            .filter(|w| !w.is_empty() && seen.insert(w.clone()))
            .collect();
        Self {
            id: id.to_string(),
            sport,
            names,
            mascot: lower_words(mascot),
        }
    }

    /// A board team. The feed's location and mascot when it sent them, else read from the
    /// display name and nickname.
    fn from_team(team: &Team, sport: Sport) -> Self {
        let (derived_location, derived_mascot) = split_display_name(team);
        let location = if team.location.trim().is_empty() {
            derived_location
        } else {
            team.location.trim().to_string()
        };
        let mascot = if team.mascot.trim().is_empty() {
            derived_mascot
        } else {
            team.mascot.trim().to_string()
        };
        let all = aliases(team);
        let names = all
            .iter()
            .map(String::as_str)
            .chain(std::iter::once(location.as_str()));
        Self::new(&team.id, sport, names, &mascot)
    }
}

/// The sport's full team lists (the data feed's league lists, when the shell has them). The
/// confidence rule reads longer names and shared nicknames from here as well as from the
/// teams on the board. Empty is fine: the board's teams are then the whole list.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TeamDirectory {
    teams: Vec<KnownTeam>,
}

impl TeamDirectory {
    pub fn new() -> Self {
        Self::default()
    }

    /// Every team of the league lists. A team's location and mascot count as names.
    pub fn from_catalog(teams: &[CatalogTeam]) -> Self {
        let mut dir = Self::new();
        for t in teams {
            dir.add(
                &t.id,
                t.sport,
                [t.name.as_str(), t.abbr.as_str(), t.location.as_str()],
                &t.mascot,
            );
        }
        dir
    }

    /// Add one team: every name it goes by, and its mascot ("" when unknown).
    pub fn add<'a>(
        &mut self,
        id: &str,
        sport: Sport,
        names: impl IntoIterator<Item = &'a str>,
        mascot: &str,
    ) {
        self.teams.push(KnownTeam::new(id, sport, names, mascot));
    }

    pub fn len(&self) -> usize {
        self.teams.len()
    }

    pub fn is_empty(&self) -> bool {
        self.teams.is_empty()
    }
}

/// Which of today's games a clip title is about (ez-060). Same team-name rules as a
/// headline: a one-word name of three letters or fewer must appear in the same case, a
/// nickname two teams share is not enough on its own, and MMA fighter surnames are not
/// used. A fight card can still match its event name ("UFC 336"), never a lone "UFC".
pub fn game_for_title(title: &str, games: &[Game], now: Millis) -> Option<String> {
    Matcher::new(games, &[], &TeamDirectory::new())
        .title(title)
        .game(games, now)
        .cloned()
}

/// What a clip title names on a board. It does not depend on the time or on how the games stand,
/// so an answer holds until the board's names change. [`TitleNames::game`] applies the rest.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TitleNames {
    /// Only a confident team may name the game: a common-word abbreviation ("MORE") or a
    /// nickname two teams share is not enough (ez-012, ez-060). With its sport, because the
    /// feed's team ids repeat from one sport to the next (ez-068).
    teams: Vec<(Sport, String)>,
    /// Fight cards named by their event title.
    cards: Vec<GameId>,
}

impl TitleNames {
    /// The first of today's games with one of the teams, else the first of the cards.
    pub fn game<'g>(
        &self,
        games: impl IntoIterator<Item = &'g Game> + Clone,
        now: Millis,
    ) -> Option<&'g GameId> {
        let first = |none: bool, named: &dyn Fn(&Game) -> bool| {
            if none {
                return None;
            }
            let mut games = games.clone().into_iter();
            games.find(|g| named(g) && in_window(g, now)).map(|g| &g.id)
        };
        let has_side = |g: &Game| self.teams.iter().any(|(s, id)| has_team(g, *s, id));
        first(self.teams.is_empty(), &has_side)
            .or_else(|| first(self.cards.is_empty(), &|g| self.cards.contains(&g.id)))
    }
}

/// Mark which teams a story is about, which of them are confident, and the game it links to.
pub fn annotate(item: &mut NewsItem, games: &[Game], favourites: &[Team], now: Millis) {
    Matcher::new(games, favourites, &TeamDirectory::new()).annotate(item, now);
}

/// [`annotate`] with the sport's full team lists for the confidence rule.
pub fn annotate_with(
    item: &mut NewsItem,
    games: &[Game],
    favourites: &[Team],
    directory: &TeamDirectory,
    now: Millis,
) {
    Matcher::new(games, favourites, directory).annotate(item, now);
}

/// The board and the lists, read once for a batch of stories.
pub struct Matcher<'a> {
    games: Vec<&'a Game>,
    words: Vocab,
    /// The sides of the board's games in board order, then the favourites.
    teams: Vec<Listed<'a>>,
    /// The places in `teams` with a name that starts with a word.
    by_word: HashMap<WordId, Vec<usize>>,
    /// Per sport, the names the confidence rule compares against: the directory and the board.
    longer: BTreeMap<Sport, LongNames>,
    /// Favourites count in every sport: a favourite takes the story's sport.
    fav_names: LongNames,
    /// Mascots that two or more teams of the sport (or favourites) have.
    shared: BTreeMap<Sport, HashSet<Phrase>>,
    /// The same over every sport, for a favourite in an untagged story.
    shared_any: HashSet<Phrase>,
}

type WordId = u32;
type Phrase = Vec<WordId>;

/// A number for each distinct word (or team id), so names compare as numbers.
#[derive(Default)]
struct Vocab(HashMap<String, u32>);

impl Vocab {
    /// A word no name has. It is in no phrase, so it never matches.
    const OTHER: u32 = u32::MAX;

    fn add(&mut self, word: &str) -> u32 {
        if let Some(id) = self.0.get(word) {
            return *id;
        }
        let id = self.0.len() as u32;
        self.0.insert(word.to_string(), id);
        id
    }

    fn get(&self, word: &str) -> u32 {
        self.0.get(word).copied().unwrap_or(Self::OTHER)
    }

    fn phrase(&mut self, words: &[String]) -> Phrase {
        words.iter().map(|w| self.add(w)).collect()
    }

    fn read(&self, words: &[String]) -> Phrase {
        words.iter().map(|w| self.get(w)).collect()
    }
}

/// A team a headline can name, and the names that do it.
struct Listed<'a> {
    team: &'a Team,
    /// None for a favourite: only the mention counts.
    sport: Option<Sport>,
    /// The team's id as a number. Two teams in different sports can have the same one.
    no: u32,
    names: Vec<Name>,
}

struct Name {
    words: Phrase,
    /// A one-word name of three letters or fewer, with its case. It must appear exactly like
    /// this in the text (any case in the feed's category words).
    exact: Option<String>,
    /// The team's abbreviation, and an ordinary word too ([`COMMON_ABBRS`]).
    common: bool,
}

impl Name {
    /// None for a name with no letter or digit in it.
    fn new(alias: &str, team: &Team, words: &mut Vocab) -> Option<Self> {
        let cased = cased_words(alias);
        let lower: Vec<String> = cased.iter().map(|w| w.to_ascii_lowercase()).collect();
        let short = matches!(cased.as_slice(), [one] if one.len() <= 3);
        (!cased.is_empty()).then(|| Self {
            words: words.phrase(&lower),
            exact: short.then(|| cased[0].clone()),
            common: alias == team.abbr
                && COMMON_ABBRS
                    .iter()
                    .any(|w| w.eq_ignore_ascii_case(alias.trim())),
        })
    }

    /// The headline, the teaser or the feed's category words carry this name.
    fn is_in(&self, text: &Text) -> bool {
        match &self.exact {
            Some(abbr) => {
                text.cased.iter().any(|w| w == abbr) || text.categories.contains(&self.words[0])
            }
            None => {
                contains_phrase(&text.words, &self.words)
                    || contains_phrase(&text.categories, &self.words)
            }
        }
    }
}

/// Names of two or more words by their first word, each with its team's number.
#[derive(Default)]
struct LongNames(HashMap<WordId, Vec<(Phrase, u32)>>);

impl LongNames {
    fn add(&mut self, team: u32, name: Phrase) {
        if name.len() >= 2 {
            self.0.entry(name[0]).or_default().push((name, team));
        }
    }

    /// A longer name of a team other than `not` occurs in `field` around the `len` words at
    /// `start`.
    fn cover(&self, field: &[WordId], start: usize, len: usize, not: u32) -> bool {
        (0..=start).any(|j| {
            self.0
                .get(&field[j])
                .into_iter()
                .flatten()
                .any(|(name, team)| {
                    name.len() > len
                        && j + name.len() >= start + len
                        && *team != not
                        && field[j..].starts_with(name)
                })
        })
    }
}

/// Mascots by how many different teams have them, as far as "more than one".
#[derive(Default)]
struct Mascots {
    first: HashMap<Phrase, u32>,
    shared: HashSet<Phrase>,
}

impl Mascots {
    fn add(&mut self, team: u32, mascot: &Phrase) {
        if mascot.is_empty() || self.shared.contains(mascot) {
            return;
        }
        match self.first.get(mascot) {
            Some(had) if *had != team => {
                self.shared.insert(mascot.clone());
            }
            Some(_) => {}
            None => {
                self.first.insert(mascot.clone(), team);
            }
        }
    }
}

/// A story's text, split once for every name it is compared with.
struct Text {
    /// The headline and the teaser, each word with its case.
    cased: Vec<String>,
    /// The same, lower-case, with "vs" where the text has "@" or a spaced dash.
    words: Phrase,
    categories: Phrase,
}

impl Text {
    fn of(item: &NewsItem, vocab: &Vocab) -> Self {
        let text = format!("{} {}", item.headline, item.teaser.as_deref().unwrap_or(""));
        let categories = item.categories.iter().flat_map(|c| words(c));
        Self {
            cased: cased_words(&text),
            words: vocab.read(&words(&text)),
            categories: categories.map(|w| vocab.get(&w)).collect(),
        }
    }
}

/// A team that matched, and every name that matched.
struct Found<'m, 'a> {
    listed: &'m Listed<'a>,
    hits: Vec<&'m Name>,
}

impl<'a> Matcher<'a> {
    pub fn new(
        games: impl IntoIterator<Item = &'a Game>,
        favourites: &'a [Team],
        directory: &TeamDirectory,
    ) -> Self {
        let games: Vec<&Game> = games.into_iter().collect();
        let (mut words, mut ids) = (Vocab::default(), Vocab::default());
        let mut longer: BTreeMap<Sport, LongNames> = BTreeMap::new();
        let mut mascots: BTreeMap<Sport, Mascots> = BTreeMap::new();
        let mut mascots_any = Mascots::default();
        let mut know = |t: &KnownTeam, words: &mut Vocab, ids: &mut Vocab| {
            let no = ids.add(&t.id);
            let list = longer.entry(t.sport).or_default();
            for name in &t.names {
                list.add(no, words.phrase(name));
            }
            let mascot = words.phrase(&t.mascot);
            mascots.entry(t.sport).or_default().add(no, &mascot);
            mascots_any.add(no, &mascot);
        };
        for t in &directory.teams {
            know(t, &mut words, &mut ids);
        }
        let mut teams = Vec::new();
        for g in games.iter().filter(|g| has_news(g)) {
            for team in [&g.home, &g.away] {
                know(&KnownTeam::from_team(team, g.sport), &mut words, &mut ids);
                teams.push(Listed::new(team, Some(g.sport), &mut words, &mut ids));
            }
        }
        let mut fav_names = LongNames::default();
        for f in favourites {
            let t = KnownTeam::from_team(f, Sport::default());
            let no = ids.add(&t.id);
            for name in &t.names {
                fav_names.add(no, words.phrase(name));
            }
            let mascot = words.phrase(&t.mascot);
            for m in mascots.values_mut().chain([&mut mascots_any]) {
                m.add(no, &mascot);
            }
            teams.push(Listed::new(f, None, &mut words, &mut ids));
        }
        let mut by_word: HashMap<WordId, Vec<usize>> = HashMap::new();
        for (at, t) in teams.iter().enumerate() {
            for name in &t.names {
                let list = by_word.entry(name.words[0]).or_default();
                if list.last() != Some(&at) {
                    list.push(at);
                }
            }
        }
        Self {
            games,
            words,
            teams,
            by_word,
            longer,
            fav_names,
            shared: mascots.into_iter().map(|(s, m)| (s, m.shared)).collect(),
            shared_any: mascots_any.shared,
        }
    }

    pub fn annotate(&self, item: &mut NewsItem, now: Millis) {
        let tagged = item.sport;
        let found = self.found(&Text::of(item, &self.words), tagged);
        let confident = self.confident(&item.headline, item.teaser.as_deref(), &found, tagged);
        if item.sport.is_none() {
            // Only a confident match may name the story's sport.
            let mut sports = confident.iter().filter_map(|f| f.listed.sport);
            let first = sports.next();
            if sports.all(|s| Some(s) == first) {
                item.sport = first;
            }
        }
        // A favourite has no sport of its own: it links in the story's sport, and to no game when
        // the story has none, because its id can be another team's in another sport (ez-068).
        let named: Vec<(Sport, &str)> = found
            .iter()
            .filter_map(|f| Some((f.listed.sport.or(tagged)?, f.listed.team.id.as_str())))
            .collect();
        item.game_id = if named.is_empty() {
            None
        } else {
            self.games
                .iter()
                .find(|g| named.iter().any(|(s, id)| has_team(g, *s, id)) && in_window(g, now))
                .map(|g| g.id.clone())
        };
        item.teams = ids_once(&found);
        item.teams_confident = ids_once(confident);
    }

    /// What a clip title names: the same rules as a headline with no teaser, categories or tag.
    pub fn title(&self, title: &str) -> TitleNames {
        let lower = words(title);
        let text = Text {
            cased: cased_words(title),
            words: self.words.read(&lower),
            categories: Vec::new(),
        };
        let found = self.found(&text, None);
        TitleNames {
            // Only the board's teams: a favourite has no sport to look for a game in.
            teams: self
                .confident(title, None, &found, None)
                .into_iter()
                .filter_map(|f| Some((f.listed.sport?, f.listed.team.id.clone())))
                .collect(),
            cards: self
                .games
                .iter()
                .filter(|g| is_card_of(g, &lower))
                .map(|g| g.id.clone())
                .collect(),
        }
    }

    /// The first [`MAX_TEAMS`] teams with a name in the text: the board's in its order, then the
    /// favourites. A tag leaves out the other sports. Teams in two sports that share an id are
    /// both kept and count once towards the limit (a school often has one id for all its sports).
    /// A favourite, which has no sport, is left out when a team with its id was found.
    fn found(&self, text: &Text, tagged: Option<Sport>) -> Vec<Found<'_, 'a>> {
        // Every name in the text has its first word in the text.
        let mut near: Vec<usize> = text
            .words
            .iter()
            .chain(&text.categories)
            .filter_map(|w| self.by_word.get(w))
            .flatten()
            .copied()
            .collect();
        near.sort_unstable();
        near.dedup();
        let mut found: Vec<Found<'_, 'a>> = Vec::new();
        let mut distinct = 0;
        for listed in near.into_iter().map(|at| &self.teams[at]) {
            if tagged.zip(listed.sport).is_some_and(|(tag, s)| tag != s) {
                continue;
            }
            let mut same_id = found.iter().filter(|f| f.listed.no == listed.no).peekable();
            let new_id = same_id.peek().is_none();
            if (new_id && distinct >= MAX_TEAMS)
                || same_id.any(|f| listed.sport.is_none_or(|s| f.listed.sport == Some(s)))
            {
                continue;
            }
            let hits: Vec<&Name> = listed.names.iter().filter(|n| n.is_in(text)).collect();
            if !hits.is_empty() {
                distinct += usize::from(new_id);
                found.push(Found { listed, hits });
            }
        }
        found
    }

    /// The found teams that pass the confidence rule.
    fn confident<'f, 'm>(
        &self,
        headline: &str,
        teaser: Option<&str>,
        found: &'f [Found<'m, 'a>],
        tagged: Option<Sport>,
    ) -> Vec<&'f Found<'m, 'a>> {
        if found.is_empty() {
            return Vec::new();
        }
        let fields = [headline, teaser.unwrap_or("")].map(|t| self.words.read(&lower_words(t)));
        found
            .iter()
            .filter(|f| self.is_confident(&fields, f, tagged))
            .collect()
    }

    /// The confidence rule for one matched team (spec ez-012 §5).
    /// A favourite (no sport of its own) is judged in the story's sport, or against every
    /// sport when the story has no tag.
    fn is_confident(
        &self,
        fields: &[Phrase],
        found: &Found<'_, 'a>,
        tagged: Option<Sport>,
    ) -> bool {
        let sport = found.listed.sport.or(tagged);
        let shared = match sport {
            Some(sport) => self.shared.get(&sport),
            None => Some(&self.shared_any),
        };
        let inside = |field: &Phrase, start: usize, len: usize| {
            let mut lists = self
                .longer
                .iter()
                .filter(|(s, _)| sport.is_none_or(|x| x == **s));
            let not = found.listed.no;
            lists.any(|(_, names)| names.cover(field, start, len, not))
                || self.fav_names.cover(field, start, len, not)
        };
        found.hits.iter().any(|name| {
            // A common word that is also the team's abbreviation, or a nickname two or more teams
            // of the sport share ("Tigers").
            if name.common || shared.is_some_and(|m| m.contains(&name.words)) {
                return false;
            }
            let len = name.words.len();
            let mut seen = false;
            for field in fields {
                for start in occurrences(field, &name.words) {
                    seen = true;
                    if !inside(field, start, len) {
                        return true;
                    }
                }
            }
            // Only the feed's category words named it: kept.
            !seen
        })
    }
}

impl<'a> Listed<'a> {
    fn new(team: &'a Team, sport: Option<Sport>, words: &mut Vocab, ids: &mut Vocab) -> Self {
        Self {
            team,
            sport,
            no: ids.add(&team.id),
            names: aliases(team)
                .iter()
                .filter_map(|alias| Name::new(alias, team, words))
                .collect(),
        }
    }
}

/// The team plays in this game. Ids repeat between sports, so the sport has to agree (ez-068).
fn has_team(g: &Game, sport: Sport, id: &str) -> bool {
    g.sport == sport && (g.home.id == id || g.away.id == id)
}

/// The teams' ids in order, each one once.
fn ids_once<'f, 'm: 'f, 'a: 'm>(found: impl IntoIterator<Item = &'f Found<'m, 'a>>) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for f in found {
        if !ids.contains(&f.listed.team.id) {
            ids.push(f.listed.team.id.clone());
        }
    }
    ids
}

/// A headline can be about one of this game's sides. Not for MMA: no feed covers it, and a fighter
/// goes by a surname, so "Allen" or "Garcia" in a headline is somebody else.
fn has_news(g: &Game) -> bool {
    g.sport != Sport::Mma
}

/// A fight card with its event title in a clip's. Fighter surnames stay out, as they do for news.
fn is_card_of(g: &Game, title: &[String]) -> bool {
    let card = g.fight_card.as_ref().filter(|_| g.sport == Sport::Mma);
    card.is_some_and(|card| {
        [&card.short_name, &card.name].into_iter().any(|name| {
            let phrase = words(name);
            phrase.len() >= 2 && contains_phrase(title, &phrase)
        })
    })
}

fn aliases(team: &Team) -> Vec<String> {
    let mut out = vec![team.name.clone(), team.abbr.clone()];
    if !team.short_name.is_empty() {
        out.push(team.short_name.clone());
    }
    out.extend(team.aliases.iter().cloned());
    out
}

/// The team's location and mascot, read from its display name and nickname: "Clemson Tigers"
/// with "Clemson" is Clemson / Tigers, "Arizona Cardinals" with "Cardinals" is Arizona /
/// Cardinals. Empty when the nickname does not start or end the display name.
fn split_display_name(team: &Team) -> (String, String) {
    let full = team.name.trim();
    let nick = team.short_name.trim();
    if nick.is_empty() || nick.len() >= full.len() {
        return (String::new(), String::new());
    }
    let lower_full = full.to_ascii_lowercase();
    let lower_nick = nick.to_ascii_lowercase();
    if let Some(rest) = lower_full.strip_suffix(&lower_nick) {
        if rest.ends_with(' ') {
            return (full[..rest.len()].trim().to_string(), nick.to_string());
        }
    }
    if let Some(rest) = lower_full.strip_prefix(&lower_nick) {
        if rest.starts_with(' ') {
            return (nick.to_string(), full[nick.len()..].trim().to_string());
        }
    }
    (String::new(), String::new())
}

/// Alphanumeric runs, lower-case (the text split the confidence rule uses for occurrences).
fn lower_words(s: &str) -> Vec<String> {
    cased_words(s)
        .into_iter()
        .map(|w| w.to_ascii_lowercase())
        .collect()
}

/// Word positions where `phrase` starts in `field`.
fn occurrences<'t>(field: &'t [WordId], phrase: &'t [WordId]) -> impl Iterator<Item = usize> + 't {
    let at = field.windows(phrase.len()).enumerate();
    at.filter_map(move |(i, w)| (w == phrase).then_some(i))
}

fn contains_phrase<W: PartialEq>(words: &[W], phrase: &[W]) -> bool {
    words.windows(phrase.len()).any(|w| w == phrase)
}

fn in_window(game: &Game, now: Millis) -> bool {
    if game.status.is_live() || game.status == GameStatus::Intermission {
        return true;
    }
    let Some(start) = game.starts_at else {
        return false;
    };
    match game.status {
        GameStatus::Scheduled => {
            start >= now.saturating_sub(HOUR_MS) && start <= now + 12 * HOUR_MS
        }
        GameStatus::Final => now >= start && now.saturating_sub(start) <= 6 * HOUR_MS,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{game, team};
    use crate::model::{GameStatus, Sport};

    fn headline(text: &str) -> NewsItem {
        NewsItem {
            id: "n".into(),
            feed_id: "espn".into(),
            source: "ESPN".into(),
            builtin: true,
            headline: text.into(),
            teaser: None,
            author: None,
            categories: Vec::new(),
            via: None,
            at: 0,
            at_from_feed: true,
            first_seen: 0,
            url: None,
            image: None,
            sport: None,
            teams: Vec::new(),
            teams_confident: Vec::new(),
            game_id: None,
            also_in: Vec::new(),
            guid: None,
            dup_of: None,
        }
    }

    #[test]
    fn short_abbreviation_needs_exact_token() {
        let mut g = game("g1");
        g.starts_at = Some(0);
        let mut lower = headline("cwt wins it late");
        annotate(&mut lower, &[g.clone()], &[], 1_000);
        assert!(lower.teams.is_empty(), "{:?}", lower.teams);

        let mut upper = headline("CWT wins it late");
        annotate(&mut upper, &[g.clone()], &[], 1_000);
        assert_eq!(upper.teams, vec!["cwt".to_string()]);

        let mut from_name = headline("Coldwater Tech wins it late");
        annotate(&mut from_name, &[g.clone()], &[], 1_000);
        assert_eq!(from_name.teams, vec!["cwt".to_string()]);

        let mut cat = headline("A quiet night");
        cat.categories = vec!["cwt".into()];
        annotate(&mut cat, &[g], &[], 1_000);
        assert_eq!(cat.teams, vec!["cwt".to_string()]);
    }

    #[test]
    fn a_surname_on_a_fight_card_does_not_tag_a_headline() {
        let mut card =
            crate::model::test_support::card_game("card", crate::fight::test_support::six_bouts());
        card.starts_at = Some(0);
        card.away.name = "Brendan Allen".into();
        card.away.short_name = "Allen".into();
        card.away.abbr = "Allen".into();
        let story = "Allen throws four touchdowns in the win";
        let mut item = headline(story);
        annotate(&mut item, &[card.clone()], &[], 1_000);
        assert_eq!((item.teams.len(), &item.game_id), (0, &None));

        // The same sides on a football board are found, so it is the sport that keeps them out.
        card.sport = Sport::ProFootball;
        let mut item = headline(story);
        annotate(&mut item, &[card], &[], 1_000);
        assert_eq!(item.game_id.as_deref(), Some("card"));
    }

    #[test]
    fn sport_tag_beats_inference() {
        let mut football = game("fb");
        football.sport = Sport::CollegeFootball;
        football.starts_at = Some(0);
        let mut hoops = game("bb");
        hoops.sport = Sport::CollegeBasketball;
        hoops.home = team("CWT", "Coldwater Tech");
        hoops.away = team("IWS", "Ironwood State");
        hoops.starts_at = Some(0);
        let mut item = headline("Coldwater Tech rolls");
        item.sport = Some(Sport::CollegeFootball);
        annotate(&mut item, &[hoops, football.clone()], &[], 1_000);
        assert_eq!(item.sport, Some(Sport::CollegeFootball));
        assert_eq!(item.game_id.as_deref(), Some("fb"));
    }

    #[test]
    fn a_favourite_with_no_game_matches_in_any_sport() {
        // The starred team plays no game today; its sport is not college football.
        let fav = team("RMC", "Red Mesa");
        for tag in [None, Some(Sport::Hockey), Some(Sport::CollegeFootball)] {
            let mut item = headline("Red Mesa signs a goalie");
            item.sport = tag;
            annotate(&mut item, &[], std::slice::from_ref(&fav), 1_000);
            assert_eq!(item.teams, vec![fav.id.clone()], "{tag:?}");
            assert_eq!(item.teams_confident, vec![fav.id.clone()], "{tag:?}");
            assert_eq!(item.sport, tag, "a favourite doesn't tag the sport");
        }
    }

    #[test]
    fn game_link_windows() {
        let now = 100 * HOUR_MS;
        let mut live = game("live");
        live.starts_at = Some(now - 2 * HOUR_MS);
        live.status = GameStatus::InProgress;
        let mut soon = game("soon");
        soon.starts_at = Some(now + 2 * HOUR_MS);
        soon.status = GameStatus::Scheduled;
        let mut later = game("later");
        later.starts_at = Some(now + 20 * HOUR_MS);
        later.status = GameStatus::Scheduled;
        let mut just_final = game("final");
        just_final.starts_at = Some(now - 2 * HOUR_MS);
        just_final.status = GameStatus::Final;
        let mut old_final = game("old");
        old_final.starts_at = Some(now - 20 * HOUR_MS);
        old_final.status = GameStatus::Final;

        let mut item = headline("Coldwater Tech rolls");
        annotate(&mut item, &[later.clone(), live.clone()], &[], now);
        assert_eq!(item.game_id.as_deref(), Some("live"));

        let mut pre = headline("Coldwater Tech rolls");
        annotate(&mut pre, &[later.clone(), soon.clone()], &[], now);
        assert_eq!(pre.game_id.as_deref(), Some("soon"));

        let mut too_soon = headline("Coldwater Tech rolls");
        annotate(&mut too_soon, &[later], &[], now);
        assert!(too_soon.game_id.is_none());
        assert_eq!(too_soon.teams, vec!["cwt".to_string()]);

        let mut fin = headline("Coldwater Tech rolls");
        annotate(&mut fin, &[just_final], &[], now);
        assert_eq!(fin.game_id.as_deref(), Some("final"));

        let mut stale = headline("Coldwater Tech rolls");
        annotate(&mut stale, &[old_final], &[], now);
        assert!(stale.game_id.is_none());
    }

    // ---- ez-012 §5: the team confidence rule ----
    //
    // The stories below are from the 2026-12-16 feed sample (headline, teaser and category
    // words as the feeds sent them; idx is the sample position). Teams are built the way the
    // ESPN adapter builds a board team. Only the names matter here: no logos, no colours.

    use crate::data::espn::feed_names;

    /// A board team as `data/espn.rs` `team_of` builds it.
    fn espn(id: &str, abbr: &str, display: &str, short: &str, name: &str, location: &str) -> Team {
        let (nick, aliases) = feed_names(display, short, name, abbr);
        Team {
            id: id.into(),
            abbr: abbr.into(),
            name: display.into(),
            color: "#888888".into(),
            rank: None,
            short_name: nick,
            aliases,
            logo: None,
            conference: None,
            alternate_color: None,
            color_missing: false,
            location: location.into(),
            mascot: name.into(),
        }
    }

    fn board(sport: Sport, teams: &[Team]) -> Vec<Game> {
        teams
            .chunks(2)
            .enumerate()
            .map(|(i, pair)| {
                let mut g = game(&format!("{sport:?}-{i}"));
                g.sport = sport;
                g.home = pair[0].clone();
                g.away = pair
                    .get(1)
                    .cloned()
                    .unwrap_or_else(|| team("ZZZ", "Nowhere"));
                g
            })
            .collect()
    }

    fn story(sport: Sport, title: &str, teaser: &str, cats: &[&str]) -> NewsItem {
        let mut item = headline(title);
        item.sport = Some(sport);
        if !teaser.is_empty() {
            item.teaser = Some(teaser.into());
        }
        item.categories = cats.iter().map(|c| c.to_string()).collect();
        item
    }

    fn run(item: &mut NewsItem, games: &[Game], dir: &TeamDirectory) {
        annotate_with(item, games, &[], dir, 1_000);
    }

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn has(list: &[String], id: &str) -> bool {
        list.iter().any(|t| t == id)
    }

    fn utah() -> Team {
        espn("254", "UTAH", "Utah Utes", "Utah", "Utes", "Utah")
    }
    fn ohio() -> Team {
        espn("195", "OHIO", "Ohio Bobcats", "Ohio", "Bobcats", "Ohio")
    }
    fn clemson() -> Team {
        espn(
            "228",
            "CLEM",
            "Clemson Tigers",
            "Clemson",
            "Tigers",
            "Clemson",
        )
    }
    fn lsu() -> Team {
        espn("99", "LSU", "LSU Tigers", "LSU", "Tigers", "LSU")
    }

    /// The league list for the sport (the directory). Ohio State is not on the board here.
    fn college_list() -> TeamDirectory {
        let mut dir = TeamDirectory::new();
        for (id, abbr, display, location, mascot) in [
            (
                "194",
                "OSU",
                "Ohio State Buckeyes",
                "Ohio State",
                "Buckeyes",
            ),
            (
                "2393",
                "MTSU",
                "Middle Tennessee Blue Raiders",
                "Middle Tennessee",
                "Blue Raiders",
            ),
            ("66", "ISU", "Iowa State Cyclones", "Iowa State", "Cyclones"),
            ("328", "USU", "Utah State Aggies", "Utah State", "Aggies"),
            (
                "59",
                "GT",
                "Georgia Tech Yellow Jackets",
                "Georgia Tech",
                "Yellow Jackets",
            ),
            ("2", "AUB", "Auburn Tigers", "Auburn", "Tigers"),
        ] {
            dir.add(
                id,
                Sport::CollegeFootball,
                [display, abbr, location],
                mascot,
            );
        }
        dir
    }

    #[test]
    fn idx30_utah_is_confident_and_ohio_inside_ohio_state_is_dropped() {
        let games = board(Sport::CollegeFootball, &[utah(), ohio()]);
        let mut item = story(
            Sport::CollegeFootball,
            "Heisman Trophy runner-up Devon Dampier signs deal to return to Utah for 2027 season",
            "Utah quarterback Devon Dampier has signed a deal to return to the program in 2027, On3’s Pete Nakos and Hayes Fawcett. Dampier was named the Davey O’Brien Award winner this season, and was the runner-up (behind Ohio State‘s Jeremiah Smith) for the Heisman Trophy. He was also tabbed a Second Team All-American, along with earning […]",
            &["On3", "On3 Football", "Devon Dampier (23 - Pinnacle)", "Utah Utes Network"],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams, ids(&["254", "195"]), "both still match");
        assert_eq!(item.teams_confident, ids(&["254"]));
    }

    #[test]
    fn idx32_a_shared_nickname_is_dropped() {
        let games = board(Sport::CollegeFootball, &[clemson(), lsu()]);
        let mut item = story(
            Sport::CollegeFootball,
            "Clemson makes decision on Tigers’ new offensive line coach",
            "Following the departure of Matt Luke, Clemson has found their new offensive line coach.",
            &["sports", "college"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["228", "99"]));
        assert_eq!(
            item.teams_confident,
            ids(&["228"]),
            "Tigers is two teams' mascot"
        );
    }

    #[test]
    fn an_untagged_favourite_is_judged_against_every_sport() {
        // A favourite has no sport; in an untagged story every board's mascots count.
        let fav = lsu();
        let harbor = espn("h7", "HTG", "Harbor Tigers", "Harbor", "Tigers", "Harbor");
        let games = board(Sport::Hockey, &[harbor]);
        let favs = std::slice::from_ref(&fav);
        let mut item = headline("Tigers name a new coach");
        annotate_with(&mut item, &games, favs, &TeamDirectory::new(), 1_000);
        assert!(has(&item.teams, "99"));
        assert!(
            !has(&item.teams_confident, "99"),
            "Tigers is also a hockey mascot"
        );
        let mut named = headline("LSU names a new coach");
        annotate_with(&mut named, &games, favs, &TeamDirectory::new(), 1_000);
        assert_eq!(named.teams_confident, ids(&["99"]));
    }

    /// Known miss (spec §5): Lane Kiffin's new team is only named by its mascot, which other
    /// schools share, so LSU is dropped. The rule costs this one correct match.
    #[test]
    fn idx34_cost_case_drops_lsu_named_only_by_tigers() {
        let liberty = espn(
            "2335",
            "LIB",
            "Liberty Flames",
            "Liberty",
            "Flames",
            "Liberty",
        );
        let ole_miss = espn(
            "145",
            "MISS",
            "Ole Miss Rebels",
            "Ole Miss",
            "Rebels",
            "Ole Miss",
        );
        let games = board(
            Sport::CollegeFootball,
            &[liberty, ole_miss, lsu(), clemson()],
        );
        let mut item = story(
            Sport::CollegeFootball,
            "Lane Kiffin isn’t done poaching Ole Miss coaches before 2027 season",
            "The Tigers try to replace Charlie Weis Jr. before Liberty Bowl.",
            &["ncaa football"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["2335", "145", "99"]));
        assert_eq!(item.teams_confident, ids(&["2335", "145"]));
    }

    #[test]
    fn idx35_texas_inside_texas_tech_is_dropped_and_kentucky_survives() {
        let texas = espn(
            "251",
            "TEX",
            "Texas Longhorns",
            "Texas",
            "Longhorns",
            "Texas",
        );
        let miami = espn(
            "2390",
            "MIA",
            "Miami Hurricanes",
            "Miami",
            "Hurricanes",
            "Miami",
        );
        let tech = espn(
            "2641",
            "TTU",
            "Texas Tech Red Raiders",
            "Texas Tech",
            "Red Raiders",
            "Texas Tech",
        );
        let kentucky = espn(
            "96",
            "UK",
            "Kentucky Wildcats",
            "Kentucky",
            "Wildcats",
            "Kentucky",
        );
        let games = board(Sport::CollegeFootball, &[texas, miami, tech, kentucky]);
        let mut item = story(
            Sport::CollegeFootball,
            "College Football Playoff reportedly could make Texas Tech forfeit if Thomas Castellanos plays",
            "Texas Tech’s College Football Playoff first round game against Miami is only three days away, and the Red Raiders don’t know if starting quarterback Thomas Castellanos will be eligible. On Tuesday, a Kentucky court overturned a previous injunction that cleared Castellanos to play as a fifth-year senior. As a result, Castellanos is immediately ineligible to…",
            &["Articles", "College Football", "Featured", "Yahoo", "College Football Playoff", "ESPN", "Heather Dinich", "Texas Tech Red Raiders"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["251", "2390", "2641", "96"]));
        assert!(
            !has(&item.teams_confident, "251"),
            "Texas only inside Texas Tech"
        );
        assert!(has(&item.teams_confident, "2641"));
        assert!(has(&item.teams_confident, "2390"));
        // Known limit: "a Kentucky court" is not the school.
        assert!(has(&item.teams_confident, "96"));
    }

    #[test]
    fn a_location_counts_as_a_longer_name() {
        let tennessee = espn(
            "2633",
            "TENN",
            "Tennessee Volunteers",
            "Tennessee",
            "Volunteers",
            "Tennessee",
        );
        let games = board(Sport::CollegeFootball, std::slice::from_ref(&tennessee));
        let mut item = story(
            Sport::CollegeFootball,
            "Middle Tennessee hires a new defensive coordinator",
            "",
            &[],
        );
        // From the league list: MTSU's short name is "MTSU", so only its location says it.
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams, ids(&["2633"]));
        assert!(item.teams_confident.is_empty());

        // The same with Middle Tennessee on the board instead of the list.
        let mtsu = espn(
            "2393",
            "MTSU",
            "Middle Tennessee Blue Raiders",
            "MTSU",
            "Blue Raiders",
            "Middle Tennessee",
        );
        let games = board(Sport::CollegeFootball, &[tennessee, mtsu]);
        let mut item = story(
            Sport::CollegeFootball,
            "Middle Tennessee hires a new defensive coordinator",
            "",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["2633"]));
        assert!(item.teams_confident.is_empty());
    }

    #[test]
    fn a_school_inside_a_longer_school_name_is_dropped() {
        let iowa = espn("2294", "IOWA", "Iowa Hawkeyes", "Iowa", "Hawkeyes", "Iowa");
        let georgia = espn(
            "61",
            "UGA",
            "Georgia Bulldogs",
            "Georgia",
            "Bulldogs",
            "Georgia",
        );
        let games = board(Sport::CollegeFootball, &[iowa, utah(), georgia]);
        for (title, id) in [
            ("Iowa State lands a transfer quarterback", "2294"),
            ("Utah State names its new head coach", "254"),
            ("Georgia Tech extends its offensive coordinator", "61"),
        ] {
            let mut item = story(Sport::CollegeFootball, title, "", &[]);
            run(&mut item, &games, &college_list());
            assert_eq!(item.teams, ids(&[id]), "{title}");
            assert!(item.teams_confident.is_empty(), "{title}");
        }
        // Named on their own, they stay.
        let mut item = story(
            Sport::CollegeFootball,
            "Iowa beats Georgia in a bowl",
            "",
            &[],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams_confident, ids(&["2294", "61"]));
    }

    #[test]
    fn a_common_word_abbreviation_is_dropped() {
        let morehead = espn(
            "2413",
            "MORE",
            "Morehead State Eagles",
            "Morehead St",
            "Eagles",
            "Morehead State",
        );
        let south_alabama = espn(
            "6",
            "USA",
            "South Alabama Jaguars",
            "South Alabama",
            "Jaguars",
            "South Alabama",
        );
        let games = board(Sport::CollegeBasketball, &[morehead, south_alabama]);
        let mut item = story(
            Sport::CollegeBasketball,
            "Team USA calls up more college players for the qualifiers",
            "",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["2413", "6"]));
        assert!(item.teams_confident.is_empty());

        let mut item = story(
            Sport::CollegeBasketball,
            "Morehead State Eagles edge South Alabama",
            "",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["2413", "6"]));
    }

    #[test]
    fn a_nickname_alone_is_dropped_unless_a_unique_name_also_matched() {
        let games = board(Sport::CollegeFootball, &[lsu()]);
        // Auburn is in the league list, so "Tigers" is shared.
        let mut item = story(
            Sport::CollegeFootball,
            "Tigers rally late to win at home",
            "",
            &[],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams, ids(&["99"]));
        assert!(item.teams_confident.is_empty());

        let mut item = story(
            Sport::CollegeFootball,
            "LSU Tigers rally late to win at home",
            "",
            &[],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams_confident, ids(&["99"]));

        // Without the list there is no second "Tigers" on this board: kept.
        let mut item = story(
            Sport::CollegeFootball,
            "Tigers rally late to win at home",
            "",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["99"]));
    }

    #[test]
    fn a_match_through_category_words_only_is_kept() {
        let games = board(Sport::CollegeFootball, &[utah()]);
        let mut item = story(
            Sport::CollegeFootball,
            "Five things we learned this week",
            "",
            &["Utah Utes Network"],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams_confident, ids(&["254"]));
    }

    /// Tier case: every match dropped, so the thumbnail falls back to the sport-level art.
    #[test]
    fn all_matches_dropped_leaves_no_confident_team() {
        let games = board(Sport::CollegeFootball, &[ohio(), lsu()]);
        let mut item = story(
            Sport::CollegeFootball,
            "Ohio State and the Tigers headline the bowl slate",
            "",
            &[],
        );
        run(&mut item, &games, &college_list());
        assert_eq!(item.teams, ids(&["195", "99"]));
        assert!(item.teams_confident.is_empty());
    }

    /// Known false logos the rule lets through (spec §5). A later fix should change these
    /// expectations on purpose.
    #[test]
    fn known_survivors_stay_confident() {
        // idx 50: a former commitment.
        let nd = espn(
            "87",
            "ND",
            "Notre Dame Fighting Irish",
            "Notre Dame",
            "Fighting Irish",
            "Notre Dame",
        );
        let games = board(Sport::CollegeFootball, &[clemson(), nd]);
        let mut item = story(
            Sport::CollegeFootball,
            "Notre Dame QB No Longer With Team Before CFP",
            "The Notre Dame Fighting Irish will have one fewer quarterback available when they take the field for the College Football Playoff.Sophomore quarterback Blake Hebert is no longer listed on Notre Dame’s official football roster. A former four-star recruit who flipped his commitment from Clemson to Notre Dame in 2024, Hebert spent two seasons in South […] The post Notre Dame QB No Longer With Team Before CFP appeared first on HEAVY.",
            &["Heavy on Notre Dame"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert!(has(&item.teams_confident, "228"), "idx 50 CLEM");

        // idx 136: a past mention.
        let patriots = espn(
            "17",
            "NE",
            "New England Patriots",
            "Patriots",
            "Patriots",
            "New England",
        );
        let games = board(Sport::ProFootball, &[patriots]);
        let mut item = story(
            Sport::ProFootball,
            "Jerry Jones on Bill Belichick: \"He's a great football mind\"",
            "The apparent media-driven effort to force Bill Belichick into the NFL coaching carousel (despite the fact that he's gotten only one interview in three hiring cycles since being fired by the Patriots) has compelled the NFL's most talkative (by far) owner to address the current college coach with a record of 10-14 in two seasons.",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["17"]), "idx 136 NE");

        // idx 159: feed category tags. UCF ("Knights") is dropped: Bellarmine shares it.
        let rutgers = espn(
            "164",
            "RUTG",
            "Rutgers Scarlet Knights",
            "Rutgers",
            "Scarlet Knights",
            "Rutgers",
        );
        let penn_state = espn(
            "213",
            "PSU",
            "Penn State Nittany Lions",
            "Penn State",
            "Nittany Lions",
            "Penn State",
        );
        let ucf = espn("2116", "UCF", "UCF Knights", "UCF", "Knights", "UCF");
        let bellarmine = espn(
            "91",
            "BELL",
            "Bellarmine Knights",
            "Bellarmine",
            "Knights",
            "Bellarmine",
        );
        let games = board(
            Sport::CollegeBasketball,
            &[rutgers, penn_state, ucf, ohio(), bellarmine],
        );
        let mut item = story(
            Sport::CollegeBasketball,
            "ESPN updates BPI rankings for each Big Ten basketball team after Week 6",
            "Following Week 6 of the college basketball season, ESPN has updated its BPI Rankings. Sitting at 10-1 on the season coming off a dominant 115-63 win over Penn State, Illinois remains the highest-ranked team in the Big Ten Conference. The Illini also slot in at No. 1 in the overallBFPI, which puts them as the […]",
            &["On3", "On3 Basketball", "Ohio State Buckeyes Network", "Maryland Terrapins Network", "Washington Huskies Network", "Oregon Ducks Network", "USC Trojans Network", "Michigan Wolverines Network", "Penn State Nittany Lions Network", "Nebraska Cornhuskers Network", "Purdue Boilermakers Network", "Michigan State Spartans Network", "Iowa Hawkeyes Network", "Indiana Hoosiers Network", "Illinois Fighting Illini Network", "Minnesota Golden Gophers Network", "Northwestern Wildcats Network", "Rutgers Scarlet Knights Network", "UCLA Bruins Network", "Wisconsin Badgers Network"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams, ids(&["164", "213", "2116", "195"]));
        assert_eq!(
            item.teams_confident,
            ids(&["164", "213", "195"]),
            "idx 159 RUTG, OHIO"
        );

        // idx 327 and 363: a former club, a lifelong fan.
        let barcelona = espn(
            "83",
            "BAR",
            "Barcelona",
            "Barcelona",
            "Barcelona",
            "Barcelona",
        );
        let arsenal = espn("359", "ARS", "Arsenal", "Arsenal", "Arsenal", "Arsenal");
        let liverpool = espn(
            "364",
            "LIV",
            "Liverpool",
            "Liverpool",
            "Liverpool",
            "Liverpool",
        );
        let games = board(Sport::Soccer, &[barcelona, arsenal, liverpool]);
        let mut item = story(
            Sport::Soccer,
            "Flick: Jesus' biggest problem at Barcelona is Raphinha",
            "Hansi Flick said Gabriel Jesus' biggest problem is Raphinha after the former Arsenal striker took his goal tally for the season to nine with a brace in Barcelona's 3-0 Copa del Rey win over third tier Real Zaragoza on Tuesday.",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["83", "359"]), "idx 327 ARS");
        let mut item = story(
            Sport::Soccer,
            "Batty 'would love to get one over' on Everton",
            "Fleetwood Town left-back Jake Batty wants to get one over Everton, given he is a lifelong Liverpool fan.",
            &["Sports"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["364"]), "idx 363 LIV");

        // idx 392: a host nation listed in the teaser.
        let argentina = espn(
            "202",
            "ARG",
            "Argentina",
            "Argentina",
            "Argentina",
            "Argentina",
        );
        let games = board(Sport::Soccer, &[argentina]);
        let mut item = story(
            Sport::Soccer,
            "Fifa confirms all six 2030 World Cup host nations will qualify automatically",
            "Argentina, Paraguay and Uruguay are among the host nations who will receive automatic qualification for the tournament - despite only hosting one game as part of centenary celebrations",
            &["football"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["202"]), "idx 392 ARG");

        // idx 425 and 441: a different club's mascot, a photo credit.
        let giants = espn(
            "26",
            "SF",
            "San Francisco Giants",
            "Giants",
            "Giants",
            "San Francisco",
        );
        let dodgers = espn(
            "19",
            "LAD",
            "Los Angeles Dodgers",
            "Dodgers",
            "Dodgers",
            "Los Angeles",
        );
        let pirates = espn(
            "23",
            "PIT",
            "Pittsburgh Pirates",
            "Pirates",
            "Pirates",
            "Pittsburgh",
        );
        let royals = espn(
            "7",
            "KC",
            "Kansas City Royals",
            "Royals",
            "Royals",
            "Kansas City",
        );
        let games = board(Sport::Baseball, &[giants, dodgers, pirates, royals]);
        let mut item = story(
            Sport::Baseball,
            "Japanese pitching phenom makes final decision on Dodgers future amid MLB lockout",
            "The Dodgers’ fears have been realized, as baseball’s lockout has cost them the No. 1 high school pitcher in Japan. Shoki Oda has decided to join the Tokyo-based Yomiuri Giants,...",
            &["MLB"],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["26", "19"]), "idx 425 SF");
        let mut item = story(
            Sport::Baseball,
            "Royals bring back Cam Devanney, add pitchers in minor league signings",
            "KANSAS CITY, MO - JULY 08: Kansas City Royals Cam Devanney (17) before an MLB game between the Pittsburgh Pirates and Kansas City Royals on July 8, 2025 at Kauffman Stadium in Kansas City, MO. (Photo by Scott Winters/Icon Sportswire via Getty Images) | Icon Sportswire via Getty Images Just because there is a lockout, that doesn’t mean the Royals can’t have a reunion.",
            &[],
        );
        run(&mut item, &games, &TeamDirectory::new());
        assert_eq!(item.teams_confident, ids(&["23", "7"]), "idx 441 PIT");
    }

    #[test]
    fn only_a_confident_team_names_an_untagged_story_sport() {
        let morehead = espn(
            "2413",
            "MORE",
            "Morehead State Eagles",
            "Morehead St",
            "Eagles",
            "Morehead State",
        );
        let patriots = espn(
            "17",
            "NE",
            "New England Patriots",
            "Patriots",
            "Patriots",
            "New England",
        );
        let mut games = board(Sport::CollegeBasketball, &[morehead]);
        games.extend(board(Sport::ProFootball, &[patriots]));
        let mut item = headline("Patriots add more depth at receiver");
        annotate_with(&mut item, &games, &[], &TeamDirectory::new(), 1_000);
        assert_eq!(item.teams, ids(&["2413", "17"]));
        assert_eq!(item.teams_confident, ids(&["17"]));
        assert_eq!(item.sport, Some(Sport::ProFootball));
    }

    #[test]
    fn location_and_mascot_come_from_the_names_when_the_feed_has_none() {
        let mut clem = clemson();
        clem.location.clear();
        clem.mascot.clear();
        assert_eq!(
            split_display_name(&clem),
            ("Clemson".to_string(), "Tigers".to_string())
        );
        let mut cards = espn(
            "22",
            "ARI",
            "Arizona Cardinals",
            "Cardinals",
            "Cardinals",
            "",
        );
        cards.mascot.clear();
        assert_eq!(
            split_display_name(&cards),
            ("Arizona".to_string(), "Cardinals".to_string())
        );
        let mut lsu = lsu();
        lsu.mascot.clear();
        let known = KnownTeam::from_team(&lsu, Sport::CollegeFootball);
        assert_eq!(known.mascot, ["tigers"]);
    }

    #[test]
    fn the_rule_never_changes_the_matched_teams() {
        let games = board(Sport::CollegeFootball, &[clemson(), lsu(), utah(), ohio()]);
        let cases = [
            "Clemson makes decision on Tigers’ new offensive line coach",
            "Ohio State and the Tigers headline the bowl slate",
            "Utah and Ohio meet again",
        ];
        for title in cases {
            let mut plain = story(Sport::CollegeFootball, title, "", &[]);
            annotate(&mut plain, &games, &[], 1_000);
            let mut listed = story(Sport::CollegeFootball, title, "", &[]);
            run(&mut listed, &games, &college_list());
            assert_eq!(plain.teams, listed.teams, "{title}");
            assert_eq!(plain.game_id, listed.game_id, "{title}");
            assert!(listed
                .teams_confident
                .iter()
                .all(|t| listed.teams.contains(t)));
        }
    }

    #[test]
    fn a_directory_comes_from_the_league_lists() {
        let teams = vec![CatalogTeam {
            id: "2393".into(),
            name: "Middle Tennessee Blue Raiders".into(),
            abbr: "MTSU".into(),
            sport: Sport::CollegeFootball,
            color: "#0066cc".into(),
            logo: None,
            location: "Middle Tennessee".into(),
            mascot: "Blue Raiders".into(),
        }];
        let dir = TeamDirectory::from_catalog(&teams);
        assert_eq!(dir.len(), 1);
        let tennessee = espn(
            "2633",
            "TENN",
            "Tennessee Volunteers",
            "Tennessee",
            "Volunteers",
            "Tennessee",
        );
        let games = board(Sport::CollegeFootball, &[tennessee]);
        let mut item = story(
            Sport::CollegeFootball,
            "Middle Tennessee wins the bowl",
            "",
            &[],
        );
        run(&mut item, &games, &dir);
        assert!(item.teams_confident.is_empty());
    }

    #[test]
    fn a_clip_title_links_to_todays_game() {
        let mut g = game("g1");
        g.starts_at = Some(0);
        assert_eq!(
            game_for_title("Coldwater Tech highlights", &[g.clone()], 1_000).as_deref(),
            Some("g1")
        );
        assert_eq!(
            game_for_title("CWT wins it late", &[g.clone()], 1_000).as_deref(),
            Some("g1")
        );
        assert!(game_for_title("cwt wins it late", &[g.clone()], 1_000).is_none());
        assert!(game_for_title("Highlights of the week", &[g], 1_000).is_none());
    }

    #[test]
    fn a_clip_does_not_link_on_a_short_ambiguous_token() {
        let mut morehead = game("more");
        morehead.home = team("MORE", "Morehead State");
        morehead.away = team("IWS", "Ironwood State");
        morehead.starts_at = Some(0);
        assert!(game_for_title("more highlights from Saturday", &[morehead], 1_000).is_none());
    }

    #[test]
    fn a_fight_card_links_by_event_name_not_a_surname() {
        let mut card =
            crate::model::test_support::card_game("card", crate::fight::test_support::six_bouts());
        card.status = GameStatus::InProgress;
        card.starts_at = Some(0);
        card.away.name = "Brendan Allen".into();
        card.away.short_name = "Allen".into();
        assert_eq!(
            game_for_title("UFC 900 recap", &[card.clone()], 1_000).as_deref(),
            Some("card")
        );
        assert!(game_for_title("UFC highlights", &[card.clone()], 1_000).is_none());
        assert!(game_for_title("Allen throws four touchdowns", &[card], 1_000).is_none());
    }

    // ---- ez-068: team ids repeat from one sport to the next ----

    fn patriots() -> Team {
        espn(
            "17",
            "NE",
            "New England Patriots",
            "Patriots",
            "Patriots",
            "New England",
        )
    }
    /// A basketball team with the Patriots' id.
    fn nets() -> Team {
        espn("17", "BKN", "Brooklyn Nets", "Nets", "Nets", "Brooklyn")
    }

    /// A live game in each sport, both with home id "17", under the given event ids and in
    /// event id order like the board.
    fn same_id_board(basketball: &str, football: &str) -> Vec<Game> {
        let mut hoops = board(Sport::Basketball, &[nets()]).remove(0);
        hoops.id = basketball.into();
        let mut foot = board(Sport::ProFootball, &[patriots()]).remove(0);
        foot.id = football.into();
        let mut games = vec![hoops, foot];
        games.sort_by(|a, b| a.id.cmp(&b.id));
        games
    }

    #[test]
    fn a_clip_links_to_the_game_of_the_named_teams_sport() {
        let title = "New England Patriots highlights";
        for (basketball, football) in [("1", "2"), ("2", "1")] {
            let games = same_id_board(basketball, football);
            assert_eq!(
                game_for_title(title, &games, 1_000).as_deref(),
                Some(football)
            );
            assert_eq!(
                game_for_title("Brooklyn Nets highlights", &games, 1_000).as_deref(),
                Some(basketball)
            );
        }
        let mut games = same_id_board("1", "2");
        games.retain(|g| g.sport == Sport::Basketball);
        assert_eq!(game_for_title(title, &games, 1_000), None);
        // Names read from a board with both keep the sport on a board without the football game.
        let both = same_id_board("1", "2");
        let names = Matcher::new(&both, &[], &TeamDirectory::new()).title(title);
        assert_eq!(names.game(&games, 1_000), None);
    }

    #[test]
    fn a_title_keeps_two_teams_that_share_an_id_in_two_sports() {
        let games = same_id_board("1", "2");
        let matcher = Matcher::new(&games, &[], &TeamDirectory::new());
        let names = matcher.title("Brooklyn Nets and New England Patriots: the best of the night");
        assert_eq!(
            names.teams,
            [
                (Sport::Basketball, "17".to_string()),
                (Sport::ProFootball, "17".to_string())
            ]
        );
    }

    #[test]
    fn an_untagged_story_links_and_takes_its_sport_from_the_named_team() {
        for (basketball, football) in [("1", "2"), ("2", "1")] {
            let games = same_id_board(basketball, football);
            let mut item = headline("New England Patriots add a receiver");
            annotate(&mut item, &games, &[], 1_000);
            assert_eq!(item.game_id.as_deref(), Some(football));
            assert_eq!(item.sport, Some(Sport::ProFootball));
            assert_eq!(item.teams, ids(&["17"]));
        }
    }

    #[test]
    fn an_untagged_story_about_both_lists_the_shared_id_once_and_names_no_sport() {
        let games = same_id_board("1", "2");
        let mut item = headline("New England Patriots players watch the Brooklyn Nets");
        annotate(&mut item, &games, &[], 1_000);
        assert_eq!(item.teams, ids(&["17"]));
        assert_eq!(item.teams_confident, ids(&["17"]));
        assert_eq!(item.sport, None);
        assert_eq!(item.game_id.as_deref(), Some("1"));
    }

    #[test]
    fn a_favourite_links_only_in_the_storys_sport() {
        // The starred team does not play today. A basketball team with its id does.
        let games = board(Sport::Basketball, &[nets()]);
        let favs = [patriots()];
        for tag in [None, Some(Sport::ProFootball)] {
            let mut item = headline("New England Patriots add a receiver");
            item.sport = tag;
            annotate(&mut item, &games, &favs, 1_000);
            assert_eq!(item.teams, ids(&["17"]), "{tag:?}");
            assert_eq!(item.teams_confident, ids(&["17"]), "{tag:?}");
            assert_eq!(item.game_id, None, "{tag:?}");
            assert_eq!(item.sport, tag, "{tag:?}");
        }
    }

    #[test]
    fn a_school_with_one_id_in_two_sports_counts_once_towards_the_limit() {
        let schools = [clemson(), utah(), ohio(), lsu()];
        let mut games = board(Sport::CollegeBasketball, &schools);
        games.extend(board(Sport::CollegeFootball, &schools));
        let mut item = headline("Clemson, Utah, Ohio and LSU all win");
        annotate(&mut item, &games, &[], 1_000);
        assert_eq!(item.teams, ids(&["228", "254", "195", "99"]));
    }
}
