//! The championship tag on a game's thumbnail (ez-053).
//!
//! A game gets the gold treatment only when it is a postseason game whose board headline names a
//! title round, or a fight card whose bout on screen is for a belt. A playoff game in an earlier
//! round is an ordinary game here.
//!
//! This is wider than the ranking's `title_round` ([`crate::ranking`]), which knows only the game
//! that decides the league: a conference final and the Final Four wear the foil too.

use crate::fight::FightCard;
use crate::model::{Game, GameStatus, SeasonType, Sport};

/// The longest tag that fits beside the status on the phone's half-width card.
pub const LABEL_MAX_CHARS: usize = 16;

/// The tag of a game as the screen shows it. `None`: an ordinary game.
///
/// `card` is the fight card on the view, so the tag belongs to the bout that is drawn: the one the
/// card is at, or the main event before the first bout and while the stream is behind the feed.
pub fn label(g: &Game, status: GameStatus, card: Option<&FightCard>) -> Option<String> {
    if let Some(card) = card {
        let started = !matches!(status, GameStatus::Scheduled | GameStatus::Postponed);
        let bout = card
            .current()
            .filter(|_| started)
            .or_else(|| card.main_event())?;
        return bout.title.then(|| tier(Sport::Mma).to_string());
    }
    if g.season() != Some(SeasonType::Postseason) {
        return None;
    }
    let note = Note::read(g.note.as_deref()?);
    let round = note.title_round(g.sport)?;
    let with_game = note.game().map(|n| format!("{round} - GM {n}"));
    Some(
        with_game
            .filter(|l| l.chars().count() <= LABEL_MAX_CHARS)
            .unwrap_or_else(|| round.to_string()),
    )
}

/// What a sport calls its title when the headline has no shorter name for the round.
fn tier(sport: Sport) -> &'static str {
    match sport {
        Sport::CollegeFootball | Sport::CollegeBasketball => "NATIONAL TITLE",
        Sport::ProFootball => "CHAMPIONSHIP",
        Sport::Basketball => "FINALS",
        Sport::Hockey | Sport::Soccer => "CUP FINAL",
        Sport::Baseball => "WORLD SERIES",
        Sport::Mma => "TITLE BOUT",
    }
}

/// The words that make a part of the headline a title round.
const TITLE_WORDS: &[&str] = &["championship", "championships", "final", "finals", "title"];

/// Rounds before the title. A headline with one of these is an ordinary playoff game, even when the
/// tournament itself is called a championship ("Men's Basketball Championship - Sweet 16").
const EARLIER_ROUNDS: &[&[&str]] = &[
    &["semi"],
    &["semis"],
    &["semifinal"],
    &["semifinals"],
    &["quarter"],
    &["quarterfinal"],
    &["quarterfinals"],
    &["region"],
    &["regional"],
    &["regionals"],
    &["sweet"],
    &["elite"],
    &["first", "four"],
    &["wild", "card"],
    &["divisional"],
    &["division", "final"],
    &["division", "finals"],
    &["play", "in"],
    &["group"],
    &["place"],
    &["consolation"],
];

/// A national title, in the words the college boards use for it.
const NATIONAL: &[&str] = &["national", "ncaa", "cfp", "playoff", "fcs"];

/// Tournaments beside the national one. Their final is nobody's national or conference title.
const SIDE_TOURNAMENTS: &[&str] = &["nit", "invitation", "invitational", "cbi", "crown"];

/// Words a college headline uses for any final. One with no others does not say whose it is.
const PLAIN: &[&str] = &[
    "basketball",
    "college",
    "football",
    "game",
    "men",
    "s",
    "the",
    "tournament",
    "women",
];

/// A board headline as words, in the parts it is written in: "NBA Finals - Game 7" is
/// `[nba finals] [game 7]`.
pub(crate) struct Note {
    parts: Vec<Vec<String>>,
}

impl Note {
    pub(crate) fn read(headline: &str) -> Self {
        let text = headline.to_lowercase().replace(['–', '—'], " - ");
        let parts = text
            .split([',', ':', '|', '·'])
            .flat_map(|p| p.split(" - "))
            .map(|p| {
                p.split(|c: char| !c.is_alphanumeric())
                    .filter(|w| !w.is_empty())
                    .map(str::to_string)
                    .collect::<Vec<_>>()
            })
            .filter(|p| !p.is_empty())
            .collect();
        Self { parts }
    }

    fn words(&self) -> impl Iterator<Item = &str> {
        self.parts.iter().flatten().map(String::as_str)
    }

