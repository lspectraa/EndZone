use super::*;
use crate::data::espn::EspnAdapter;
use crate::data::DataAdapter;
use crate::engine::{Command, Engine, EngineConfig, EngineMode};
use crate::model::test_support::{game, team};
use crate::model::Tile;

/// Real boards and records, cut down to what is read. 2026 was recorded on January 1, 2027, during
/// the Peach Bowl. 2025 is played out.
const BOARD_2026: &str =
    include_str!("../../fixtures/espn/recorded/college-football-playoff-2026.json");
const SPOTS_2026: &str =
    include_str!("../../fixtures/espn/recorded/college-football-playoff-2026-matchups.json");
const BOARD_2025: &str =
    include_str!("../../fixtures/espn/recorded/college-football-playoff-2025.json");
const SPOTS_2025: &str =
    include_str!("../../fixtures/espn/recorded/college-football-playoff-2025-matchups.json");

fn parsed(board: &str) -> Vec<Game> {
    EspnAdapter::new(true).parse_scoreboard(board).unwrap()
}

/// The records as the poller reads them: one body for each game.
fn spots(records: &str) -> Vec<(GameId, BracketSpot)> {
    let adapter = EspnAdapter::new(true);
    let all: Vec<serde_json::Value> = serde_json::from_str(records).unwrap();
    all.iter()
        .map(|r| {
            let spot = adapter.parse_bracket_spot(&r.to_string()).unwrap();
            (r["id"].as_str().unwrap().to_string(), spot)
        })
        .collect()
}

fn live(games: Vec<Game>) -> Engine {
    let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
    e.ingest_scoreboard(0, games);
    e
}

fn learn(e: &mut Engine, records: Vec<(GameId, BracketSpot)>) {
    for (game, spot) in records {
        e.learn_bracket_spot(&game, spot);
    }
}

/// The one bracket on the next snapshot.
fn bracket(e: &mut Engine, now: Millis) -> Arc<BracketView> {
    let mut all = e.tick(now).brackets;
    assert_eq!(all.len(), 1);
    all.remove(0)
}

fn slot(s: &Slot) -> String {
    let who = match (&s.team, &s.awaits[..]) {
        (Some(t), []) => t.abbr.clone(),
        (None, [a, b]) => format!("{a}/{b}"),
        (None, [game]) => format!("({game})"),
        (None, []) => "?".into(),
        other => panic!("a team and who it waits for: {other:?}"),
    };
    let seed = s.seed.map(|n| format!("{n} ")).unwrap_or_default();
    let score = s.score.map(|n| format!(" {n}")).unwrap_or_default();
    format!("{seed}{who}{score}{}", if s.won { "*" } else { "" })
}

/// "r1-1 5 TEX 44* v 12 BOIS 18 > r2-1"
fn line(m: &Matchup) -> String {
    let next = m.next.as_ref().map(|n| format!(" > {n}"));
    format!(
        "{} {} v {}{}",
        m.id,
        slot(&m.slots[0]),
        slot(&m.slots[1]),
        next.unwrap_or_default()
    )
}

fn lines(b: &BracketView) -> Vec<String> {
    let all = b.rounds.iter().flat_map(|r| &r.matchups);
    all.map(line).collect()
}

const AS_OF_NEW_YEARS_DAY: [&str; 11] = [
    "r1-1 5 TEX 44* v 12 BOIS 18 > r2-1",
    "r1-2 8 BYU 31* v 9 IU 21 > r2-2",
    "r1-3 6 TENN 24 v 11 IOWA 25* > r2-3",
    "r1-4 7 MIA 35* v 10 TTU 33 > r2-4",
    "r2-1 4 WAKE v 5 TEX > r3-1",
    "r2-2 1 UGA 24 v 8 BYU 7 > r3-1",
    "r2-3 3 ND 34* v 11 IOWA 21 > r3-2",
    "r2-4 2 UTAH 35* v 7 MIA 18 > r3-2",
    "r3-1 WAKE/TEX v UGA/BYU > r4-1",
    "r3-2 3 ND v 2 UTAH > r4-1",
    "r4-1 (Capital One Orange Bowl) v ND/UTAH",
];

