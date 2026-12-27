//! Timing harness for the shell's one-second loop (ez-039): `Runtime::tick` and what it sends to
//! the page, on a busy Saturday with a big playlist. `#[ignore]`d, prints numbers, asserts nothing
//! about time. Run in release, one at a time:
//!
//! ```sh
//! cargo test --release -p endzone --lib perf_ -- --ignored --nocapture --test-threads=1
//! ```
//!
//! `EZ_PERF_OUT=<dir>` also writes every event the shell would send, for the page's harness
//! (`scripts/perf/ui.mjs`) to play back in Chrome.

use super::*;
use crate::imgcache::{Fetched, Fetcher};
use endzone_core::model::Board;
use std::path::PathBuf;

#[path = "../../../crates/endzone-core/tests/support/saturday.rs"]
mod saturday;
use saturday::{digest, Cost, DIGEST_START};

#[global_allocator]
static ALLOC: saturday::Counting = saturday::Counting;

const NOW: Millis = 1_794_679_200_000;
const GAMES: usize = 64;

struct Png;

impl Fetcher for Png {
    fn fetch(&self, _url: &str) -> Result<Fetched, String> {
        Ok(Fetched {
            content_type: Some("image/png".into()),
            body: b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec(),
        })
    }
}

fn poll(r: &mut Runtime, n: u32, now: Millis) {
    let games = saturday::board(GAMES, n, now);
    let Mode::Live { engine, .. } = &mut r.mode else {
        panic!("expected a live engine");
    };
    for sport in saturday::SPORTS {
        let mine: Vec<_> = games.iter().filter(|g| g.sport == sport).cloned().collect();
        engine.ingest_scoreboard(now, mine);
        engine.note_board(Board::of(sport), now);
    }
}

