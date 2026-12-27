//! Awkward stream titles and the board they are matched against (ez-039): campus tags, schools whose
//! name starts another school's, initials, doubleheaders, fight cards, networks and channel numbers.
//! Used to show that a faster matcher answers as the old one did. Nothing here is random: the same
//! number gives the same title.
#![allow(dead_code)]

use endzone_core::data::espn::EspnAdapter;
use endzone_core::data::DataAdapter;
use endzone_core::model::{Broadcast, Game, GameStatus, Source, SourceKind, Sport, Team};
use endzone_core::replay::eval::Suite;

/// Full name, short name, location, abbreviation, nickname, aliases.
type Row = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static [&'static str],
);

const ROWS: [Row; 28] = [
    ("Ohio Bobcats", "Ohio", "Ohio", "OHIO", "Bobcats", &[]),
    (
        "Ohio State Buckeyes",
        "Ohio State",
        "Ohio State",
        "OSU",
        "Buckeyes",
        &["The Ohio State"],
    ),
    (
        "Miami Hurricanes",
        "Miami",
        "Miami",
        "MIA",
        "Hurricanes",
        &["Miami FL", "The U"],
    ),
    (
        "Miami (OH) RedHawks",
        "Miami OH",
        "Miami (OH)",
        "M-OH",
        "RedHawks",
        &[],
    ),
    (
        "Miami Dolphins",
        "Dolphins",
        "Miami",
        "MIA",
        "Dolphins",
        &[],
    ),
    (
        "Texas Tech Red Raiders",
        "Texas Tech",
        "Texas Tech",
        "TTU",
        "Red Raiders",
        &[],
    ),
    (
        "Texas Longhorns",
        "Texas",
        "Texas",
        "TEX",
        "Longhorns",
        &["UT"],
    ),
    (
        "Delaware Blue Hens",
        "Delaware",
        "Delaware",
        "DEL",
        "Blue Hens",
        &[],
    ),
    (
        "Michigan Wolverines",
        "Michigan",
        "Michigan",
        "MICH",
        "Wolverines",
        &["U-M"],
    ),
    (
        "Michigan State Spartans",
        "Michigan St",
        "Michigan State",
        "MSU",
        "Spartans",
        &["Michigan State"],
    ),
    (
        "North Dakota State Bison",
        "N Dakota St",
        "North Dakota State",
        "NDSU",
        "Bison",
        &[],
    ),
    ("Ember", "Ember", "", "EBR", "", &[]),
    (
        "Ember (CW)",
        "Ember CW",
        "Ember (CW)",
        "E-CW",
        "",
        &["Ember Coldwater"],
    ),
    (
        "Ember Ridge Academy",
        "Ember Ridge",
        "Ember Ridge",
        "EMB",
        "",
        &["ERA"],
    ),
    (
        "Harbor Point",
        "Harbor Point",
        "",
        "HBR",
        "",
        &["HP", "Harbor"],
    ),
    (
        "Ironwood State Gulls",
        "Ironwood State",
        "Ironwood",
        "IWS",
        "Gulls",
        &[],
    ),
    (
        "Ironwood",
        "Ironwood",
        "Ironwood",
        "IRN",
        "",
        &["Ironwood College"],
    ),
    (
        "Coldwater Tech",
        "Coldwater Tech",
        "Coldwater",
        "CWT",
        "Miners",
        &["C.W.T.", "Cold Tech"],
    ),
    (
        "Lakeshire Gulls",
        "Lakeshire",
        "Lakeshire",
        "LKS",
        "Gulls",
        &[],
    ),
    (
        "Lakeshire State",
        "Lakeshire State",
        "Lakeshire",
        "LSU",
        "Owls",
        &["Lake St"],
    ),
    (
        "USC",
        "USC",
        "Southern California",
        "USC",
        "Trojans",
        &["Southern California", "Southern Cal"],
    ),
    ("Elm", "Elm", "Elm", "ELX", "", &["Elm City"]),
    ("Northwind", "Northwind", "", "NRW", "Storm", &[]),
    (
        "New York Giants",
        "Giants",
        "New York",
        "NYG",
        "Giants",
        &["NY Giants"],
    ),
    (
        "New York Jets",
        "Jets",
        "New York",
        "NYJ",
        "Jets",
        &["NY Jets"],
    ),
    (
        "St. Alban's",
        "St Albans",
        "St. Alban's",
        "STA",
        "Saints",
        &["Saint Albans"],
    ),
    (
        "Texas A&M Aggies",
        "Texas A&M",
        "Texas A&M",
        "TA&M",
        "Aggies",
        &["TAMU"],
    ),
    (
        "Washington Commanders",
        "Commanders",
        "Washington",
        "WSH",
        "Commanders",
        &["Washington DC"],
    ),
];