#[test]
fn a_recorded_playoff_is_drawn_from_the_board_and_the_feeds_structure() {
    let mut e = live(parsed(BOARD_2026));
    learn(&mut e, spots(SPOTS_2026));
    let b = bracket(&mut e, 0);
    assert_eq!((b.id.as_str(), b.short.as_str()), ("cfp", "CFP"));
    assert_eq!(b.title, "College Football Playoff");
    let rounds: Vec<&str> = b.rounds.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(
        rounds,
        [
            "First Round",
            "Quarterfinals",
            "Semifinals",
            "National Championship"
        ]
    );
    assert_eq!(lines(&b), AS_OF_NEW_YEARS_DAY);
    assert_eq!(b.current, 1, "the quarterfinals are on");

    let live = &b.rounds[1].matchups[1];
    assert_eq!(live.game_id.as_deref(), Some("401874342"));
    assert_eq!(live.status, GameStatus::InProgress);
    assert_eq!(live.clock_label, "Q4 8:28");
    assert_eq!(live.site.as_deref(), Some("Chick-fil-A Peach Bowl"));
    assert_eq!(live.broadcasts, ["ABC", "ESPN"]);
    let ahead = &b.rounds[1].matchups[0];
    assert_eq!(ahead.status, GameStatus::Scheduled);
    assert_eq!(ahead.site.as_deref(), Some("Rose Bowl Game"));
    assert!(ahead.starts_at.is_some());
    let last = &b.rounds[3].matchups[0];
    assert_eq!((last.site.as_deref(), last.next.as_deref()), (None, None));
}

#[test]
fn the_seeds_give_the_same_bracket_as_the_feed() {
    for (board, records) in [(BOARD_2026, SPOTS_2026), (BOARD_2025, SPOTS_2025)] {
        let mut e = live(parsed(board));
        let derived = bracket(&mut e, 0);
        learn(&mut e, spots(records));
        let told = bracket(&mut e, 1_000);
        assert_eq!(lines(&derived), lines(&told));
        assert!(Arc::ptr_eq(&derived, &told), "nothing was drawn again");
    }
}

#[test]
fn a_bracket_that_is_played_out_has_its_champion_and_stays_on_the_last_round() {
    let mut e = live(parsed(BOARD_2025));
    let b = bracket(&mut e, 0);
    assert_eq!(b.current, 3);
    let last = &b.rounds[3].matchups[0];
    assert_eq!(last.slots.iter().filter(|s| s.won).count(), 1);
    // Every winner is in the game its line goes to.
    for (round, next) in b.rounds.iter().zip(&b.rounds[1..]) {
        for m in &round.matchups {
            let won = m.slots.iter().find(|s| s.won).unwrap();
            let to = next
                .matchups
                .iter()
                .find(|n| Some(&n.id) == m.next.as_ref());
            let there = to.unwrap().slots.iter().any(|s| s.team == won.team);
            assert!(there, "{}", line(m));
        }
    }
}

#[test]
fn bowls_outside_the_playoff_are_not_in_it_but_their_pages_lead_to_it() {
    let mut e = live(parsed(BOARD_2026));
    let snap = e.tick(0);
    assert_eq!(snap.games.len(), 13);
    assert!(snap.games.iter().all(|g| g.postseason));
    let in_it = snap.brackets[0]
        .rounds
        .iter()
        .flat_map(|r| &r.matchups)
        .filter(|m| m.game_id.is_some())
        .count();
    assert_eq!(in_it, 11);
    // A regular season game, and one of another sport, are neither.
    let mut other = parsed(BOARD_2026).remove(2);
    other.season_type = Some(SeasonType::Regular);
    let mut e = live(vec![other.clone()]);
    let snap = e.tick(0);
    assert!(snap.brackets.is_empty() && !snap.games[0].postseason);
    other.season_type = Some(SeasonType::Postseason);
    other.sport = Sport::ProFootball;
    assert!(live(vec![other]).tick(0).brackets.is_empty());
}

/// A playoff game with made-up teams. Each side is `(seed, points)`, seed 0 is not known yet.
fn playoff(id: &str, round: &str, away: (u8, u16), home: (u8, u16), status: GameStatus) -> Game {
    let side = |seed: u8, which: &str| {
        let mut t = match seed {
            0 => team("TBD", "TBD"),
            n => team(&format!("T{n}"), &format!("Team {n}")),
        };
        t.rank = (seed > 0).then_some(seed);
        if seed == 0 {
            t.id = which.into();
        }
        t
    };
    Game {
        home: side(home.0, "-1"),
        away: side(away.0, "-2"),
        home_score: home.1,
        away_score: away.1,
        status,
        period: if status == GameStatus::Scheduled {
            0
        } else {
            4
        },
        season_type: Some(SeasonType::Postseason),
        note: Some(format!("College Football Playoff {round}")),
        tournament_id: Some(98),
        starts_at: Some(1_000),
        ..game(id)
    }
}

