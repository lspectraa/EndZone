//! Tile ↔ game mapping: auto-match by the feed's broadcast field, channel number, or the
//! school names in the channel label, with manual mapping taking precedence. Per-tile stream
//! delay offsets live on [`Tile`].
//!
//! A fight card (ez-038) is matched by its own name and its fighters instead of two schools
//! ([`card_rank`]).

use crate::fight::{FightCard, Fighter};
use crate::model::{Game, GameId, GameStatus, Source, SourceKind, Team, Tile, MAX_STREAM_DELAY_MS};
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Lowercase alphanumerics only ("Ch 4.1" → "ch41").
fn norm(s: &str) -> String {
    s.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Channel number in a label ("Ch 4.1" → "4.1").
fn channel_number(s: &str) -> Option<String> {
    let mut best: Option<String> = None;
    for tok in s.split(|c: char| !(c.is_ascii_digit() || c == '.')) {
        let tok = tok.trim_matches('.');
        if tok.chars().any(|c| c.is_ascii_digit()) {
            best = Some(tok.to_string());
        }
    }
    best
}

/// A channel or stream title names this game (a full name, or both sides).
pub fn text_matches_game(text: &str, game: &Game) -> bool {
    let source = Source {
        id: String::new(),
        label: text.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: None,
        match_text: text.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    match_score(&source, game) >= 2
}

/// Points keep the old 0–3 scale. `tags` breaks a tie toward the school whose campus
/// tag is written in the title ("Ember (CW)" over the untagged "Ember").
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct MatchRank {
    pub points: u8,
    pub tags: u8,
}

/// How strongly a source matches a game. Campus tags are compared against `games`
/// so two schools that share a name stay apart. To ask about more than one source or game, make
/// the [`Slate`] once.
pub fn match_rank(source: &Source, game: &Game, games: &[Game]) -> MatchRank {
    let others = Others::new(games.iter().collect());
    GameNames::new(game, &others).rank(&Title::of(source), &others)
}

/// How strongly a source matches a game's broadcasts (0 = no match).
pub fn match_score(source: &Source, game: &Game) -> u8 {
    match_rank(source, game, &[]).points
}

/// One name a source goes by, split once.
struct Hint {
    title: TitleWords,
    text: String,
    /// [`Self::plain`], once a fight card is on the board.
    plain: OnceCell<Vec<String>>,
    net: Net,
    /// "at" or "vs" is in it.
    versus: bool,
}

impl Hint {
    fn new(h: &str) -> Self {
        let title = tokenize(h);
        let versus = |w: &String| matches!(w.as_str(), "at" | "vs" | "v" | "versus");
        Self {
            versus: title.words.iter().any(versus),
            title,
            text: h.to_string(),
            plain: OnceCell::new(),
            net: Net::new(h),
        }
    }

    /// The words with the marks taken off, for fighters' names.
    fn plain(&self) -> &[String] {
        self.plain.get_or_init(|| words(&plain(&self.text)))
    }
}

/// Every name a source goes by: its channel, its label, a tuner's number and name, and the
/// stream's own title.
pub struct Title {
    hints: Vec<Hint>,
}

impl Title {
    pub fn of(source: &Source) -> Self {
        let tuner = match &source.kind {
            SourceKind::Tuner { channel, name, .. } => [Some(channel), Some(name)],
            _ => [None, None],
        };
        let text = Some(&source.match_text).filter(|t| !t.is_empty());
        let hints = [source.broadcast_hint.as_ref(), Some(&source.label)]
            .into_iter()
            .chain(tuner)
            .chain([text])
            .flatten()
            .map(|h| Hint::new(h))
            .collect();
        Self { hints }
    }
}

/// A channel or network name as it is compared: letters and digits only, and its number.
#[derive(PartialEq, Eq, Hash)]
struct Net {
    name: String,
    number: Option<String>,
}

impl Net {
    fn new(s: &str) -> Self {
        Self {
            name: norm(s),
            number: channel_number(s),
        }
    }

    /// How strongly a source with this name is that network.
    fn points(&self, network: &Net) -> u8 {
        let (hn, bn) = (&self.name, &network.name);
        if bn.is_empty() || hn.is_empty() {
            0
        } else if hn == bn {
            3
        } else if hn.len() >= 3
            && bn.len() >= 3
            && hn.len() <= bn.len() + 12
            && (hn.contains(bn.as_str()) || bn.contains(hn.as_str()))
        {
            // A long game title that merely mentions a network is not that network.
            // A one- or two-character channel must not match inside a longer number.
            2
        } else if self.number.is_some() && self.number == network.number {
            2
        } else {
            0
        }
    }
}

/// The networks showing a game. A card is on the board for weeks: its network counts on the day,
/// and until then it is showing something else.
fn networks(game: &Game) -> impl Iterator<Item = Net> + '_ {
    let airs_today = game.card().is_none_or(|c| c.today);
    let on = game.broadcasts.iter().filter(move |_| airs_today);
    on.map(|b| Net::new(&b.name)).filter(|n| !n.name.is_empty())
}

/// What a title is compared with to say whether it names a game, split once.
struct GameNames<'a> {
    game: &'a Game,
    who: Who,
}

enum Who {
    Schools(Box<[TeamNames; 2]>),
    Card(CardNames),
}

impl<'a> GameNames<'a> {
    fn new(game: &'a Game, others: &Others) -> Self {
        let who = match game.card() {
            Some(card) => Who::Card(CardNames::new(card)),
            None => Who::Schools(Box::new([
                TeamNames::new(&game.away, others),
                TeamNames::new(&game.home, others),
            ])),
        };
        Self { game, who }
    }

    fn rank(&self, title: &Title, others: &Others) -> MatchRank {
        let on: Vec<Net> = networks(self.game).collect();
        let pairs = on
            .iter()
            .flat_map(|n| title.hints.iter().map(|h| h.net.points(n)));
        self.rank_with(title, others, pairs.max().unwrap_or(0))
    }

    /// [`Self::rank`] when the points for its networks are already known.
    fn rank_with(&self, title: &Title, others: &Others, best: u8) -> MatchRank {
        let (points, tags) = match &self.who {
            Who::Card(card) => card_rank(&title.hints, self.game, card, &others.games),
            Who::Schools(teams) => team_name_score(&title.hints, teams, others),
        };
        MatchRank {
            points: best.max(points),
            tags: if points >= best { tags } else { 0 },
        }
    }
}

/// The board, ready to be asked which games a stream names. Every school's names are split once,
/// and an index by word means a title is only compared with the games it shares a word with.
pub struct Slate<'a> {
    others: Others<'a>,
    games: Vec<GameNames<'a>>,
    /// Word → the games with a school a title with that word may name.
    by_word: HashMap<String, Vec<u32>>,
    /// The same for fight cards, on words with the marks taken off.
    by_card_word: HashMap<String, Vec<u32>>,
    /// Every network once, with the games it shows.
    networks: Vec<(Net, Vec<u32>)>,
}

fn file_under(index: &mut HashMap<String, Vec<u32>>, word: &str, at: u32) {
    let games = index.entry(word.to_string()).or_default();
    if games.last() != Some(&at) {
        games.push(at);
    }
}

impl<'a> Slate<'a> {
    pub fn new(games: impl IntoIterator<Item = &'a Game>) -> Self {
        let others = Others::new(games.into_iter().collect());
        let names: Vec<GameNames> = others
            .games
            .iter()
            .map(|g| GameNames::new(g, &others))
            .collect();
        let (mut by_word, mut by_card_word) = (HashMap::new(), HashMap::new());
        let mut networks_at: HashMap<Net, Vec<u32>> = HashMap::new();
        for (at, g) in (0u32..).zip(&names) {
            match &g.who {
                Who::Schools(teams) => {
                    for word in teams.iter().flat_map(TeamNames::ways_in) {
                        file_under(&mut by_word, word, at);
                    }
                }
                Who::Card(card) => {
                    for word in card.ways_in() {
                        file_under(&mut by_card_word, word, at);
                    }
                }
            }
            for net in networks(g.game) {
                networks_at.entry(net).or_default().push(at);
            }
        }
        Self {
            others,
            games: names,
            by_word,
            by_card_word,
            networks: networks_at.into_iter().collect(),
        }
    }

    pub fn games(&self) -> &[&'a Game] {
        &self.others.games
    }

    /// Every game the title names, in the board's order, and how strongly. A game that is left out
    /// ranks 0.
    pub fn ranks(&self, title: &Title) -> Vec<(usize, MatchRank)> {
        let mut on_air = vec![0u8; self.games.len()];
        for (net, games) in &self.networks {
            let points = title.hints.iter().map(|h| h.net.points(net)).max();
            for at in games.iter().filter(|_| points > Some(0)) {
                let had = &mut on_air[*at as usize];
                *had = (*had).max(points.unwrap_or(0));
            }
        }
        let mut shares_word = vec![false; self.games.len()];
        let mut mark = |games: Option<&Vec<u32>>| {
            for at in games.into_iter().flatten() {
                shares_word[*at as usize] = true;
            }
        };
        for h in &title.hints {
            h.title.each_form(|word| mark(self.by_word.get(word)));
            if !self.by_card_word.is_empty() {
                h.plain()
                    .iter()
                    .for_each(|w| mark(self.by_card_word.get(w)));
            }
        }
        let rank = |at: usize| match shares_word[at] {
            true => self.games[at].rank_with(title, &self.others, on_air[at]),
            false => MatchRank {
                points: on_air[at],
                tags: 0,
            },
        };
        (0..self.games.len())
            .filter(|at| shares_word[*at] || on_air[*at] > 0)
            .map(|at| (at, rank(at)))
            .filter(|(_, r)| r.points > 0)
            .collect()
    }

    /// The game a source names best, of the ones `keep` allows ([`best_of`]).
    pub fn best(&self, source: &Source, keep: impl Fn(&Game) -> bool) -> Option<&'a Game> {
        let games = self.games();
        let ranks = self.ranks(&Title::of(source));
        let kept = ranks.into_iter().filter(|(at, _)| keep(games[*at]));
        best_of(source, kept.map(|(at, r)| (r, games[at])))
    }

    /// The source's own title is this game: it names both teams, or the card. One team's name, or
    /// the network the game is on, is not enough.
    pub fn names(&self, source: &Source, game: &Game) -> bool {
        let hints = Title::of(source).hints;
        match GameNames::new(game, &self.others).who {
            Who::Card(card) => hints
                .iter()
                .any(|h| title_names_card(h.plain(), &card) == 3),
            Who::Schools(teams) => hints.iter().any(|h| {
                !names_another(&h.title, &teams)
                    && teams.iter().all(|t| {
                        let hit = name_hit(&[h], t, &self.others);
                        hit.name || hit.nick || hit.abbr || hit.prefix || (hit.weak && h.versus)
                    })
            }),
        }
    }

    /// The source names this game, and it does not name a different sport's game.
    pub fn fits(&self, source: &Source, game: &Game) -> bool {
        self.fit_rank(source, game).is_some()
    }

    /// [`Self::fits`], with how strongly the source names the game.
    pub fn fit_rank(&self, source: &Source, game: &Game) -> Option<MatchRank> {
        let title = Title::of(source);
        let games = self.games();
        let ranks = self.ranks(&title);
        let mine = match games.iter().position(|g| std::ptr::eq(*g, game)) {
            Some(at) => ranks.iter().find(|(i, _)| *i == at).map(|(_, r)| *r)?,
            // Another copy of the game, which may be older than the board.
            None => GameNames::new(game, &self.others).rank(&title, &self.others),
        };
        if mine.points < 1 {
            return None;
        }
        let both = |(at, r): &(usize, MatchRank)| is_matchable(games[*at]) && r.points >= 2;
        if mine.points < 2 && ranks.iter().any(both) {
            return None;
        }
        let fits = ranks.iter().all(|(at, n)| {
            let other = games[*at];
            other.id == game.id
                || other.status == GameStatus::Final
                || ((other.sport == game.sport || n.points < 2) && *n <= mine)
        });
        fits.then_some(mine)
    }

    /// A game still to come or on is named by this source.
    fn names_open_game(&self, source: &Source) -> bool {
        let ranks = self.ranks(&Title::of(source));
        ranks.iter().any(|(at, _)| is_matchable(self.games()[*at]))
    }
}

/// Letters with a mark, and how a title is usually typed without it ("Procházka", "Prochazka").
const PLAIN_LETTERS: &[(&str, &str)] = &[
    ("áàâäãåāăą", "a"),
    ("æ", "ae"),
    ("çćč", "c"),
    ("ďđ", "d"),
    ("éèêëēęě", "e"),
    ("ğ", "g"),
    ("íìîïīı", "i"),
    ("łľ", "l"),
    ("ñńňņ", "n"),
    ("óòôöõøőō", "o"),
    ("œ", "oe"),
    ("ř", "r"),
    ("śšşș", "s"),
    ("ß", "ss"),
    ("ťțţ", "t"),
    ("úùûüůűū", "u"),
    ("ýÿ", "y"),
    ("źžż", "z"),
];

/// Lowercase, with the marks of [`PLAIN_LETTERS`] taken off.
pub(crate) fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars().flat_map(char::to_lowercase) {
        if c.is_ascii() {
            out.push(c);
            continue;
        }
        match PLAIN_LETTERS.iter().find(|(marked, _)| marked.contains(c)) {
            Some((_, letters)) => out.push_str(letters),
            None => out.push(c),
        }
    }
    out
}

/// Ends of a surname that titles leave off ("Rosas" for "Rosas Jr.").
const NAME_SUFFIXES: &[&str] = &["jr", "sr", "ii", "iii", "iv"];

/// How a title gives a fighter: the surname, or the last word of a longer one when it is not a
/// short word ("Garry" for "Machado Garry").
enum FighterName {
    /// Not announced yet.
    Unknown,
    Last(String),
    Whole(Vec<String>),
}

impl FighterName {
    fn new(fighter: &Fighter) -> Self {
        if fighter.id.is_empty() {
            return Self::Unknown;
        }
        let mut name = words(&plain(&fighter.last_name));
        while name.len() > 1
            && name
                .last()
                .is_some_and(|w| NAME_SUFFIXES.contains(&w.as_str()))
        {
            name.pop();
        }
        match name.pop_if(|last| last.len() >= 4) {
            Some(last) => Self::Last(last),
            None => Self::Whole(name),
        }
    }

    fn named_in(&self, title: &[String]) -> bool {
        match self {
            Self::Unknown => false,
            Self::Last(word) => title.contains(word),
            Self::Whole(name) => has_run(title, name),
        }
    }

    /// The word a title that names this fighter has in it.
    fn first_word(&self) -> Option<&String> {
        match self {
            Self::Unknown => None,
            Self::Last(word) => Some(word),
            Self::Whole(name) => name.first(),
        }
    }
}

