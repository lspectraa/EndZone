//! The recorded answers are in `fixtures/espn/recorded/playoffs`. Nothing here touches a network.

use super::*;
use crate::bracket::{Comes, Matchup, Slot};
use crate::data::espn::EspnAdapter;
use crate::data::DataAdapter;

macro_rules! recorded {
    ($name:literal) => {
        include_str!(concat!("../../fixtures/espn/recorded/playoffs/", $name))
    };
}

fn at(iso: &str) -> Millis {
    parse_iso8601_ms(iso).unwrap()
}

/// What the feed has for one sport.
#[derive(Clone, Copy)]
struct Feed {
    sport: Sport,
    now: &'static str,
    past: &'static str,
    /// Every postseason board answers with all of these.
    games: &'static str,
}

const NO_GAMES: &str = r#"{"events":[]}"#;
const NFL: Feed = Feed {
    sport: Sport::ProFootball,
    now: recorded!("nfl-standings-2026.json"),
    past: recorded!("nfl-standings-2025.json"),
    games: recorded!("nfl-games-2025.json"),
};
const NBA: Feed = Feed {
    sport: Sport::Basketball,
    now: recorded!("nba-standings-2027.json"),
    past: recorded!("nba-standings-2026.json"),
    games: recorded!("nba-games-2026.json"),
};
const NHL: Feed = Feed {
    sport: Sport::Hockey,
    now: recorded!("nhl-standings-2027.json"),
    past: recorded!("nhl-standings-2026.json"),
    games: recorded!("nhl-games-2026.json"),
};
const MLB: Feed = Feed {
    sport: Sport::Baseball,
    now: recorded!("mlb-standings-2026.json"),
    past: recorded!("mlb-standings-2026.json"),
    games: recorded!("mlb-games-2026.json"),
};
const CFB: Feed = Feed {
    sport: Sport::CollegeFootball,
    now: recorded!("college-football-rankings-2026.json"),
    past: "",
    games: include_str!("../../fixtures/espn/recorded/college-football-playoff-2026.json"),
};
const COLLEGE: Feed = Feed {
    sport: Sport::CollegeBasketball,
    now: recorded!("college-basketball-index-2027.json"),
    past: "",
    games: recorded!("college-basketball-games-2026.json"),
};

impl Feed {
    fn with_games(self, games: impl Into<String>) -> Self {
        let games: &'static str = Box::leak(games.into().into_boxed_str());
        Self { games, ..self }
    }

    /// The boards as they were at a time: what starts later is not played, and what is more than
    /// three days off is not there.
    fn back_at(self, now: &str) -> Self {
        let now = at(now);
        self.each_game(|starts, game| {
            if starts > now {
                game["status"] =
                    serde_json::json!({ "type": { "name": "STATUS_SCHEDULED", "state": "pre" } });
                for side in game["competitors"].as_array_mut().unwrap() {
                    side["score"] = "0".into();
                }
            }
            starts <= now + 3 * DAY_MS
        })
    }

    /// Change every game, or drop it.
    fn each_game(self, mut f: impl FnMut(Millis, &mut serde_json::Value) -> bool) -> Self {
        let mut board: serde_json::Value = serde_json::from_str(self.games).unwrap();
        board["events"].as_array_mut().unwrap().retain_mut(|e| {
            let starts = at(e["date"].as_str().unwrap());
            f(starts, &mut e["competitions"][0])
        });
        self.with_games(board.to_string())
    }

    fn change(self, id: &str, f: impl Fn(&mut serde_json::Value)) -> Self {
        self.each_game(|_, game| {
            if game["id"] == id {
                f(game);
            }
            true
        })
    }

    fn with_sheet(self, now: impl Into<String>) -> Self {
        let now: &'static str = Box::leak(now.into().into_boxed_str());
        Self { now, ..self }
    }

    fn answer(&self, read: &PlayoffRead) -> PlayoffAnswer {
        let record;
        let body = match read {
            PlayoffRead::Seeds(None) => self.now,
            PlayoffRead::Seeds(Some(_)) => self.past,
            PlayoffRead::Place(game) => {
                let all: Vec<serde_json::Value> =
                    serde_json::from_str(recorded!("college-basketball-matchups-2026.json"))
                        .unwrap();
                record = all.iter().find(|m| m["id"] == **game).unwrap().to_string();
                &record
            }
            _ => self.games,
        };
        EspnAdapter::new(true)
            .parse_playoffs(self.sport, read, body)
            .unwrap()
    }

    /// Open the bracket and answer everything it asks for.
    fn open(&self, now: Millis) -> PlayoffBook {
        let mut book = PlayoffBook::default();
        book.open(now, self.sport, true);
        self.serve(&mut book, now);
        book
    }

    fn serve(&self, book: &mut PlayoffBook, now: Millis) -> Vec<PlayoffRead> {
        let mut asked = Vec::new();
        loop {
            let reads: Vec<(Sport, PlayoffRead)> = book.unread().collect();
            if reads.is_empty() {
                break;
            }
            for (sport, read) in reads {
                book.learn(now, sport, read.clone(), self.answer(&read));
                asked.push(read);
            }
        }
        book.update(now, std::iter::empty());
        asked
    }

    fn view(&self, now: &str) -> PlayoffView {
        let book = self.open(at(now));
        (**book.views().last().unwrap()).clone()
    }
}

fn slot(s: &Slot) -> String {
    let who = match (&s.team, s.comes) {
        (Some(t), _) => t.abbr.clone(),
        (None, Some(Comes::Loser)) => format!("L({})", s.awaits.join("/")),
        (None, Some(Comes::LowestSeed)) => "lowest".into(),
        (None, Some(Comes::OtherWinner)) => "other".into(),
        (None, Some(Comes::OtherConference)) => "best other".into(),
        (None, None) if s.awaits.is_empty() => "?".into(),
        (None, None) => format!("W({})", s.awaits.join("/")),
    };
    let seed = s.seed.map(|n| n.to_string()).or_else(|| s.label.clone());
    let score = s.score.map(|n| n.to_string());
    [seed, Some(who), score, s.won.then(|| "*".into())]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ")
}

fn line(m: &Matchup) -> String {
    let next = m.next.as_deref().map(|n| format!(" > {n}"));
    format!(
        "{} {}| {} - {}{}",
        m.id,
        m.group
            .as_deref()
            .map(|g| format!("{g} "))
            .unwrap_or_default(),
        slot(&m.slots[0]),
        slot(&m.slots[1]),
        next.unwrap_or_default()
    )
}

/// The lines of some rounds, from 0.
fn lines(v: &PlayoffView, rounds: std::ops::Range<usize>) -> Vec<String> {
    let all = &v.bracket.as_ref().expect("a bracket").rounds[rounds];
    all.iter().flat_map(|r| &r.matchups).map(line).collect()
}