/// A live app: ESPN boards, ten starred teams, `channels` playlist channels with four of the
/// games on tiles, full headline store, twelve clips, every logo and picture cached.
fn saturday_app(name: &str, channels: usize) -> (Runtime, PathBuf) {
    let dir = std::env::temp_dir().join(format!("endzone-perf-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let mut r = Runtime::new(Store::new(&dir), NOW);
    let stars: Vec<_> = (0..10)
        .map(|i| {
            let t = saturday::team(i * 9);
            serde_json::json!({"id": t.id, "abbr": t.abbr, "name": t.name, "sport": "college_football"})
        })
        .collect();
    r.save_settings(
        NOW,
        &serde_json::json!({
            "dataAdapter": "espn", "espnPersonalUseAck": true, "favoriteTeams": stars,
        }),
    )
    .unwrap();
    let logos = Arc::new(LogoCache::new(dir.join("logos"), Arc::new(Png)));
    let images = Arc::new(NewsImageCache::new(dir.join("img"), Arc::new(Png)));
    r.set_logo_cache(Arc::clone(&logos));
    r.set_news_images(Arc::clone(&images));
    // Headlines and clips arrive through the same jobs the loop runs.
    for round in 0..8 {
        for job in r.due_jobs(NOW + round) {
            match &job.kind {
                JobKind::News { .. } => {
                    let body = saturday::rss(round as usize * 400 + job.request.url.len() * 3, 100);
                    r.ingest_news(
                        NOW + round,
                        &job,
                        Ok(FeedFetch::Body {
                            bytes: body.into_bytes(),
                            etag: None,
                            last_modified: None,
                            content_type: "application/rss+xml".into(),
                        }),
                    );
                }
                JobKind::Clips { source_id, .. } => {
                    let n = source_id.len() + source_id.bytes().map(usize::from).sum::<usize>();
                    r.ingest(NOW + round, &job, Ok(saturday::clip_feed(n % 40, 15)));
                }
                _ => {}
            }
        }
    }
    poll(&mut r, 0, NOW);
    if channels > 0 {
        r.save_source(
            NOW,
            &entries::SaveRequest {
                kind: Some(endzone_core::sources::detect::DetectedKind::M3uText),
                text: saturday::playlist(channels, 25),
                name: "Example list".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let ids: Vec<String> = r
            .sources()
            .sources
            .iter()
            .filter(|s| s.label.contains(" vs "))
            .take(4)
            .map(|s| s.id.clone())
            .collect();
        for (i, id) in ids.iter().enumerate() {
            r.assign_source(NOW, i as u8, Some(id)).unwrap();
        }
    }
    // Two passes so every picture is asked for, then downloaded.
    for i in 1..4 {
        r.tick(NOW + i);
        settle(&logos, &images);
    }
    (r, dir)
}

/// Wait for the background downloads, so no run measures them.
fn settle(logos: &LogoCache, images: &NewsImageCache) {
    for _ in 0..2_000 {
        if logos.idle() && images.cache().idle() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    panic!("downloads did not finish");
}

/// The events the polling loop sends for one tick: name and JSON.
fn events(_r: &mut Runtime, snap: &UiSnapshot) -> Vec<(&'static str, String)> {
    vec![("snapshot", serde_json::to_string(snap).unwrap())]
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_shell_loop() {
    let out = std::env::var_os("EZ_PERF_OUT").map(PathBuf::from);
    for (channels, secs) in [(0usize, 60u32), (200, 60), (1000, 30)] {
        let (mut r, dir) = saturday_app(&format!("loop{channels}"), channels);
        let (mut jobs, mut tick, mut quiet, mut send, mut ingest) =
            <(Cost, Cost, Cost, Cost, Cost)>::default();
        let mut bytes = 0usize;
        let mut sum = DIGEST_START;
        let mut record = String::new();
        for s in 1..=secs {
            let now = NOW + 1_000 * u64::from(s);
            jobs.run(|| r.due_jobs(now));
            let fresh = s % 15 == 0;
            if fresh {
                poll(&mut r, s / 15, now);
                ingest.run(|| r.remap_if_needed(now));
            }
            let snap = if fresh { &mut tick } else { &mut quiet }.run(|| r.tick(now));
            let sent = send.run(|| events(&mut r, &snap));
            sum = digest(sum, &serde_json::to_string(&snap).unwrap());
            for (name, body) in sent {
                bytes += body.len();
                if channels == 200 {
                    record.push_str(&format!("{s}\t{name}\t{body}\n"));
                }
            }
        }
        println!("\n== {channels} playlist channels, {GAMES} games, {secs} s, digest {sum:016x}");
        jobs.line("due_jobs");
        ingest.line("remap after a poll");
        tick.line("tick with new boards");
        quiet.line("tick, nothing new");
        send.line("build the events");
        let ms =
            (jobs.total + tick.total + quiet.total + send.total + ingest.total).as_secs_f64() * 1e3;
        println!(
            "loop work {:.3} ms per second, events {:.1} KB per second",
            ms / f64::from(secs),
            bytes as f64 / 1024.0 / f64::from(secs)
        );
        let mut list = Cost::default();
        let mut size = 0;
        for _ in 0..20 {
            size = list
                .run(|| serde_json::to_string(&r.sources()).unwrap())
                .len();
        }
        list.line("list_sources + JSON");
        println!("list_sources {:.1} KB", size as f64 / 1024.0);
        let mut page = Cost::default();
        for i in 0..20 {
            page.run(|| {
                serde_json::to_string(&r.get_news(NOW + 90_000 + i, NewsQuery::default())).unwrap()
            });
        }
        page.line("get_news + JSON");
        if let (Some(out), 200) = (&out, channels) {
            std::fs::create_dir_all(out).unwrap();
            std::fs::write(out.join("events.tsv"), record).unwrap();
            let sources = serde_json::to_string(&r.sources()).unwrap();
            std::fs::write(out.join("sources.json"), sources).unwrap();
            let settings = serde_json::to_string(&r.settings()).unwrap();
            std::fs::write(out.join("settings.json"), settings).unwrap();
            let news =
                serde_json::to_string(&r.get_news(NOW + 90_000, NewsQuery::default())).unwrap();
            std::fs::write(out.join("news.json"), news).unwrap();
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// One feed body: parse, sanitize, match every headline against the board and merge.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_news_ingest() {
    let (mut r, dir) = saturday_app("news", 0);
    let feed = r
        .stored
        .prefs
        .news_feeds
        .iter()
        .find(|f| f.enabled)
        .unwrap()
        .clone();
    let job = Job {
        kind: JobKind::News {
            feed_id: feed.id.clone(),
        },
        request: HttpRequest::get(endzone_core::http::CallKind::News, feed.url.clone()),
        generation: r.data_generation,
    };
    let mut cost = Cost::default();
    for i in 0..10u64 {
        let bytes = saturday::rss(10_000 + 20 * i as usize, 100).into_bytes();
        let body = Ok(FeedFetch::Body {
            bytes,
            etag: None,
            last_modified: None,
            content_type: "application/rss+xml".into(),
        });
        cost.run(|| r.ingest_news(NOW + 5_000 + i, &job, body));
    }
    println!("\n{} stored headlines", r.news_store.items.len());
    cost.line("ingest_news, 100 items");
    println!(
        "digest {:016x}",
        digest(DIGEST_START, &r.news_store.to_json())
    );
    let _ = std::fs::remove_dir_all(dir);
}