/// What matching reads from a fight card, split once.
struct CardNames {
    /// The two fighters of every bout. The main event is last.
    bouts: Vec<[FighterName; 2]>,
    has_main_event: bool,
    promotion: String,
    /// The card's own name.
    own: Vec<String>,
    /// That name only says what kind of card it is ("UFC Fight Night").
    kind_only: bool,
}

impl CardNames {
    fn new(card: &FightCard) -> Self {
        let promotion = card.promotion.label().to_ascii_lowercase();
        let own = words(&plain(&card.short_name));
        Self {
            bouts: card
                .bouts
                .iter()
                .map(|b| b.fighters.each_ref().map(FighterName::new))
                .collect(),
            has_main_event: card.main_event().is_some(),
            kind_only: own
                .iter()
                .all(|w| *w == promotion || matches!(w.as_str(), "fight" | "night")),
            promotion,
            own,
        }
    }

    /// Every word one of which is in any title that names this card.
    fn ways_in(&self) -> impl Iterator<Item = &String> {
        let fighters = self.bouts.iter().flatten();
        fighters
            .filter_map(FighterName::first_word)
            .chain(self.own.first())
            .chain([&self.promotion])
    }
}

fn has_run(title: &[String], run: &[String]) -> bool {
    !run.is_empty() && title.windows(run.len()).any(|w| w == run)
}

/// How strongly a title names a card, on the scale two team names use:
/// - 3: its own name ("UFC 336", "PFL Lyon"), or both fighters of its main event;
/// - 2: both fighters of another bout on it, or one of the main event's beside the promotion's name;
/// - 1: only the kind of card it is ("UFC Fight Night"), which fits the promotion's next one too.
///
/// One surname on its own says nothing: "Allen" and "Garcia" are in plenty of titles. A title with
/// another card's number is that card.
fn title_names_card(title: &[String], card: &CardNames) -> u8 {
    let both = |b: &[FighterName; 2]| b.iter().all(|f| f.named_in(title));
    let main = card.bouts.last().filter(|_| card.has_main_event);
    if main.is_some_and(both) {
        return 3;
    }
    let named = has_run(title, &card.own);
    if named && !card.kind_only {
        return 3;
    }
    let numbered = title.windows(2).any(|w| {
        w[0] == card.promotion && w[1].len() == 3 && w[1].bytes().all(|b| b.is_ascii_digit())
    });
    if numbered {
        return 0;
    }
    let one = main.is_some_and(|b| b.iter().any(|f| f.named_in(title)));
    if (one && title.contains(&card.promotion)) || card.bouts.iter().any(both) {
        2
    } else {
        u8::from(named)
    }
}

/// [`title_names_card`] for the best of the source's titles. The second number breaks a tie between
/// two cards of a promotion: the one that is on, or starts first.
fn card_rank(hints: &[Hint], game: &Game, card: &CardNames, games: &[&Game]) -> (u8, u8) {
    let points = hints
        .iter()
        .map(|h| title_names_card(h.plain(), card))
        .max()
        .unwrap_or(0);
    let turn = |g: &Game| (!started(g), g.starts_at.unwrap_or(u64::MAX));
    let first = games
        .iter()
        .filter(|g| is_matchable(g) && g.board() == game.board())
        .all(|g| turn(game) <= turn(g));
    (points, u8::from(points > 0 && first))
}

/// The other schools on the board, by the words their names start with.
struct Others<'a> {
    games: Vec<&'a Game>,
    /// First word → the short name, location and name of the schools it starts, with their ids.
    keys: HashMap<String, Vec<(&'a str, Vec<String>)>>,
    /// What each school is called (its short name, else its name), joined → its ids.
    called: HashMap<String, Vec<&'a str>>,
    /// Base name → the campus tags on it, with the id of the school that has each.
    tagged: HashMap<String, Vec<(String, &'a str)>>,
}

impl<'a> Others<'a> {
    fn new(games: Vec<&'a Game>) -> Self {
        let teams: Vec<&'a Team> = games.iter().flat_map(|g| [&g.away, &g.home]).collect();
        let mut out = Self {
            games,
            keys: HashMap::new(),
            called: HashMap::new(),
            tagged: HashMap::new(),
        };
        for team in teams {
            let id = team.id.as_str();
            for key in [
                team.short_name.as_str(),
                team.location.as_str(),
                campus_base(&team.name),
            ] {
                let theirs = words(key);
                if let Some(first) = theirs.first() {
                    out.keys
                        .entry(first.clone())
                        .or_default()
                        .push((id, theirs));
                }
            }
            let ids = out.called.entry(called(team).join(" ")).or_default();
            ids.push(id);
            if let Some(tag) = team_campus_tag(team) {
                let tags = out.tagged.entry(team_base_key(team)).or_default();
                tags.push((tag, id));
            }
        }
        out
    }

    /// The names that start with this word, of every school but `id`.
    fn starting<'s>(
        &'s self,
        word: Option<&String>,
        id: &'s str,
    ) -> impl Iterator<Item = &'s [String]> {
        let keys = word.and_then(|w| self.keys.get(w));
        let keys = keys.into_iter().flatten();
        keys.filter(move |(other, _)| *other != id)
            .map(|(_, key)| key.as_slice())
    }

    /// Another school uses this base name with this campus tag.
    fn own_tag(&self, base: &str, tag: &str, id: &str) -> bool {
        let tags = self.tagged.get(base);
        let mut tags = tags.into_iter().flatten();
        tags.any(|(t, other)| *other != id && t == tag)
    }
}

/// What a school goes by on the board: its short name, else its name without the campus.
fn called(team: &Team) -> Vec<String> {
    words(if team.short_name.trim().is_empty() {
        campus_base(&team.name)
    } else {
        team.short_name.trim()
    })
}

/// What matching reads from one school, split once.
struct TeamNames {
    id: String,
    name: Vec<String>,
    /// The name without its campus tag.
    base: Vec<String>,
    /// [`team_campus_tag`], [`team_base_key`], [`team_match_base`] and [`school_is_campus_name`].
    tag: Option<String>,
    base_key: String,
    match_base: Vec<String>,
    is_campus: bool,
    acronyms: Acronyms,
    /// The short name, when it is long enough to look for and is not the name again.
    nick: Option<Vec<String>>,
    aliases: Vec<AliasNames>,
    /// What shorter schools on the board are called, when this one's name starts with it ("Ohio"
    /// for Ohio State).
    shorter: Vec<Vec<String>>,
}

enum AliasNames {
    Acronym(String),
    Name(Box<TeamNames>),
}

impl TeamNames {
    fn new(team: &Team, others: &Others) -> Self {
        let nick = team.short_name.trim();
        let mine = called(team);
        Self {
            id: team.id.clone(),
            name: words(&team.name),
            base: words(campus_base(&team.name)),
            tag: team_campus_tag(team),
            base_key: team_base_key(team),
            match_base: team_match_base(team),
            is_campus: school_is_campus_name(team),
            acronyms: team_acronyms(team),
            nick: (nick.len() >= 4 && !nick.eq_ignore_ascii_case(&team.name)).then(|| words(nick)),
            aliases: team
                .aliases
                .iter()
                .map(|a| a.trim())
                .filter(|a| {
                    !a.is_empty()
                        && !a.eq_ignore_ascii_case(&team.name)
                        && !a.eq_ignore_ascii_case(&team.abbr)
                })
                .map(|a| match alias_acronym(a) {
                    Some(acronym) => AliasNames::Acronym(acronym),
                    None => {
                        let name = Self::new(&alias_stand_in(a), others);
                        AliasNames::Name(Box::new(name))
                    }
                })
                .collect(),
            shorter: (1..mine.len())
                .map(|len| &mine[..len])
                .filter(|part| {
                    let ids = others.called.get(&part.join(" "));
                    ids.is_some_and(|ids| ids.iter().any(|id| *id != team.id))
                })
                .map(<[String]>::to_vec)
                .collect(),
        }
    }

    /// Every word one of which is in any title that names this school ([`name_hit`]).
    fn ways_in(&self) -> Vec<&str> {
        let mut out = Vec::new();
        for start in [&self.name, &self.base, &self.match_base] {
            out.extend(start.first().map(String::as_str));
        }
        out.extend(self.acronyms.strong.iter().map(String::as_str));
        out.extend(self.acronyms.weak.iter().map(String::as_str));
        out.extend(self.nick.iter().flat_map(|n| n.first()).map(String::as_str));
        for alias in &self.aliases {
            match alias {
                AliasNames::Acronym(a) => out.push(a),
                AliasNames::Name(team) => out.extend(team.ways_in()),
            }
        }
        out
    }
}

/// Nickname as consecutive tokens. A campus tag right after it has to fit this school.
fn nick_in_title(tw: &TitleWords, parts: &[String], team: &TeamNames, others: &Others) -> bool {
    if parts.is_empty() {
        return false;
    }
    tw.words.windows(parts.len()).enumerate().any(|(i, w)| {
        if w != parts {
            return false;
        }
        match tw.words.get(i + parts.len()) {
            Some(_) if longer_sibling_continues(tw, i, parts, team, others) => false,
            Some(next) => campus_token(next)
                .map(|tag| team.tag_fits(&tag, others))
                .unwrap_or(true),
            None => true,
        }
    })
}

/// "Ohio" in "Ohio State" belongs to the longer school, not the Bobcats.
fn longer_sibling_continues(
    tw: &TitleWords,
    start: usize,
    parts: &[String],
    team: &TeamNames,
    others: &Others,
) -> bool {
    others.starting(parts.first(), &team.id).any(|theirs| {
        theirs.len() > parts.len()
            && theirs.starts_with(parts)
            && tw.words.get(start..start + theirs.len()) == Some(theirs)
    })
}

/// A one-word prefix of a longer feed name is not this school when another school
/// on the slate is exactly that word ("Ohio" is not Ohio State).
fn prefix_not_other_school(tw: &TitleWords, team: &TeamNames, others: &Others) -> bool {
    others.starting(team.name.first(), &team.id).all(|parts| {
        if parts.len() == 1 {
            return !tokens_match(&tw.words, parts, 4);
        }
        // "Ohio State" in the title is the Buckeyes, not a prefix of Ohio Bobcats.
        tw.words.windows(parts.len()).all(|w| w != parts)
    })
}

fn is_dash(c: char) -> bool {
    matches!(c, '-' | '\u{2013}' | '\u{2014}')
}

struct TitleWords {
    words: Vec<String>,
    /// Parallel to `words`: this token was written inside parentheses.
    paren: Vec<bool>,
    /// Parallel to `words`: this token was glued on with a dash ("Ember-ER").
    glued: Vec<bool>,
    /// Parallel to `words`: every letter in the token was uppercase ("CWT", "M-OH").
    caps: Vec<bool>,
}

struct Tok {
    words: Vec<String>,
    paren: Vec<bool>,
    glued: Vec<bool>,
    caps: Vec<bool>,
    cur: String,
    in_paren: bool,
    glue_next: bool,
    cur_caps: bool,
    cur_letter: bool,
}

impl Tok {
    fn new() -> Self {
        Self {
            words: Vec::new(),
            paren: Vec::new(),
            glued: Vec::new(),
            caps: Vec::new(),
            cur: String::new(),
            in_paren: false,
            glue_next: false,
            cur_caps: true,
            cur_letter: false,
        }
    }

    fn push(&mut self) {
        if self.cur.is_empty() {
            return;
        }
        self.paren.push(self.in_paren);
        self.glued.push(self.glue_next);
        self.caps.push(self.cur_letter && self.cur_caps);
        self.in_paren = false;
        self.glue_next = false;
        self.cur_caps = true;
        self.cur_letter = false;
        self.words.push(std::mem::take(&mut self.cur));
    }

    fn push_fixed(&mut self, word: &str) {
        self.words.push(word.into());
        self.paren.push(false);
        self.glued.push(false);
        self.caps.push(false);
    }

    fn finish(mut self) -> TitleWords {
        self.push();
        TitleWords {
            words: self.words,
            paren: self.paren,
            glued: self.glued,
            caps: self.caps,
        }
    }
}

/// Tokens of a title. `@` and a spaced dash are "versus" ("Lakeshire @ Harbor",
/// "Lakeshire - Harbor"). A dash before a number stays a plain split ("Game - 2").
/// A parenthetical token keeps a flag so a campus tag can be told from a longer name.
fn tokenize(s: &str) -> TitleWords {
    let mut tok = Tok::new();
    let mut before: Option<char> = None;
    let mut rest = s.chars();
    while let Some(c) = rest.next() {
        let last = before.replace(c);
        if c == '(' {
            tok.push();
            tok.in_paren = true;
        } else if c == ')' {
            tok.push();
            tok.in_paren = false;
        } else if c == '@' {
            tok.push();
            tok.push_fixed("vs");
        } else if is_dash(c) {
            let mut after = rest.clone();
            let spaced = last.is_some_and(char::is_whitespace)
                && after.clone().next().is_some_and(char::is_whitespace);
            tok.push();
            if spaced
                && after
                    .find(|ch| !ch.is_whitespace())
                    .is_some_and(|c| c.is_ascii_alphabetic())
            {
                tok.push_fixed("vs");
            } else {
                // "Ember-ER" keeps the tag attached. "Ember - Harbor" is versus.
                tok.glue_next = true;
            }
        } else if c.is_ascii_alphanumeric() {
            if c.is_ascii_alphabetic() {
                tok.cur_letter = true;
                if c.is_ascii_lowercase() {
                    tok.cur_caps = false;
                }
            }
            tok.cur.push(c.to_ascii_lowercase());
        } else if !(c.is_whitespace() && tok.in_paren && tok.cur.is_empty()) {
            tok.push();
        }
    }
    tok.finish()
}

pub(crate) fn words(s: &str) -> Vec<String> {
    tokenize(s).words
}

/// Same split as [`words`], keeping the letters' case so a short abbreviation
/// can be required to appear in uppercase.
pub(crate) fn cased_words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_string())
        .collect()
}

/// Words that end a team name inside a title ("Ironwood State at Coldwater Tech").
const NAME_SEPS: &[&str] = &[
    "at",
    "vs",
    "v",
    "versus",
    "and",
    "on",
    "with",
    "the",
    "a",
    "an",
    "featuring",
];

/// The team's name is a whole-token sequence in `hay`, and it is not a prefix of a
/// longer name ("Ironwood" does not match "Ironwood State").
fn tokens_match(hay: &[String], parts: &[String], min_letters: usize) -> bool {
    let letters: usize = parts.iter().map(|t| t.len()).sum();
    if parts.is_empty() || letters < min_letters {
        return false;
    }
    hay.windows(parts.len()).enumerate().any(|(i, w)| {
        w == parts
            && match hay.get(i + parts.len()) {
                None => true,
                Some(next) => NAME_SEPS.contains(&next.as_str()),
            }
    })
}

/// A leading part of a longer feed name ("Lakeshire" for "Lakeshire Gulls"), ended by
/// versus / at / the end of the title. "Lakeshire" does not match inside "Lakeshire State".
fn name_prefix_match(hay: &[String], parts: &[String]) -> bool {
    if parts.len() < 2 {
        return false;
    }
    (1..parts.len()).any(|len| tokens_match(hay, &parts[..len], 4))
}