fn names(v: &PlayoffView) -> Vec<(&str, usize)> {
    let rounds = &v.bracket.as_ref().unwrap().rounds;
    rounds
        .iter()
        .map(|r| (r.name.as_str(), r.matchups.len()))
        .collect()
}

fn matchup<'a>(v: &'a PlayoffView, id: &str) -> &'a Matchup {
    let rounds = &v.bracket.as_ref().unwrap().rounds;
    let all = rounds.iter().flat_map(|r| &r.matchups);
    all.into_iter().find(|m| m.id == id).unwrap()
}

/// A game in play.
fn on(game: &mut serde_json::Value, period: u8, away: u16, home: u16) {
    game["status"] = serde_json::json!({
        "clock": 261.0, "displayClock": "4:21", "period": period,
        "type": { "name": "STATUS_IN_PROGRESS", "state": "in" },
    });
    for side in game["competitors"].as_array_mut().unwrap() {
        let score = if side["homeAway"] == "home" {
            home
        } else {
            away
        };
        side["score"] = score.to_string().into();
    }
}

/// The app's own board has this game like that.
fn shown(feed: &Feed, id: &str, f: impl Fn(&mut GameView)) -> Arc<GameView> {
    let games = EspnAdapter::new(true)
        .parse_scoreboard_for(feed.games, feed.sport)
        .unwrap();
    let game = games.into_iter().find(|g| g.id == id).unwrap();
    let mut view = GameView::as_read(Arc::new(game));
    f(&mut view);
    Arc::new(view)
}

fn only(book: &PlayoffBook) -> &PlayoffView {
    let [view] = book.views() else {
        panic!("{} views", book.views().len());
    };
    view
}

// ---------- projections ----------

#[test]
fn a_projection_seats_football_by_conference_with_a_bye_for_the_first_seed() {
    let v = NFL.view("2027-01-01T20:00Z");
    assert_eq!(
        (v.state, v.projected, v.season.as_str()),
        (PlayoffState::Ready, Some(SeedSource::Standings), "2026")
    );
    // The standings say nothing of when they were worked out, so it is when they were read.
    assert_eq!(v.as_of, Some(at("2027-01-01T20:00Z")));
    assert!(!v.off_season && !v.partial);
    assert_eq!(
        names(&v),
        [
            ("Wild Card", 6),
            ("Divisional", 4),
            ("Conference Championships", 2),
            ("Super Bowl", 1)
        ]
    );
    assert_eq!(
        lines(&v, 0..4),
        [
            "r1-1 AFC | 4 CIN - 5 KC",
            "r1-2 AFC | 3 JAX - 6 PIT",
            "r1-3 AFC | 2 DEN - 7 NE",
            "r1-4 NFC | 4 NYG - 5 DET",
            "r1-5 NFC | 3 CAR - 6 MIN",
            "r1-6 NFC | 2 CHI - 7 SEA",
            // Who meets whom after that depends on who wins, so no line leads here.
            "r2-1 AFC | 1 BUF - lowest > r3-1",
            "r2-2 AFC | other - other > r3-1",
            "r2-3 NFC | 1 SF - lowest > r3-2",
            "r2-4 NFC | other - other > r3-2",
            "r3-1 AFC | ? - ? > r4-1",
            "r3-2 NFC | ? - ? > r4-1",
            "r4-1 | ? - ?",
        ]
    );
    let m = matchup(&v, "r1-1");
    assert_eq!(
        (m.status, &m.game_id, &m.series),
        (GameStatus::Scheduled, &None, &None)
    );
}

#[test]
fn a_projection_has_the_play_in() {
    let v = NBA.view("2027-01-01T20:00Z");
    assert_eq!(v.season, "2026-27");
    assert_eq!(
        names(&v),
        [
            ("Play-In", 6),
            ("First Round", 8),
            ("Conference Semifinals", 4),
            ("Conference Finals", 2),
            ("NBA Finals", 1)
        ]
    );
    assert_eq!(
        lines(&v, 0..2)[..3],
        [
            // The loser of 7 and 8 has another chance, against the winner of 9 and 10.
            "r1-1 East | L(NY/CLE) - W(IND/CHA) > r2-1",
            "r1-2 East | 9 IND - 10 CHA > r1-1",
            "r1-3 East | 7 NY - 8 CLE > r2-4",
        ]
    );
    assert_eq!(
        lines(&v, 1..2)[..4],
        [
            "r2-1 East | 1 BOS - W(8 seed game) > r3-1",
            "r2-2 East | 4 DET - 5 MIA > r3-1",
            "r2-3 East | 3 ATL - 6 ORL > r3-2",
            "r2-4 East | 2 PHI - W(NY/CLE) > r3-2",
        ]
    );
    let series = |id| matchup(&v, id).series.as_ref().map(|s| (s.best_of, s.game));
    assert_eq!((series("r1-1"), series("r2-1")), (None, Some((7, None))));
    assert_eq!(matchup(&v, "r1-1").site.as_deref(), Some("8 seed game"));
}

#[test]
fn a_projection_seats_hockey_by_division_and_wild_card() {
    let v = NHL.view("2027-01-01T20:00Z");
    assert_eq!(
        lines(&v, 0..1),
        [
            // Carolina leads the conference, so it meets the second wild card.
            "r1-1 East | M1 CAR - WC2 BUF > r2-1",
            "r1-2 East | M2 NJ - M3 NYR > r2-1",
            "r1-3 East | A2 FLA - A3 MTL > r2-2",
            "r1-4 East | A1 OTT - WC1 WSH > r2-2",
            "r1-5 West | P1 EDM - WC2 STL > r2-3",
            "r1-6 West | P2 VGK - P3 SJ > r2-3",
            "r1-7 West | C2 NSH - C3 COL > r2-4",
            "r1-8 West | C1 MIN - WC1 UTA > r2-4",
        ]
    );
    assert_eq!(names(&v)[3], ("Stanley Cup Final", 1));
}

#[test]
fn a_projection_gives_baseballs_two_best_division_winners_a_bye() {
    let v = MLB.view("2026-08-01T20:00Z");
    assert_eq!(
        lines(&v, 0..2)[..6],
        [
            "r1-1 AL | 4 NYY - 5 BOS > r2-1",
            "r1-2 AL | 3 HOU - 6 CHW > r2-2",
            "r1-3 NL | 4 SD - 5 CHC > r2-3",
            "r1-4 NL | 3 ATL - 6 PHI > r2-4",
            "r2-1 AL | 1 TB - W(NYY/BOS) > r3-1",
            "r2-2 AL | 2 CLE - W(HOU/CHW) > r3-1",
        ]
    );
    let best_of = |id| matchup(&v, id).series.as_ref().unwrap().best_of;
    assert_eq!(["r1-1", "r2-1", "r3-1", "r4-1"].map(best_of), [3, 5, 7, 7]);
}

