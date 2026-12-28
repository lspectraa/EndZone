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
use crate::outbox::Outbox;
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
fn events(out: &mut Outbox, snap: &Arc<UiSnapshot>) -> Vec<(&'static str, String)> {
    let update = out.next(Arc::clone(snap));
    vec![("snapshot", serde_json::to_string(&update).unwrap())]
}

/// One run of the loop. `phone` sends what the phone UI sends first (four screens). Results are
/// written under `EZ_PERF_OUT/<record>` for the page's harness.
fn shell_loop(channels: usize, secs: u32, phone: bool, record: Option<&str>) {
    let out = record
        .and_then(|name| std::env::var_os("EZ_PERF_OUT").map(|dir| PathBuf::from(dir).join(name)));
    let (mut r, dir) = saturday_app(&format!("loop{channels}{phone}"), channels);
    if phone {
        let set = Command::SetSlots {
            capacity: 4,
            unplayable: vec![],
        };
        assert!(r.command(NOW + 5, set).ok);
        r.tick(NOW + 6);
    }
    let mut page = Outbox::default();
    let start = serde_json::to_string(&page.whole(r.snapshot(NOW + 7))).unwrap();
    let (mut jobs, mut tick, mut quiet, mut send, mut ingest) =
        <(Cost, Cost, Cost, Cost, Cost)>::default();
    let mut bytes = 0usize;
    let mut sum = DIGEST_START;
    let mut events_sent = String::new();
    for s in 1..=secs {
        let now = NOW + 1_000 * u64::from(s);
        jobs.run(|| r.due_jobs(now));
        let fresh = s % 15 == 0;
        if fresh {
            poll(&mut r, s / 15, now);
            ingest.run(|| r.remap_if_needed(now));
        }
        let snap = if fresh { &mut tick } else { &mut quiet }.run(|| r.tick(now));
        let sent = send.run(|| events(&mut page, &snap));
        sum = digest(sum, &serde_json::to_string(&snap).unwrap());
        for (name, body) in sent {
            bytes += body.len();
            if out.is_some() {
                events_sent.push_str(&format!("{s}\t{name}\t{body}\n"));
            }
        }
    }
    let kind = if phone { "phone" } else { "desktop" };
    println!(
        "\n== {kind}, {channels} playlist channels, {GAMES} games, {secs} s, digest {sum:016x}"
    );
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
    if let Some(out) = out {
        let news = serde_json::to_string(&r.get_news(NOW + 90_000, NewsQuery::default())).unwrap();
        std::fs::create_dir_all(&out).unwrap();
        for (name, body) in [
            ("start.json", start),
            ("events.tsv", events_sent),
            ("sources.json", serde_json::to_string(&r.sources()).unwrap()),
            (
                "settings.json",
                serde_json::to_string(&r.settings()).unwrap(),
            ),
            ("news.json", news),
        ] {
            std::fs::write(out.join(name), body).unwrap();
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_shell_loop() {
    shell_loop(0, 60, false, None);
    shell_loop(200, 60, false, Some("desktop"));
    shell_loop(1000, 30, false, None);
}

#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_shell_loop_phone() {
    shell_loop(200, 60, true, Some("phone"));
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

/// The page asks for the channel list every four seconds, so that marks show once they are
/// downloaded. 200 channels, the most the app lists, with every mark cached.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_channel_poll() {
    let (mut r, dir) = saturday_app("channels", 0);
    let urls = vec!["https://addon.example.com/manifest.json".to_string()];
    let channels = (0..200)
        .map(|i| CachedChannel {
            id: format!("network:{i}"),
            kind: "tv".into(),
            name: format!("Harbor Sports {i}"),
            description: "Live games and studio shows, all day.".into(),
            manifest_url: urls[0].clone(),
            logo: saturday::team(i % 80).logo,
        })
        .collect();
    r.store_channels(urls.clone(), channels);
    let state = crate::AppState::new(r);
    let mut cost = Cost::default();
    let answer = |known| {
        let stored = state.lock().cached_channels(&urls).unwrap();
        crate::ChannelAnswer::new(crate::channels_for_ui(&stored, &state), known)
    };
    let known = Some(answer(None).rev);
    let mut bytes = 0;
    for _ in 0..50 {
        bytes = cost.run(|| serde_json::to_string(&answer(known)).unwrap().len());
    }
    println!("\n{bytes} bytes for a poll with nothing new");
    cost.line("list_linear_channels + JSON");
    let _ = std::fs::remove_dir_all(dir);
}

/// What the shell does before the window is there (`startup::manage`): settings with 200 playlist
/// channels, a full headline store, and the picture caches of a few weeks.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_startup() {
    let (r, dir) = saturday_app("startup", 200);
    r.persist();
    drop(r);
    for (sub, n) in [("logos", 600), ("img", 900)] {
        for i in 0..n {
            let file = dir.join(sub).join(format!("{i:032x}.png"));
            std::fs::write(file, b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR").unwrap();
        }
    }
    let mut cost: [Cost; 8] = Default::default();
    for _ in 0..20 {
        let [demo, runtime, logos, client, news, images, first, all] = &mut cost;
        demo.run(|| DemoDriver::new(DEMO_SEED, Default::default()));
        all.run(|| {
            let mut r = runtime.run(|| Runtime::new(Store::new(&dir), NOW));
            let fetcher = client.run(|| crate::imgcache::LazyFetcher::new(crate::logos::MAX_FILE));
            r.set_logo_cache(
                logos.run(|| Arc::new(LogoCache::new(dir.join("logos"), Arc::new(fetcher)))),
            );
            news.run(|| r.set_news_dir(dir.join("news")));
            let fetcher =
                client.run(|| crate::imgcache::LazyFetcher::new(crate::imgcache::NEWS_MAX_FILE));
            r.set_news_images(
                images.run(|| Arc::new(NewsImageCache::new(dir.join("img"), Arc::new(fetcher)))),
            );
            first.run(|| serde_json::to_string(&r.snapshot(NOW)).unwrap());
        });
    }
    println!();
    for (cost, name) in cost.iter().zip([
        "one demo engine",
        "Runtime::new",
        "open the logo cache",
        "one picture HTTP client",
        "read the headlines",
        "open the picture cache",
        "first snapshot + JSON",
        "all of it",
    ]) {
        cost.line(name);
    }
    let _ = std::fs::remove_dir_all(dir);
}