const NETWORKS: [&str; 14] = [
    "ESPN",
    "ESPN2",
    "ESPN+",
    "FOX",
    "FS1",
    "ABC",
    "NBC",
    "Ch 4.1",
    "Ch 12",
    "Big Harbor Network",
    "EZN",
    "TV",
    "Paramount+",
    "The CW",
];

fn team(i: usize) -> Team {
    let (name, short, location, abbr, mascot, aliases) = ROWS[i % ROWS.len()];
    Team {
        id: format!("t{}", i % ROWS.len()),
        abbr: abbr.into(),
        name: name.into(),
        color: "#123456".into(),
        rank: None,
        short_name: short.into(),
        aliases: aliases.iter().map(|a| (*a).to_string()).collect(),
        logo: None,
        conference: None,
        alternate_color: None,
        color_missing: false,
        location: location.into(),
        mascot: mascot.into(),
    }
}

/// 46 games over the 28 schools, in every state and in five sports, two of them a doubleheader,
/// then the recorded fight cards: one on its day and one of another day.
pub fn games() -> Vec<Game> {
    let base = Suite::Football.fixture(11).games[0].clone();
    let ball = Suite::Baseball.fixture(11).games[0].clone();
    let mut out: Vec<Game> = (0..46usize)
        .map(|i| {
            let mut g = if i >= 44 { ball.clone() } else { base.clone() };
            g.id = format!("g{i:02}");
            let (a, b) = if i >= 44 { (18, 14) } else { (i, i * 5 + 3) };
            g.away = team(a);
            g.home = team(if b % ROWS.len() == a % ROWS.len() {
                b + 1
            } else {
                b
            });
            if i < 44 {
                g.sport = [
                    Sport::CollegeFootball,
                    Sport::ProFootball,
                    Sport::Basketball,
                    Sport::Hockey,
                    Sport::CollegeBasketball,
                ][i % 5];
            } else if let Some(b) = g.baseball.as_mut() {
                b.doubleheader_game = Some(if i == 44 { 2 } else { 1 });
            }
            g.status = [
                GameStatus::InProgress,
                GameStatus::Scheduled,
                GameStatus::Halftime,
                GameStatus::InProgress,
                GameStatus::Final,
                GameStatus::Intermission,
                GameStatus::Postponed,
                GameStatus::Delayed,
            ][i % 8];
            g.starts_at = Some(1_794_679_200_000 + (i as u64) * 600_000);
            g.broadcasts = (0..i % 3)
                .map(|n| Broadcast {
                    name: NETWORKS[(i + n * 5) % NETWORKS.len()].into(),
                })
                .collect();
            g
        })
        .collect();
    for (n, text) in [
        include_str!("../../fixtures/espn/recorded/mma-ufc-upcoming.json"),
        include_str!("../../fixtures/espn/recorded/mma-ufc-final.json"),
    ]
    .into_iter()
    .enumerate()
    {
        let parsed = EspnAdapter::new(true).parse_scoreboard_for(text, Sport::Mma);
        for mut g in parsed.expect("a recorded card parses") {
            if let Some(card) = g.fight_card.as_mut() {
                card.today = n == 0;
            }
            out.push(g);
        }
    }
    out
}

struct Dice(u64);

impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 33) as usize) % n
    }
    fn pick<'a>(&mut self, of: &[&'a str]) -> &'a str {
        of[self.roll(of.len())]
    }
}

