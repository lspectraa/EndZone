//! Which teams and which game a headline is about. The feed's sport tag wins
//! when a school name shows up in two sports.
//!
//! Every matched team lands in `item.teams` (chips, filters, the game link). The team
//! confidence rule (ez-012) then marks which of those matches are safe to draw as a logo:
//! `item.teams_confident`, a subset of `item.teams` in the same order. A match is confident
//! when at least one occurrence of one of its matched names is not inside a longer team
//! name, is not a nickname two or more teams share, and is not a common-word abbreviation.

use std::collections::{BTreeMap, BTreeSet};

use super::NewsItem;
use crate::model::{CatalogTeam, Game, GameStatus, Millis, Sport, Team};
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
    /// The mascot ("tigers"), as words joined by one space. Empty when not known.
    mascot: String,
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
            mascot: lower_words(mascot).join(" "),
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
    let mut item = clip_item(title, now);
    annotate(&mut item, games, &[], now);
    // Only a confident team may name the game: a common-word abbreviation ("MORE") or a
    // nickname two teams share is not enough (ez-012, ez-060).
    games
        .iter()
        .find_map(|g| {
            if !in_window(g, now) {
                return None;
            }
            let hit = item
                .teams_confident
                .iter()
                .any(|id| id == &g.home.id || id == &g.away.id);
            hit.then(|| g.id.clone())
        })
        .or_else(|| card_for_title(title, games, now))
}

fn clip_item(title: &str, now: Millis) -> NewsItem {
    NewsItem {
        id: String::new(),
        feed_id: String::new(),
        source: String::new(),
        builtin: false,
        headline: title.to_string(),
        teaser: None,
        author: None,
        categories: Vec::new(),
        via: None,
        at: now,
        at_from_feed: false,
        first_seen: now,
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

/// A fight card named by its event title. Fighter surnames stay out, as they do for news.
fn card_for_title(title: &str, games: &[Game], now: Millis) -> Option<String> {
    let lower = words(title);
    games.iter().find_map(|g| {
        if g.sport != crate::model::Sport::Mma || !in_window(g, now) {
            return None;
        }
        let card = g.fight_card.as_ref()?;
        let names = [card.short_name.as_str(), card.name.as_str()];
        names.iter().find_map(|name| {
            let phrase = words(name);
            (phrase.len() >= 2 && contains_phrase(&lower, &phrase)).then(|| g.id.clone())
        })
    })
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
    games: &'a [Game],
    favourites: &'a [Team],
    /// Teams per sport the confidence rule compares against: the directory and the board.
    universe: BTreeMap<Sport, Vec<KnownTeam>>,
    /// Favourites count in every sport: a favourite takes the story's sport.
    favs: Vec<KnownTeam>,
    /// Mascot → how many different teams of the sport (or favourites) have it.
    mascots: BTreeMap<Sport, BTreeMap<String, usize>>,
    /// The same count over every sport, for a favourite in an untagged story.
    mascots_any: BTreeMap<String, usize>,
}

impl<'a> Matcher<'a> {
    pub fn new(games: &'a [Game], favourites: &'a [Team], directory: &TeamDirectory) -> Self {
        let mut universe: BTreeMap<Sport, Vec<KnownTeam>> = BTreeMap::new();
        for t in &directory.teams {
            universe.entry(t.sport).or_default().push(t.clone());
        }
        for g in games.iter().filter(|g| has_news(g)) {
            let list = universe.entry(g.sport).or_default();
            list.push(KnownTeam::from_team(&g.home, g.sport));
            list.push(KnownTeam::from_team(&g.away, g.sport));
        }
        let favs: Vec<KnownTeam> = favourites
            .iter()
            .map(|f| KnownTeam::from_team(f, Sport::default()))
            .collect();
        let mascots = universe
            .iter()
            .map(|(sport, list)| (*sport, mascot_counts(list.iter().chain(&favs))))
            .collect();
        let mascots_any = mascot_counts(universe.values().flatten().chain(&favs));
        Self {
            games,
            favourites,
            universe,
            favs,
            mascots,
            mascots_any,
        }
    }

    pub fn annotate(&self, item: &mut NewsItem, now: Millis) {
        let tagged = item.sport;
        let mut found: Vec<Found<'_>> = Vec::new();
        for game in self.games.iter().filter(|g| has_news(g)) {
            if tagged.is_some_and(|s| s != game.sport) {
                continue;
            }
            consider(&mut found, &game.home, item, Some(game.sport));
            consider(&mut found, &game.away, item, Some(game.sport));
        }
        // A favourite here has no sport, so only the mention counts.
        for team in self.favourites {
            consider(&mut found, team, item, None);
        }
        found.truncate(MAX_TEAMS);
        let fields = [
            lower_words(&item.headline),
            lower_words(item.teaser.as_deref().unwrap_or("")),
        ];
        let confident: Vec<String> = found
            .iter()
            .filter(|f| self.is_confident(&fields, f, tagged))
            .map(|f| f.team.id.clone())
            .collect();
        let teams: Vec<String> = found.iter().map(|f| f.team.id.clone()).collect();
        if item.sport.is_none() {
            // Only a confident match may name the story's sport.
            let sports: Vec<Sport> = confident
                .iter()
                .filter_map(|id| {
                    self.games.iter().find_map(|g| {
                        if g.home.id == *id || g.away.id == *id {
                            Some(g.sport)
                        } else {
                            None
                        }
                    })
                })
                .collect();
            let agreed = !sports.is_empty() && sports.windows(2).all(|w| w[0] == w[1]);
            if agreed {
                item.sport = sports.first().copied();
            }
        }
        item.game_id = self.games.iter().find_map(|g| {
            if tagged.is_some_and(|s| s != g.sport) || !in_window(g, now) {
                return None;
            }
            let hit = teams.iter().any(|id| id == &g.home.id || id == &g.away.id);
            if hit {
                Some(g.id.clone())
            } else {
                None
            }
        });
        item.teams = teams;
        item.teams_confident = confident;
    }

    /// The confidence rule for one matched team (spec ez-012 §5).
    /// A favourite (no sport of its own) is judged in the story's sport, or against every
    /// sport when the story has no tag.
    fn is_confident(
        &self,
        fields: &[Vec<String>],
        found: &Found<'_>,
        tagged: Option<Sport>,
    ) -> bool {
        let empty = Vec::new();
        let (board, mascots): (Vec<&KnownTeam>, Option<&BTreeMap<String, usize>>) =
            match found.sport.or(tagged) {
                Some(sport) => (
                    self.universe.get(&sport).unwrap_or(&empty).iter().collect(),
                    self.mascots.get(&sport),
                ),
                None => (
                    self.universe.values().flatten().collect(),
                    Some(&self.mascots_any),
                ),
            };
        for alias in &found.hits {
            let parts = lower_words(alias);
            if parts.is_empty() {
                continue;
            }
            // A common word that is also the team's abbreviation.
            if *alias == found.team.abbr
                && COMMON_ABBRS
                    .iter()
                    .any(|w| w.eq_ignore_ascii_case(alias.trim()))
            {
                continue;
            }
            // A nickname two or more teams of the sport share ("Tigers").
            let key = parts.join(" ");
            if mascots
                .and_then(|m| m.get(&key))
                .is_some_and(|count| *count > 1)
            {
                continue;
            }
            let mut seen = false;
            for field in fields {
                for start in occurrences(field, &parts) {
                    seen = true;
                    let inside = board
                        .iter()
                        .copied()
                        .chain(&self.favs)
                        .filter(|o| o.id != found.team.id)
                        .any(|o| {
                            o.names
                                .iter()
                                .any(|name| covers(field, name, start, parts.len()))
                        });
                    if !inside {
                        return true;
                    }
                }
            }
            // Only the feed's category words named it: kept.
            if !seen {
                return true;
            }
        }
        false
    }
}

/// A headline can be about one of this game's sides. Not for MMA: no feed covers it, and a fighter
/// goes by a surname, so "Allen" or "Garcia" in a headline is somebody else.
fn has_news(g: &Game) -> bool {
    g.sport != Sport::Mma
}

/// Mascot → how many different teams in `teams` have it.
fn mascot_counts<'k>(teams: impl Iterator<Item = &'k KnownTeam>) -> BTreeMap<String, usize> {
    let mut ids: BTreeMap<String, BTreeSet<&str>> = BTreeMap::new();
    for t in teams.filter(|t| !t.mascot.is_empty()) {
        ids.entry(t.mascot.clone())
            .or_default()
            .insert(t.id.as_str());
    }
    ids.into_iter().map(|(m, set)| (m, set.len())).collect()
}

/// A team that matched, the sport it matched in (none for a favourite), and every name that
/// matched.
struct Found<'t> {
    team: &'t Team,
    sport: Option<Sport>,
    hits: Vec<String>,
}