    fn has_any(&self, words: &[&str]) -> bool {
        self.words().any(|w| words.contains(&w))
    }

    /// These words, side by side, in one part.
    pub(crate) fn says(&self, phrase: &[&str]) -> bool {
        self.parts.iter().any(|p| part_says(p, phrase))
    }

    /// "Game 7" is 7.
    pub(crate) fn game(&self) -> Option<u8> {
        self.parts.iter().flat_map(|p| p.windows(2)).find_map(|w| {
            let n = w[1].parse().ok().filter(|n| (1..=9).contains(n));
            n.filter(|_| w[0] == "game" || w[0] == "gm")
        })
    }

    /// The part that says which round it is: the last one, past the game number and the sponsor.
    fn round_part(&self) -> Option<&Vec<String>> {
        self.parts.iter().rev().find(|p| {
            let head = p[0].as_str();
            let numbered = matches!(head, "game" | "gm") && p.len() == 2;
            !numbered && !matches!(head, "if" | "presented")
        })
    }

    fn earlier_round(&self) -> bool {
        // "1st Round" and "Round of 64", not "Championship Round".
        let round = |p: &Vec<String>| {
            p.iter().enumerate().any(|(i, w)| {
                let title = i > 0 && TITLE_WORDS.contains(&p[i - 1].as_str());
                w == "round" && !title
            })
        };
        EARLIER_ROUNDS.iter().any(|r| self.says(r)) || self.parts.iter().any(round)
    }

    fn conference(&self) -> bool {
        // The Conference League is a competition of its own, not half of a league.
        let named = |p: &Vec<String>| {
            p.iter()
                .enumerate()
                .any(|(i, w)| w == "conference" && p.get(i + 1).is_none_or(|next| next != "league"))
        };
        self.has_any(&["afc", "nfc", "east", "eastern", "west", "western"])
            || self.parts.iter().any(named)
    }

    /// The short name of the title round the headline names. `None`: it names none.
    fn title_round(&self, sport: Sport) -> Option<&'static str> {
        let national =
            self.says(&["national", "championship"]) || self.says(&["national", "title"]);
        if self.says(&["final", "four"]) && !national {
            return Some("FINAL FOUR");
        }
        if self.earlier_round() {
            return None;
        }
        if self.says(&["super", "bowl"]) {
            return Some("SUPER BOWL");
        }
        if self.says(&["world", "series"]) {
            return Some(tier(Sport::Baseball));
        }
        if sport == Sport::Baseball {
            let pennant = self.says(&["championship", "series"]);
            if self.has_any(&["alcs"]) || (pennant && self.has_any(&["american", "al"])) {
                return Some("ALCS");
            }
            if self.has_any(&["nlcs"]) || (pennant && self.has_any(&["national", "nl"])) {
                return Some("NLCS");
            }
            // Some other league's series. The World Series it is not.
            if pennant {
                return None;
            }
        }
        if national {
            return Some(tier(Sport::CollegeFootball));
        }
        let part = self.round_part()?;
        if !part.iter().any(|w| TITLE_WORDS.contains(&w.as_str())) {
            return None;
        }
        if matches!(sport, Sport::CollegeFootball | Sport::CollegeBasketball) {
            return self.college_final();
        }
        Some(if self.conference() {
            CONFERENCE
        } else {
            tier(sport)
        })
    }

    /// A college final is the national one, or that of the conference the headline names.
    fn college_final(&self) -> Option<&'static str> {
        if self.has_any(SIDE_TOURNAMENTS) {
            return None;
        }
        let plain = self
            .words()
            .all(|w| PLAIN.contains(&w) || TITLE_WORDS.contains(&w));
        Some(if plain || self.has_any(NATIONAL) {
            tier(Sport::CollegeFootball)
        } else {
            CONFERENCE
        })
    }
}

const CONFERENCE: &str = "CONF FINAL";