/// One way a title writes a school.
fn side(d: &mut Dice, games: &[Game]) -> String {
    if d.roll(12) == 0 {
        // A fighter, by surname or in full.
        let cards: Vec<_> = games.iter().filter_map(Game::card).collect();
        if !cards.is_empty() {
            let card = cards[d.roll(cards.len())];
            let f = &card.bouts[d.roll(card.bouts.len())].fighters[d.roll(2)];
            return if d.roll(3) == 0 {
                f.name.clone()
            } else {
                f.last_name.clone()
            };
        }
    }
    let (name, short, location, abbr, mascot, aliases) = ROWS[d.roll(ROWS.len())];
    let tag = d.pick(&["OH", "FL", "CW", "ER", "HD", "Ohio", "TX", "AT"]);
    match d.roll(16) {
        0..=2 => name.into(),
        3..=5 => short.into(),
        6 => location.into(),
        7 => abbr.into(),
        8 => abbr.to_lowercase(),
        9 => mascot.into(),
        10 => format!("{short} ({tag})"),
        11 => format!("{short}-{tag}"),
        12 => format!("{short} {tag}"),
        13 => name
            .split(' ')
            .map(|w| &w[..1])
            .collect::<Vec<_>>()
            .join("."),
        14 => name.split(' ').next().unwrap_or(name).into(),
        _ => aliases.first().map_or(name, |a| *a).into(),
    }
}

fn title(d: &mut Dice, games: &[Game]) -> String {
    let (a, b) = (side(d, games), side(d, games));
    match d.roll(18) {
        0..=2 => format!("{a} vs {b}"),
        3..=4 => format!("{a} at {b}"),
        5 => format!("{a} @ {b}"),
        6 => format!("{a} - {b}"),
        7 => format!("{a}-{b}"),
        8 => format!("NCAAF: {a} vs. {b} (HD) 7:30 PM"),
        9 => format!("{a} {b} Game {}", 1 + d.roll(2)),
        10 => format!("{b} v {a} gm{} LIVE NOW", 1 + d.roll(2)),
        11 => a,
        12 => d.pick(&NETWORKS).into(),
        13 => format!("{} HD {}", d.pick(&NETWORKS), d.roll(200)),
        14 => format!("Example Network {}", d.roll(900)),
        15 => format!("UFC {}: {a} vs {b}", 300 + d.roll(60)),
        16 => d
            .pick(&[
                "UFC Fight Night",
                "UFC",
                "THIS IS GAMEDAY",
                "Golden Era Classics",
                "",
                "4.1",
                "12",
            ])
            .into(),
        _ => format!("{} | {a} vs {b}", d.pick(&NETWORKS)),
    }
}

/// `n` saved streams: titles alone, with a channel name, with the add-on's own text, and tuners.
pub fn sources(n: usize, games: &[Game]) -> Vec<Source> {
    let mut d = Dice(0x5eed);
    (0..n)
        .map(|i| {
            let label = title(&mut d, games);
            let hint = (d.roll(2) == 0).then(|| title(&mut d, games));
            let match_text = if d.roll(3) == 0 {
                title(&mut d, games)
            } else {
                String::new()
            };
            let url = format!(
                "https://stream.example.org/{}/a.m3u8?t={i}",
                i % (n * 9 / 10 + 1)
            );
            let kind = if d.roll(8) == 0 {
                SourceKind::Tuner {
                    channel: d.pick(&["2", "4.1", "12", "7"]).into(),
                    name: title(&mut d, games),
                    url,
                }
            } else {
                SourceKind::StreamUrl {
                    url,
                    headers: vec![],
                }
            };
            Source {
                id: format!("src-{i}"),
                label,
                kind,
                broadcast_hint: hint,
                match_text,
                origin: if d.roll(3) == 0 {
                    "Add-on manifest"
                } else {
                    "Playlist"
                }
                .into(),
                linear: d.roll(6) == 0,
                breaks_off: false,
            }
        })
        .collect()
}