const FIRST: &str = "First Round Game";
const QUARTER: &str = "Quarterfinal at the Harbor Bowl";
const SEMI: &str = "Semifinal at the Summit Bowl";

#[test]
fn a_bye_waits_for_the_winner_of_the_first_round() {
    use GameStatus::*;
    let mut e = live(vec![
        playoff("a", FIRST, (12, 0), (5, 0), Scheduled),
        playoff("b", FIRST, (9, 10), (8, 3), InProgress),
        playoff("c", FIRST, (11, 20), (6, 27), Final),
        playoff("q1", QUARTER, (0, 0), (4, 0), Scheduled),
        playoff("q2", QUARTER, (0, 0), (1, 0), Scheduled),
        playoff("q3", QUARTER, (0, 0), (3, 0), Scheduled),
    ]);
    let b = bracket(&mut e, 0);
    assert_eq!(
        lines(&b),
        [
            "r1-1 5 T5 v 12 T12 > r2-1",
            "r1-2 8 T8 3 v 9 T9 10 > r2-2",
            "r1-3 6 T6 27* v 11 T11 20 > r2-3",
            // Not on the board: nothing is made up about it.
            "r1-4 ? v ? > r2-4",
            "r2-1 4 T4 v T5/T12 > r3-1",
            "r2-2 1 T1 v T8/T9 > r3-1",
            // The feed still says TBD. The winner is known here already.
            "r2-3 3 T3 v 6 T6 > r3-2",
            "r2-4 ? v ? > r3-2",
            // Half of it is known: the game is named in place of its teams.
            "r3-1 (Harbor Bowl) v (Harbor Bowl) > r4-1",
            "r3-2 T3/T6 v ? > r4-1",
            "r4-1 ? v ?",
        ]
    );
    assert_eq!(b.current, 0);
    let missing = &b.rounds[0].matchups[3];
    assert_eq!(
        (missing.game_id.as_ref(), missing.status),
        (None, Scheduled)
    );
}

#[test]
fn before_the_field_is_set_every_side_is_open() {
    use GameStatus::Scheduled;
    let tbd = |id: &str, round: &str| playoff(id, round, (0, 0), (0, 0), Scheduled);
    let mut e = live(vec![
        tbd("s1", SEMI),
        tbd("s2", SEMI),
        tbd("f", "National Championship"),
    ]);
    let b = bracket(&mut e, 0);
    let (last, before) = b.rounds.split_last().expect("rounds");
    let slots = before
        .iter()
        .flat_map(|r| &r.matchups)
        .flat_map(|m| &m.slots);
    for s in slots {
        assert_eq!(s, &Slot::default());
    }
    // Only which two games the last one waits for is known.
    assert_eq!(
        line(&last.matchups[0]),
        "r4-1 (Summit Bowl) v (Summit Bowl)"
    );
    // Two semifinals and nothing to tell them apart: no line goes to them, and both go on to the
    // one game after.
    let next = |round: usize| -> Vec<Option<&str>> {
        let ms = b.rounds[round].matchups.iter();
        ms.map(|m| m.next.as_deref()).collect()
    };
    assert_eq!(next(1), [None; 4]);
    assert_eq!(next(2), [Some("r4-1"); 2]);
    assert_eq!(b.current, 2);
}

#[test]
fn with_one_semifinal_known_the_other_is_the_one_that_is_left() {
    use GameStatus::*;
    let mut e = live(vec![
        playoff("early", SEMI, (0, 0), (0, 0), Scheduled),
        playoff("late", SEMI, (8, 0), (4, 0), Scheduled),
    ]);
    let b = bracket(&mut e, 0);
    let ids: Vec<_> = b.rounds[2]
        .matchups
        .iter()
        .map(|m| m.game_id.as_deref())
        .collect();
    assert_eq!(ids, [Some("late"), Some("early")]);
    assert!(b.rounds[1].matchups.iter().all(|m| m.next.is_some()));
}

