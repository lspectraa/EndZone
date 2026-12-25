//! The UFC and PFL boards of the site API (ez-038).
//!
//! Every other board has one competition to an event. These have one for each bout, and its two
//! sides are athletes in an `order`, not teams with a home and an away. One event becomes one
//! [`Game`], and its bouts go on [`Game::fight_card`].
//!
//! What the feed's words mean for a bout is decided in [`crate::fight`], not here.

use super::{lenient_f64_opt, lenient_string, lenient_u8, skip_bad};
use crate::data::parse::{https_logo, parse_iso8601_ms};
use crate::data::DataError;
use crate::fight::{
    is_title_bout, last_name, method_of, play_word, scheduled_rounds, seconds_left, segments, Bout,
    BoutFeed, BoutPhase, BoutResult, FightCard, Fighter, Method, PlayWord, Promotion, Segment,
    ROUND_SECS,
};
use crate::model::{Broadcast, Game, Millis, Situation, Sport, Team};
use crate::session::slate_query_for;
use serde::Deserialize;

/// Neither side has colours, and neither is at home.
const NEUTRAL_COLOR: &str = "#8b95a7";

/// ESPN's stand-in for a flag it does not have.
const BLANK_FLAG: &str = "/blank.png";

const DAY_MS: Millis = 24 * 60 * 60 * 1000;

/// How far ahead the boards are asked for. Cards are one to four weeks apart, so the next one of
/// each promotion is always in it.
const DAYS_AHEAD: Millis = 35;

/// `dates=` for a fight board: from yesterday, because a card runs past midnight, to
/// [`DAYS_AHEAD`]. `today` is `YYYYMMDD`. A single day would leave the section empty on most days.
pub(super) fn card_dates(today: &str) -> Option<String> {
    let (year, month, day) = (today.get(0..4)?, today.get(4..6)?, today.get(6..8)?);
    let at = parse_iso8601_ms(&format!("{year}-{month}-{day}T00:00Z"))?;
    let first = slate_query_for(at.checked_sub(DAY_MS)?).date?;
    let last = slate_query_for(at + DAYS_AHEAD * DAY_MS).date?;
    Some(format!("{first}-{last}"))
}

pub(super) fn parse_cards(body: &str) -> Result<Vec<Game>, DataError> {
    let board: WireBoard = serde_json::from_str(body).map_err(DataError::json("MMA scoreboard"))?;
    let promotion = board.leagues.iter().find_map(|l| {
        Promotion::from_label(l.slug.as_deref().unwrap_or_default())
            .or_else(|| Promotion::from_label(l.abbreviation.as_deref().unwrap_or_default()))
    });
    Ok(board
        .events
        .into_iter()
        .filter_map(|event| event.into_game(promotion))
        .collect())
}

// ---------- wire types ----------

#[derive(Debug, Deserialize)]
struct WireBoard {
    #[serde(default, deserialize_with = "skip_bad")]
    leagues: Vec<WireLeague>,
    #[serde(default, deserialize_with = "skip_bad")]
    events: Vec<WireCard>,
}