/// Parentheticals that mark picture quality or a language, not a second campus.
const NOT_A_CAMPUS: &[&str] = &["hd", "sd", "en", "cc", "tv", "uk", "us"];

/// US state and DC names, with the postal code a stream title usually prints.
const STATE_TAGS: &[(&str, &str)] = &[
    ("alabama", "al"),
    ("alaska", "ak"),
    ("arizona", "az"),
    ("arkansas", "ar"),
    ("california", "ca"),
    ("colorado", "co"),
    ("connecticut", "ct"),
    ("delaware", "de"),
    ("florida", "fl"),
    ("georgia", "ga"),
    ("hawaii", "hi"),
    ("idaho", "id"),
    ("illinois", "il"),
    ("indiana", "in"),
    ("iowa", "ia"),
    ("kansas", "ks"),
    ("kentucky", "ky"),
    ("louisiana", "la"),
    ("maine", "me"),
    ("maryland", "md"),
    ("massachusetts", "ma"),
    ("michigan", "mi"),
    ("minnesota", "mn"),
    ("mississippi", "ms"),
    ("missouri", "mo"),
    ("montana", "mt"),
    ("nebraska", "ne"),
    ("nevada", "nv"),
    ("ohio", "oh"),
    ("oklahoma", "ok"),
    ("oregon", "or"),
    ("pennsylvania", "pa"),
    ("tennessee", "tn"),
    ("texas", "tx"),
    ("utah", "ut"),
    ("vermont", "vt"),
    ("virginia", "va"),
    ("washington", "wa"),
    ("wisconsin", "wi"),
    ("wyoming", "wy"),
    ("columbia", "dc"),
    ("nh", "nh"),
    ("nj", "nj"),
    ("nm", "nm"),
    ("ny", "ny"),
    ("nc", "nc"),
    ("nd", "nd"),
    ("ri", "ri"),
    ("sc", "sc"),
    ("wv", "wv"),
];

fn is_state_tag(tag: &str) -> bool {
    STATE_TAGS
        .iter()
        .any(|(name, code)| tag == *name || tag == *code)
}

/// Two letters that disambiguate two schools sharing a name ("Ember" and "Ember (CW)").
fn is_campus_word(word: &str) -> bool {
    word.len() == 2
        && word.bytes().all(|c| c.is_ascii_alphabetic())
        && !NAME_SEPS.contains(&word)
        && !NOT_A_CAMPUS.contains(&word)
}

/// Canonical campus tag for a token: a postal code, a state name, or a two-letter campus.
fn campus_token(word: &str) -> Option<String> {
    let w = word.trim().to_ascii_lowercase();
    if w.is_empty() || NOT_A_CAMPUS.contains(&w.as_str()) || NAME_SEPS.contains(&w.as_str()) {
        return None;
    }
    // Every code has two letters, and so does a name that is its own code.
    let mut tags = STATE_TAGS.iter();
    if let Some((_, code)) = match w.len() {
        2 => tags.find(|(_, code)| w == *code),
        _ => tags.find(|(name, _)| w == *name),
    } {
        return Some((*code).to_string());
    }
    is_campus_word(&w).then_some(w)
}

/// True when `word` is a campus tag in a search query ("fl", "florida", "oh").
pub(crate) fn is_query_campus_tag(word: &str) -> bool {
    campus_token(word).is_some()
}

/// A one-word school can be four letters. A longer name keeps the six-letter floor so a
/// short piece of it is only a prefix.
fn name_letter_min(parts: &[String]) -> usize {
    if parts.len() == 1 {
        4
    } else {
        6
    }
}

/// "(CW)" or "(OH)" on a school name, including a tag before the mascot
/// ("Miami (OH) RedHawks"). Empty when the name has no campus tag.
fn campus_tag(name: &str) -> Option<String> {
    let s = name.trim();
    let mut from = 0;
    while let Some(rel) = s[from..].find('(') {
        let open = from + rel;
        let Some(rel_close) = s[open + 1..].find(')') else {
            break;
        };
        let close = open + 1 + rel_close;
        if let Some(code) = campus_token(&s[open + 1..close]) {
            if !s[..open].trim().is_empty() {
                return Some(code);
            }
        }
        from = close + 1;
    }
    None
}

/// "Miami OH" / "Miami Ohio": a trailing state on a short name, with a school word before it.
fn trailing_state_tag(name: &str) -> Option<String> {
    let parts = words(name);
    if parts.len() < 2 {
        return None;
    }
    campus_token(parts.last()?)
}

fn campus_base(name: &str) -> &str {
    let s = name.trim();
    if campus_tag(s).is_none() {
        return s;
    }
    let open = s.find('(').unwrap_or(s.len());
    s[..open].trim()
}

fn team_campus_tag(team: &Team) -> Option<String> {
    campus_tag(&team.name)
        .or_else(|| campus_tag(&team.location))
        .or_else(|| campus_tag(&team.short_name))
        .or_else(|| trailing_state_tag(&team.short_name))
        .or_else(|| trailing_state_tag(&team.location))
}

fn location_base_key(team: &Team) -> String {
    if team.location.trim().is_empty() {
        return String::new();
    }
    let base = campus_base(&team.location);
    trailing_state_tag(base)
        .map(|_| {
            let mut parts = words(base);
            parts.pop();
            parts.join(" ")
        })
        .unwrap_or_else(|| words(base).join(" "))
}

fn short_base_key(team: &Team) -> String {
    if team.short_name.trim().is_empty() {
        return String::new();
    }
    let short = team.short_name.trim();
    if let Some(tag) = campus_tag(short).or_else(|| trailing_state_tag(short)) {
        let mut parts = words(campus_base(short));
        if trailing_state_tag(short).as_deref() == Some(tag.as_str()) {
            parts.pop();
        }
        if !parts.is_empty() {
            return parts.join(" ");
        }
    }
    words(campus_base(short)).join(" ")
}

/// True when the feed names this school by its campus ("Miami", "Ohio"), not by a
/// mascot whose city happens to be Miami ("Dolphins").
fn school_is_campus_name(team: &Team) -> bool {
    let loc = location_base_key(team);
    let short = short_base_key(team);
    if !short.is_empty() && !loc.is_empty() {
        return short == loc || short.starts_with(&loc) || loc.starts_with(&short);
    }
    if !short.is_empty() {
        return words(campus_base(&team.name)).starts_with(&words(&short));
    }
    if !loc.is_empty() {
        return words(campus_base(&team.name)).starts_with(&words(&loc));
    }
    true
}

fn team_base_key(team: &Team) -> String {
    let loc = location_base_key(team);
    let short = short_base_key(team);
    if school_is_campus_name(team) {
        if !loc.is_empty() {
            return loc;
        }
        if !short.is_empty() {
            return short;
        }
    } else if !short.is_empty() {
        return short;
    }
    words(campus_base(&team.name)).join(" ")
}

impl TeamNames {
    /// A campus tag in the title agrees with this school, or names the untagged school
    /// when no other school on the slate owns that tag.
    fn tag_fits(&self, tag: &str, others: &Others) -> bool {
        let Some(want) = campus_token(tag) else {
            return true;
        };
        match &self.tag {
            Some(have) => *have == want,
            None if is_state_tag(&want) && !self.is_campus => false,
            None => !others.own_tag(&self.base_key, &want, &self.id),
        }
    }
}

/// [`TeamNames::tag_fits`] for one school.
pub(crate) fn campus_tag_fits(team: &Team, tag: &str, games: &[Game]) -> bool {
    let others = Others::new(games.iter().collect());
    TeamNames::new(team, &others).tag_fits(tag, &others)
}

fn followed_by_campus(tw: &TitleWords, base: &[String]) -> Vec<String> {
    tw.words
        .windows(base.len())
        .enumerate()
        .filter_map(|(i, w)| {
            if w != base {
                return None;
            }
            let next = tw.words.get(i + base.len())?;
            campus_token(next)
        })
        .collect()
}

fn team_match_base(team: &Team) -> Vec<String> {
    let key = team_base_key(team);
    if key.is_empty() {
        words(campus_base(&team.name))
    } else {
        key.split_whitespace().map(str::to_string).collect()
    }
}

/// The title puts a different campus tag on this school's base ("Ember (ER)" is not "Ember (CW)").
/// An agreeing mention keeps the title: the two campuses can play each other.
fn contradicts(tw: &TitleWords, team: &TeamNames) -> bool {
    let Some(tag) = &team.tag else {
        return false;
    };
    if team.match_base.is_empty() {
        return false;
    }
    let tags = followed_by_campus(tw, &team.match_base);
    tags.iter().any(|t| t != tag) && !tags.iter().any(|t| t == tag)
}

/// Base name immediately followed by this school's campus tag, in parentheses or not.
fn tag_in_title(tw: &TitleWords, team: &TeamNames) -> bool {
    let Some(tag) = &team.tag else {
        return false;
    };
    let base = &team.match_base;
    let letters: usize = base.iter().map(|t| t.len()).sum::<usize>() + tag.len();
    if base.is_empty() || letters < name_letter_min(base) {
        return false;
    }
    tw.words.windows(base.len()).enumerate().any(|(i, w)| {
        w == base.as_slice()
            && tw
                .words
                .get(i + base.len())
                .and_then(|n| campus_token(n))
                .as_deref()
                == Some(tag.as_str())
    })
}

/// The token ends the school: a separator, a parenthetical, or a dash-glued campus tag.
fn closes_name(
    tw: &TitleWords,
    next_i: usize,
    next: &str,
    others: &Others,
    team: &TeamNames,
) -> bool {
    if NAME_SEPS.contains(&next) {
        return true;
    }
    let paren = tw.paren.get(next_i).copied().unwrap_or(false);
    let Some(tag) = campus_token(next) else {
        return paren;
    };
    // "Miami FL" and "Miami (FL)" both put the state on the school.
    team.tag_fits(&tag, others)
}

/// The school name, ended by versus / the end of the title / a parenthetical.
/// A campus tag in parentheses or after a dash ("Ember (ER)", "Ember-ER") still names
/// the untagged school, unless another school on the slate owns that tag.
fn untagged_in_title(tw: &TitleWords, team: &TeamNames, others: &Others) -> bool {
    if team.tag.is_some() {
        return false;
    }
    let base = &team.name;
    let letters: usize = base.iter().map(|t| t.len()).sum();
    if base.is_empty() || letters < name_letter_min(base) {
        return false;
    }
    tw.words.windows(base.len()).enumerate().any(|(i, w)| {
        if w != base.as_slice() {
            return false;
        }
        let next_i = i + base.len();
        match tw.words.get(next_i) {
            None => true,
            Some(next) => closes_name(tw, next_i, next, others, team),
        }
    })
}

/// Words that are not part of a school's acronym ("Coldwater Tech" → "ct", not "of").
const ACRONYM_SKIP: &[&str] = &["of", "the", "and", "at", "a", "an"];

struct Acronyms {
    /// The feed's own abbreviation and a campus tag written on the school.
    strong: Vec<String>,
    /// Initials of a multi-word name ("Ironwood State" → "is"). Too easy to hit
    /// inside an unrelated title, so they never match a channel on their own.
    weak: Vec<String>,
}

/// The feed abbreviation, the initials of a multi-word name, and a campus tag.
/// Punctuation is stripped so "E-CW" and "ECW" are the same acronym.
fn team_acronyms(team: &Team) -> Acronyms {
    let mut strong = Vec::new();
    let abbr = norm(&team.abbr);
    if abbr.len() >= 2 && !NAME_SEPS.contains(&abbr.as_str()) {
        strong.push(abbr);
    }
    if let Some(tag) = team_campus_tag(team) {
        if !strong.contains(&tag) {
            strong.push(tag);
        }
    }
    let mut weak = Vec::new();
    let parts: Vec<String> = words(campus_base(&team.name))
        .into_iter()
        .filter(|w| !ACRONYM_SKIP.contains(&w.as_str()))
        .collect();
    if parts.len() >= 2 {
        let initials: String = parts
            .iter()
            .filter_map(|w| w.chars().next())
            .take(4)
            .collect();
        if initials.len() >= 2
            && !NAME_SEPS.contains(&initials.as_str())
            && !strong.contains(&initials)
        {
            weak.push(initials);
        }
    }
    Acronyms { strong, weak }
}

fn single_cap(tw: &TitleWords, i: usize) -> bool {
    tw.words.get(i).is_some_and(|w| {
        w.len() == 1
            && w.chars().all(|c| c.is_ascii_alphabetic())
            && tw.caps.get(i).copied().unwrap_or(false)
    })
}

impl TitleWords {
    /// Every token, and every form an acronym takes over several: a run of single capitals
    /// ("C.W.T.") and a dashed one ("E-CW").
    fn each_form(&self, mut seen: impl FnMut(&str)) {
        self.words.iter().for_each(|w| seen(w));
        self.capital_runs(|run| {
            seen(run);
            false
        });
        self.dashed(|word, _| {
            seen(word);
            false
        });
    }

    /// Runs of single capitals, joined. Stops at the first one `found` accepts.
    fn capital_runs(&self, mut found: impl FnMut(&str) -> bool) -> bool {
        let mut i = 0;
        while i < self.words.len() {
            if !single_cap(self, i) {
                i += 1;
                continue;
            }
            let mut built = String::new();
            while single_cap(self, i) {
                built.push_str(&self.words[i]);
                i += 1;
            }
            if found(&built) {
                return true;
            }
        }
        false
    }

    /// Tokens glued with dashes, joined, and whether all of it was in capitals. Stops at the first
    /// one `found` accepts.
    fn dashed(&self, mut found: impl FnMut(&str, bool) -> bool) -> bool {
        let flag = |of: &[bool], i: usize| of.get(i).copied().unwrap_or(false);
        for i in 0..self.words.len() {
            if flag(&self.glued, i) || !flag(&self.glued, i + 1) {
                continue;
            }
            let mut built = self.words[i].clone();
            let mut caps = flag(&self.caps, i);
            let mut j = i + 1;
            while j < self.words.len() && flag(&self.glued, j) {
                built.push_str(&self.words[j]);
                caps = caps && flag(&self.caps, j);
                j += 1;
            }
            if found(&built, caps) {
                return true;
            }
        }
        false
    }
}

/// `acronym` is a token, a run of single capitals ("C.W.T."), or a dashed form ("E-CW").
/// Two-letter acronyms have to be written in capitals so an ordinary word does not count.
/// Initials-derived acronyms (`force_caps`) need capitals at any length.
fn acronym_in_title(tw: &TitleWords, acronym: &str, force_caps: bool) -> bool {
    if acronym.len() < 2 || NAME_SEPS.contains(&acronym) {
        return false;
    }
    let short = force_caps || acronym.len() < 3;
    let mut tokens = tw.words.iter().enumerate();
    tokens.any(|(i, w)| w == acronym && (!short || tw.caps.get(i).copied().unwrap_or(false)))
        || tw.capital_runs(|run| run == acronym)
        || tw.dashed(|word, caps| word == acronym && (!short || caps))
}