fn part_says(part: &[String], phrase: &[&str]) -> bool {
    part.windows(phrase.len())
        .any(|w| w.iter().zip(phrase).all(|(a, b)| a == b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::espn::EspnAdapter;
    use crate::data::DataAdapter;
    use crate::fight::test_support::{set, six_bouts};
    use crate::fight::BoutPhase;
    use crate::model::test_support::{card_game, game};
    use crate::model::Pregame;

    fn noted(sport: Sport, season: Option<SeasonType>, note: Option<&str>) -> Option<String> {
        let g = Game {
            sport,
            season_type: season,
            note: note.map(str::to_string),
            ..game("g")
        };
        label(&g, g.status, None)
    }

    fn post(sport: Sport, note: &str) -> Option<String> {
        noted(sport, Some(SeasonType::Postseason), Some(note))
    }

    #[test]
    fn the_round_in_the_headline_becomes_a_short_tag() {
        use Sport::*;
        for (sport, note, want) in [
            (Basketball, "Finals - Game 7", "FINALS - GM 7"),
            (Basketball, "NBA Finals - Game 1", "FINALS - GM 1"),
            (Basketball, "East Finals - Game 1", "CONF FINAL"),
            (
                Basketball,
                "Western Conference Finals – Game 4",
                "CONF FINAL",
            ),
            (ProFootball, "Super Bowl", "SUPER BOWL"),
            (ProFootball, "SUPER BOWL LXI", "SUPER BOWL"),
            (ProFootball, "AFC Championship", "CONF FINAL"),
            (ProFootball, "NFC Championship Game", "CONF FINAL"),
            (Hockey, "Stanley Cup Final - Game 5", "CUP FINAL - GM 5"),
            (Hockey, "Western Conference Final - Game 2", "CONF FINAL"),
            (Baseball, "ALCS - Game 3", "ALCS - GM 3"),
            (
                Baseball,
                "National League Championship Series - Game 6",
                "NLCS - GM 6",
            ),
            (
                CollegeBasketball,
                "Men's Basketball Championship - Final Four",
                "FINAL FOUR",
            ),
            (
                CollegeBasketball,
                "Final Four - National Semifinal",
                "FINAL FOUR",
            ),
            (
                CollegeBasketball,
                "Men's Basketball Championship - National Championship",
                "NATIONAL TITLE",
            ),
            (CollegeFootball, "Big 12 Championship", "CONF FINAL"),
            (Soccer, "Eastern Conference Final", "CONF FINAL"),
        ] {
            assert_eq!(post(sport, note).as_deref(), Some(want), "{note}");
        }
    }

    #[test]
    fn a_round_with_no_short_name_takes_the_sports_own() {
        use Sport::*;
        for (sport, note, want) in [
            (
                CollegeFootball,
                "College Football Playoff National Championship Presented by a Sponsor",
                "NATIONAL TITLE",
            ),
            (CollegeFootball, "Championship Game", "NATIONAL TITLE"),
            (
                CollegeBasketball,
                "NCAA Tournament - Final",
                "NATIONAL TITLE",
            ),
            (ProFootball, "League Championship Game", "CHAMPIONSHIP"),
            (Basketball, "The Finals", "FINALS"),
            (Hockey, "Stanley Cup Final", "CUP FINAL"),
            // "WORLD SERIES - GM 2" is 19 characters.
            (Baseball, "World Series - Game 2", "WORLD SERIES"),
            (Soccer, "Champions League, Final", "CUP FINAL"),
            (Soccer, "Conference League Final", "CUP FINAL"),
        ] {
            assert_eq!(post(sport, note).as_deref(), Some(want), "{note}");
        }
    }

    #[test]
    fn an_earlier_round_is_an_ordinary_game() {
        use Sport::*;
        for (sport, note) in [
            (ProFootball, "AFC Wild Card Playoffs"),
            (ProFootball, "NFC Divisional Playoffs"),
            (Basketball, "East 1st Round - Game 2"),
            (Basketball, "West Semifinals - Game 7"),
            (Basketball, "Western Conference Semi-Finals - Game 5"),
            (Basketball, "East Play-In - 7th Place vs 8th Place"),
            (Hockey, "East 2nd Round - Game 1"),
            (Baseball, "ALDS - Game 5"),
            (Baseball, "NL Wild Card Series - Game 3"),
            (Baseball, "Atlantic League Championship Series - Game 1"),
            (
                CollegeFootball,
                "College Football Playoff Semifinal at the Harbor Bowl",
            ),
            (CollegeFootball, "Harbor Bowl"),
            // The tournament is called a championship. These rounds are not one.
            (
                CollegeBasketball,
                "Men's Basketball Championship - South Region - 1st Round",
            ),
            (
                CollegeBasketball,
                "Men's Basketball Championship - Midwest Region - Elite 8",
            ),
            (
                CollegeBasketball,
                "Men's Basketball Championship - First Four",
            ),
            (
                CollegeBasketball,
                "Women's Basketball Championship - Opening Day",
            ),
            (CollegeBasketball, "NIT - Championship"),
            (Soccer, "Round of 16"),
            (Soccer, "Quarter-Finals, 2nd Leg"),
            (Soccer, "World Cup - Third Place"),
        ] {
            assert_eq!(post(sport, note), None, "{note}");
        }
    }

    #[test]
    fn only_a_postseason_game_can_be_one() {
        let finals = Some("NBA Finals - Game 7");
        for season in [None, Some(SeasonType::Preseason), Some(SeasonType::Regular)] {
            assert_eq!(noted(Sport::Basketball, season, finals), None, "{season:?}");
        }
        let post = Some(SeasonType::Postseason);
        assert_eq!(noted(Sport::Basketball, post, None), None);
        assert_eq!(noted(Sport::Basketball, post, Some(" - ")), None);
        // The pregame row's season type counts when the board has none.
        let g = Game {
            sport: Sport::ProFootball,
            note: Some("Super Bowl LXI".into()),
            pregame: Some(Pregame {
                game_id: "g".into(),
                home_wp: 0.5,
                spread: None,
                season_type: post,
            }),
            ..game("g")
        };
        assert_eq!(label(&g, g.status, None).as_deref(), Some("SUPER BOWL"));
    }

    #[test]
    fn recorded_boards_get_the_right_tag() {
        let labels = |body: &str, sport: Sport| -> Vec<Option<String>> {
            EspnAdapter::new(true)
                .parse_scoreboard_for(body, sport)
                .unwrap()
                .iter()
                .map(|g| label(g, g.status, None))
                .collect()
        };
        assert_eq!(
            labels(
                include_str!("../fixtures/espn/recorded/baseball.json"),
                Sport::Baseball
            ),
            [Some("WORLD SERIES".to_string())]
        );
        // Conference title games are regular-season games on this feed.
        let cfb = labels(
            include_str!("../fixtures/espn/recorded/college-football.json"),
            Sport::CollegeFootball,
        );
        assert!(!cfb.is_empty() && cfb.iter().all(Option::is_none));
    }

    #[test]
    fn a_fight_card_is_a_title_bout_while_that_bout_is_the_one_on_screen() {
        let mut bouts = six_bouts();
        let main = bouts.len() - 1;
        bouts[main].title = true;
        let tag = |bouts: &[crate::fight::Bout], status: GameStatus, pending: bool| {
            let g = card_game("card", bouts.to_vec());
            let card = g.card().unwrap();
            let shown = if pending {
                card.unplayed()
            } else {
                card.clone()
            };
            label(&g, status, Some(&shown))
        };
        let title = Some("TITLE BOUT".to_string());
        // Before the start the card is drawn as its main event.
        assert_eq!(tag(&bouts, GameStatus::Scheduled, false), title);
        // An undercard bout is on: its two fighters are drawn, and no belt is on the line.
        set(&mut bouts[0], BoutPhase::InRound, 1, 200);
        assert_eq!(tag(&bouts, GameStatus::InProgress, false), None);
        // The stream is behind the feed, so the picture is still the card as announced.
        assert_eq!(tag(&bouts, GameStatus::InProgress, true), title);
        for over in &mut bouts[..main] {
            set(over, BoutPhase::Over, 3, 0);
        }
        set(&mut bouts[main], BoutPhase::InRound, 4, 165);
        assert_eq!(tag(&bouts, GameStatus::InProgress, false), title);
        bouts[main].title = false;
        assert_eq!(tag(&bouts, GameStatus::InProgress, false), None);
    }

    #[test]
    fn no_tag_is_longer_than_the_phone_has_room_for() {
        let words = [
            "Super Bowl",
            "World Series",
            "Finals",
            "Stanley Cup Final",
            "East Finals",
            "ALCS",
            "NLCS",
            "Final Four",
            "National Championship",
            "Championship",
        ];
        for sport in [
            Sport::CollegeFootball,
            Sport::ProFootball,
            Sport::Basketball,
            Sport::CollegeBasketball,
            Sport::Hockey,
            Sport::Baseball,
            Sport::Soccer,
        ] {
            assert!(tier(sport).len() <= LABEL_MAX_CHARS);
            for word in words {
                for note in [word.to_string(), format!("{word} - Game 7")] {
                    let Some(tag) = post(sport, &note) else {
                        // A pennant series is baseball's alone.
                        assert!(note.contains("LCS") && sport != Sport::Baseball, "{note}");
                        continue;
                    };
                    assert!(tag.chars().count() <= LABEL_MAX_CHARS, "{tag}");
                    assert_eq!(tag, tag.to_uppercase());
                }
            }
        }
    }
}