/// The ranking with other conferences in it: each pair is a place and its new conference.
fn ranked(change: &[(usize, &str)]) -> Feed {
    let mut all: serde_json::Value = serde_json::from_str(CFB.now).unwrap();
    for (place, conference) in change {
        all["rankings"][0]["ranks"][place - 1]["team"]["groups"]["shortName"] =
            (*conference).into();
    }
    CFB.with_sheet(all.to_string())
}

#[test]
fn a_projected_football_playoff_keeps_a_place_for_the_other_conferences() {
    let first = |feed: Feed| {
        let v = feed.view("2026-11-20T20:00Z");
        assert_eq!(v.projected, Some(SeedSource::Committee));
        assert_eq!(
            v.as_of,
            Some(at("2026-12-06T21:44Z")),
            "the feed's own time"
        );
        lines(&v, 0..1)[0].clone()
    };
    // The ranking has none of them: the place is there, and nobody is named for it.
    assert_eq!(first(CFB), "r1-1 | 5 TEX - 12 best other > r2-1");
    // The best one goes before the twelfth, whatever its rank is.
    let boise = ranked(&[(21, "Pac-12"), (24, "Mountain West")]);
    assert_eq!(first(boise), "r1-1 | 5 TEX - 12 MISS > r2-1");
    // One that is among the twelve takes nobody's place.
    assert_eq!(
        first(ranked(&[(9, "American")])),
        "r1-1 | 5 TEX - 12 USC > r2-1"
    );

    // Until the committee has a ranking there is the writers' poll. Last year's is not one.
    let mut all: serde_json::Value = serde_json::from_str(CFB.now).unwrap();
    all["rankings"][0]["lastUpdated"] = "2026-01-20T10:00Z".into();
    let v = CFB.with_sheet(all.to_string()).view("2026-10-01T20:00Z");
    assert_eq!(v.projected, Some(SeedSource::Poll));
    assert_eq!(
        lines(&v, 0..2),
        [
            "r1-1 | 5 TEX - 12 BOIS > r2-1",
            "r1-2 | 8 IU - 9 TTU > r2-2",
            "r1-3 | 6 MIA - 11 IOWA > r2-3",
            "r1-4 | 7 TENN - 10 BYU > r2-4",
            "r2-1 | 4 WAKE - W(TEX/BOIS) > r3-1",
            "r2-2 | 1 UGA - W(IU/TTU) > r3-1",
            "r2-3 | 3 ND - W(MIA/IOWA) > r3-2",
            "r2-4 | 2 UTAH - W(TENN/BYU) > r3-2",
        ]
    );
}

#[test]
fn a_projected_tournament_deals_76_teams_over_four_regions() {
    let v = COLLEGE.view("2027-01-01T20:00Z");
    assert_eq!(
        (v.projected, v.as_of),
        (
            Some(SeedSource::ProjectedField),
            Some(at("2027-01-01T09:08Z"))
        )
    );
    assert_eq!(
        names(&v),
        [
            ("Opening Round", 12),
            ("First Round", 32),
            ("Second Round", 16),
            ("Sweet 16", 8),
            ("Elite 8", 4),
            ("Final Four", 2),
            ("National Championship", 1)
        ]
    );
    let first = lines(&v, 1..2);
    // The best first seed is across from the fourth, and the lines go there and back.
    assert_eq!(
        [0, 8, 16, 24].map(|i: usize| first[i].as_str()),
        [
            "r2-1 Region 1 | 1 LSU - W(UTM/UML) > r3-1",
            "r2-9 Region 2 | 1 IU - W(COLU/STMN) > r3-5",
            "r2-17 Region 3 | 1 TEX - W(COLG/BCU) > r3-9",
            "r2-25 Region 4 | 1 ILL - W(WRST/HOW) > r3-13",
        ]
    );
    assert_eq!(first[7], "r2-8 Region 1 | 2 UVA - 15 AKR > r3-4");
    // Six teams on the 11 line: the last four of them play for two places.
    let opening = lines(&v, 0..1);
    let elevens: Vec<&String> = opening.iter().filter(|l| l.contains("| 11 ")).collect();
    assert_eq!(
        elevens,
        [
            "r1-5 Region 2 | 11 BAY - 11 IOWA > r2-13",
            "r1-11 Region 4 | 11 BYU - 11 SYR > r2-29"
        ]
    );
    // Every team once, and the four that are out are not there.
    let mut teams: Vec<&str> = v.bracket.as_ref().unwrap().rounds[..2]
        .iter()
        .flat_map(|r| &r.matchups)
        .flat_map(|m| &m.slots)
        .filter_map(|s| s.team.as_ref().map(|t| t.abbr.as_str()))
        .collect();
    teams.sort_unstable();
    teams.dedup();
    assert_eq!(teams.len(), 76);
    assert!(!teams.contains(&"NEV"));
}

#[test]
fn seeds_with_a_hole_are_no_projection() {
    // Two teams on one seed, so there is no 7.
    let holed = NFL.now.replacen(
        r#""playoffSeed","value":7.0"#,
        r#""playoffSeed","value":8.0"#,
        1,
    );
    assert_eq!(
        NFL.with_sheet(holed).view("2027-01-01T20:00Z").state,
        PlayoffState::None
    );
    // A line of the tournament with three teams on it.
    let mut index: serde_json::Value = serde_json::from_str(COLLEGE.now).unwrap();
    index["teams"].as_array_mut().unwrap().remove(0);
    assert_eq!(
        COLLEGE
            .with_sheet(index.to_string())
            .view("2027-01-01T20:00Z")
            .state,
        PlayoffState::None
    );
}

#[test]
fn a_season_nobody_has_played_in_yet_says_so() {
    let mut sheet: serde_json::Value = serde_json::from_str(NFL.now).unwrap();
    for conference in sheet["children"].as_array_mut().unwrap() {
        for division in conference["children"].as_array_mut().unwrap() {
            for entry in division["standings"]["entries"].as_array_mut().unwrap() {
                for stat in entry["stats"].as_array_mut().unwrap() {
                    if stat["name"] != "playoffSeed" {
                        stat["value"] = 0.0.into();
                    }
                }
            }
        }
    }
    let v = NFL.with_sheet(sheet.to_string()).view("2026-09-07T20:00Z");
    assert_eq!((v.state, v.bracket), (PlayoffState::Early, None));
}

// ---------- real brackets ----------

