//! Timing harness for the core's own hot paths (ez-039): the engine tick on a full slate, the
//! feed parsers, headline matching, playlist parsing and the history's memory. `#[ignore]`d, prints
//! numbers and asserts nothing about time. Run in release, one at a time:
//!
//! ```sh
//! cargo test --release -p endzone-core --test perf_ez039 -- --ignored --nocapture --test-threads=1
//! ```
//!
//! Every section prints a digest of what it produced, so a faster version can show it changed
//! nothing.

#[path = "support/saturday.rs"]
mod saturday;

use endzone_core::data::espn::EspnAdapter;
use endzone_core::data::DataAdapter;
use endzone_core::engine::{Engine, EngineConfig, EngineMode, TileSource};
use endzone_core::model::{Board, CatalogTeam, DetectionMode, Millis, SourceKind, Sport, Tile};
use endzone_core::news::relevance::{Matcher, TeamDirectory};
use endzone_core::news::{self, ItemFeed};
use endzone_core::sources::lineup;
use saturday::{digest, held, Cost, DIGEST_START};
use std::collections::BTreeMap;

#[global_allocator]
static ALLOC: saturday::Counting = saturday::Counting;

const NOW: Millis = 1_794_679_200_000;

fn stream(i: u8) -> TileSource {
    TileSource {
        id: format!("s{i}"),
        label: "HLS stream URL".into(),
        type_label: "HLS stream URL".into(),
        detail: "stream.example.org".into(),
        kind: SourceKind::StreamUrl {
            url: format!("https://stream.example.org/{i}.m3u8"),
            headers: vec![],
        },
    }
}

fn poll(e: &mut Engine, games: usize, n: u32, now: Millis) {
    let all = saturday::board(games, n, now);
    for sport in saturday::SPORTS {
        let mine: Vec<_> = all.iter().filter(|g| g.sport == sport).cloned().collect();
        e.ingest_scoreboard(now, mine);
        e.note_board(Board::of(sport), now);
    }
}

fn engine(games: usize, tiles: u8, clips: usize) -> Engine {
    let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
    poll(&mut e, games, 0, NOW);
    let on: Vec<Tile> = (0..tiles)
        .map(|i| {
            let mut t = Tile::new(i);
            t.game_id = Some(format!("40{:07}", 1_500_000 + usize::from(i)));
            t.source_id = Some(format!("s{i}"));
            t.detection = DetectionMode::DataAndScorebug;
            t.delay_ms = 20_000 + u64::from(i) * 1_000;
            t.delay_locked = true;
            t
        })
        .collect();
    e.set_tiles(
        on,
        (0..tiles)
            .map(|i| (i, stream(i)))
            .collect::<BTreeMap<_, _>>(),
    );
    let feed =
        endzone_core::clips::parse_feed(saturday::clip_feed(3, clips.max(1)).as_bytes(), NOW);
    e.set_clips(
        feed.map(|f| f.clips)
            .unwrap_or_default()
            .into_iter()
            .take(clips)
            .collect(),
    );
    e
}

/// One idle second and one poll round of the engine, by slate size and with or without clips.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_engine_tick() {
    for (games, tiles, clips) in [(16usize, 4u8, 0usize), (64, 8, 0), (64, 8, 12)] {
        let mut e = engine(games, tiles, clips);
        let (mut tick, mut ingest, mut prio, mut json) = <(Cost, Cost, Cost, Cost)>::default();
        let mut sum = DIGEST_START;
        for s in 1..=300u32 {
            let now = NOW + 1_000 * u64::from(s);
            if s % 15 == 0 {
                ingest.run(|| poll(&mut e, games, s / 15, now));
            }
            let snap = tick.run(|| e.tick(now));
            prio.run(|| e.poll_priorities(now));
            let text = json.run(|| serde_json::to_string(&snap).unwrap());
            sum = digest(sum, &text);
        }
        println!("\n== engine, {games} games, {tiles} tiles, {clips} clips, digest {sum:016x}");
        tick.line("Engine::tick");
        ingest.line("poll round (6 boards, with fixture)");
        prio.line("poll_priorities");
        json.line("snapshot JSON");
    }
}

/// What the scoreboard history holds after 15 minutes of polls (a stream may lag ten).
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_history_memory() {
    let before = held();
    let mut e = engine(64, 8, 0);
    let one = held() - before;
    for n in 1..=60u32 {
        poll(&mut e, 64, n, NOW + 15_000 * u64::from(n));
    }
    println!(
        "\n== slate memory, 64 games: {:.1} KB after one poll, {:.1} KB after 15 minutes",
        one as f64 / 1024.0,
        (held() - before) as f64 / 1024.0
    );
}

