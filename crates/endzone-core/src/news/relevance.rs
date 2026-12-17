//! Which teams and which game a headline is about. The feed's sport tag wins
//! when a school name shows up in two sports.

use super::NewsItem;
use crate::model::{Game, GameStatus, Millis, Sport, Team};
use crate::sources::matching::{cased_words, words};

const HOUR_MS: u64 = 60 * 60 * 1000;

pub fn annotate(item: &mut NewsItem, games: &[Game], favourites: &[Team], now: Millis) {
    let tagged = item.sport;
    let mut teams = Vec::new();
    for game in games {
        if tagged.is_some_and(|s| s != game.sport) {
            continue;
        }
        consider(&mut teams, &game.home, item, Some(game.sport));
        consider(&mut teams, &game.away, item, Some(game.sport));
    }
    // A favourite here has no sport, so only the mention counts.
    for team in favourites {
        consider(&mut teams, team, item, None);
    }
    teams.truncate(4);
    if item.sport.is_none() {
        let sports: Vec<Sport> = teams
            .iter()
            .filter_map(|id| {
                games.iter().find_map(|g| {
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
    item.game_id = games.iter().find_map(|g| {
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
}

fn consider(out: &mut Vec<String>, team: &Team, item: &NewsItem, sport: Option<Sport>) {
    if out.len() >= 4 || out.iter().any(|id| id == &team.id) {
        return;
    }
    if item.sport.zip(sport).is_some_and(|(tag, s)| tag != s) {
        return;
    }
    if mentions(item, team) {
        out.push(team.id.clone());
    }
}

fn mentions(item: &NewsItem, team: &Team) -> bool {
    let text = format!("{} {}", item.headline, item.teaser.as_deref().unwrap_or(""));
    let raw = cased_words(&text);
    let lower = words(&text);
    let cats: Vec<String> = item.categories.iter().flat_map(|c| words(c)).collect();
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
                return true;
            }
            continue;
        }
        let phrase: Vec<String> = parts.iter().map(|w| w.to_ascii_lowercase()).collect();
        if contains_phrase(&lower, &phrase) || contains_phrase(&cats, &phrase) {
            return true;
        }
    }
    false
}

fn aliases(team: &Team) -> Vec<String> {
    let mut out = vec![team.name.clone(), team.abbr.clone()];
    if !team.short_name.is_empty() {
        out.push(team.short_name.clone());
    }
    out.extend(team.aliases.iter().cloned());
    out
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
}