#[test]
fn football_is_drawn_again_after_the_first_round() {
    let v = NFL.view("2026-06-01T20:00Z");
    assert_eq!(
        (v.projected, v.season.as_str(), v.off_season),
        (None, "2025", true)
    );
    assert_eq!(v.as_of, None, "every game is over");
    assert_eq!(
        lines(&v, 0..4),
        [
            "r1-1 AFC | 4 PIT 6 - 5 HOU 30 * > r2-2",
            "r1-2 AFC | 3 JAX 24 - 6 BUF 27 * > r2-1",
            "r1-3 AFC | 2 NE 16 * - 7 LAC 3 > r2-2",
            "r1-4 NFC | 4 CAR 31 - 5 LAR 34 * > r2-4",
            "r1-5 NFC | 3 PHI 19 - 6 SF 23 * > r2-3",
            "r1-6 NFC | 2 CHI 31 * - 7 GB 27 > r2-4",
            "r2-1 AFC | 1 DEN 33 * - 6 BUF 30 > r3-1",
            "r2-2 AFC | 2 NE 28 * - 5 HOU 16 > r3-1",
            "r2-3 NFC | 1 SEA 41 * - 6 SF 6 > r3-2",
            "r2-4 NFC | 2 CHI 17 - 5 LAR 20 * > r3-2",
            "r3-1 AFC | 1 DEN 7 - 2 NE 10 * > r4-1",
            "r3-2 NFC | 1 SEA 31 * - 5 LAR 27 > r4-1",
            "r4-1 | 2 NE 13 - 1 SEA 29 *",
        ]
    );
}

#[test]
fn the_lowest_seed_is_known_when_the_whole_round_is_over() {
    // Sunday night: one game of the AFC is still to be played, and the NFC is through.
    let v = NFL.back_at("2026-01-12T12:00Z").view("2026-01-12T12:00Z");
    assert_eq!((v.projected, v.off_season), (None, false));
    assert_eq!(
        lines(&v, 1..2),
        [
            "r2-1 AFC | 1 DEN - lowest > r3-1",
            "r2-2 AFC | other - other > r3-1",
            "r2-3 NFC | 1 SEA - 6 SF > r3-2",
            "r2-4 NFC | 2 CHI - 5 LAR > r3-2",
        ]
    );
    assert_eq!(
        lines(&v, 0..1),
        [
            "r1-1 AFC | 4 PIT - 5 HOU",
            "r1-2 AFC | 3 JAX 24 - 6 BUF 27 *",
            "r1-3 AFC | 2 NE 16 * - 7 LAC 3",
            "r1-4 NFC | 4 CAR 31 - 5 LAR 34 * > r2-4",
            "r1-5 NFC | 3 PHI 19 - 6 SF 23 * > r2-3",
            "r1-6 NFC | 2 CHI 31 * - 7 GB 27 > r2-4",
        ]
    );
    assert_eq!(v.bracket.unwrap().current, 0);
}

#[test]
fn the_play_in_gives_its_winners_their_seeds() {
    let v = NBA.view("2026-07-20T20:00Z");
    assert_eq!(
        lines(&v, 0..1),
        [
            // Orlando was seventh or eighth before it, lost the first game and won the last.
            "r1-1 East | 8 ORL 121 * - 9 CHA 90 > r2-1",
            "r1-2 East | 9 CHA 127 * - 10 MIA 126 > r1-1",
            "r1-3 East | 7 PHI 109 * - 8 ORL 97 > r2-4",
            "r1-4 West | 7 PHX 111 * - 10 GS 96 > r2-5",
            "r1-5 West | 9 LAC 121 - 10 GS 126 * > r1-4",
            "r1-6 West | 7 PHX 110 - 8 POR 114 * > r2-8",
        ]
    );
    assert_eq!(
        lines(&v, 1..5),
        [
            "r2-1 East | 1 DET 4 * - 8 ORL 3 > r3-1",
            "r2-2 East | 4 CLE 4 * - 5 TOR 3 > r3-1",
            "r2-3 East | 3 NY 4 * - 6 ATL 2 > r3-2",
            "r2-4 East | 2 BOS 3 - 7 PHI 4 * > r3-2",
            // Phoenix lost the game for the 7 seed and plays on as the 8.
            "r2-5 West | 1 OKC 4 * - 8 PHX 0 > r3-3",
            "r2-6 West | 4 LAL 4 * - 5 HOU 2 > r3-3",
            "r2-7 West | 3 DEN 2 - 6 MIN 4 * > r3-4",
            "r2-8 West | 2 SA 4 * - 7 POR 1 > r3-4",
            "r3-1 East | 1 DET 3 - 4 CLE 4 * > r4-1",
            "r3-2 East | 3 NY 4 * - 7 PHI 0 > r4-1",
            "r3-3 West | 1 OKC 4 * - 4 LAL 0 > r4-2",
            "r3-4 West | 6 MIN 2 - 2 SA 4 * > r4-2",
            "r4-1 East | 4 CLE 0 - 3 NY 4 * > r5-1",
            "r4-2 West | 1 OKC 3 - 2 SA 4 * > r5-1",
            "r5-1 | 3 NY 4 * - 2 SA 1",
        ]
    );
    let m = matchup(&v, "r2-1");
    assert_eq!((m.status, m.clock_label.as_str()), (GameStatus::Final, ""));
    assert_eq!(m.series.as_ref().unwrap().game, None, "it is decided");
}

#[test]
fn a_series_says_which_game_is_on_and_its_score() {
    // Detroit and Orlando are in Game 5, Orlando up 3-1.
    let feed = NBA
        .back_at("2026-04-30T00:30Z")
        .change("401869416", |g| on(g, 3, 88, 91));
    let v = feed.view("2026-04-30T00:30Z");
    let m = matchup(&v, "r2-1");
    assert_eq!(line(m), "r2-1 East | 1 DET 1 - 8 ORL 3 > r3-1");
    assert_eq!(
        (m.status, m.clock_label.as_str()),
        (GameStatus::InProgress, "Q3 4:21")
    );
    assert_eq!(m.game_id.as_deref(), Some("401869416"));
    let series = m.series.as_ref().unwrap();
    assert_eq!(
        (series.game, series.points),
        (Some(5), Some([91, 88])),
        "top, bottom"
    );
    // Between two games: the next one.
    let m = matchup(&v, "r2-4");
    assert_eq!(line(m), "r2-4 East | 2 BOS 3 - 7 PHI 2 > r3-2");
    assert_eq!(
        (m.status, m.starts_at),
        (GameStatus::Scheduled, Some(at("2026-05-01T00:00Z")))
    );
    assert_eq!(m.series.as_ref().unwrap().points, None);
    assert_eq!(m.series.as_ref().unwrap().game, Some(6));
    // The next round has no teams yet, and who it is between.
    assert_eq!(
        line(matchup(&v, "r3-1")),
        "r3-1 East | W(DET/ORL) - W(CLE/TOR) > r4-1"
    );
    assert_eq!(v.bracket.as_ref().unwrap().current, 1);
    assert_eq!(v.as_of, Some(at("2026-04-30T00:30Z")));
}

#[test]
fn a_series_whose_next_game_is_not_on_the_schedule_has_no_time() {
    let feed = NBA.back_at("2026-04-29T12:00Z").each_game(|_, g| {
        // Nothing of Boston's after Game 5.
        !["401869410", "401869412"].contains(&g["id"].as_str().unwrap())
    });
    let v = feed.view("2026-04-29T12:00Z");
    let m = matchup(&v, "r2-4");
    assert_eq!(line(m), "r2-4 East | 2 BOS 3 - 7 PHI 2 > r3-2");
    assert_eq!((m.status, m.starts_at), (GameStatus::Scheduled, None));
    assert_eq!(m.series.as_ref().unwrap().game, None);
}