/// A recorded board with its events repeated until it has `n`, under new ids.
fn big_board(text: &str, n: usize) -> String {
    let mut v: serde_json::Value = serde_json::from_str(text).unwrap();
    let events = v["events"].as_array().unwrap().clone();
    let many: Vec<_> = (0..n)
        .map(|i| {
            let mut e = events[i % events.len()].clone();
            e["id"] = serde_json::json!(format!("{}", 401_000_000 + i));
            e
        })
        .collect();
    v["events"] = serde_json::Value::Array(many);
    v.to_string()
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_feed_parsing() {
    let adapter = EspnAdapter::new(true);
    println!();
    for (name, sport, text, n) in [
        (
            "college football board, 60",
            Sport::CollegeFootball,
            include_str!("../fixtures/espn/recorded/college-football.json"),
            60,
        ),
        (
            "college basketball board, 60",
            Sport::CollegeBasketball,
            include_str!("../fixtures/espn/recorded/college-basketball.json"),
            60,
        ),
        (
            "soccer board, 20",
            Sport::Soccer,
            include_str!("../fixtures/espn/recorded/soccer-premier.json"),
            20,
        ),
        (
            "UFC board, recorded",
            Sport::Mma,
            include_str!("../fixtures/espn/recorded/mma-ufc-final.json"),
            1,
        ),
    ] {
        let body = big_board(text, n);
        let mut c = Cost::default();
        let mut sum = DIGEST_START;
        for _ in 0..200 {
            let games = c.run(|| adapter.parse_scoreboard_for(&body, sport).unwrap());
            sum = digest(DIGEST_START, &serde_json::to_string(&games).unwrap());
        }
        c.line(name);
        println!(
            "    {:.1} KB body, digest {sum:016x}",
            body.len() as f64 / 1024.0
        );
    }
    let body = include_str!("../fixtures/espn/recorded/summary-detail-pro-basketball.json");
    let (mut c, mut sum) = (Cost::default(), DIGEST_START);
    for _ in 0..200 {
        let d = c.run(|| {
            endzone_core::detail::parse_game_detail("g", Sport::Basketball, NOW, body).unwrap()
        });
        sum = digest(DIGEST_START, &serde_json::to_string(&d).unwrap());
    }
    c.line("game summary, recorded");
    println!(
        "    {:.1} KB body, digest {sum:016x}",
        body.len() as f64 / 1024.0
    );
}

/// 800 teams, as the league lists give them.
fn directory() -> TeamDirectory {
    let teams: Vec<CatalogTeam> = (0..800)
        .map(|i| {
            let t = saturday::team(i % saturday::TEAMS);
            let nth = i / saturday::TEAMS;
            CatalogTeam {
                id: format!("{}", 1000 + i),
                sport: saturday::SPORTS[i % 6],
                abbr: t.abbr,
                name: if nth == 0 {
                    t.name
                } else {
                    format!("{} {nth}", t.name)
                },
                color: t.color,
                logo: None,
                location: t.location,
                mascot: t.mascot,
            }
        })
        .collect();
    TeamDirectory::from_catalog(&teams)
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_news() {
    let body = saturday::rss(0, 200);
    let games = saturday::board(64, 3, NOW);
    let favs: Vec<_> = (0..10).map(|i| saturday::team(i * 9)).collect();
    let dir = directory();
    let (mut parse, mut build, mut annotate) = <(Cost, Cost, Cost)>::default();
    let mut sum = DIGEST_START;
    println!();
    for _ in 0..10 {
        let raw = parse.run(|| news::parse(body.as_bytes()).unwrap());
        let spec = ItemFeed {
            id: "f",
            label: "Example",
            feed_url: "https://news.example.org/rss",
            site_link: &raw.site_link,
            builtin: true,
            sport: None,
        };
        let mut items: Vec<_> = raw
            .items
            .iter()
            .filter_map(|r| news::item_from_raw(r, &spec, NOW))
            .collect();
        let m = build.run(|| Matcher::new(&games, &favs, &dir));
        annotate.run(|| {
            for item in &mut items {
                m.annotate(item, NOW);
            }
        });
        sum = digest(DIGEST_START, &serde_json::to_string(&items).unwrap());
    }
    parse.line("parse feed, 200 items");
    build.line("build the matcher, 800 teams");
    annotate.line("match 200 headlines");
    println!("    digest {sum:016x}");
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_playlist() {
    let text = saturday::playlist(2_000, 25);
    let (mut c, mut sum) = (Cost::default(), DIGEST_START);
    for _ in 0..50 {
        let rows = c.run(|| lineup::parse_m3u(&text));
        sum = digest(DIGEST_START, &format!("{rows:?}"));
    }
    println!();
    c.line("parse_m3u, 2,000 channels");
    println!(
        "    {:.1} KB, digest {sum:016x}",
        text.len() as f64 / 1024.0
    );
}