fn consider<'t>(out: &mut Vec<Found<'t>>, team: &'t Team, item: &NewsItem, sport: Option<Sport>) {
    if out.len() >= MAX_TEAMS || out.iter().any(|f| f.team.id == team.id) {
        return;
    }
    if item.sport.zip(sport).is_some_and(|(tag, s)| tag != s) {
        return;
    }
    let hits = matched_names(item, team);
    if !hits.is_empty() {
        out.push(Found { team, sport, hits });
    }
}

/// The team's names that the headline, the teaser or the feed's category words carry. A
/// one-word name of three letters or fewer must appear exactly, in the same case, in the
/// text (any case in the category words).
fn matched_names(item: &NewsItem, team: &Team) -> Vec<String> {
    let text = format!("{} {}", item.headline, item.teaser.as_deref().unwrap_or(""));
    let raw = cased_words(&text);
    let lower = words(&text);
    let cats: Vec<String> = item.categories.iter().flat_map(|c| words(c)).collect();
    let mut hits = Vec::new();
    for alias in aliases(team) {
        let parts = cased_words(&alias);
        if parts.is_empty() {
            continue;
        }
        if parts.len() == 1 && parts[0].chars().count() <= 3 {
            let abbr = &parts[0];
            let exact = raw.iter().any(|w| w == abbr);
            let in_cat = cats.iter().any(|w| w.eq_ignore_ascii_case(abbr));
            if exact || in_cat {
                hits.push(alias);
            }
            continue;
        }
        let phrase: Vec<String> = parts.iter().map(|w| w.to_ascii_lowercase()).collect();
        if contains_phrase(&lower, &phrase) || contains_phrase(&cats, &phrase) {
            hits.push(alias);
        }
    }
    hits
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
fn occurrences(field: &[String], phrase: &[String]) -> Vec<usize> {
    if phrase.is_empty() || phrase.len() > field.len() {
        return Vec::new();
    }
    field
        .windows(phrase.len())
        .enumerate()
        .filter_map(|(i, w)| (w == phrase).then_some(i))
        .collect()
}

/// A longer `name` occurs in `field` around the `len` words at `start`.
fn covers(field: &[String], name: &[String], start: usize, len: usize) -> bool {
    if name.len() <= len {
        return false;
    }
    let first = (start + len).saturating_sub(name.len());
    (first..=start).any(|j| field.get(j..j + name.len()) == Some(name))
}

fn contains_phrase(words: &[String], phrase: &[String]) -> bool {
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
        assert_eq!(known.mascot, "tigers");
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
}