#[test]
fn hockey_and_baseball_count_wins_in_series_of_their_length() {
    let v = NHL.view("2026-07-20T20:00Z");
    assert_eq!(
        lines(&v, 0..4),
        [
            "r1-1 East | M1 CAR 4 * - WC2 OTT 0 > r2-1",
            "r1-2 East | M2 PIT 2 - M3 PHI 4 * > r2-1",
            "r1-3 East | A2 TB 3 - A3 MTL 4 * > r2-2",
            "r1-4 East | A1 BUF 4 * - WC1 BOS 2 > r2-2",
            "r1-5 West | C1 COL 4 * - WC2 LA 0 > r2-3",
            "r1-6 West | C2 DAL 2 - C3 MIN 4 * > r2-3",
            "r1-7 West | P2 EDM 2 - P3 ANA 4 * > r2-4",
            "r1-8 West | P1 VGK 4 * - WC1 UTA 2 > r2-4",
            "r2-1 East | M1 CAR 4 * - M3 PHI 0 > r3-1",
            "r2-2 East | A3 MTL 4 * - A1 BUF 3 > r3-1",
            "r2-3 West | C1 COL 4 * - C3 MIN 1 > r3-2",
            "r2-4 West | P3 ANA 2 - P1 VGK 4 * > r3-2",
            "r3-1 East | M1 CAR 4 * - A3 MTL 1 > r4-1",
            "r3-2 West | C1 COL 0 - P1 VGK 4 * > r4-1",
            "r4-1 | M1 CAR 4 * - P1 VGK 2",
        ]
    );
    // A postponed Game 4 is not a win for anyone.
    let v = MLB.view("2027-01-01T20:00Z");
    assert_eq!(
        lines(&v, 0..4),
        [
            "r1-1 AL | 4 NYY 2 * - 5 BOS 0 > r2-1",
            "r1-2 AL | 3 HOU 0 - 6 CHW 2 * > r2-2",
            "r1-3 NL | 4 SD 2 * - 5 CHC 0 > r2-3",
            "r1-4 NL | 3 ATL 2 * - 6 PHI 1 > r2-4",
            "r2-1 AL | 1 TB 3 * - 4 NYY 0 > r3-1",
            "r2-2 AL | 2 CLE 3 * - 6 CHW 2 > r3-1",
            "r2-3 NL | 1 MIL 3 * - 4 SD 1 > r3-2",
            "r2-4 NL | 2 LAD 3 * - 3 ATL 1 > r3-2",
            "r3-1 AL | 1 TB 4 * - 2 CLE 2 > r4-1",
            "r3-2 NL | 1 MIL 4 * - 2 LAD 0 > r4-1",
            "r4-1 | 1 TB 1 - 1 MIL 4 *",
        ]
    );
    assert!(v.off_season);
}

#[test]
fn the_football_playoff_is_drawn_as_on_the_boards() {
    let v = CFB.view("2027-01-02T20:00Z");
    let games = EspnAdapter::new(true)
        .parse_scoreboard_for(CFB.games, CFB.sport)
        .unwrap();
    let drawn: Vec<(Arc<Game>, Arc<GameView>)> = games
        .into_iter()
        .map(Arc::new)
        .map(|g| (g.clone(), Arc::new(GameView::as_read(g))))
        .collect();
    let mut boards = bracket::BracketBook::default();
    boards.update(0, drawn.iter().map(|(g, v)| (g, v)));
    assert_eq!(v.bracket.as_ref(), Some(&*boards.views()[0]));
    assert_eq!((v.projected, v.off_season), (None, false));
}

#[test]
fn the_college_tournament_is_drawn_from_its_own_seeds_and_regions() {
    let v = COLLEGE.view("2026-06-01T20:00Z");
    assert_eq!((v.projected, v.off_season), (None, true));
    assert_eq!(names(&v)[..2], [("First Four", 4), ("First Round", 32)]);
    let rounds = &v.bracket.as_ref().unwrap().rounds;
    let all: Vec<&Matchup> = rounds.iter().flat_map(|r| &r.matchups).collect();
    assert_eq!(all.len(), 67);
    for m in &all {
        assert!(
            m.slots
                .iter()
                .all(|s| s.team.is_some() && s.score.is_some()),
            "{}",
            line(m)
        );
        assert_eq!(m.slots.iter().filter(|s| s.won).count(), 1, "{}", line(m));
        // Every winner is in the game its line leads to.
        let winner = m.slots.iter().find(|s| s.won).unwrap();
        let team = |s: &Slot| s.team.as_ref().unwrap().id.clone();
        match &m.next {
            Some(next) => assert!(
                matchup(&v, next)
                    .slots
                    .iter()
                    .any(|s| team(s) == team(winner)),
                "{}",
                line(m)
            ),
            None => assert_eq!(m.id, "r7-1"),
        }
        // On top is the side the bracket has there: 1 over 16, 8 over 9, 5 over 12.
        if m.id.starts_with("r2-") {
            assert_eq!(m.slots[0].seed.unwrap() + m.slots[1].seed.unwrap(), 17);
        }
    }
    // The records say which two regions meet.
    let mut regions: Vec<&str> = Vec::new();
    for m in &rounds[1].matchups {
        let group = m.group.as_deref().unwrap();
        if regions.last() != Some(&group) {
            regions.push(group);
        }
    }
    assert_eq!(regions.len(), 4);
    assert_eq!(rounds[5].matchups[0].group, None, "the regions have met");
}