struct NameHit {
    name: bool,
    abbr: bool,
    nick: bool,
    prefix: bool,
    /// Initials of a multi-word name, written in capitals.
    weak: bool,
    /// Campus tag on this school that the title also used.
    tags: u8,
}

/// A feed alias used as a stand-in school name. Its own alias list stays empty so
/// matching it cannot recurse.
fn alias_stand_in(alias: &str) -> Team {
    Team {
        id: String::new(),
        abbr: String::new(),
        name: alias.to_string(),
        color: String::new(),
        rank: None,
        short_name: String::new(),
        aliases: Vec::new(),
        logo: None,
        conference: None,
        alternate_color: None,
        color_missing: true,
        location: String::new(),
        mascot: String::new(),
    }
}

/// A short alias with no spaces ("USC", "U.S.C.") is an abbreviation.
/// A longer one ("Southern California") is a full name.
fn alias_acronym(alias: &str) -> Option<String> {
    let trimmed = alias.trim();
    if trimmed.chars().any(char::is_whitespace) {
        return None;
    }
    let n = norm(trimmed);
    if (2..=6).contains(&n.len()) && n.chars().all(|c| c.is_ascii_alphabetic()) {
        Some(n.to_ascii_uppercase())
    } else {
        None
    }
}

/// Title names a shorter school whose name is the start of this one ("Ohio" vs Ohio State).
fn names_shorter_sibling(tw: &TitleWords, team: &TeamNames) -> bool {
    team.shorter.iter().any(|t| tokens_match(&tw.words, t, 4))
}

fn name_hit(hints: &[&Hint], team: &TeamNames, others: &Others) -> NameHit {
    let mut hit = NameHit {
        name: false,
        abbr: false,
        nick: false,
        prefix: false,
        weak: false,
        tags: 0,
    };
    for h in hints {
        let tw = &h.title;
        if tag_in_title(tw, team) {
            hit.name = true;
            hit.tags = hit.tags.saturating_add(1);
        } else if untagged_in_title(tw, team, others) {
            hit.name = true;
        }
        if team.tag.is_none()
            && (name_prefix_match(&tw.words, &team.name)
                || name_prefix_match(&tw.words, &team.base))
        {
            hit.prefix = prefix_not_other_school(tw, team, others);
        }
        let mut strong = team.acronyms.strong.iter();
        if strong.any(|a| acronym_in_title(tw, a, false)) {
            hit.abbr = true;
        }
        let mut weak = team.acronyms.weak.iter();
        if weak.any(|a| acronym_in_title(tw, a, true)) {
            hit.weak = true;
        }
        for alias in &team.aliases {
            match alias {
                AliasNames::Acronym(acronym) => {
                    if acronym_in_title(tw, acronym, false) {
                        hit.abbr = true;
                    }
                }
                AliasNames::Name(alias) => {
                    if tag_in_title(tw, alias) || untagged_in_title(tw, alias, others) {
                        hit.name = true;
                    }
                    if name_prefix_match(&tw.words, &alias.name) {
                        hit.prefix = true;
                    }
                }
            }
        }
        let nick = team.nick.as_ref();
        if nick.is_some_and(|nick| nick_in_title(tw, nick, team, others)) {
            hit.nick = true;
        }
    }
    hit
}

/// The title names a school that one of these two is easily taken for.
fn names_another(tw: &TitleWords, teams: &[TeamNames; 2]) -> bool {
    teams
        .iter()
        .any(|t| contradicts(tw, t) || names_shorter_sibling(tw, t))
}

/// School and club names in the channel label or stream title.
/// One nickname on its own is not enough. Both nicknames, or a full name, are.
/// A leading piece of a longer feed name counts less than the full name, so the
/// exact title wins when both are on the board. `tags` counts campus tags that agreed.
fn team_name_score(hints: &[Hint], teams: &[TeamNames; 2], others: &Others) -> (u8, u8) {
    let [away, home] = teams;
    let usable: Vec<&Hint> = hints
        .iter()
        .filter(|h| !names_another(&h.title, teams))
        .collect();
    let away = name_hit(&usable, away, others);
    let home = name_hit(&usable, home, others);
    let lone_nick = !away.name
        && !away.abbr
        && !away.prefix
        && !home.name
        && !home.abbr
        && !home.prefix
        && (away.nick ^ home.nick);
    if lone_nick {
        return (0, 0);
    }
    let mut score = 0u8;
    for h in [&away, &home] {
        if h.name || h.nick {
            score = score.saturating_add(2);
        } else if h.abbr || h.prefix {
            score = score.saturating_add(1);
        }
    }
    // Both schools' initials, next to "at" / "vs", name the matchup. One initials
    // hit does not: "IS" inside an unrelated title is not that school.
    if away.weak && home.weak && usable.iter().any(|h| h.versus) {
        if !(away.name || away.nick || away.abbr || away.prefix) {
            score = score.saturating_add(1);
        }
        if !(home.name || home.nick || home.abbr || home.prefix) {
            score = score.saturating_add(1);
        }
    }
    (score.min(3), away.tags.saturating_add(home.tags))
}

fn extends_title(existing: &str, base: &str) -> bool {
    let have = existing.trim();
    let base = base.trim();
    if base.is_empty() || have.len() <= base.len() {
        return false;
    }
    let have_l = have.to_ascii_lowercase();
    let base_l = base.to_ascii_lowercase();
    if !have_l.starts_with(&base_l) {
        return false;
    }
    match have_l[base_l.len()..].chars().next() {
        Some(c) => !c.is_ascii_alphanumeric(),
        None => false,
    }
}

/// Text to remember for an add-on channel. The channel title is the game; a mirror's
/// network label is kept only when the channel title does not name one.
pub fn channel_text_to_keep(
    channel_name: &str,
    description: &str,
    mirror_text: &str,
    existing: &str,
    games: &[Game],
) -> String {
    let name = channel_name.trim();
    let blob = super::addon::channel_blob(name, description);
    let mirror = mirror_text.trim();
    let have = existing.trim();
    // The listing is the game. A mirror named like a network does not replace it.
    if super::addon::catalog_role(name) == super::addon::CatalogRole::Game {
        return super::clean_label(name, 240);
    }
    // The listing is a channel name and the nested source text is the matchup.
    // A line break in that text would glue the network name onto the school name.
    if super::addon::catalog_role(mirror) == super::addon::CatalogRole::Game {
        let flat: String = mirror
            .chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        return super::clean_label(&flat, 240);
    }
    let hit = |t: &str| !t.is_empty() && games.iter().any(|g| text_matches_game(t, g));
    let chosen = if hit(name) {
        name.to_string()
    } else if hit(&blob) {
        blob
    } else if hit(mirror) {
        mirror.to_string()
    } else if extends_title(have, name) && hit(have) {
        have.to_string()
    } else if name.chars().count() >= 8 {
        name.to_string()
    } else if !mirror.is_empty() {
        mirror.to_string()
    } else {
        name.to_string()
    };
    super::clean_label(&chosen, 240)
}

/// Channel name used to tell two copies of the same stream apart. Empty when the source
/// has no channel name of its own.
pub fn source_identity(source: &Source) -> String {
    let raw = source
        .broadcast_hint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let t = source.match_text.trim();
            (!t.is_empty()).then_some(t)
        });
    raw.map(norm).unwrap_or_default()
}

/// [`Source::origin`] of a stream from an add-on.
const ADDON_ORIGIN: &str = "Add-on manifest";

fn same_stream(a: &SourceKind, b: &SourceKind) -> bool {
    !matches!(a, SourceKind::Demo) && a == b
}

/// Host, port and path. Query tokens change every refresh and are not part of the identity.
pub fn stream_key(kind: &SourceKind) -> Option<String> {
    let url = match kind {
        SourceKind::StreamUrl { url, .. } | SourceKind::Tuner { url, .. } => url.as_str(),
        SourceKind::ProviderWindow { external_url } => external_url.as_str(),
        SourceKind::VideoEmbed { video_id } => return Some(format!("embed:{video_id}")),
        SourceKind::Demo => return None,
    };
    let p = super::url::parse_http_url(url).ok()?;
    let port = p.port.map(|n| format!(":{n}")).unwrap_or_default();
    Some(format!("{}://{}{}{}", p.scheme, p.host, port, p.path))
}

fn dedupe_key(source: &Source) -> Option<String> {
    // Same path with a new query token is one stream. A different path is a mirror and stays,
    // so a failed address can be tried again.
    stream_key(&source.kind)
}

pub(super) fn is_matchable(g: &Game) -> bool {
    !g.status.is_over()
}

/// Both schools (or one full name) outrank a single acronym. When nothing on the
/// candidate list reaches that, one school is enough. A candidate with 0 points is no match.
pub(super) fn best_of<'a>(
    source: &Source,
    candidates: impl Iterator<Item = (MatchRank, &'a Game)>,
) -> Option<&'a Game> {
    let ranked: Vec<(MatchRank, &'a Game)> = candidates.collect();
    let floor = if ranked.iter().any(|(r, _)| r.points >= 2) {
        2
    } else {
        1
    };
    ranked
        .into_iter()
        .filter(|(rank, _)| rank.points >= floor)
        .max_by_key(|(rank, g)| {
            (
                *rank,
                doubleheader_pref(source, g),
                is_matchable(g),
                std::cmp::Reverse(g.id.as_str()),
            )
        })
        .map(|(_, g)| g)
}

/// Looks up the game a source names best, of the ones the second argument allows.
/// [`Slate::best`] and [`MatchBook::best`] both answer it.
///
/// [`MatchBook::best`]: super::match_book::MatchBook::best
pub type FindGame<'f, 'a> = &'f dyn Fn(&Source, &dyn Fn(&Game) -> bool) -> Option<&'a Game>;

/// The game a network listing is carrying right now: one on the board that has started, is
/// not over, and names this channel as its broadcast. Before kickoff the network stays a
/// channel, so its pre-game shows are not read as a commercial.
fn network_game(source: &Source, find: FindGame) -> Option<GameId> {
    find(source, &started).map(|g| g.id.clone())
}

/// Tie-break between the two games of a baseball doubleheader, which name the same teams:
/// a title that says "Game 2" picks game 2, otherwise the game that is on beats the one that
/// hasn't started. Every other game scores 0 here, so other sports match exactly as before.
fn doubleheader_pref(source: &Source, g: &Game) -> u8 {
    let Some(n) = g.diamond().and_then(|b| b.doubleheader_game) else {
        return 0;
    };
    let text = format!(
        "{} {} {}",
        source.label,
        source.match_text,
        source.broadcast_hint.as_deref().unwrap_or("")
    )
    .to_ascii_lowercase();
    let ws = words(&text);
    let says = |k: u8| {
        let digit = k.to_string();
        let word = if k == 1 { "one" } else { "two" };
        ws.windows(2).any(|w| {
            matches!(w[0].as_str(), "game" | "gm" | "g") && (w[1] == digit || w[1] == word)
        }) || ws
            .iter()
            .any(|t| *t == format!("g{k}") || *t == format!("gm{k}"))
    };
    if says(n) {
        3
    } else if says(if n == 1 { 2 } else { 1 }) {
        0
    } else if g.status == GameStatus::InProgress || g.status == GameStatus::Delayed {
        2
    } else {
        1
    }
}

/// Later copies of the same stream address, including a new query token.
/// `keep` ids (the ones on a tile) stay. When none of a group is on a tile, the last copy
/// stays — that is the newest address. A different path stays, so a mirror can be tried again.
pub fn duplicate_source_ids(sources: &[Source], keep: &BTreeSet<String>) -> Vec<String> {
    let mut groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, s) in sources.iter().enumerate() {
        let Some(key) = dedupe_key(s) else {
            continue;
        };
        groups.entry(key).or_default().push(i);
    }
    let mut drop_ids = Vec::new();
    for idxs in groups.values() {
        if idxs.len() < 2 {
            continue;
        }
        let pinned: Vec<usize> = idxs
            .iter()
            .copied()
            .filter(|i| keep.contains(&sources[*i].id))
            .collect();
        let retain: BTreeSet<usize> = if pinned.is_empty() {
            BTreeSet::from([*idxs.last().expect("group is non-empty")])
        } else {
            pinned.into_iter().collect()
        };
        for i in idxs {
            if !retain.contains(i) {
                drop_ids.push(sources[*i].id.clone());
            }
        }
    }
    drop_ids
}

/// A saved stream whose title is a matchup is a game, even when an earlier pass marked
/// it linear because the mirror was named like a network.
pub(crate) fn source_names_matchup(src: &Source) -> bool {
    let role = super::addon::catalog_role;
    role(&src.match_text) == super::addon::CatalogRole::Game
        || src
            .broadcast_hint
            .as_deref()
            .is_some_and(|h| role(h) == super::addon::CatalogRole::Game)
}

/// A saved network listing (not a matchup). On a tile it is a linear channel until a game it
/// carries is on; [`assign_games`] decides that again on every pass.
pub fn is_channel_source(src: &Source) -> bool {
    src.linear && !source_names_matchup(src)
}

/// Whether a stream leaves Sources with its game: an add-on stream that was found for a game, and a
/// stream whose own title is that game. A channel that only showed it stays. Without the game, any
/// matchup title will do. ADR-019, see docs/adrs/019-old-games.md.
pub(crate) fn goes_with_game(src: &Source, game: Option<&Game>) -> bool {
    if src.origin == ADDON_ORIGIN {
        return !is_channel_source(src);
    }
    match game {
        Some(g) => Slate::new([g]).names(src, g),
        None => source_names_matchup(src),
    }
}

/// A game that has kicked off and is not over yet.
fn started(g: &Game) -> bool {
    !matches!(
        g.status,
        GameStatus::Scheduled | GameStatus::Final | GameStatus::Postponed
    )
}

/// How Watch opens a network listing: the name to save it under and whether it is a linear
/// channel. A game whose mirror is named like a network stays a game (its matchup text is what
/// gets matched). A network that a game still on the board names as its broadcast is saved as
/// a normal stream, the same rule Sources uses ([`is_linear_source`]).
pub fn channel_to_open(
    name: &str,
    label: &str,
    match_text: &str,
    games: &[Game],
) -> (String, bool) {
    let game_text = super::addon::catalog_role(match_text) == super::addon::CatalogRole::Game;
    let open_name = if game_text { match_text } else { name };
    (
        open_name.to_string(),
        is_linear_source(name, &[label, match_text], games),
    )
}