#[test]
fn a_structure_that_does_not_add_up_is_left_out() {
    let good = spots(SPOTS_2026);
    type Spoil = fn(&mut Vec<(GameId, BracketSpot)>);
    let cases: [(&str, Spoil); 5] = [
        ("one is missing", |s| {
            s.pop();
        }),
        ("two in one place", |s| s[0].1.location = s[1].1.location),
        ("no such place", |s| s[0].1.location = 9),
        ("no such round", |s| s[0].1.round = 0),
        ("another round than the headline", |s| {
            (s[0].1.round, s[0].1.location) = (1, 1);
            (s[3].1.round, s[3].1.location) = (2, 2);
        }),
    ];
    for (why, spoil) in cases {
        let mut bad = good.clone();
        spoil(&mut bad);
        let mut e = live(parsed(BOARD_2026));
        learn(&mut e, bad);
        assert_eq!(lines(&bracket(&mut e, 0)), AS_OF_NEW_YEARS_DAY, "{why}");
    }
}

#[test]
fn the_feeds_structure_places_games_the_seeds_cannot() {
    use GameStatus::Scheduled;
    let tbd = |id: &str| playoff(id, SEMI, (0, 0), (0, 0), Scheduled);
    let mut e = live(vec![tbd("a"), tbd("b")]);
    let spot = |id: &str, location| BracketSpot {
        id: id.into(),
        round: 3,
        location,
        next: Some("105".into()),
    };
    e.learn_bracket_spot("a", spot("104", 2));
    e.learn_bracket_spot("b", spot("103", 1));
    let b = bracket(&mut e, 0);
    let semis = &b.rounds[2].matchups;
    assert_eq!(semis[0].game_id.as_deref(), Some("b"));
    assert_eq!(semis[1].game_id.as_deref(), Some("a"));
    assert!(b.rounds[1].matchups.iter().all(|m| m.next.is_some()));
}

#[test]
fn a_result_the_stream_has_not_shown_yet_is_not_told() {
    use GameStatus::*;
    let quarter = |t9: u16, t1: u16, status| playoff("q", QUARTER, (9, t9), (1, t1), status);
    let semi = |winner: u8| playoff("s", SEMI, (winner, 0), (4, 0), Scheduled);
    let mut e = live(vec![quarter(10, 14, InProgress), semi(0)]);
    let mut tile = Tile::new(0);
    tile.game_id = Some("q".into());
    tile.delay_ms = 30_000;
    e.set_tiles(vec![tile], BTreeMap::new());

    // No board is as old as the picture: no score yet.
    let b = bracket(&mut e, 1_000);
    let q = &b.rounds[1].matchups[1];
    assert!(q.score_pending);
    assert_eq!(line(q), "r2-2 1 T1 v 9 T9 > r3-1");

    // The feed has the end of the game, and the winner in the semifinal. The stream does not.
    e.ingest_scoreboard(40_000, vec![quarter(17, 14, Final), semi(9)]);
    let told = |b: &BracketView| {
        (
            line(&b.rounds[1].matchups[1]),
            line(&b.rounds[2].matchups[0]),
        )
    };
    let b = bracket(&mut e, 45_000);
    assert_eq!(
        told(&b),
        (
            "r2-2 1 T1 14 v 9 T9 10 > r3-1".into(),
            "r3-1 4 T4 v T1/T9 > r4-1".into()
        )
    );
    let b = bracket(&mut e, 70_500);
    assert_eq!(
        told(&b),
        (
            "r2-2 1 T1 14 v 9 T9 17* > r3-1".into(),
            "r3-1 4 T4 v 9 T9 > r4-1".into()
        )
    );
}

#[test]
fn a_game_that_is_gone_for_a_poll_stays_and_one_that_left_the_boards_goes() {
    let drawn = live(parsed(BOARD_2026)).tick(0);
    let games: Vec<Arc<Game>> = parsed(BOARD_2026).into_iter().map(Arc::new).collect();
    let mut book = BracketBook::default();
    let mut update = |now: Millis, skip: usize| {
        let all = games.iter().map(|g| {
            let view = drawn.games.iter().find(|v| v.id == g.id).unwrap();
            (g, view)
        });
        book.update(now, all.skip(skip));
        book.views().first().cloned()
    };
    let whole = update(0, 0).unwrap();
    let gone = update(15_000, 8).unwrap();
    assert!(Arc::ptr_eq(&whole, &gone), "drawn once");
    let after = update(GONE_AFTER_MS, 8).unwrap();
    assert_eq!(after.rounds[1].matchups[1].game_id, None);
    assert!(after.rounds[2].matchups[0].game_id.is_some());
    assert_eq!(update(2 * GONE_AFTER_MS, 13), None, "the season is over");
}