#[test]
fn regions_whose_order_is_not_known_have_no_line_to_the_final_four() {
    let mut book = PlayoffBook::default();
    let now = at("2026-03-29T12:00Z");
    // Before the regional finals, and no record comes.
    let feed = COLLEGE.back_at("2026-03-28T12:00Z");
    let feed = Feed {
        now: Box::leak(
            feed.now
                .replace("2026-11-01", "2025-11-01")
                .replace("2027-03-16", "2026-03-17")
                .replace(r#""year":2027"#, r#""year":2026"#)
                .replace(r#"{"id":"2""#, r#"{"id":"3""#)
                .into_boxed_str(),
        ),
        ..feed
    };
    book.open(now, feed.sport, true);
    loop {
        let reads: Vec<_> = book.unread().collect();
        if reads.is_empty() {
            break;
        }
        for (sport, read) in reads {
            match read {
                PlayoffRead::Place(_) => book.failed(sport, read),
                _ => book.learn(now, sport, read.clone(), feed.answer(&read)),
            }
        }
    }
    book.update(now, std::iter::empty());
    let v = only(&book);
    assert_eq!((v.state, v.partial), (PlayoffState::Ready, true));
    let rounds = &v.bracket.as_ref().unwrap().rounds;
    assert!(rounds[3].matchups.iter().all(|m| m.next.is_some()));
    assert!(rounds[4].matchups.iter().all(|m| m.next.is_none()));
    assert!(
        lines(v, 5..6).iter().all(|l| l.contains("| ? - ? > r7-1")),
        "{:?}",
        lines(v, 5..6)
    );
}

#[test]
fn a_pair_the_seeds_do_not_make_is_shown_without_lines() {
    // The feed has Pittsburgh's game with a team that has no place by the standings.
    let feed = NFL.change("401772976", |g| {
        for side in g["competitors"].as_array_mut().unwrap() {
            if side["homeAway"] == "away" {
                side["team"]["id"] = "99".into();
                side["team"]["abbreviation"] = "CWT".into();
            }
        }
    });
    let v = feed.view("2026-06-01T20:00Z");
    let m = matchup(&v, "r1-1");
    assert_eq!(line(m), "r1-1 AFC | CWT 30 * - 4 PIT 6");
}

// ---------- which one is shown ----------

#[test]
fn the_real_bracket_takes_over_once_its_teams_are_set() {
    // The feed's calendar has the regular season until two days after the last game.
    let eve = "2026-01-05T20:00Z";
    // The Saturday of the first round, before its first game.
    let set = NFL.with_sheet(NFL.past).back_at("2026-01-10T20:00Z");
    let unset = NFL
        .with_sheet(NFL.past)
        .with_games(recorded!("nfl-games-2026-unset.json"));
    let none = NFL.with_sheet(NFL.past).with_games(NO_GAMES);
    let half = {
        let mut kept = 0;
        set.each_game(|_, _| {
            kept += 1;
            kept <= 4
        })
    };
    let projected = |feed: &Feed, now| {
        let v = feed.view(now);
        assert_eq!(v.state, PlayoffState::Ready);
        v.projected.is_some()
    };
    assert!(
        !projected(&set, eve),
        "every first-round game has its teams"
    );
    assert!(projected(&unset, eve) && projected(&none, eve) && projected(&half, eve));
    // In December the boards are not even asked.
    assert!(projected(&set, "2025-12-20T20:00Z"));
    // From the first day of the playoffs one game is enough, and until then it says "projected".
    assert!(projected(&none, "2026-01-08T20:00Z"));
    assert!(!projected(&half, "2026-01-08T20:00Z"));
    // No mix: a real bracket has no projected part.
    let v = half.view("2026-01-08T20:00Z");
    assert_eq!(
        (v.projected, v.as_of),
        (None, Some(at("2026-01-08T20:00Z")))
    );
}

#[test]
fn between_two_seasons_it_is_the_last_one_that_was_played() {
    let season = |feed: Feed, now| {
        let v = feed.view(now);
        assert_eq!(
            (v.state, v.projected, v.off_season),
            (PlayoffState::Ready, None, true)
        );
        v.season
    };
    assert_eq!(season(NFL, "2026-08-20T20:00Z"), "2025", "preseason");
    assert_eq!(season(NBA, "2026-08-20T20:00Z"), "2025-26");
    assert_eq!(season(MLB, "2027-01-01T20:00Z"), "2026");
    assert_eq!(season(CFB, "2027-05-01T20:00Z"), "2026");
    // No standings of that season, or no games: nothing is made up.
    let empty = NFL.with_games(NO_GAMES).view("2026-08-20T20:00Z");
    assert_eq!((empty.state, empty.bracket), (PlayoffState::None, None));
}

// ---------- what is read ----------

fn reads(feed: Feed, now: &str) -> Vec<PlayoffRead> {
    let mut book = PlayoffBook::default();
    book.open(at(now), feed.sport, true);
    feed.serve(&mut book, at(now))
}

#[test]
fn the_regular_season_is_one_read() {
    for feed in [NFL, NBA, NHL, COLLEGE] {
        assert_eq!(reads(feed, "2027-01-01T20:00Z"), [PlayoffRead::Seeds(None)]);
    }
    assert_eq!(reads(MLB, "2026-08-01T20:00Z"), [PlayoffRead::Seeds(None)]);
    assert_eq!(reads(CFB, "2026-11-20T20:00Z"), [PlayoffRead::Seeds(None)]);
}

#[test]
fn a_real_bracket_reads_the_boards_of_its_dates() {
    use PlayoffRead::{Day, Month, Seeds, Week};
    let week = |season, week| Week { season, week };
    assert_eq!(
        reads(NFL, "2026-06-01T20:00Z"),
        [
            Seeds(None),
            Seeds(Some(2025)),
            week(2025, 1),
            week(2025, 2),
            week(2025, 3),
            week(2025, 5)
        ]
    );
    assert_eq!(
        reads(CFB, "2027-01-02T20:00Z"),
        [Seeds(None), week(2026, 999)]
    );
    // Baseball starts at the end of September, and the calendar goes to the eleventh of November.
    assert_eq!(
        reads(MLB, "2027-01-01T20:00Z"),
        [
            Seeds(None),
            Day(2026, 9, 29),
            Day(2026, 9, 30),
            Month(2026, 10),
            Month(2026, 11)
        ]
    );
    // From the play-in on, and no further ahead than a week.
    let sheet = NBA.with_sheet(NBA.past);
    let april = reads(sheet, "2026-04-20T20:00Z");
    assert_eq!(april.len(), 1 + 15);
    assert_eq!(
        (&april[1], april.last()),
        (&Day(2026, 4, 13), Some(&Day(2026, 4, 27)))
    );
    let may = reads(sheet, "2026-04-26T20:00Z");
    assert_eq!(may.last(), Some(&Month(2026, 5)));
    assert_eq!(may.len(), 1 + 18 + 1);
    let all = reads(sheet, "2026-07-20T20:00Z");
    assert_eq!(all[all.len() - 2..], [Month(2026, 5), Month(2026, 6)]);
    // The tournament's two months, then a record for each region.
    let college = reads(COLLEGE, "2026-06-01T20:00Z");
    assert_eq!(college[..3], [Seeds(None), Month(2026, 3), Month(2026, 4)]);
    assert_eq!(college.len(), 7);
}

#[test]
fn nothing_is_read_before_it_is_opened_or_again_within_ten_minutes() {
    let mut book = PlayoffBook::default();
    assert_eq!(book.unread().count(), 0);
    let now = at("2026-05-06T20:00Z");
    let feed = NBA.with_sheet(NBA.past).back_at("2026-05-06T20:00Z");
    book.open(now, feed.sport, true);
    assert_eq!(only(&book).state, PlayoffState::Loading);
    let first = feed.serve(&mut book, now);
    assert_eq!(first.len(), 1 + 18 + 1);
    assert_eq!(only(&book).state, PlayoffState::Ready);

    // Left open for an hour: nothing in the background.
    let later = now + 60 * 60_000;
    book.update(later, std::iter::empty());
    assert_eq!(book.unread().count(), 0);
    // Closed and opened again soon after.
    book.open(now + FRESH_MS - 1, feed.sport, true);
    assert_eq!(book.unread().count(), 0);
    // Later: the seeds and the month that is on. The days of April are over and stay as they are.
    book.open(later, feed.sport, true);
    assert_eq!(
        only(&book).state,
        PlayoffState::Ready,
        "the old one is shown until then"
    );
    assert_eq!(
        feed.serve(&mut book, later),
        [PlayoffRead::Seeds(None), PlayoffRead::Month(2026, 5)]
    );
    assert_eq!(only(&book).as_of, Some(later));
}

#[test]
fn a_read_that_fails_is_said_and_asked_for_again_when_it_is_opened_again() {
    let now = at("2026-06-01T20:00Z");
    let mut book = PlayoffBook::default();
    book.open(now, NFL.sport, true);
    book.failed(NFL.sport, PlayoffRead::Seeds(None));
    book.update(now, std::iter::empty());
    assert_eq!(only(&book).state, PlayoffState::Failed);
    assert_eq!(book.unread().count(), 0, "not by itself");
    book.open(now, NFL.sport, true);
    assert_eq!(only(&book).state, PlayoffState::Loading);

    // One board of four: the bracket is there, and says that something is missing.
    let lost = PlayoffRead::Week {
        season: 2025,
        week: 3,
    };
    loop {
        let reads: Vec<_> = book.unread().collect();
        if reads.is_empty() {
            break;
        }
        for (sport, read) in reads {
            if read == lost {
                book.failed(sport, read);
            } else {
                book.learn(now, sport, read.clone(), NFL.answer(&read));
            }
        }
    }
    book.update(now, std::iter::empty());
    let v = only(&book);
    assert_eq!((v.state, v.partial), (PlayoffState::Ready, true));
    book.open(now, NFL.sport, true);
    assert_eq!(book.unread().map(|(_, r)| r).collect::<Vec<_>>(), [lost]);
    NFL.serve(&mut book, now);
    assert!(!only(&book).partial);
}

#[test]
fn without_live_data_or_a_bracket_nothing_is_read() {
    let mut book = PlayoffBook::default();
    book.open(0, Sport::Hockey, false);
    assert_eq!(only(&book).state, PlayoffState::NoFeed);
    for sport in [Sport::Soccer, Sport::Mma] {
        assert!(!sports().any(|s| s == sport));
        book.open(0, sport, true);
    }
    assert_eq!((book.unread().count(), book.views().len()), (0, 1));
}

// ---------- with the app's own boards ----------

#[test]
fn a_delayed_stream_is_not_given_away() {
    // The feed has Philadelphia through: Game 7 is over and the next round is on the schedule.
    let feed = NBA.with_sheet(NBA.past).back_at("2026-05-03T12:00Z");
    let now = at("2026-05-03T12:00Z");
    let mut book = feed.open(now);
    let pair = |book: &PlayoffBook| {
        let v = only(book);
        [line(matchup(v, "r2-4")), line(matchup(v, "r3-2"))]
    };
    let done = [
        "r2-4 East | 2 BOS 3 - 7 PHI 4 * > r3-2",
        "r3-2 East | 3 NY - 7 PHI > r4-1",
    ];
    assert_eq!(pair(&book), done);

    // On the multiview that game is still in its fourth quarter, and a minute behind the feed.
    let behind = shown(&feed, "401869412", |v| {
        v.status = GameStatus::InProgress;
        v.score_pending = true;
        (v.home_score, v.away_score) = (0, 0);
        v.clock_label = String::new();
    });
    book.update(now, [&behind].into_iter());
    assert_eq!(
        pair(&book),
        [
            "r2-4 East | 2 BOS 3 - 7 PHI 3 > r3-2",
            "r3-2 East | 3 NY - W(BOS/PHI) > r4-1",
        ]
    );
    let v = only(&book);
    let m = matchup(v, "r2-4");
    assert!(m.score_pending && m.series.as_ref().unwrap().points.is_none());
    assert_eq!(m.status, GameStatus::InProgress);

    // The stream gets there.
    let over = shown(&feed, "401869412", |_| {});
    book.update(now, [&over].into_iter());
    assert_eq!(pair(&book), done);
}

#[test]
fn a_game_on_the_boards_keeps_the_bracket_up_to_date_without_a_read() {
    let feed = NBA
        .with_sheet(NBA.past)
        .back_at("2026-04-30T00:30Z")
        .change("401869416", |g| on(g, 3, 88, 91));
    let now = at("2026-04-30T00:30Z");
    let mut book = feed.open(now);
    let was = book.views()[0].clone();
    book.update(now + 1_000, std::iter::empty());
    assert!(Arc::ptr_eq(&was, &book.views()[0]), "nothing changed");

    let scored = shown(&feed, "401869416", |v| v.home_score = 93);
    book.update(now + 2_000, [&scored].into_iter());
    let points = |book: &PlayoffBook| {
        let m = matchup(only(book), "r2-1").clone();
        m.series.unwrap().points
    };
    assert_eq!(points(&book), Some([93, 88]));
    assert_eq!(book.unread().count(), 0);
    // A game of another day that no bracket has is nobody's.
    let other = shown(&feed, "401869416", |v| v.id = "1".into());
    book.update(now + 3_000, [&other].into_iter());
    assert_eq!(points(&book), Some([93, 88]));
    // Gone from the boards: back to what was read. A game that ended stays ended.
    book.update(now + 2_000 + GONE_AFTER_MS, std::iter::empty());
    assert_eq!(points(&book), Some([91, 88]));
}

#[test]
fn a_rebuilt_engine_keeps_what_was_read() {
    use crate::engine::{Command, Engine, EngineConfig, EngineMode};
    let now = at("2027-01-01T20:00Z");
    let open = |sport: Option<Sport>| Command::OpenBracket { sport };
    let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
    engine.command(now, open(None));
    assert_eq!(engine.playoff_book().unread().count(), 0);
    engine.command(now, open(Some(NFL.sport)));
    let read = PlayoffRead::Seeds(None);
    engine.learn_playoffs(now, NFL.sport, read.clone(), Some(NFL.answer(&read)));
    let drawn = engine.tick(now).playoffs;
    assert_eq!(drawn[0].state, PlayoffState::Ready);

    let mut next = Engine::new(EngineMode::Live, EngineConfig::default());
    next.set_playoff_book(engine.playoff_book().clone());
    assert_eq!(next.tick(now + 1_000).playoffs, drawn);
    assert_eq!(next.playoff_book().unread().count(), 0);

    let mut demo = Engine::new(EngineMode::Demo, EngineConfig::default());
    demo.command(0, open(Some(NFL.sport)));
    assert_eq!(demo.tick(0).playoffs[0].state, PlayoffState::NoFeed);
}

#[test]
fn the_football_playoff_on_the_boards_is_not_read_again() {
    use crate::engine::{Command, Engine, EngineConfig, EngineMode};
    let now = at("2027-01-01T20:00Z");
    let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
    let games = EspnAdapter::new(true).parse_scoreboard(CFB.games).unwrap();
    engine.ingest_scoreboard(now, games);
    engine.tick(now);
    let sport = Some(Sport::CollegeFootball);
    engine.command(now, Command::OpenBracket { sport });
    let snapshot = engine.tick(now);
    assert_eq!((snapshot.brackets.len(), snapshot.playoffs.len()), (1, 0));
    assert_eq!(engine.playoff_book().unread().count(), 0);
}

// ---------- the browser preview ----------

/// What `src/demo/playoffs.json` has: the time it is drawn for, a page for each sport, more of them
/// for the other kind, and the game that is on, for the board.
#[derive(serde::Serialize, serde::Deserialize)]
struct Preview {
    now: Millis,
    demo: Vec<PlayoffView>,
    projected: Vec<PlayoffView>,
    game: GameView,
}

const PREVIEW: &str = include_str!("../../../../src/demo/playoffs.json");

/// Teams that do not exist, one for each that the feed has.
#[derive(Default)]
struct MadeUp(Vec<String>);

impl MadeUp {
    fn rename(&mut self, team: &mut Team) {
        const FIRST: [&str; 16] = [
            "Alder", "Copper", "Juniper", "Harbor", "Lantern", "Quarry", "Birch", "Ember", "Maple",
            "Kestrel", "Granite", "Foxglove", "Orchard", "Summit", "Willow", "Dune",
        ];
        const LAST: [&str; 6] = ["Falls", "Ridge", "Bay", "Mesa", "Point", "Grove"];
        const COLORS: [&str; 10] = [
            "#2f7fb5", "#3f8f5a", "#8a5bd1", "#c8622e", "#5f8f3a", "#b23a55", "#2a9a95", "#a8479a",
            "#d09a2c", "#4a63c8",
        ];
        if !bracket::known(team) {
            return;
        }
        let at = self
            .0
            .iter()
            .position(|id| *id == team.id)
            .unwrap_or_else(|| {
                self.0.push(team.id.clone());
                self.0.len() - 1
            });
        let (first, last) = (
            FIRST[at % FIRST.len()],
            LAST[(at / FIRST.len() + at) % LAST.len()],
        );
        *team = Team {
            id: format!("made-up-{at}"),
            abbr: format!("{}{}", &first[..2], &last[..1]).to_uppercase(),
            name: format!("{first} {last}"),
            color: COLORS[at % COLORS.len()].into(),
            rank: team.rank,
            ..serde_json::from_value(serde_json::json!({
                "id": "", "abbr": "", "name": "", "color": "", "rank": null
            }))
            .unwrap()
        };
    }

    fn page(&mut self, feed: &Feed, now: &str) -> PlayoffBook {
        let now = at(now);
        let mut book = PlayoffBook::default();
        book.open(now, feed.sport, true);
        loop {
            let reads: Vec<(Sport, PlayoffRead)> = book.unread().collect();
            if reads.is_empty() {
                break;
            }
            for (sport, read) in reads {
                let mut answer = feed.answer(&read);
                match &mut answer {
                    PlayoffAnswer::Seeds(sheet) => {
                        sheet.rows.iter_mut().for_each(|r| self.rename(&mut r.team));
                    }
                    PlayoffAnswer::Games(games) => {
                        for g in games {
                            self.rename(&mut g.away);
                            self.rename(&mut g.home);
                            g.id = format!("playoffs-{}", g.id);
                            g.broadcasts.truncate(1);
                            for b in &mut g.broadcasts {
                                b.name = "Harbor Network".into();
                            }
                        }
                    }
                    PlayoffAnswer::Place(_) => {}
                }
                book.learn(now, sport, read, answer);
            }
        }
        book.update(now, std::iter::empty());
        book
    }
}

/// The pages of the browser preview are the core's own, drawn from the recorded answers with
/// made-up teams. Run it after a change to what the page has:
/// `cargo test -p endzone-core --lib export_the_preview -- --ignored`
#[test]
#[ignore = "writes src/demo/playoffs.json"]
fn export_the_preview() {
    const NOW: &str = "2026-04-30T00:30Z";
    let basketball = NBA
        .with_sheet(NBA.past)
        .back_at(NOW)
        .change("401869416", |g| on(g, 3, 88, 91));
    // Every page is shown at the same time, so each moves to it.
    let page = |feed: &Feed, now: &str| {
        let mut made_up = MadeUp::default();
        let book = made_up.page(feed, now);
        let moved = at(NOW).wrapping_sub(at(now));
        let mut view = only(&book).clone();
        // The recorded ranking is from after the day its page is drawn for.
        view.as_of = view.as_of.map(|t| t.min(at(now)).wrapping_add(moved));
        for m in view
            .bracket
            .iter_mut()
            .flat_map(|b| &mut b.rounds)
            .flat_map(|r| &mut r.matchups)
        {
            m.starts_at = m.starts_at.map(|t| t.wrapping_add(moved));
        }
        view
    };
    let mut made_up = MadeUp::default();
    let book = made_up.page(&basketball, NOW);
    let desk = &book.desks[&Sport::Basketball];
    let game = desk.read_games().find(|(g, _)| g.status.is_live()).unwrap();
    let preview = Preview {
        now: at(NOW),
        demo: vec![
            page(&NFL, "2027-01-01T20:00Z"),
            only(&book).clone(),
            page(&MLB, "2027-01-01T20:00Z"),
            page(&NHL, "2027-01-01T20:00Z"),
            page(&ranked(&[(21, "Pac-12")]), "2026-11-20T20:00Z"),
            page(&COLLEGE, "2027-01-01T20:00Z"),
        ],
        projected: vec![
            page(&NBA, "2027-01-01T20:00Z"),
            page(&MLB, "2026-08-01T20:00Z"),
        ],
        game: GameView {
            postseason: true,
            ..(*game.1).clone()
        },
    };
    let text = serde_json::to_string(&preview).unwrap();
    std::fs::write(
        concat!(env!("CARGO_MANIFEST_DIR"), "/../../src/demo/playoffs.json"),
        text + "\n",
    )
    .unwrap();
}

#[test]
fn the_preview_has_what_the_core_sends() {
    let preview: Preview = serde_json::from_str(PREVIEW).unwrap();
    let have: Vec<Sport> = preview.demo.iter().map(|p| p.sport).collect();
    assert_eq!(have.len(), sports().count());
    assert!(sports().all(|s| have.contains(&s)));
    let again: serde_json::Value = serde_json::from_str(PREVIEW).unwrap();
    assert_eq!(
        serde_json::to_value(&preview).unwrap(),
        again,
        "export it again"
    );
}