#[derive(Debug, Deserialize)]
struct WireLeague {
    #[serde(default, deserialize_with = "lenient_string")]
    slug: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    abbreviation: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireCard {
    id: String,
    #[serde(default, deserialize_with = "lenient_string")]
    date: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    name: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    short_name: Option<String>,
    #[serde(default, deserialize_with = "skip_bad")]
    venues: Vec<WireVenue>,
    #[serde(default)]
    status: Option<WireStatus>,
    /// The bouts, the first one first.
    #[serde(default, deserialize_with = "skip_bad")]
    competitions: Vec<WireBout>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireVenue {
    #[serde(default, deserialize_with = "lenient_string")]
    full_name: Option<String>,
    #[serde(default)]
    address: Option<WireAddress>,
}

#[derive(Debug, Deserialize)]
struct WireAddress {
    #[serde(default, deserialize_with = "lenient_string")]
    city: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    state: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    country: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct WireStatus {
    /// Seconds into the round, not seconds left ([`seconds_left`]).
    #[serde(default, deserialize_with = "lenient_f64_opt")]
    clock: Option<f64>,
    #[serde(default, deserialize_with = "lenient_u8")]
    period: Option<u8>,
    #[serde(default, rename = "type")]
    kind: Option<WireStatusType>,
}

#[derive(Debug, Default, Deserialize)]
struct WireStatusType {
    #[serde(default, deserialize_with = "lenient_string")]
    name: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    state: Option<String>,
}

impl WireStatus {
    /// `type.name` and `type.state`.
    fn words(&self) -> (&str, &str) {
        let word = |of: fn(&WireStatusType) -> &Option<String>| {
            self.kind
                .as_ref()
                .and_then(|k| of(k).as_deref())
                .unwrap_or_default()
        };
        (word(|k| &k.name), word(|k| &k.state))
    }
}

#[derive(Debug, Deserialize)]
struct WireBout {
    #[serde(default, deserialize_with = "lenient_string")]
    id: Option<String>,
    /// The start of the bout's segment. The feed has no time for one bout.
    #[serde(default, deserialize_with = "lenient_string")]
    date: Option<String>,
    /// The weight class. A few PFL bouts have none.
    #[serde(default, rename = "type")]
    class: Option<WireClass>,
    #[serde(default, deserialize_with = "skip_bad")]
    competitors: Vec<WireFighter>,
    #[serde(default)]
    status: Option<WireStatus>,
    #[serde(default, deserialize_with = "skip_bad")]
    broadcasts: Vec<WireBroadcast>,
    /// The newest plays, newest first. Not on a scheduled bout, and never on a PFL one.
    #[serde(default, deserialize_with = "skip_bad")]
    details: Vec<WirePlay>,
    #[serde(default)]
    format: Option<WireFormat>,
}

#[derive(Debug, Deserialize)]
struct WireClass {
    #[serde(default, deserialize_with = "lenient_string")]
    abbreviation: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WireBroadcast {
    #[serde(default)]
    names: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct WireFormat {
    #[serde(default)]
    regulation: Option<WireRegulation>,
}

#[derive(Debug, Deserialize)]
struct WireRegulation {
    #[serde(default, deserialize_with = "lenient_u8")]
    periods: Option<u8>,
}

#[derive(Debug, Deserialize)]
struct WirePlay {
    #[serde(default, deserialize_with = "lenient_string")]
    id: Option<String>,
    #[serde(default, rename = "type")]
    kind: Option<WirePlayType>,
}

#[derive(Debug, Deserialize)]
struct WirePlayType {
    #[serde(default, deserialize_with = "lenient_string")]
    id: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    text: Option<String>,
}

impl WirePlay {
    fn type_id(&self) -> &str {
        self.kind
            .as_ref()
            .and_then(|k| k.id.as_deref())
            .unwrap_or_default()
    }

    fn word(&self) -> Option<PlayWord> {
        let text = self.kind.as_ref().and_then(|k| k.text.as_deref());
        play_word(self.type_id(), text.unwrap_or_default())
    }
}

#[derive(Debug, Deserialize)]
struct WireFighter {
    #[serde(default, deserialize_with = "lenient_string")]
    id: Option<String>,
    /// 1 is the first-named fighter. The list itself is not always in this order.
    #[serde(default, deserialize_with = "lenient_u8")]
    order: Option<u8>,
    #[serde(default)]
    winner: Option<bool>,
    #[serde(default)]
    athlete: Option<WireAthlete>,
    #[serde(default, deserialize_with = "skip_bad")]
    records: Vec<WireRecord>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireAthlete {
    #[serde(default, deserialize_with = "lenient_string")]
    display_name: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    short_name: Option<String>,
    #[serde(default)]
    flag: Option<WireFlag>,
    #[serde(default, deserialize_with = "skip_bad")]
    accolades: Vec<WireAccolade>,
}

#[derive(Debug, Deserialize)]
struct WireFlag {
    #[serde(default, deserialize_with = "lenient_string")]
    href: Option<String>,
    /// The country.
    #[serde(default, deserialize_with = "lenient_string")]
    alt: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WireAccolade {
    /// "Belt" for a champion.
    #[serde(default, rename = "type", deserialize_with = "lenient_string")]
    kind: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WireRecord {
    /// Wins, losses, draws: "37-12-0".
    #[serde(default, deserialize_with = "lenient_string")]
    summary: Option<String>,
}

// ---------- to the core's types ----------

/// Trimmed, or `None` when nothing is left.
fn text(raw: Option<String>) -> Option<String> {
    raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn start_of(date: &Option<String>) -> Option<Millis> {
    date.as_deref().and_then(parse_iso8601_ms)
}

/// "W Flyweight" is a women's bout, and a catchweight is spelled two ways.
fn weight_class(raw: Option<WireClass>) -> Option<String> {
    let class = text(raw?.abbreviation)?;
    Some(match class.strip_prefix("W ") {
        Some(rest) => format!("Women's {rest}"),
        None if class == "Catch Weight" => "Catchweight".into(),
        None => class,
    })
}

/// "T-Mobile Arena · Las Vegas, NV", "LDLC Arena · Lyon, France".
fn venue_line(venue: WireVenue) -> Option<String> {
    let place = venue.address.and_then(|a| {
        let region = text(a.state).or(text(a.country));
        match (text(a.city), region) {
            (Some(city), Some(region)) => Some(format!("{city}, {region}")),
            (city, region) => city.or(region),
        }
    });
    match (text(venue.full_name), place) {
        (Some(name), Some(place)) => Some(format!("{name} · {place}")),
        (name, place) => name.or(place),
    }
}

impl WireFighter {
    fn holds_belt(&self) -> bool {
        self.athlete.as_ref().is_some_and(|a| {
            a.accolades
                .iter()
                .any(|x| x.kind.as_deref() == Some("Belt"))
        })
    }

    fn into_fighter(self) -> Fighter {
        let athlete = self.athlete.unwrap_or_default();
        let short = text(athlete.short_name).unwrap_or_default();
        let name = text(athlete.display_name)
            .or_else(|| (!short.is_empty()).then(|| short.clone()))
            .unwrap_or_else(|| "TBD".into());
        let (flag, country) = match athlete.flag {
            Some(f) => (
                https_logo(f.href.as_deref()).filter(|href| !href.ends_with(BLANK_FLAG)),
                text(f.alt),
            ),
            None => (None, None),
        };
        Fighter {
            id: text(self.id).unwrap_or_default(),
            last_name: last_name(&name, &short),
            name,
            record: self.records.into_iter().find_map(|r| text(r.summary)),
            country,
            flag,
        }
    }
}

impl WireBout {
    /// `None` when neither fighter is announced.
    fn into_bout(mut self, segment: Segment) -> Option<Bout> {
        if self.competitors.is_empty() {
            return None;
        }
        self.competitors.sort_by_key(|c| c.order.unwrap_or(u8::MAX));
        let status = self.status.unwrap_or_default();
        let (status_name, state) = status.words();
        let round = status.period.unwrap_or(0);
        let clock = status.clock.map_or(0, |c| c.clamp(0.0, 86_400.0) as u32);
        let plays: Vec<PlayWord> = self.details.iter().filter_map(WirePlay::word).collect();
        let feed = BoutFeed {
            status_name,
            state,
            period: round,
            clock,
            plays: &plays,
        };
        let phase = feed.phase();
        let rounds = scheduled_rounds(
            self.format
                .and_then(|f| f.regulation)
                .and_then(|r| r.periods),
        );
        let winner = self
            .competitors
            .iter()
            .take(2)
            .position(|c| c.winner == Some(true))
            .and_then(|i| u8::try_from(i).ok());
        // "Fight Over" can be in before the judges are read out. The result is not, until then.
        let result =
            (phase == BoutPhase::Over && (feed.status_over() || winner.is_some())).then(|| {
                BoutResult {
                    winner,
                    method: self
                        .details
                        .iter()
                        .find_map(|d| method_of(d.type_id()))
                        // Every finished bout that went the distance has the judges' cards.
                        .or((round >= rounds && clock >= ROUND_SECS).then_some(Method::Decision)),
                    round,
                    at_secs: clock.min(ROUND_SECS),
                }
            });
        let holds_belt = self.competitors.iter().any(WireFighter::holds_belt);
        let knockdowns = self
            .details
            .iter()
            .filter(|d| d.word() == Some(PlayWord::Knockdown))
            .filter_map(|d| d.id.clone())
            .collect();
        let mut fighters = self.competitors.into_iter().map(WireFighter::into_fighter);
        let first = fighters.next()?;
        let second = fighters.next().unwrap_or_else(|| Fighter {
            id: String::new(),
            name: "TBD".into(),
            last_name: "TBD".into(),
            record: None,
            country: None,
            flag: None,
        });
        Some(Bout {
            id: self.id.unwrap_or_default(),
            segment,
            billing: None,
            fighters: [first, second],
            weight: weight_class(self.class),
            rounds,
            title: is_title_bout(rounds, holds_belt),
            starts_at: start_of(&self.date),
            phase,
            // The status can lag behind the play that starts the first round.
            round: if phase.fighting() {
                round.max(1)
            } else {
                round
            },
            clock_secs: if phase == BoutPhase::InRound {
                seconds_left(clock)
            } else {
                0
            },
            result,
            knockdowns,
        })
    }
}

impl WireCard {
    /// `None` when no bout is announced, or the promotion is not one of [`Promotion`].
    fn into_game(self, promotion: Option<Promotion>) -> Option<Game> {
        let name = text(self.name).unwrap_or_default();
        let promotion = promotion.or_else(|| {
            let first = name.split([' ', ':']).next().unwrap_or_default();
            Promotion::from_label(first)
        })?;
        let short_name = text(self.short_name).unwrap_or_else(|| match name.split_once(':') {
            Some((short, _)) => short.trim().to_string(),
            None if name.is_empty() => promotion.label().to_string(),
            None => name.clone(),
        });
        let starts: Vec<Option<Millis>> = self
            .competitions
            .iter()
            .map(|c| start_of(&c.date))
            .collect();
        // The card's start, which the pre-start gate opens at (ez-035): the earliest time the feed
        // gives. The event's own time is later than its first bout on some cards.
        let starts_at = starts
            .iter()
            .copied()
            .chain([start_of(&self.date)])
            .flatten()
            .min();
        let mut broadcasts: Vec<Broadcast> = Vec::new();
        for channel in self
            .competitions
            .iter()
            .flat_map(|c| c.broadcasts.iter().flat_map(|b| &b.names))
        {
            if !broadcasts.iter().any(|b| b.name == *channel) {
                broadcasts.push(Broadcast {
                    name: channel.clone(),
                });
            }
        }
        let mut bouts: Vec<Bout> = self
            .competitions
            .into_iter()
            .zip(segments(&starts))
            .filter_map(|(bout, segment)| bout.into_bout(segment))
            .collect();
        if let Some(main) = bouts.last_mut() {
            use_billed_names(&name, &mut main.fighters);
        }
        let card = FightCard::new(
            promotion,
            if name.is_empty() {
                short_name.clone()
            } else {
                name
            },
            short_name,
            self.venues.into_iter().find_map(venue_line),
            bouts,
        )?;
        let event = self.status.unwrap_or_default();
        let (event_name, event_state) = event.words();
        let (status, period, clock_secs) = card.roll_up(event_name, event_state);
        let [first, second] = &card.main_event()?.fighters;
        Some(Game {
            id: self.id,
            sport: Sport::Mma,
            home: corner(second, promotion),
            away: corner(first, promotion),
            home_score: 0,
            away_score: 0,
            status,
            period,
            clock_secs,
            situation: Situation::default(),
            win_prob: None,
            pregame: None,
            broadcasts,
            last_play_text: None,
            starts_at,
            baseball: None,
            season_type: None,
            note: None,
            soccer: None,
            team_stats: Vec::new(),
            league: Some(promotion.label().into()),
            matchup_info: None,
            fight_card: Some(Box::new(card)),
        })
    }
}

/// Song Yadong is "S. Yadong" in the feed's short form, and "Song" on the poster and in the card's
/// own name. The two fighters it is named after go by the name it has.
fn use_billed_names(card: &str, fighters: &mut [Fighter; 2]) {
    let Some((_, bout)) = card.rsplit_once(": ") else {
        return;
    };
    let Some((a, b)) = bout.split_once(" vs. ").or(bout.split_once(" vs ")) else {
        return;
    };
    for fighter in fighters {
        let billed = [a, b]
            .into_iter()
            .find(|name| fighter.name.split(' ').any(|word| word == *name));
        if let Some(name) = billed {
            fighter.last_name = name.to_string();
        }
    }
}

/// A main event fighter as one side of the game. The promotion is the group, so the Live board can
/// tell UFC from PFL the way it tells conferences apart.
fn corner(fighter: &Fighter, promotion: Promotion) -> Team {
    Team {
        id: fighter.id.clone(),
        abbr: fighter.last_name.clone(),
        name: fighter.name.clone(),
        color: NEUTRAL_COLOR.into(),
        rank: None,
        short_name: fighter.last_name.clone(),
        aliases: Vec::new(),
        logo: fighter.flag.clone(),
        conference: Some(promotion.label().into()),
        alternate_color: None,
        color_missing: true,
        location: String::new(),
        mascot: String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fight::Billing;
    use crate::model::GameStatus;
    use serde_json::{json, Value};

    const UFC_FINAL: &str = include_str!("../../../fixtures/espn/recorded/mma-ufc-final.json");
    const UFC_UPCOMING: &str =
        include_str!("../../../fixtures/espn/recorded/mma-ufc-upcoming.json");
    const PFL_FINAL: &str = include_str!("../../../fixtures/espn/recorded/mma-pfl-final.json");

    fn at(iso: &str) -> Option<Millis> {
        Some(parse_iso8601_ms(iso).unwrap())
    }

    fn card(games: &[Game], i: usize) -> &FightCard {
        games[i].card().expect("a card")
    }

    /// How many bouts are in each segment, in card order.
    fn split(card: &FightCard) -> [usize; 3] {
        [Segment::EarlyPrelims, Segment::Prelims, Segment::Main]
            .map(|s| card.bouts.iter().filter(|b| b.segment == s).count())
    }

    #[test]
    fn a_ufc_board_gives_one_game_for_each_card_with_every_bout() {
        let games = parse_cards(UFC_FINAL).unwrap();
        assert_eq!(games.len(), 2);
        let g = &games[1];
        assert_eq!((g.id.as_str(), g.sport), ("600061401", Sport::Mma));
        assert_eq!(g.league.as_deref(), Some("UFC"));
        assert_eq!(g.status, GameStatus::Final);
        assert_eq!((g.home_score, g.away_score), (0, 0));
        let c = card(&games, 1);
        assert_eq!(c.promotion, Promotion::Ufc);
        assert_eq!(c.name, "UFC 335: Oliveira vs. Lopes");
        assert_eq!(c.short_name, "UFC 335");
        assert_eq!(c.venue.as_deref(), Some("T-Mobile Arena · Las Vegas, NV"));
        assert_eq!(c.bouts.len(), 13);
        assert_eq!(split(c), [4, 4, 5]);
        assert_eq!(card(&games, 0).bouts.len(), 14);
        assert_eq!(split(card(&games, 0)), [0, 8, 6]);
        assert_eq!(
            card(&games, 0).venue.as_deref(),
            Some("ANB Arena · Riyadh, Saudi Arabia")
        );
        // The main event is the two sides, the first-named fighter first.
        assert_eq!(g.away.name, "Charles Oliveira");
        assert_eq!(
            (g.away.abbr.as_str(), g.away.id.as_str()),
            ("Oliveira", "2504169")
        );
        assert_eq!(g.home.name, "Diego Lopes");
        assert!(g.home.color_missing && g.away.color_missing);
        assert_eq!(g.home.color, g.away.color);
        assert_eq!(
            g.home.logo.as_deref(),
            Some("https://a.espncdn.com/i/teamlogos/countries/500/bra.png")
        );
        assert_eq!(g.home.conference.as_deref(), Some("UFC"));
        assert_eq!(
            g.broadcasts,
            [Broadcast {
                name: "Paramount+".into()
            }],
            "one entry, not one for each bout"
        );
    }

    #[test]
    fn a_bout_has_its_fighters_its_weight_and_its_result() {
        let games = parse_cards(UFC_FINAL).unwrap();
        let c = card(&games, 1);
        let main = c.main_event().unwrap();
        assert_eq!(main.billing, Some(Billing::Main));
        assert_eq!(main.matchup(), "Oliveira vs. Lopes");
        assert_eq!(main.weight.as_deref(), Some("Lightweight"));
        assert_eq!(main.rounds, 5);
        assert_eq!(main.fighters[0].record.as_deref(), Some("37-12-0"));
        assert_eq!(main.fighters[0].country.as_deref(), Some("Brazil"));
        assert_eq!(
            main.result,
            Some(BoutResult {
                winner: Some(1),
                method: Some(Method::Knockout),
                round: 1,
                at_secs: 58,
            })
        );
        assert_eq!(c.bouts[11].billing, Some(Billing::CoMain));
        assert_eq!(c.bouts[1].weight.as_deref(), Some("Women's Strawweight"));
        assert_eq!(c.bouts[4].weight.as_deref(), Some("Catchweight"));
        // The list has the second-named fighter first here, and `order` says so.
        assert_eq!(c.bouts[2].matchup(), "Wellmaker vs. Yannis");
        assert_eq!(c.bouts[2].result.as_ref().unwrap().winner, Some(1));
        // Went the distance.
        let decision = c.bouts[0].result.as_ref().unwrap();
        assert_eq!(
            (decision.method, decision.round, decision.at_secs),
            (Some(Method::Decision), 3, 300)
        );
        // Stopped by a foul: over, and nobody won.
        let stopped = c.bouts[6].result.as_ref().unwrap();
        assert_eq!((stopped.winner, stopped.method), (None, None));
        assert_eq!((stopped.round, stopped.at_secs), (2, 88));
        // A bout whose list stops at "Fight Over". The judges' cards are still read off the clock.
        let short_list = card(&games, 0).bouts[2].result.as_ref().unwrap();
        assert_eq!(short_list.method, Some(Method::Decision));
        // Two names, and a mark over a letter.
        let names: Vec<&str> = card(&games, 0)
            .bouts
            .iter()
            .flat_map(|b| b.fighters.iter().map(|f| f.last_name.as_str()))
            .collect();
        assert!(names.contains(&"Machado Garry") && names.contains(&"Rębecki"));
    }

    #[test]
    fn a_pfl_board_reads_the_same_way_without_plays() {
        let raw: Value = serde_json::from_str(PFL_FINAL).unwrap();
        for event in raw["events"].as_array().unwrap() {
            for bout in event["competitions"].as_array().unwrap() {
                assert!(bout.get("details").is_none(), "PFL sends no plays");
            }
        }
        let games = parse_cards(PFL_FINAL).unwrap();
        assert_eq!(games.len(), 2);
        assert_eq!(games[1].league.as_deref(), Some("PFL"));
        let dubai = card(&games, 0);
        let lyon = card(&games, 1);
        assert_eq!((dubai.bouts.len(), lyon.bouts.len()), (13, 14));
        assert_eq!((split(dubai), split(lyon)), ([0, 8, 5], [0, 9, 5]));
        assert_eq!(lyon.short_name, "PFL Lyon");
        assert_eq!(lyon.venue.as_deref(), Some("LDLC Arena · Lyon, France"));
        assert!(games.iter().all(|g| g.status == GameStatus::Final));
        // No play names the method, so a stoppage has none and a full distance is a decision.
        let main = lyon.main_event().unwrap();
        assert_eq!(main.matchup(), "Lapilus vs. McKee");
        let result = main.result.as_ref().unwrap();
        assert_eq!((result.winner, result.method), (Some(0), None));
        assert_eq!((result.round, result.at_secs), (1, 16));
        let decision = dubai.main_event().unwrap().result.as_ref().unwrap();
        assert_eq!(decision.method, Some(Method::Decision));
        // This one has no weight class and says 0 rounds.
        let odd = &dubai.bouts[9];
        assert_eq!(odd.matchup(), "Pettis vs. Goto");
        assert_eq!((odd.weight.as_deref(), odd.rounds), (None, 3));
        // Over at the end of the first round, not at the final bell.
        assert_eq!(dubai.bouts[8].result.as_ref().unwrap().method, None);
    }

    #[test]
    fn a_card_to_come_starts_at_the_earliest_time_it_lists() {
        let games = parse_cards(UFC_UPCOMING).unwrap();
        let fight_night = &games[0];
        assert_eq!(fight_night.status, GameStatus::Scheduled);
        assert_eq!(fight_night.starts_at, at("2027-01-16T22:00Z"));
        let c = card(&games, 0);
        assert_eq!(split(c), [0, 8, 5]);
        assert_eq!(c.bouts[0].starts_at, at("2027-01-16T22:00Z"));
        assert_eq!(c.main_event().unwrap().starts_at, at("2027-01-17T01:00Z"));
        assert!(c.bouts.iter().all(|b| b.phase == BoutPhase::Scheduled
            && b.result.is_none()
            && (b.round, b.clock_secs) == (0, 0)));
        // The event is before its first listed bout on this card, and after it on that one.
        assert_eq!(games[1].starts_at, at("2027-01-30T21:00Z"));
        let riyadh = &parse_cards(UFC_FINAL).unwrap()[0];
        assert_eq!(riyadh.starts_at, at("2026-12-05T14:50Z"));
    }

    #[test]
    fn the_main_event_goes_by_the_names_on_the_poster() {
        let named = |event: &str, name: &str, short: &str| {
            let g = edited(|e| {
                e["name"] = json!(event);
                let sides = &mut e["competitions"][12]["competitors"];
                let first = sides
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .find(|c| c["order"] == 1)
                    .unwrap();
                let athlete = &mut first["athlete"];
                athlete["displayName"] = json!(name);
                athlete["shortName"] = json!(short);
            });
            (g.away.abbr.clone(), g.matchup())
        };
        let (song, matchup) = named(
            "UFC Fight Night: Song vs. Garcia",
            "Song Yadong",
            "S. Yadong",
        );
        assert_eq!(
            (song.as_str(), matchup.as_str()),
            ("Song", "Song vs. Garcia")
        );
        // A rematch has a number after the second name, and some names have no period after "vs".
        for (event, name, short, want) in [
            (
                "UFC 326: Holloway vs. Garcia 2",
                "Max Holloway",
                "M. Holloway",
                "Holloway",
            ),
            (
                "UFC Fight Night: Gamrot vs Garcia",
                "Mateusz Gamrot",
                "M. Gamrot",
                "Gamrot",
            ),
            (
                "UFC 330: Machado Garry vs. Garcia",
                "Ian Machado Garry",
                "I. Machado Garry",
                "Machado Garry",
            ),
            ("UFC Fight Night", "Song Yadong", "S. Yadong", "Yadong"),
        ] {
            assert_eq!(named(event, name, short).0, want, "{event}");
        }
    }

    #[test]
    fn a_champion_over_five_rounds_is_a_title_bout() {
        let games = parse_cards(UFC_UPCOMING).unwrap();
        let ufc_336 = card(&games, 1);
        let titles: Vec<String> = ufc_336
            .bouts
            .iter()
            .filter(|b| b.title)
            .map(Bout::matchup)
            .collect();
        // Five rounds in the co-main too, and nobody in it holds a belt.
        assert_eq!(titles, ["Van vs. Kape"]);
        assert_eq!(ufc_336.bouts[7].rounds, 5);
        assert!(card(&games, 0).bouts.iter().all(|b| !b.title));
    }

    /// The next UFC card as captured, with its bouts edited. No live card has been captured, so
    /// what is live here is made from the words [`crate::fight`] expects.
    fn edited(edit: impl FnOnce(&mut Value)) -> Game {
        let mut board: Value = serde_json::from_str(UFC_UPCOMING).unwrap();
        edit(&mut board["events"][0]);
        parse_cards(&board.to_string()).unwrap().remove(0)
    }

    fn live(event: &mut Value, bout: usize, round: u8, clock: f64, plays: &[(&str, &str)]) {
        let b = &mut event["competitions"][bout];
        b["status"] = json!({
            "clock": clock, "period": round,
            "type": {"id": "2", "name": "STATUS_IN_PROGRESS", "state": "in"}
        });
        b["details"] = plays
            .iter()
            .enumerate()
            .map(|(i, (id, text))| {
                json!({"id": format!("{}", 900 - i), "type": {"id": id, "text": text}})
            })
            .collect();
    }

    #[test]
    fn a_live_bout_puts_the_card_in_play_with_the_time_left() {
        let g = edited(|e| {
            live(
                e,
                0,
                2,
                58.0,
                &[
                    ("17", "Knockdown"),
                    ("5", "Round Start"),
                    ("18", "Round End"),
                ],
            );
        });
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!(
            (g.period, g.clock_secs),
            (2, 242),
            "58 seconds in is 4:02 left"
        );
        let bout = g.card().unwrap().current().unwrap();
        assert_eq!(bout.matchup(), "Hughes vs. Kowalkiewicz");
        assert_eq!(bout.phase, BoutPhase::InRound);
        assert_eq!(bout.knockdowns, ["900"]);
        // The two sides are still the main event's, so the card keeps its name all night.
        assert_eq!(g.away.abbr, "Rodriguez");
    }

    #[test]
    fn walkouts_and_the_minute_between_rounds_keep_the_card_in_play() {
        let walkouts = edited(|e| live(e, 0, 0, 0.0, &[("2", "Walkout"), ("1", "Fight Open")]));
        assert_eq!(walkouts.status, GameStatus::InProgress);
        assert_eq!((walkouts.period, walkouts.clock_secs), (0, 0));
        let between = edited(|e| {
            live(e, 0, 1, 300.0, &[("18", "Round End"), ("5", "Round Start")]);
        });
        assert_eq!(between.status, GameStatus::InProgress);
        assert_eq!((between.period, between.clock_secs), (1, 0));
    }

    #[test]
    fn a_bout_that_is_over_leaves_the_card_between_bouts() {
        let g = edited(|e| {
            live(
                e,
                0,
                2,
                96.0,
                &[("20", "Unofficial Winner Submission"), ("19", "Fight Over")],
            );
        });
        assert_eq!(g.status, GameStatus::Intermission);
        let c = g.card().unwrap();
        assert_eq!(c.bouts[0].phase, BoutPhase::Over);
        assert_eq!(c.bouts[0].result, None, "nobody is named the winner yet");
        assert_eq!(c.current().unwrap().matchup(), "Asplund vs. Saricam");
        // The winner is flagged before the status is final.
        let named = edited(|e| {
            live(e, 0, 2, 96.0, &[("20", "Unofficial Winner Submission")]);
            e["competitions"][0]["competitors"][0]["winner"] = json!(true);
        });
        let result = named.card().unwrap().bouts[0].result.clone().unwrap();
        assert_eq!(
            result.winner,
            Some(1),
            "the list has the second fighter first"
        );
        assert_eq!(result.method, Some(Method::Submission));
    }

    #[test]
    fn a_status_name_nobody_has_seen_is_in_play() {
        let g = edited(|e| {
            e["competitions"][0]["status"] = json!({
                "clock": 120.0, "period": 1,
                "type": {"name": "STATUS_SOMETHING_NEW", "state": "in"}
            });
        });
        assert_eq!(g.status, GameStatus::InProgress);
        assert_eq!((g.period, g.clock_secs), (1, 180));
    }

    #[test]
    fn the_event_alone_can_say_the_card_is_on_over_or_off() {
        let event = |name: &str, state: &str| {
            edited(|e| e["status"] = json!({"type": {"name": name, "state": state}})).status
        };
        assert_eq!(event("STATUS_IN_PROGRESS", "in"), GameStatus::InProgress);
        assert_eq!(event("STATUS_FINAL", "post"), GameStatus::Final);
        assert_eq!(event("STATUS_POSTPONED", "post"), GameStatus::Postponed);
    }

    #[test]
    fn a_broken_or_empty_card_never_costs_the_others() {
        let mut board: Value = serde_json::from_str(UFC_UPCOMING).unwrap();
        let events = board["events"].as_array_mut().unwrap();
        // Announced with no bouts, then one that is not an object.
        events.push(json!({"id": "1", "name": "UFC 337", "competitions": []}));
        events.push(json!("nonsense"));
        // A bout that is not one, a bout with no fighters, and one with a single fighter.
        events[0]["competitions"][0] = json!(7);
        events[0]["competitions"][1]["competitors"] = json!([]);
        events[0]["competitions"][2]["competitors"]
            .as_array_mut()
            .unwrap()
            .remove(0);
        let games = parse_cards(&board.to_string()).unwrap();
        assert_eq!(games.len(), 2);
        let c = card(&games, 0);
        assert_eq!(c.bouts.len(), 11);
        assert_eq!(c.bouts[0].matchup(), "Garza vs. TBD");
        assert!(c.bouts[0].fighters[1].id.is_empty());

        assert!(parse_cards(r#"{"events": []}"#).unwrap().is_empty());
        assert!(parse_cards("<html>").is_err());
    }

    #[test]
    fn the_promotion_comes_from_the_board_or_the_cards_name() {
        let mut board: Value = serde_json::from_str(PFL_FINAL).unwrap();
        board.as_object_mut().unwrap().remove("leagues");
        let games = parse_cards(&board.to_string()).unwrap();
        assert_eq!(card(&games, 0).promotion, Promotion::Pfl);
        // Another promotion's card is not taken for one of these two.
        for event in board["events"].as_array_mut().unwrap() {
            event["name"] = json!("Somebody Else 12: A vs. B");
        }
        assert!(parse_cards(&board.to_string()).unwrap().is_empty());
    }

    #[test]
    fn the_boards_are_asked_for_from_yesterday_to_five_weeks_out() {
        assert_eq!(
            card_dates("20261225").as_deref(),
            Some("20261224-20270129"),
            "over the new year"
        );
        assert_eq!(card_dates("20270301").as_deref(), Some("20270228-20270405"));
        assert_eq!(card_dates(""), None);
        assert_eq!(card_dates("today"), None);
    }
}