/// The game on the board that a network listing really is: its nested label or full text is a
/// matchup, or a fight card's own name ("UFC 336"), so opening it opens that game (ez-035). None
/// for a network, even one that a game on the board names as its broadcast, and for a matchup that
/// is not on the board.
pub fn listing_game<'a>(label: &str, match_text: &str, games: &'a [Game]) -> Option<&'a Game> {
    let is_card = |title: &str| {
        let title = words(&plain(title));
        let mut cards = games.iter().filter_map(Game::card).map(CardNames::new);
        cards.any(|card| title_names_card(&title, &card) == 3)
    };
    let text = [match_text, label]
        .into_iter()
        .find(|t| super::addon::catalog_role(t) == super::addon::CatalogRole::Game || is_card(t))?;
    let source = Source {
        id: String::new(),
        label: text.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: Some(text.to_string()),
        match_text: text.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    Slate::new(games).best(&source, is_matchable)
}

/// A catalog title to watch on its own: not a matchup, and not a broadcast name already
/// attached to a game that is still on the board.
///
/// `streams` are the nested source label and its full text. A game whose mirror is
/// named like a network ("Harbor Network") stays a game when the listing or that
/// text is a matchup. A network whose own text has no matchup stays a channel.
pub fn is_linear_source(title: &str, streams: &[&str], games: &[Game]) -> bool {
    let game_text = super::addon::catalog_role(title) == super::addon::CatalogRole::Game
        || streams
            .iter()
            .any(|s| super::addon::catalog_role(s) == super::addon::CatalogRole::Game);
    if game_text {
        return false;
    }
    is_linear_listing(title, games)
}