/// A tournament of four in another sport, whose feed has no number for it.
const HARBOR_CUP: &[Tournament] = &[Tournament {
    id: "harbor-cup",
    sport: Sport::Hockey,
    feed_id: None,
    says: &["harbor", "cup"],
    title: "Harbor Cup",
    short: "Cup",
    rounds: &[
        Round {
            name: "Semifinals",
            says: &[&["semifinal"]],
            games: 2,
        },
        Round {
            name: "Final",
            says: &[&["final"]],
            games: 1,
        },
    ],
    lines: &[&[1, 4], &[2, 3]],
}];

#[test]
fn another_sports_tournament_is_one_more_row() {
    use GameStatus::*;
    let cup = |id: &str, note: &str, away, home, status| Game {
        sport: Sport::Hockey,
        note: Some(note.into()),
        tournament_id: None,
        ..playoff(id, "", away, home, status)
    };
    let games = vec![
        cup("x", "Harbor Cup - Semifinal", (3, 4), (2, 1), Final),
        cup("y", "Harbor Cup - Semifinal", (4, 0), (1, 0), Scheduled),
        cup("z", "Harbor Cup - Final", (0, 0), (0, 0), Scheduled),
        cup("o", "Summit Shield - Final", (1, 0), (2, 0), Scheduled),
    ];
    let snap = live(games.clone()).tick(0);
    assert!(snap.brackets.is_empty(), "not in the app's own table");
    let games: Vec<Arc<Game>> = games.into_iter().map(Arc::new).collect();
    let mut book = BracketBook::new(HARBOR_CUP);
    book.update(0, games.iter().zip(&snap.games));
    assert_eq!(
        lines(&book.views()[0]),
        [
            "r1-1 1 T1 v 4 T4 > r2-1",
            "r1-2 2 T2 1 v 3 T3 4* > r2-1",
            "r2-1 T1/T4 v 3 T3",
        ]
    );
    // The feed has no number for it, so there is no structure to ask for.
    book.open();
    assert_eq!(book.unread().count(), 0);
}

#[test]
fn every_tournament_in_the_table_is_a_bracket() {
    for t in TOURNAMENTS {
        assert_eq!(t.rounds.last().unwrap().games, 1, "{}", t.id);
        for pair in t.rounds.windows(2) {
            assert!(pair[0].games >= pair[1].games, "{}", t.id);
            assert!(pair[0].games <= 2 * pair[1].games, "{}", t.id);
        }
        let mut seeds: Vec<u8> = t.lines.iter().flat_map(|l| *l).copied().collect();
        seeds.sort_unstable();
        assert!(seeds.iter().copied().eq(1..=seeds.len() as u8), "{}", t.id);
    }
}

#[test]
fn the_bowl_is_read_out_of_the_headline() {
    for (note, want) in [
        (
            "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential",
            Some("Rose Bowl"),
        ),
        (
            "College Football Playoff Quarterfinal at the Allstate Sugar Bowl - Rescheduled from Jan 1",
            Some("Allstate Sugar Bowl"),
        ),
        ("Semifinal at Harbor Field", Some("Harbor Field")),
        ("College Football Playoff National Championship Presented by AT&T", None),
        ("Semifinal at the ", None),
    ] {
        assert_eq!(site(note).as_deref(), want, "{note}");
    }
}

#[test]
fn nothing_is_left_to_read_until_a_bracket_is_opened() {
    let mut e = live(parsed(BOARD_2026));
    e.tick(0);
    assert_eq!(e.bracket_book().unread().count(), 0);
    assert!(e.command(0, Command::OpenBracket { sport: None }).ok);
    assert_eq!(e.bracket_book().unread().count(), 11);
    learn(&mut e, spots(SPOTS_2026));
    assert_eq!(e.bracket_book().unread().count(), 0);
    // An engine that is rebuilt for new settings takes it along.
    let mut next = live(parsed(BOARD_2026));
    next.set_bracket_book(e.bracket_book().clone());
    next.tick(1_000);
    assert_eq!(next.bracket_book().unread().count(), 0);
}