/// A catalog title to watch on its own: not a matchup, and not a broadcast name already
/// attached to a game that is still on the board.
pub fn is_linear_listing(title: &str, games: &[Game]) -> bool {
    if super::addon::catalog_role(title) != super::addon::CatalogRole::Channel {
        return false;
    }
    let source = Source {
        id: String::new(),
        label: title.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: Some(title.to_string()),
        match_text: title.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    !Slate::new(games).names_open_game(&source)
}

/// Add-on streams that are not on a tile and do not name a game still on the board.
/// An empty slate removes nothing: the feed may simply be down. One with nothing but fight cards of
/// another day is as good as empty, because those are always there.
/// A linear network is kept: it is not supposed to name a game.
///
/// `still_on` says whether the source at a place in the list names a game still on the board.
pub(super) fn stale_addon_ids(
    sources: &[Source],
    games: &[&Game],
    keep: &BTreeSet<String>,
    still_on: impl Fn(usize) -> bool,
) -> Vec<String> {
    if games.iter().all(|g| g.card().is_some_and(|c| !c.today)) {
        return Vec::new();
    }
    sources
        .iter()
        .enumerate()
        .filter(|(_, s)| s.origin == ADDON_ORIGIN)
        .filter(|(_, s)| !s.linear)
        .filter(|(_, s)| !keep.contains(&s.id))
        .filter(|(at, _)| !still_on(*at))
        .map(|(_, s)| s.id.clone())
        .collect()
}

/// The stream's own title names a different game more strongly than `game_id`.
/// A generic mirror title does not, and a game missing from the slate does not block it.
pub fn names_other_game(label: &str, match_text: &str, game_id: &str, games: &[Game]) -> bool {
    let Some(game) = games.iter().find(|g| g.id == game_id) else {
        return false;
    };
    let own = Source {
        id: String::new(),
        label: label.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: None,
        match_text: match_text.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    let mine = match_rank(&own, game, games);
    let ranks = Slate::new(games).ranks(&Title::of(&own));
    ranks.iter().any(|(at, n)| {
        let other = &games[*at];
        other.id != game.id && other.status != GameStatus::Final && *n > mine
    })
}

/// A stream offered as a mirror. Its own title has to be this game, or be unlabeled
/// while the channel title is. A title that names another sport is not a mirror.
pub fn stream_fits_game(
    label: &str,
    match_text: &str,
    channel: &str,
    game_id: &str,
    games: &[Game],
) -> bool {
    let Some(game) = games.iter().find(|g| g.id == game_id) else {
        return false;
    };
    let own = Source {
        id: String::new(),
        label: label.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: None,
        match_text: match_text.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    let slate = Slate::new(games);
    if slate.fits(&own, game) {
        return true;
    }
    if slate.ranks(&Title::of(&own)).iter().any(|(at, _)| {
        let g = &games[*at];
        g.id != game.id && g.status != GameStatus::Final
    }) {
        return false;
    }
    let stamped = Source {
        broadcast_hint: Some(channel.to_string()),
        ..own
    };
    slate.fits(&stamped, game)
}

/// Another saved stream for the same game, skipping ones that already failed or are on a tile.
pub fn next_mirror<'a>(
    sources: &'a [Source],
    games: &[Game],
    game_id: &str,
    skip: &BTreeSet<String>,
) -> Option<&'a Source> {
    let game = games.iter().find(|g| g.id == game_id)?;
    let slate = Slate::new(games);
    sources
        .iter()
        .find(|s| !skip.contains(&s.id) && slate.fits(s, game))
}

/// Tiles showing a game that already has a stream. Their sources stay saved.
///
/// `prefer` is the stream the user just opened. That tile stays, and the other copy
/// steps aside. With nothing preferred, the first tile for the game stays.
pub fn extra_tiles_for_same_game(
    tiles: &[Tile],
    sources: &[Source],
    games: &[&Game],
    prefer: &BTreeSet<String>,
    find: FindGame,
) -> Vec<u8> {
    let mut groups: Vec<(GameId, Vec<u8>)> = Vec::new();
    for t in tiles {
        let Some(sid) = t.source_id.as_deref() else {
            continue;
        };
        let Some(src) = sources.iter().find(|s| s.id == sid) else {
            continue;
        };
        let on = games.iter().find(|g| Some(&g.id) == t.game_id.as_ref());
        // A tile with a final is closing. It is not a copy of the next game its title comes near.
        if on.is_some_and(|g| g.status.is_over()) {
            continue;
        }
        let Some(id) = on
            .copied()
            .or_else(|| find(src, &is_matchable))
            .map(|g| g.id.clone())
        else {
            continue;
        };
        if let Some((_, indexes)) = groups.iter_mut().find(|(gid, _)| gid == &id) {
            indexes.push(t.index);
        } else {
            groups.push((id, vec![t.index]));
        }
    }
    let mut extra = Vec::new();
    for (_, indexes) in groups {
        if indexes.len() < 2 {
            continue;
        }
        let keep = indexes
            .iter()
            .position(|idx| {
                tiles.iter().any(|t| {
                    t.index == *idx && t.source_id.as_ref().is_some_and(|id| prefer.contains(id))
                })
            })
            .unwrap_or(0);
        for (i, idx) in indexes.iter().enumerate() {
            if i != keep {
                extra.push(*idx);
            }
        }
    }
    extra
}

/// A source already saved for this channel name, or for this stream address ignoring tokens.
pub fn saved_source_id(
    sources: &[Source],
    channel_name: &str,
    kind: &SourceKind,
) -> Option<String> {
    let want = norm(channel_name);
    if !want.is_empty() {
        if let Some(s) = sources.iter().find(|s| source_identity(s) == want) {
            return Some(s.id.clone());
        }
    }
    let key = stream_key(kind);
    sources
        .iter()
        .find(|s| same_stream(&s.kind, kind) || (key.is_some() && stream_key(&s.kind) == key))
        .map(|s| s.id.clone())
}

/// The channel or the address (ignoring tokens) is already in the library.
pub fn is_saved_channel(sources: &[Source], channel_name: &str, kind: &SourceKind) -> bool {
    saved_source_id(sources, channel_name, kind).is_some()
}

/// Assign games to tiles: manual mappings win; otherwise each tile's source is matched to the
/// best live game by broadcast. Each game is auto-assigned to at most one tile.
///
/// Whether a tile is a linear channel is decided here on every pass, not once when the
/// stream was opened: a tile that carries a game (a manual map, or a network whose game is
/// on) is not linear, so its scores and commercial detection apply.
///
/// `held` is the game each tile was on. Once it is over the tile keeps it, unless the stream names
/// an open game as well: that is how the tile gets to show the final and close. Letting go of it
/// left the stream up for good. ADR-019, see docs/adrs/019-old-games.md.
pub fn assign_games(
    tiles: &mut [Tile],
    sources: &[Source],
    manual: &BTreeMap<u8, GameId>,
    held: &BTreeMap<u8, GameId>,
    find: FindGame,
) {
    let mut taken: Vec<GameId> = manual.values().cloned().collect();
    for t in tiles.iter_mut() {
        if let Some(g) = manual.get(&t.index) {
            t.game_id = Some(g.clone());
            t.matched_by = Some("manual".into());
            t.linear = false;
        } else if t.matched_by.as_deref() == Some("manual") {
            t.game_id = None;
            t.matched_by = None;
        }
    }
    // Game streams go first, so a network that also carries a game never takes it from them.
    let mut networks = Vec::new();
    for (i, t) in tiles.iter_mut().enumerate() {
        if manual.contains_key(&t.index) {
            continue;
        }
        let Some(src) = t
            .source_id
            .as_ref()
            .and_then(|id| sources.iter().find(|s| &s.id == id))
        else {
            t.linear = false;
            continue;
        };
        // A matchup that was marked linear because its mirror is a network name is still a game.
        if is_channel_source(src) {
            networks.push(i);
            continue;
        }
        t.linear = false;
        // Score every live game, including ones already on a tile. A taken best
        // match leaves this tile unmapped instead of falling through to a weaker game.
        let held = held.get(&t.index).filter(|id| !taken.contains(*id));
        let ended = |g: &Game| g.status.is_over() && Some(&g.id) == held;
        let best = find(src, &|g| is_matchable(g) || ended(g)).filter(|g| !taken.contains(&g.id));
        if let Some(id) = best.or_else(|| find(src, &ended)).map(|g| g.id.clone()) {
            t.game_id = Some(id.clone());
            t.matched_by = Some("schedule".into());
            taken.push(id);
        }
    }
    // A network carrying a game that is on (and on no other tile) is that game. Otherwise it is
    // a channel: unmapped, so the break detector stays off (a channel has no scorebug for the
    // network mark to learn from).
    for i in networks {
        let t = &mut tiles[i];
        let Some(src) = t
            .source_id
            .as_ref()
            .and_then(|id| sources.iter().find(|s| &s.id == id))
        else {
            continue;
        };
        match network_game(src, find).filter(|id| !taken.contains(id)) {
            Some(id) => {
                t.linear = false;
                t.game_id = Some(id.clone());
                t.matched_by = Some("schedule".into());
                taken.push(id);
            }
            None => {
                t.linear = true;
                t.game_id = None;
                t.matched_by = Some("channel".into());
            }
        }
    }
}

impl Tile {
    /// Nudge the stream delay by `delta_ms` (UI −/+ buttons), clamped to 0..=10 min.
    pub fn nudge_delay(&mut self, delta_ms: i64) {
        let base = i64::try_from(self.delay_ms).unwrap_or(i64::MAX);
        let v = base
            .saturating_add(delta_ms)
            .clamp(0, MAX_STREAM_DELAY_MS as i64);
        self.delay_ms = v as u64;
        self.delay_locked = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{game, team};
    use crate::model::{Broadcast, Sport};

    // The board is asked through a slate; these take the games themselves, as the tests read best.
    fn assign_games(
        tiles: &mut [Tile],
        sources: &[Source],
        games: &[Game],
        manual: &BTreeMap<u8, GameId>,
    ) {
        let slate = Slate::new(games);
        let held = BTreeMap::new();
        super::assign_games(tiles, sources, manual, &held, &|s, keep| {
            slate.best(s, keep)
        });
    }

    fn extra_tiles_for_same_game(
        tiles: &[Tile],
        sources: &[Source],
        games: &[Game],
        prefer: &BTreeSet<String>,
    ) -> Vec<u8> {
        let slate = Slate::new(games);
        let find: FindGame = &|s, keep| slate.best(s, keep);
        super::extra_tiles_for_same_game(tiles, sources, slate.games(), prefer, find)
    }

    fn stale_addon_ids(sources: &[Source], games: &[Game], keep: &BTreeSet<String>) -> Vec<String> {
        let games: Vec<&Game> = games.iter().collect();
        let mut book = crate::sources::match_book::MatchBook::default();
        book.sync(&sources.to_vec().into(), &games);
        book.stale_addon_ids(sources, &games, keep)
    }

    fn fits_game(source: &Source, game: &Game, games: &[Game]) -> bool {
        Slate::new(games).fits(source, game)
    }

    fn team_name_score(hints: &[String], game: &Game, games: &[Game]) -> (u8, u8) {
        let others = Others::new(games.iter().collect());
        let teams = [&game.away, &game.home].map(|t| TeamNames::new(t, &others));
        let hints: Vec<Hint> = hints.iter().map(|h| Hint::new(h)).collect();
        super::team_name_score(&hints, &teams, &others)
    }

    /// The index only skips games a title cannot name: the answers are the ones every pair gives on
    /// its own.
    #[test]
    fn the_board_index_leaves_out_only_games_the_title_does_not_name() {
        use crate::titles;
        let games = titles::games();
        let slate = Slate::new(&games);
        let mut named = 0;
        for s in titles::sources(300, &games) {
            let one_by_one: Vec<_> = games
                .iter()
                .map(|g| match_rank(&s, g, &games))
                .enumerate()
                .filter(|(_, r)| r.points > 0)
                .collect();
            named += one_by_one.len();
            assert_eq!(slate.ranks(&Title::of(&s)), one_by_one, "{s:?}");
        }
        assert!(
            named > 1_000,
            "the titles should name plenty of games: {named}"
        );
    }

    fn src(id: &str, label: &str, hint: Option<&str>) -> Source {
        Source {
            id: id.into(),
            label: label.into(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
            broadcast_hint: hint.map(Into::into),
            match_text: String::new(),
            origin: "HLS stream URL".into(),
            linear: false,
            breaks_off: false,
        }
    }

    fn g(id: &str, b: &str) -> Game {
        let mut g = game(id);
        g.broadcasts = vec![Broadcast { name: b.into() }];
        g
    }

    fn doubleheader() -> Vec<Game> {
        use crate::model::test_support::baseball_game;
        let mut g1 = baseball_game("dh1");
        g1.status = GameStatus::InProgress;
        g1.baseball.as_mut().unwrap().doubleheader_game = Some(1);
        let mut g2 = baseball_game("dh2");
        g2.status = GameStatus::Scheduled;
        g2.baseball.as_mut().unwrap().doubleheader_game = Some(2);
        vec![g2, g1]
    }

    #[test]
    fn a_doubleheader_title_picks_its_game_and_otherwise_the_one_that_is_on() {
        let games = doubleheader();
        let pick = |label: &str| {
            let mut tiles = vec![Tile {
                source_id: Some("s".into()),
                ..Tile::new(0)
            }];
            assign_games(
                &mut tiles,
                &[src("s", label, None)],
                &games,
                &BTreeMap::new(),
            );
            tiles[0].game_id.clone()
        };
        assert_eq!(pick("Ember Ridge at Lakeshire").as_deref(), Some("dh1"));
        assert_eq!(
            pick("Ember Ridge at Lakeshire · Game 2").as_deref(),
            Some("dh2")
        );
        assert_eq!(pick("ERU at LKS (Gm 1)").as_deref(), Some("dh1"));
        // Game 1 over: the stream moves to game 2.
        let mut later = games.clone();
        later[1].status = GameStatus::Final;
        let mut tiles = vec![Tile {
            source_id: Some("s".into()),
            ..Tile::new(0)
        }];
        assign_games(
            &mut tiles,
            &[src("s", "Ember Ridge at Lakeshire", None)],
            &later,
            &BTreeMap::new(),
        );
        assert_eq!(tiles[0].game_id.as_deref(), Some("dh2"));
        // A postponed game is never auto-matched.
        let mut off = later;
        off[0].status = GameStatus::Postponed;
        tiles[0].game_id = None;
        assign_games(
            &mut tiles,
            &[src("s", "Ember Ridge at Lakeshire", None)],
            &off,
            &BTreeMap::new(),
        );
        assert_eq!(tiles[0].game_id, None);
    }

    #[test]
    fn scores() {
        assert_eq!(
            match_score(&src("s", "x", Some("EZN 2")), &g("1", "EZN 2")),
            3
        );
        assert_eq!(
            match_score(&src("s", "Antenna tuner · Ch 4.1", None), &g("1", "Ch 4.1")),
            2
        );
        assert_eq!(
            match_score(&src("s", "Channel 4.1 HD", None), &g("1", "Ch 4.1")),
            2
        );
        assert_eq!(
            match_score(&src("s", "Example 3", None), &g("1", "Ch 7.1")),
            0
        );
    }

    #[test]
    fn matches_team_names_and_abbreviations_in_the_channel_label() {
        let named = game("g");
        assert_eq!(
            match_score(
                &src(
                    "s",
                    "Add-on channel · Coldwater Tech at Ironwood State",
                    Some("Coldwater Tech at Ironwood State"),
                ),
                &named,
            ),
            3
        );
        assert!(match_score(&src("s", "CWT at IWS", None), &named) >= 2);
        assert_eq!(match_score(&src("s", "Example 3", None), &named), 0);
    }

    #[test]
    fn matches_a_stream_title_when_the_channel_label_does_not() {
        let named = game("g");
        let mut stream = src("s", "Add-on channel · Stream", Some("Stream"));
        stream.match_text = "720p\nColdwater Tech vs Ironwood State".into();
        assert!(match_score(&stream, &named) >= 2);
        let mut abbrs = src("s", "Add-on channel · Backup", None);
        abbrs.match_text = "CWT @ IWS".into();
        assert!(match_score(&abbrs, &named) >= 2);
    }

    #[test]
    fn matches_nicknames_in_a_title_and_not_a_network_inside_that_title() {
        let mut hockey = game("h");
        hockey.sport = crate::model::Sport::Hockey;
        hockey.away.short_name = "Ridge".into();
        hockey.home.name = "Lakeshire".into();
        hockey.home.abbr = "LKS".into();
        hockey.home.short_name = "Shire".into();
        hockey.away.name = "Ember Ridge".into();
        let mut titled = src("s", "Add-on channel · Stream", None);
        titled.match_text = "Ridge vs Lakeshire".into();
        assert!(match_score(&titled, &hockey) >= 2);

        let mut football = game("f");
        football.broadcasts = vec![Broadcast { name: "EZN".into() }];
        let mut long = src("s", "Add-on channel · Stream", None);
        long.match_text = "Ridge vs Lakeshire on EZN with a long stream title".into();
        assert!(match_score(&long, &hockey) > match_score(&long, &football));
        assert_eq!(match_score(&long, &football), 0);
    }

    #[test]
    fn a_short_school_name_matches_the_longer_feed_name() {
        let mut long = game("long");
        long.away.name = "Lakeshire Gulls".into();
        long.away.abbr = "LKG".into();
        long.home.name = "Harbor Point Lanterns".into();
        long.home.abbr = "HPM".into();
        let mut exact = game("exact");
        exact.away.name = "Lakeshire".into();
        exact.away.abbr = "LAK".into();
        exact.home.name = "Harbor Point".into();
        exact.home.abbr = "HBR".into();
        let title = src("s", "Lakeshire vs Harbor Point", None);
        assert!(text_matches_game("Lakeshire vs Harbor Point", &long));
        assert!(text_matches_game("Lakeshire @ Harbor Point", &long));
        assert!(text_matches_game("Lakeshire - Harbor Point", &long));
        assert!(!text_matches_game("Lakeshire State vs Harbor Point", &long));
        assert!(
            !text_matches_game("Lakeshire Gulls vs Harbor Point Lanterns", &exact),
            "a shorter school does not match inside the longer name"
        );
        assert_eq!(match_score(&title, &exact), 3);
        assert_eq!(match_score(&title, &long), 2);
        let board = vec![long.clone(), exact.clone()];
        assert!(fits_game(&title, &exact, &board));
        assert!(!fits_game(&title, &long, &board));
    }

    #[test]
    fn the_channel_title_is_kept_and_the_mirror_label_is_not() {
        let mut g = game("g");
        g.away.name = "Lakeshire Gulls".into();
        g.away.abbr = "LKG".into();
        g.home.name = "Harbor Point Lanterns".into();
        g.home.abbr = "HPM".into();
        let games = vec![g];
        assert_eq!(
            channel_text_to_keep("Lakeshire vs Harbor Point", "", "Mirror HD", "", &games),
            "Lakeshire vs Harbor Point"
        );
        assert_eq!(
            channel_text_to_keep(
                "Feed 12",
                "Lakeshire vs Harbor Point",
                "Mirror HD",
                "",
                &games
            ),
            "Feed 12 Lakeshire vs Harbor Point"
        );
        assert_eq!(
            channel_text_to_keep("Feed 2", "", "Lakeshire vs Harbor Point", "", &games),
            "Lakeshire vs Harbor Point"
        );
        assert_eq!(
            channel_text_to_keep(
                "Lakeshire vs Harbor Point",
                "",
                "Harbor Network",
                "",
                &games
            ),
            "Lakeshire vs Harbor Point"
        );
        assert_eq!(
            channel_text_to_keep(
                "Live sports",
                "",
                "Harbor Network\nLakeshire vs Harbor Point",
                "",
                &[]
            ),
            "Harbor Network Lakeshire vs Harbor Point"
        );
    }

    #[test]
    fn manual_beats_auto_and_games_are_not_doubled() {
        let sources = vec![
            src("a", "Ch 4.1", None),
            src("b", "Ch 4.1 backup", None),
            src("c", "x", Some("EZN 2")),
        ];
        let games = vec![g("g1", "Ch 4.1"), g("g2", "EZN 2"), g("g3", "Ch 7.1")];
        let mut tiles: Vec<Tile> = (0..3)
            .map(|i| {
                let mut t = Tile::new(i);
                t.source_id = Some(["a", "b", "c"][i as usize].into());
                t
            })
            .collect();
        let mut manual = BTreeMap::new();
        manual.insert(2u8, "g3".to_string());
        assign_games(&mut tiles, &sources, &games, &manual);
        assert_eq!(tiles[0].game_id.as_deref(), Some("g1"));
        assert_eq!(tiles[0].matched_by.as_deref(), Some("schedule"));
        assert_eq!(tiles[1].game_id, None, "g1 already taken");
        assert_eq!(tiles[2].game_id.as_deref(), Some("g3"));
        assert_eq!(tiles[2].matched_by.as_deref(), Some("manual"));
    }

    #[test]
    fn a_final_game_is_not_auto_assigned() {
        let sources = vec![src("a", "Ch 4.1", None)];
        let mut finished = g("g1", "Ch 4.1");
        finished.status = GameStatus::Final;
        let mut tiles = vec![Tile::new(0)];
        tiles[0].source_id = Some("a".into());
        assign_games(&mut tiles, &sources, &[finished], &BTreeMap::new());
        assert_eq!(tiles[0].game_id, None);
    }

    #[test]
    fn duplicate_channels_and_the_same_game_collapse_to_one() {
        let first = src(
            "a",
            "Add-on channel · Coldwater Tech at Ironwood State",
            Some("Coldwater Tech at Ironwood State"),
        );
        let mut copy = src(
            "b",
            "Add-on channel · Coldwater Tech at Ironwood State",
            Some("Coldwater Tech at Ironwood State"),
        );
        copy.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/b.m3u8".into(),
            headers: vec![],
        };
        let mut granite = src(
            "c",
            "Add-on channel · Granite Bluff at Marrow Valley",
            Some("Granite Bluff at Marrow Valley"),
        );
        granite.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/c.m3u8".into(),
            headers: vec![],
        };
        let mut same_url = first.clone();
        same_url.id = "d".into();
        let listed = [
            first.clone(),
            copy.clone(),
            same_url.clone(),
            granite.clone(),
        ];
        // `b` is another path of the same channel, so it stays. `a` and `d` are one address.
        let drop = duplicate_source_ids(&listed, &BTreeSet::new());
        assert_eq!(drop, vec!["a".to_string()]);
        let mut playing = BTreeSet::new();
        playing.insert("a".to_string());
        let drop = duplicate_source_ids(&listed, &playing);
        assert_eq!(drop, vec!["d".to_string()]);
        assert!(is_saved_channel(
            std::slice::from_ref(&first),
            "Coldwater Tech at Ironwood State",
            &copy.kind,
        ));
        assert!(!is_saved_channel(
            std::slice::from_ref(&first),
            "Granite Bluff at Marrow Valley",
            &granite.kind,
        ));
    }

    #[test]
    fn a_new_token_on_the_same_address_is_the_same_source() {
        let mut older = src("a", "HLS stream URL · stream.example.org", None);
        older.broadcast_hint = None;
        let mut newer = older.clone();
        newer.id = "b".into();
        newer.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/live/a.m3u8?token=2".into(),
            headers: vec![],
        };
        if let SourceKind::StreamUrl { url, .. } = &mut older.kind {
            *url = "https://stream.example.org/live/a.m3u8?token=1".into();
        }
        let drop = duplicate_source_ids(&[older, newer], &BTreeSet::new());
        assert_eq!(drop, vec!["a".to_string()]);
    }

    #[test]
    fn finished_and_unmatched_addon_streams_leave_when_the_slate_has_games() {
        let live = game("g");
        let mut finished = game("old");
        finished.status = GameStatus::Final;
        finished.away = crate::model::test_support::team("GBU", "Granite Bluff");
        finished.home = crate::model::test_support::team("MVU", "Marrow Valley");
        let mut current = src(
            "now",
            "Coldwater Tech at Ironwood State",
            Some("Coldwater Tech at Ironwood State"),
        );
        current.origin = "Add-on manifest".into();
        let mut dead = src(
            "old",
            "Granite Bluff at Marrow Valley",
            Some("Granite Bluff at Marrow Valley"),
        );
        dead.origin = "Add-on manifest".into();
        dead.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/old.m3u8".into(),
            headers: vec![],
        };
        let mut leftover = src("x", "Harbor Point Classic", Some("Harbor Point Classic"));
        leftover.origin = "Add-on manifest".into();
        leftover.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/left.m3u8".into(),
            headers: vec![],
        };
        let mut watching = leftover.clone();
        watching.id = "watch".into();
        let mut pasted = src("paste", "something else", None);
        pasted.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/mine.m3u8".into(),
            headers: vec![],
        };
        let sources = [current, dead, leftover, watching, pasted];
        let mut keep = BTreeSet::new();
        keep.insert("watch".to_string());
        let games = [live, finished];
        let drop = stale_addon_ids(&sources, &games, &keep);
        assert!(drop.contains(&"old".to_string()));
        assert!(drop.contains(&"x".to_string()));
        assert!(!drop.contains(&"now".to_string()));
        assert!(!drop.contains(&"watch".to_string()));
        assert!(!drop.contains(&"paste".to_string()));
        assert!(stale_addon_ids(&sources, &[], &BTreeSet::new()).is_empty());
    }

    #[test]
    fn a_linear_network_is_not_matched_to_a_game_and_is_not_dropped() {
        let games = vec![game("1")];
        assert!(is_linear_listing("Lakeshore Sports", &games));
        assert!(is_linear_listing("Harbor Network HD", &[]));
        assert!(!is_linear_listing(
            "Coldwater Tech at Ironwood State",
            &games
        ));
        assert!(!is_linear_listing("Coldwater Tech", &games));
        assert!(!is_linear_source(
            "Coldwater Tech at Ironwood State",
            &["Harbor Network"],
            &games
        ));
        assert!(!is_linear_source(
            "Live sports",
            &["Harbor Network\nColdwater Tech vs Ironwood State"],
            &games
        ));
        assert!(is_linear_source(
            "Lakeshore Sports",
            &["Harbor Network HD"],
            &games
        ));
        let mut misfiled = src(
            "game",
            "Add-on channel · Harbor Network",
            Some("Harbor Network"),
        );
        misfiled.linear = true;
        misfiled.match_text = "Coldwater Tech vs Ironwood State".into();
        misfiled.origin = "Add-on manifest".into();
        let mut tiles = vec![Tile::new(0)];
        tiles[0].source_id = Some(misfiled.id.clone());
        assign_games(&mut tiles, &[misfiled], &games, &BTreeMap::new());
        assert!(!tiles[0].linear);
        assert_eq!(tiles[0].game_id.as_deref(), Some("1"));
        let mut channel = src(
            "ch",
            "Add-on channel · Lakeshore Sports",
            Some("Lakeshore Sports"),
        );
        channel.linear = true;
        channel.origin = "Add-on manifest".into();
        let mut tiles = vec![Tile::new(0)];
        tiles[0].source_id = Some(channel.id.clone());
        assign_games(&mut tiles, &[channel.clone()], &games, &BTreeMap::new());
        assert!(tiles[0].linear);
        assert!(tiles[0].game_id.is_none());
        assert_eq!(tiles[0].matched_by.as_deref(), Some("channel"));
        assert!(stale_addon_ids(&[channel], &games, &BTreeSet::new()).is_empty());
    }

    /// Nov 28 audit E1: "linear" is decided on every pass. A network saved while nothing was on
    /// becomes the game it carries once that game kicks off, and goes back to a channel after.
    #[test]
    fn a_network_carrying_a_live_game_becomes_that_game_and_returns_to_a_channel_after() {
        let mut network = src(
            "net",
            "Add-on channel · Harbor Network",
            Some("Harbor Network"),
        );
        network.linear = true;
        network.origin = "Add-on manifest".into();
        let mut on = g("1", "Harbor Network");
        let run = |game: &Game| {
            let mut tiles = vec![Tile::new(0)];
            tiles[0].source_id = Some(network.id.clone());
            tiles[0].linear = true;
            tiles[0].matched_by = Some("channel".into());
            assign_games(
                &mut tiles,
                std::slice::from_ref(&network),
                std::slice::from_ref(game),
                &BTreeMap::new(),
            );
            tiles.remove(0)
        };
        let t = run(&on);
        assert_eq!(t.game_id.as_deref(), Some("1"));
        assert_eq!(t.matched_by.as_deref(), Some("schedule"));
        assert!(!t.linear);
        on.status = GameStatus::Halftime;
        assert!(!run(&on).linear, "a halftime is still that game");
        // Before kickoff and after the final, the network is a channel again.
        for status in [GameStatus::Scheduled, GameStatus::Final] {
            on.status = status;
            let t = run(&on);
            assert!(t.linear, "{status:?}");
            assert!(t.game_id.is_none());
            assert_eq!(t.matched_by.as_deref(), Some("channel"));
        }
    }

    /// A stream named for the game keeps it. The network that also carries it stays a channel.
    #[test]
    fn a_game_stream_keeps_its_game_before_a_network_that_carries_it() {
        let mut network = src(
            "net",
            "Add-on channel · Harbor Network",
            Some("Harbor Network"),
        );
        network.linear = true;
        let game_stream = src(
            "game",
            "Coldwater Tech at Ironwood State",
            Some("Coldwater Tech at Ironwood State"),
        );
        let mut tiles = vec![Tile::new(0), Tile::new(1)];
        tiles[0].source_id = Some(network.id.clone());
        tiles[1].source_id = Some(game_stream.id.clone());
        let games = vec![g("1", "Harbor Network")];
        assign_games(
            &mut tiles,
            &[network, game_stream],
            &games,
            &BTreeMap::new(),
        );
        assert_eq!(tiles[1].game_id.as_deref(), Some("1"));
        assert!(!tiles[1].linear);
        assert!(tiles[0].linear);
        assert!(tiles[0].game_id.is_none());
    }

    /// A manual map on a network listing carries that game, so it is not a linear channel. When
    /// the map is cleared, the next pass makes it a channel again.
    #[test]
    fn a_manual_map_on_a_network_is_not_linear() {
        let mut network = src(
            "net",
            "Add-on channel · Lakeshore Sports",
            Some("Lakeshore Sports"),
        );
        network.linear = true;
        let games = vec![game("1")];
        let mut tiles = vec![Tile::new(0)];
        tiles[0].source_id = Some(network.id.clone());
        tiles[0].linear = true;
        let manual = BTreeMap::from([(0u8, "1".to_string())]);
        assign_games(&mut tiles, &[network.clone()], &games, &manual);
        assert_eq!(tiles[0].game_id.as_deref(), Some("1"));
        assert_eq!(tiles[0].matched_by.as_deref(), Some("manual"));
        assert!(!tiles[0].linear);
        assign_games(&mut tiles, &[network], &games, &BTreeMap::new());
        assert!(tiles[0].linear);
        assert!(tiles[0].game_id.is_none());
        // A tile with no stream is never a channel.
        let mut empty = vec![Tile::new(0)];
        empty[0].linear = true;
        assign_games(&mut empty, &[], &games, &BTreeMap::new());
        assert!(!empty[0].linear);
    }

    /// Watch on a network listing uses the same rule as Sources: a network that a game on the
    /// board names is saved as a normal stream, and a matchup mirror is opened under its matchup.
    #[test]
    fn watch_opens_a_network_that_a_game_names_as_a_normal_stream() {
        let games = vec![g("1", "Harbor Network")];
        assert_eq!(
            channel_to_open("Harbor Network", "Harbor Network HD", "", &games),
            ("Harbor Network".to_string(), false)
        );
        assert_eq!(
            channel_to_open("Harbor Network", "Harbor Network HD", "", &[]),
            ("Harbor Network".to_string(), true)
        );
        assert_eq!(
            channel_to_open(
                "Harbor Network",
                "Harbor Network",
                "Coldwater Tech vs Ironwood State",
                &[]
            ),
            ("Coldwater Tech vs Ironwood State".to_string(), false)
        );
        assert_eq!(
            channel_to_open(
                "Lakeshore Sports",
                "Coldwater Tech at Ironwood State",
                "",
                &[]
            ),
            ("Lakeshore Sports".to_string(), false)
        );
    }

    /// ez-035: a listing under a network's name can be a game's own stream. The shell checks
    /// that game's start. A network stays a network, even one a game on the board names.
    #[test]
    fn a_listing_whose_own_text_is_a_matchup_is_that_game() {
        let mut games = vec![g("1", "Harbor Network")];
        games[0].status = GameStatus::Scheduled;
        let id = |label: &str, text: &str| listing_game(label, text, &games).map(|g| g.id.as_str());
        assert_eq!(
            id("Harbor Network", "Coldwater Tech vs Ironwood State"),
            Some("1")
        );
        assert_eq!(id("Coldwater Tech at Ironwood State", ""), Some("1"));
        assert_eq!(id("Harbor Network HD", ""), None);
        assert_eq!(id("Harbor Network", "Pine Valley at Granite Bay"), None);
        games[0].status = GameStatus::Final;
        assert!(listing_game("", "Coldwater Tech vs Ironwood State", &games).is_none());
    }

    #[test]
    fn a_failed_stream_can_try_another_mirror() {
        let game = game("g");
        let first = src(
            "a",
            "Add-on channel · Coldwater Tech at Ironwood State",
            Some("Coldwater Tech at Ironwood State"),
        );
        let mut mirror = first.clone();
        mirror.id = "b".into();
        mirror.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/b.m3u8".into(),
            headers: vec![],
        };
        let mut other = src("c", "Add-on channel · Harbor Point", Some("Harbor Point"));
        other.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/c.m3u8".into(),
            headers: vec![],
        };
        let mut skip = BTreeSet::new();
        skip.insert("a".into());
        let sources = [first, mirror, other];
        let next = next_mirror(&sources, &[game], "g", &skip).unwrap();
        assert_eq!(next.id, "b");
    }

    #[test]
    fn a_mirror_has_to_be_the_same_game() {
        let mut football = game("fb");
        football.sport = Sport::ProFootball;
        football.away = crate::model::test_support::team("GBU", "Granite Bluff");
        football.home = crate::model::test_support::team("MVU", "Marrow Valley");
        let mut hockey = game("hk");
        hockey.sport = Sport::Hockey;
        hockey.away = crate::model::test_support::team("LKS", "Lakeshire");
        hockey.home = crate::model::test_support::team("ERU", "Ember Ridge");
        let games = [football.clone(), hockey.clone()];
        let mut hockey_stream = src("h", "Add-on channel · Lakeshire at Ember Ridge", None);
        hockey_stream.match_text = "Lakeshire at Ember Ridge".into();
        hockey_stream.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/hockey.m3u8".into(),
            headers: vec![],
        };
        let mut same = src(
            "b",
            "Add-on channel · Granite Bluff at Marrow Valley",
            Some("Granite Bluff at Marrow Valley"),
        );
        same.kind = SourceKind::StreamUrl {
            url: "https://stream.example.org/b.m3u8".into(),
            headers: vec![],
        };
        assert!(names_other_game(
            "Lakeshire at Ember Ridge",
            "Lakeshire at Ember Ridge",
            "fb",
            &games,
        ));
        assert!(!names_other_game("CDN", "", "fb", &games));
        assert!(!stream_fits_game(
            "Lakeshire at Ember Ridge",
            "Lakeshire at Ember Ridge",
            "Granite Bluff at Marrow Valley",
            "fb",
            &games,
        ));
        assert!(stream_fits_game(
            "CDN",
            "",
            "Granite Bluff at Marrow Valley",
            "fb",
            &games,
        ));
        let sources = [hockey_stream, same];
        let next = next_mirror(&sources, &games, "fb", &BTreeSet::new()).unwrap();
        assert_eq!(next.id, "b");
    }

    #[test]
    fn the_stream_just_opened_stays_when_the_game_is_already_showing() {
        let game = g("g", "Ch 4.1");
        let sources = [
            src("old", "Add-on channel · Coldwater Tech", None),
            src("new", "Add-on channel · Coldwater Tech", None),
        ];
        let mut first = Tile::new(0);
        first.source_id = Some("old".into());
        first.game_id = Some("g".into());
        let mut second = Tile::new(1);
        second.source_id = Some("new".into());
        second.game_id = Some("g".into());
        let tiles = [first, second];
        let games = [game];
        assert_eq!(
            extra_tiles_for_same_game(&tiles, &sources, &games, &BTreeSet::new()),
            vec![1]
        );
        let prefer = BTreeSet::from(["new".to_string()]);
        assert_eq!(
            extra_tiles_for_same_game(&tiles, &sources, &games, &prefer),
            vec![0]
        );
    }

    #[test]
    fn a_stream_title_matches_the_schools() {
        let g = crate::model::test_support::game("g");
        assert!(text_matches_game("Coldwater Tech at Ironwood State", &g));
        assert!(!text_matches_game("harbor point", &g));
    }

    #[test]
    fn delay_nudges_clamp() {
        let mut t = Tile::new(0);
        t.nudge_delay(-500);
        assert_eq!(t.delay_ms, 0);
        t.nudge_delay(6_500);
        assert_eq!(t.delay_ms, 6_500);
        t.nudge_delay(1_000_000);
        assert_eq!(t.delay_ms, MAX_STREAM_DELAY_MS);
        assert!(t.delay_locked);
        t.nudge_delay(i64::MAX);
        assert_eq!(t.delay_ms, MAX_STREAM_DELAY_MS);
    }

    #[test]
    fn a_shorter_team_name_does_not_match_inside_a_longer_one() {
        let g1 = game("g1");
        let mut g2 = game("g2");
        g2.away = crate::model::test_support::team("IRN", "Ironwood");
        g2.home = crate::model::test_support::team("HBR", "Harbor Point");
        let title = "Ironwood State at Coldwater Tech";
        assert!(text_matches_game(title, &g1));
        assert!(!text_matches_game(title, &g2));
        let mut ember = game("er");
        ember.home = crate::model::test_support::team("ER", "Ember Ridge");
        ember.away = crate::model::test_support::team("HP", "Harbor Point");
        assert!(!text_matches_game("Member Ridgeline", &ember));
    }

    #[test]
    fn a_taken_best_game_leaves_the_tile_unmapped() {
        let g1 = game("g1");
        let mut g2 = game("g2");
        g2.away = crate::model::test_support::team("IRN", "Ironwood");
        g2.home = crate::model::test_support::team("HBR", "Harbor Point");
        let games = [g1, g2];
        let mut tiles = [
            Tile {
                index: 0,
                source_id: Some("a".into()),
                ..Tile::new(0)
            },
            Tile {
                index: 1,
                source_id: Some("b".into()),
                ..Tile::new(1)
            },
        ];
        let sources = [
            src("a", "Coldwater Tech at Ironwood State", None),
            src("b", "Ironwood State at Coldwater Tech", None),
        ];
        assign_games(&mut tiles, &sources, &games, &BTreeMap::new());
        assert_eq!(tiles[0].game_id.as_deref(), Some("g1"));
        assert_eq!(tiles[1].game_id, None);
    }

    #[test]
    fn a_campus_tag_in_parentheses_picks_the_school_it_names() {
        let mut primary = game("primary");
        primary.away = crate::model::test_support::team("EBR", "Ember");
        primary.home = crate::model::test_support::team("HBR", "Harbor Point");
        let mut other = game("other");
        other.away = crate::model::test_support::team("EMC", "Ember (CW)");
        other.home = crate::model::test_support::team("IWS", "Ironwood State");
        let games = [primary.clone(), other.clone()];
        let pick = |label: &str| {
            let mut tiles = vec![Tile {
                source_id: Some("s".into()),
                ..Tile::new(0)
            }];
            assign_games(
                &mut tiles,
                &[src("s", label, None)],
                &games,
                &BTreeMap::new(),
            );
            tiles[0].game_id.clone()
        };
        // A parenthetical that no school owns still names the untagged school.
        assert_eq!(
            pick("Ember (ER) at Harbor Point").as_deref(),
            Some("primary")
        );
        assert_eq!(
            pick("Ember (CW) at Ironwood State").as_deref(),
            Some("other")
        );
        // The tag without parentheses, and a mascot after the tag, still name that campus.
        assert_eq!(pick("Ember CW at Ironwood State").as_deref(), Some("other"));
        assert_eq!(pick("Ember-ER at Harbor Point").as_deref(), Some("primary"));
        assert_eq!(pick("Ember-CW at Ironwood State").as_deref(), Some("other"));
        assert_eq!(
            pick("Ember (CW) Gulls at Ironwood State").as_deref(),
            Some("other")
        );
        // Bare name prefers the untagged school over the campus that merely starts with it.
        assert_eq!(pick("Ember at Harbor Point").as_deref(), Some("primary"));
        // Same opponent as the untagged school: the tag still wins.
        assert_eq!(pick("Ember (CW) at Harbor Point").as_deref(), Some("other"));
        assert!(fits_game(
            &src("s", "Ember (ER) at Harbor Point", None),
            &primary,
            &games
        ));
        assert!(!fits_game(
            &src("s", "Ember (CW) at Harbor Point", None),
            &primary,
            &games
        ));
        assert!(!text_matches_game("Ember (ER) at Ironwood State", &other));
        assert!(text_matches_game(
            "Coldwater Tech (HD) at Ironwood State",
            &game("g")
        ));
        // A one-word school of five letters still matches. Three letters stay on the abbreviation.
        assert!(text_matches_game("Ember", &primary));
        let mut tiny = game("tiny");
        tiny.away = crate::model::test_support::team("ELX", "Elm");
        tiny.home = crate::model::test_support::team("NRW", "Northwind");
        assert!(!text_matches_game("Elm", &tiny));
    }

    #[test]
    fn school_acronyms_match_and_one_school_is_enough_when_nothing_names_both() {
        let mut both = game("both");
        both.away = crate::model::test_support::team("CWT", "Coldwater Tech");
        both.home = crate::model::test_support::team("IWS", "Ironwood State");
        let mut one = game("one");
        one.away = crate::model::test_support::team("CWT", "Coldwater Tech");
        one.home = crate::model::test_support::team("NRW", "Northwind");
        let mut hyphen = game("hyphen");
        hyphen.away = crate::model::test_support::team("E-CW", "Ember (CW)");
        hyphen.home = crate::model::test_support::team("HBR", "Harbor Point");
        let pick = |label: &str, games: &[Game]| {
            let mut tiles = vec![Tile {
                source_id: Some("s".into()),
                ..Tile::new(0)
            }];
            assign_games(
                &mut tiles,
                &[src("s", label, None)],
                games,
                &BTreeMap::new(),
            );
            tiles[0].game_id.clone()
        };
        let board = [both.clone(), one.clone()];
        assert_eq!(pick("CT at IS", &board).as_deref(), Some("both"));
        assert_eq!(
            pick("C.W.T. at I.W.S.", &[both.clone()]).as_deref(),
            Some("both")
        );
        assert_eq!(pick("cwt at iws", &[both.clone()]).as_deref(), Some("both"));
        assert_eq!(pick("ct at is", &[both.clone()]), None);
        assert_eq!(pick("E-CW at HBR", &[hyphen]).as_deref(), Some("hyphen"));
        // The title names both schools of `one` and only one school of `both`.
        assert_eq!(pick("CT vs Northwind", &board).as_deref(), Some("one"));
        // Initials of one school are not enough, even beside "vs".
        assert_eq!(pick("CT vs Somebody", &[both.clone()]), None);
        // The feed's own abbreviation still is.
        assert_eq!(pick("CWT", &[both.clone()]).as_deref(), Some("both"));
        assert_eq!(pick("IWS at Northwind", &board).as_deref(), Some("one"));
        assert_eq!(pick("THIS IS GAMEDAY", &[both.clone()]), None);
        assert!(!fits_game(
            &src("s", "THIS IS GAMEDAY", None),
            &both,
            std::slice::from_ref(&both)
        ));
        let mut era = game("era");
        era.away = crate::model::test_support::team("EMB", "Ember Ridge Academy");
        era.home = crate::model::test_support::team("HBR", "Harbor Point");
        assert_eq!(pick("Golden Era Classics", &[era]), None);
    }

    #[test]
    fn an_alias_matches_the_long_school_name_and_the_acronym() {
        let mut g = game("usc");
        g.away = team("USC", "USC");
        g.away.aliases = vec!["Southern California".into(), "Southern Cal".into()];
        g.home = team("LAK", "Lakeshire");
        let games = vec![g.clone()];
        let (long, _) = team_name_score(&["Southern California at Lakeshire".into()], &g, &games);
        let (cal, _) = team_name_score(&["Southern Cal at Lakeshire".into()], &g, &games);
        let (short, _) = team_name_score(&["USC at Lakeshire".into()], &g, &games);
        assert!(long >= 2, "long name scored {long}");
        assert!(cal >= 2, "short alias scored {cal}");
        assert!(short >= 2, "acronym scored {short}");

        let mut full = game("full");
        full.away = team("USC", "Southern California");
        full.home = team("LAK", "Lakeshire");
        let board = vec![full.clone()];
        let (by_name, _) =
            team_name_score(&["Southern California at Lakeshire".into()], &full, &board);
        let (by_abbr, _) = team_name_score(&["USC at Lakeshire".into()], &full, &board);
        assert!(by_name >= 2, "display name scored {by_name}");
        assert!(by_abbr >= 2, "roster abbreviation scored {by_abbr}");
    }

    #[test]
    fn a_short_channel_number_does_not_match_inside_a_longer_one() {
        let mut tuner = src("s", "Ch 2", None);
        tuner.kind = SourceKind::Tuner {
            channel: "2".into(),
            name: "Ch 2".into(),
            url: "http://192.168.1.50/2".into(),
        };
        assert_eq!(match_score(&tuner, &g("1", "Ch 12")), 0);
        assert!(match_score(&tuner, &g("1", "Ch 2")) >= 2);
    }

    fn espn_team(id: &str, abbr: &str, name: &str, short: &str, location: &str) -> Team {
        let mut t = team(abbr, name);
        t.id = id.into();
        t.short_name = short.into();
        t.location = location.into();
        t
    }

    fn miami_fl_game() -> Game {
        let mut g = game("mia-ttu");
        g.away = espn_team(
            "2641",
            "TTU",
            "Texas Tech Red Raiders",
            "Texas Tech",
            "Texas Tech",
        );
        g.home = espn_team("2390", "MIA", "Miami Hurricanes", "Miami", "Miami");
        g
    }

    fn miami_oh_game() -> Game {
        let mut g = game("moh-del");
        g.away = espn_team("48", "DEL", "Delaware Blue Hens", "Delaware", "Delaware");
        g.home = espn_team(
            "193",
            "M-OH",
            "Miami (OH) RedHawks",
            "Miami OH",
            "Miami (OH)",
        );
        g
    }

    fn ohio_game() -> Game {
        let mut g = game("ohio-ndsu");
        g.away = espn_team("195", "OHIO", "Ohio Bobcats", "Ohio", "Ohio");
        g.home = espn_team(
            "2449",
            "NDSU",
            "North Dakota State Bison",
            "N Dakota St",
            "North Dakota State",
        );
        g
    }

    fn ohio_state_game() -> Game {
        let mut g = game("osu-mich");
        g.away = espn_team("130", "MICH", "Michigan Wolverines", "Michigan", "Michigan");
        g.home = espn_team(
            "194",
            "OSU",
            "Ohio State Buckeyes",
            "Ohio State",
            "Ohio State",
        );
        g
    }

    #[test]
    fn miami_fl_and_ohio_stream_titles_match_the_right_schools() {
        let fl = miami_fl_game();
        let oh = miami_oh_game();
        let bobcats = ohio_game();
        let buckeyes = ohio_state_game();
        let board = [fl.clone(), oh.clone(), bobcats.clone(), buckeyes.clone()];

        let title = "Miami (FL) vs Texas Tech";
        let blob = "Miami (FL) vs Texas Tech Miami (FL) vs Texas Tech LIVE NOW";
        assert!(
            text_matches_game(title, &fl),
            "addon title should name Miami FL, score {}",
            match_rank(&src("s", title, Some(title)), &fl, &board).points
        );
        assert!(fits_game(&src("s", blob, Some(title)), &fl, &board));
        assert!(!fits_game(&src("s", blob, Some(title)), &oh, &board));

        let oh_title = "Miami (OH) vs Delaware";
        assert!(text_matches_game(oh_title, &oh));
        assert!(fits_game(&src("s", oh_title, None), &oh, &board));
        assert!(!fits_game(&src("s", oh_title, None), &fl, &board));
        assert!(!text_matches_game(oh_title, &fl));

        assert!(text_matches_game("Miami OH vs Delaware", &oh));
        assert!(!text_matches_game("Miami OH vs Delaware", &fl));
        assert!(text_matches_game("Miami Florida vs Texas Tech", &fl));
        assert!(!text_matches_game("Miami Florida vs Texas Tech", &oh));

        assert!(fits_game(
            &src("s", "Ohio vs North Dakota State", None),
            &bobcats,
            &board
        ));
        assert!(!fits_game(
            &src("s", "Ohio vs North Dakota State", None),
            &buckeyes,
            &board
        ));
        assert!(fits_game(
            &src("s", "Ohio State vs Michigan", None),
            &buckeyes,
            &board
        ));
        assert!(!fits_game(
            &src("s", "Ohio State vs Michigan", None),
            &bobcats,
            &board
        ));
        // The campus tag has to beat a shared nickname when the other school is named too.
        assert!(!fits_game(
            &src("s", "Miami (OH) vs Texas Tech", None),
            &fl,
            &board
        ));
        assert!(!fits_game(
            &src("s", "Ohio vs Michigan", None),
            &buckeyes,
            &board
        ));
        assert!(fits_game(
            &src("s", "Ohio vs Michigan", None),
            &bobcats,
            &board
        ));

        // Tonight's board also has the Dolphins, whose location is Miami.
        let mut dolphins = game("mia-gb");
        dolphins.sport = crate::model::Sport::ProFootball;
        dolphins.away = espn_team("15", "MIA", "Miami Dolphins", "Dolphins", "Miami");
        dolphins.home = espn_team("9", "GB", "Green Bay Packers", "Packers", "Green Bay");
        let mixed = [
            fl.clone(),
            oh.clone(),
            bobcats.clone(),
            buckeyes.clone(),
            dolphins.clone(),
        ];
        assert!(fits_game(&src("s", blob, Some(title)), &fl, &mixed));
        assert!(!fits_game(&src("s", blob, Some(title)), &dolphins, &mixed));
        assert!(!fits_game(
            &src("s", "Miami (OH) vs Delaware", None),
            &fl,
            &mixed
        ));
        assert!(fits_game(
            &src("s", "Miami (OH) vs Delaware", None),
            &oh,
            &mixed
        ));
        assert!(!fits_game(
            &src("s", "Miami Heat vs Sacramento Kings", None),
            &fl,
            &mixed
        ));
        assert!(fits_game(
            &src("s", "Ohio State vs Mississippi Valley State", None),
            &buckeyes,
            &mixed
        ));
        assert!(!fits_game(
            &src("s", "Ohio State vs Mississippi Valley State", None),
            &bobcats,
            &mixed
        ));
    }

    // ---- Fight cards (ez-038) ----

    const DAY: u64 = 86_400_000;

    /// A UFC card on Paramount+ that many days from now, the main event last. A fighter's surname
    /// is everything after the first word.
    fn fights(id: &str, short: &str, days: u64, bouts: &[(&str, &str)]) -> Game {
        use crate::fight::test_support::{bout, fighter};
        let bouts = bouts.iter().enumerate().map(|(i, (a, b))| {
            let mut one = bout(&format!("{id}{i}"), crate::fight::Segment::Main);
            one.fighters = [a, b].map(|name| Fighter {
                last_name: name.split_once(' ').unwrap().1.into(),
                ..fighter(&format!("{id}{i}{name}"), name)
            });
            one
        });
        let mut g = crate::model::test_support::card_game(id, bouts.collect());
        g.starts_at = Some(days * DAY);
        g.broadcasts = vec![Broadcast {
            name: "Paramount+".into(),
        }];
        let title = format!("{short}: {}", g.matchup());
        let card = g.fight_card.as_mut().unwrap();
        (card.name, card.short_name, card.today) = (title, short.into(), days == 0);
        g
    }

    /// A numbered card two weeks away and a Fight Night tonight.
    fn cards() -> [Game; 2] {
        [
            fights(
                "336",
                "UFC 336",
                14,
                &[
                    ("Ian Machado Garry", "Raul Rosas Jr."),
                    ("Jiří Procházka", "Li Bo"),
                    ("Joshua Van", "Manel Kape"),
                ],
            ),
            fights(
                "night",
                "UFC Fight Night",
                0,
                &[
                    ("Brendan Allen", "Reinier de Ridder"),
                    ("Yair Rodriguez", "Rafa Garcia"),
                ],
            ),
        ]
    }

    #[test]
    fn a_title_names_a_card_by_its_number_or_its_fighters_and_not_by_one_surname() {
        let [numbered, night] = cards();
        for (title, on_336, on_night) in [
            ("UFC 336", 3, 0),
            ("UFC 336: Van vs. Kape", 3, 0),
            ("Joshua Van v Manel Kape 1080p", 3, 0),
            ("UFC Fight Night: Rodriguez vs. Garcia", 0, 3),
            ("Rodriguez vs Garcia | Main Card", 0, 3),
            // Another bout: typed without the marks, without "Jr.", and short of a longer surname.
            ("Prochazka vs Li Bo", 2, 0),
            ("GARRY vs ROSAS", 2, 0),
            ("Allen vs. De Ridder", 0, 2),
            // One of the main event's two, beside the promotion.
            ("UFC Van", 2, 0),
            ("UFC Fight Night Garcia", 0, 2),
            // Only the kind of card.
            ("UFC Fight Night", 0, 1),
            // One surname is anybody's, and a short one is in other words' company.
            ("Garcia", 0, 0),
            ("Allen at Garcia", 0, 0),
            ("Van Nuys News", 0, 0),
            // Another card, whoever is on it.
            ("UFC 335: Oliveira vs. Lopes", 0, 0),
            ("UFC 335 Van Kape Prelims", 3, 0),
            ("UFC 335 Garcia", 0, 0),
        ] {
            let of = |g: &Game| {
                let words = words(&plain(title));
                title_names_card(&words, &CardNames::new(g.card().unwrap()))
            };
            assert_eq!((of(&numbered), of(&night)), (on_336, on_night), "{title}");
        }
    }

    #[test]
    fn a_card_takes_a_stream_named_after_it_like_any_game() {
        let games = cards().to_vec();
        let pick = |label: &str| {
            let mut tiles = vec![Tile {
                source_id: Some("s".into()),
                ..Tile::new(0)
            }];
            let source = src("s", label, None);
            assign_games(&mut tiles, &[source], &games, &BTreeMap::new());
            tiles[0].game_id.clone()
        };
        assert_eq!(pick("UFC 336").as_deref(), Some("336"));
        assert_eq!(pick("Rodriguez vs Garcia").as_deref(), Some("night"));
        assert_eq!(pick("Prochazka vs Li Bo HD").as_deref(), Some("336"));
        assert_eq!(pick("Garcia").as_deref(), None);
    }

    #[test]
    fn a_fight_night_stream_is_for_the_next_one() {
        let night =
            |id: &str, days: u64, a: &str, b: &str| fights(id, "UFC Fight Night", days, &[(a, b)]);
        let mut games = vec![
            night("later", 28, "Cy Alder", "Di Birch"),
            night("next", 0, "Al Cedar", "Bo Dogwood"),
        ];
        let plain_name = src("s", "UFC Fight Night", None);
        let pick = |games: &[Game]| {
            Slate::new(games)
                .best(&plain_name, |_| true)
                .map(|g| g.id.clone())
        };
        assert_eq!(pick(&games).as_deref(), Some("next"));
        // The one that is on, although the other was due before it.
        games[0].status = GameStatus::InProgress;
        assert_eq!(pick(&games).as_deref(), Some("later"));
    }

    /// A card is on the board for weeks. Its network shows other things until the day.
    #[test]
    fn a_network_is_a_cards_only_on_the_day() {
        let [numbered, night] = cards();
        let network = src("p", "Paramount+ HD", Some("Paramount+"));
        assert_eq!(match_score(&network, &numbered), 0);
        assert!(match_score(&network, &night) >= 2);
        assert!(is_linear_listing(
            "Paramount+",
            std::slice::from_ref(&numbered)
        ));
        assert!(!is_linear_listing("Paramount+", &[numbered, night]));
    }

    #[test]
    fn a_far_card_alone_does_not_clear_out_the_addon_streams() {
        let [numbered, night] = cards();
        let mut addon = src("a", "Coldwater Tech at Ironwood State", None);
        addon.origin = "Add-on manifest".into();
        let mut own = src("b", "UFC 336", None);
        own.origin = "Add-on manifest".into();
        let sources = [addon, own];
        let stale = |games: &[Game]| stale_addon_ids(&sources, games, &BTreeSet::new());
        // The other boards may be down. A card is always there.
        assert!(stale(std::slice::from_ref(&numbered)).is_empty());
        assert_eq!(stale(&[numbered.clone(), night]), ["a"]);
        let other = crate::model::test_support::baseball_game("other");
        assert_eq!(stale(&[numbered, other]), ["a"]);
    }

    /// The shell and the UI do not open a listing before the start of the game it is (ez-035).
    #[test]
    fn a_listing_with_a_cards_name_is_that_card() {
        let games = cards().to_vec();
        let of = |label: &str| listing_game(label, "", &games).map(|g| g.id.as_str());
        assert_eq!(of("UFC 336"), Some("336"), "no \"vs.\" in it");
        assert_eq!(of("UFC 336: Van vs. Kape"), Some("336"));
        assert_eq!(of("PFL Lyon"), None);
        assert_eq!(of("Paramount+"), None, "a network stays a network");
        assert_eq!(
            of("UFC Fight Night"),
            None,
            "a kind of card, not one of them"
        );
    }
}
