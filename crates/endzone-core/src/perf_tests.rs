//! Timing harness for the picture watch and commercial detection (backlog ez-006).
//!
//! Every test here is `#[ignore]`d and prints numbers instead of asserting on them, so the
//! normal `cargo test` run stays fast and machine-independent. Run them in release, one at a
//! time so they don't compete for cores:
//!
//! ```sh
//! cargo test --release -p endzone-core --lib perf_ -- --ignored --nocapture --test-threads=1
//! ```
//!
//! The frames are synthetic 416×234 broadcasts (the size `hlsPlayer.captureFrame` sends): a
//! moving picture, a bottom-right scorebug plate with a ticking clock, a corner network mark,
//! then a commercial with no plate. No network and no real stream.

use crate::breaks::picture::{self, paint_face, Face, PictureWatch, ScreenWord};
use crate::breaks::scorebug::GrayFrame;
use crate::engine::{Command, Engine, EngineConfig, EngineMode, OcrSample, UiSnapshot};
use crate::model::Millis;
use crate::replay::{self, eval::Suite, Fixture};
use std::hint::black_box;
use std::time::{Duration, Instant};

pub(crate) const W: usize = 416;
pub(crate) const H: usize = 234;

/// Moving picture under everything: a different texture every frame.
fn moving(f: &mut GrayFrame, n: u32, commercial: bool) {
    let salt = if commercial { 7 } else { 3 };
    for y in 0..H {
        for x in 0..W {
            let v = (x as u32 * salt + y as u32 * 5 + n * 11) % 97;
            f.pixels[y * W + x] = (40 + v) as u8;
        }
    }
}

/// A frame of the game: the plate shows `CWT 9  LKS 6` over `1ST m:ss`.
pub(crate) fn game_frame(n: u32) -> GrayFrame {
    let mut f = GrayFrame::filled(W, H, 40);
    moving(&mut f, n, false);
    for y in 180..230 {
        for x in 250..410 {
            f.pixels[y * W + x] = 12;
        }
    }
    let secs = 600u32.saturating_sub(n);
    paint_face(&mut f, 260, 186, "CWT 9  LKS 6", Face::Broadcast);
    let clock = format!("1ST {}:{:02}", secs / 60, secs % 60);
    paint_face(&mut f, 260, 206, &clock, Face::Broadcast);
    network_mark(&mut f);
    f
}

/// A commercial: moving picture, no plate, no network mark.
pub(crate) fn commercial_frame(n: u32) -> GrayFrame {
    let mut f = GrayFrame::filled(W, H, 30);
    moving(&mut f, n, true);
    f
}

fn network_mark(f: &mut GrayFrame) {
    for y in 8..26 {
        for x in 370..400 {
            f.pixels[y * W + x] = if (x + y) % 2 == 0 { 20 } else { 235 };
        }
    }
}

/// What a system text engine would read on the frame, in picture fractions.
pub(crate) fn words(n: u32, game: bool) -> Vec<ScreenWord> {
    let w = |text: &str, x: usize, y: usize, len: usize| ScreenWord {
        text: text.to_string(),
        x: x as f32 / W as f32,
        y: y as f32 / H as f32,
        w: (len * 7) as f32 / W as f32,
        h: 9.0 / H as f32,
    };
    if !game {
        return vec![w("SAVE", 120, 100, 4), w("25%", 160, 100, 3)];
    }
    let secs = 600u32.saturating_sub(n);
    vec![
        w("CWT", 260, 186, 3),
        w("9", 290, 186, 1),
        w("LKS", 312, 186, 3),
        w("6", 342, 186, 1),
        w("1ST", 260, 206, 3),
        w(&format!("{}:{:02}", secs / 60, secs % 60), 290, 206, 4),
    ]
}

/// Frame `i` of a script: 120 game frames, 60 commercial frames, 120 game frames.
pub(crate) fn script_frame(i: u32) -> (GrayFrame, bool) {
    if (120..180).contains(&i) {
        (commercial_frame(i), false)
    } else {
        (game_frame(i), true)
    }
}

pub(crate) struct Stat {
    pub n: usize,
    pub total: Duration,
    pub max: Duration,
}

impl Stat {
    pub fn new() -> Self {
        Self {
            n: 0,
            total: Duration::ZERO,
            max: Duration::ZERO,
        }
    }
    pub fn add(&mut self, d: Duration) {
        self.n += 1;
        self.total += d;
        self.max = self.max.max(d);
    }
    pub fn mean_us(&self) -> f64 {
        if self.n == 0 {
            return 0.0;
        }
        self.total.as_secs_f64() * 1e6 / self.n as f64
    }
    pub fn max_us(&self) -> f64 {
        self.max.as_secs_f64() * 1e6
    }
}

/// FNV-1a over the debug text of every output, so a speed-up can show it changed nothing.
pub(crate) struct Digest(u64);

impl Digest {
    pub fn new() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
    pub fn add(&mut self, v: &impl std::fmt::Debug) {
        for b in format!("{v:?}").bytes() {
            self.0 ^= u64::from(b);
            self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        }
    }
}

fn time<T>(f: impl FnOnce() -> T) -> (T, Duration) {
    let t = Instant::now();
    let out = f();
    (out, t.elapsed())
}

/// The picture watch alone, per frame, by phase. With and without a system read.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_picture_watch_per_frame() {
    for with_read in [false, true] {
        let mut watch = PictureWatch::default();
        let phases = [
            ("search (game 0-29)", 0u32..30),
            ("steady game (30-119)", 30..120),
            ("commercial (120-179)", 120..180),
            ("game back (180-299)", 180..300),
        ];
        println!(
            "picture watch push_read, 416x234, read={}",
            if with_read {
                "system words"
            } else {
                "none (built-in reader)"
            }
        );
        let mut states = Vec::new();
        let mut digest = Digest::new();
        for (name, range) in phases {
            let mut st = Stat::new();
            for i in range {
                let (frame, game) = script_frame(i);
                let read = with_read.then(|| words(i, game));
                let (up, d) = time(|| watch.push_read(&frame, read.as_deref(), Some(600 - i)));
                st.add(d);
                states.push(up.bug_present);
                digest.add(&up);
                black_box(up);
            }
            println!(
                "  {name:<24} n={:>3} mean {:>8.1} us  max {:>8.1} us",
                st.n,
                st.mean_us(),
                st.max_us()
            );
        }
        let on = states.iter().filter(|s| **s == Some(true)).count();
        let off = states.iter().filter(|s| **s == Some(false)).count();
        println!(
            "  bug_present: on {on}, off {off}, unknown {}",
            states.len() - on - off
        );
        println!("  output digest {:016x}", digest.0);
    }
}

/// Base64 decode of one 416×234 sample (what `observe_frame` does before the watch).
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_decode_gray() {
    let f = game_frame(1);
    let b64 = picture::encode_gray(&f.pixels);
    let mut st = Stat::new();
    for _ in 0..200 {
        let (g, d) = time(|| picture::decode_gray(&b64, W, H));
        assert!(g.is_some());
        black_box(g);
        st.add(d);
    }
    println!(
        "decode_gray 416x234 ({} b64 chars): mean {:.1} us max {:.1} us",
        b64.len(),
        st.mean_us(),
        st.max_us()
    );
}

/// The football suite's seed-11 slate with `tiles` tiles, and `extra` copies of its games
/// under new ids so the slate is as big as a real Saturday. Replayed for an hour at 1 s ticks
/// so the games, breaks and histories are mid-afternoon.
pub(crate) fn slate_engine(tiles: usize, extra: usize) -> (Engine, Millis) {
    let mut fx: Fixture = Suite::Football.fixture(11);
    fx.tiles.truncate(tiles);
    let mut e = replay::engine_for(&fx, EngineMode::Replay, EngineConfig::default());
    let mut cursor = 0usize;
    let mut t = fx.start_ms;
    let end = fx.start_ms + 60 * 60_000;
    while t <= end {
        while cursor < fx.events.len() && fx.events[cursor].at() <= t {
            replay::apply_event(&mut e, &fx.events[cursor], t);
            cursor += 1;
        }
        e.tick(t);
        t += 1_000;
    }
    if extra > 0 {
        let base: Vec<_> = e.slate.games().cloned().collect();
        let mut more = Vec::new();
        for k in 0..extra {
            let mut g = base[k % base.len()].clone();
            g.id = format!("x{k}-{}", g.id);
            more.push(g);
        }
        let mut all = base;
        all.extend(more);
        e.ingest_scoreboard(t, all);
        e.tick(t);
    }
    (e, t)
}

fn observe(tile: u8, frame: &GrayFrame, read: Option<Vec<ScreenWord>>) -> Command {
    Command::ObserveFrame {
        tile,
        width: frame.width as u16,
        height: frame.height as u16,
        gray: picture::encode_gray(&frame.pixels),
        read,
        ocr: None,
    }
}

/// One engine tick, the snapshot clones and its JSON, by tile count and slate size.
/// Then the per-frame path the desktop shell runs for every sample today
/// (`engine_command`: command, full tick, two snapshot clones, JSON for the emit).
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_engine_tick_and_frame_path() {
    println!(
        "{:>5} {:>5} | {:>9} {:>9} {:>9} {:>9} | {:>9} {:>9} | {:>10} {:>10}",
        "tiles",
        "games",
        "tick us",
        "clone us",
        "json us",
        "json KB",
        "frame us",
        "path us",
        "now ms/s",
        "1tick ms/s"
    );
    println!("(last column: digest of every tile view and featured pick on the frame path)");
    for extra in [0usize, 56] {
        for tiles in [1usize, 2, 4, 6, 8] {
            let (mut e, mut now) = slate_engine(tiles, extra);
            let games = e.slate.games().count();
            let decoded: Vec<u8> = e
                .tiles
                .iter()
                .filter(|t| t.detection == crate::model::DetectionMode::DataAndScorebug)
                .map(|t| t.index)
                .collect();
            let (mut tick, mut clone, mut json) = (Stat::new(), Stat::new(), Stat::new());
            let mut bytes = 0usize;
            for _ in 0..200 {
                now += 1_000;
                let (snap, d) = time(|| e.tick(now));
                tick.add(d);
                let (c, d) = time(|| snap.clone());
                clone.add(d);
                let (s, d) = time(|| serde_json::to_string(&c).expect("json"));
                json.add(d);
                bytes = s.len();
                black_box((snap, c, s));
            }
            // The frame path: every decoded tile sends one sample a second.
            let mut frame = Stat::new();
            let mut path = Stat::new();
            let mut digest = Digest::new();
            for i in 0..120u32 {
                now += 1_000;
                for (k, tile) in decoded.iter().enumerate() {
                    let f = game_frame(i * 7 + k as u32);
                    let cmd = observe(*tile, &f, None);
                    let started = Instant::now();
                    let before = e.tiles.clone();
                    let (r, d) = time(|| e.command(now + k as u64, cmd));
                    frame.add(d);
                    black_box((r, before));
                    let snap = e.tick(now + k as u64);
                    digest.add(&snap.tiles);
                    digest.add(&snap.featured);
                    let last = snap.clone();
                    let emitted = last.clone();
                    let s = serde_json::to_string(&emitted).expect("json");
                    black_box((snap, last, s));
                    path.add(started.elapsed());
                }
            }
            let n = decoded.len() as f64;
            let loop_tick = tick.mean_us() + clone.mean_us() + json.mean_us();
            let now_per_s = (loop_tick + n * path.mean_us()) / 1000.0;
            let one_tick = (loop_tick + n * frame.mean_us()) / 1000.0;
            println!(
                "{:>5} {:>5} | {:>9.1} {:>9.1} {:>9.1} {:>9.1} | {:>9.1} {:>9.1} | {:>10.2} {:>10.2} | {:016x}",
                tiles,
                games,
                tick.mean_us(),
                clone.mean_us(),
                json.mean_us(),
                bytes as f64 / 1024.0,
                frame.mean_us(),
                path.mean_us(),
                now_per_s,
                one_tick,
                digest.0
            );
        }
    }
    println!(
        "frame us = engine.command(ObserveFrame) only; path us = what engine_command does per sample \
         (tiles clone + command + tick + 2 snapshot clones + JSON); now ms/s = loop tick + one path per \
         decoded tile per second; 1tick ms/s = loop tick + command only"
    );
}

/// The IPC side of one sample: Tauri parses the invoke body into a `serde_json::Value`, then
/// deserializes `Command` from it. Sizes match `hlsPlayer.captureFrame` on a 1080p stream.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_observe_frame_ipc_payload() {
    let motion = game_frame(3);
    let gray = picture::encode_gray(&motion.pixels);
    // 1080p source: scale = 1280/1920; bands 0.35 and 0.30 of the height.
    let (bw, top, bot) = (1280usize, 252usize, 216usize);
    let band: Vec<u8> = (0..bw * (top + bot)).map(|i| (i % 251) as u8).collect();
    let ocr = OcrSample {
        width: bw as u16,
        height: (top + bot) as u16,
        top: top as u16,
        top_frac: 0.35,
        bottom_frac: 0.30,
        gray: picture::encode_gray(&band),
    };
    for (label, with_ocr) in [("motion only", false), ("motion + OCR bands", true)] {
        let cmd = Command::ObserveFrame {
            tile: 0,
            width: W as u16,
            height: H as u16,
            gray: gray.clone(),
            read: None,
            ocr: with_ocr.then(|| ocr.clone()),
        };
        let body = serde_json::json!({ "cmd": cmd }).to_string();
        let mut st = Stat::new();
        for _ in 0..50 {
            let (c, d) = time(|| {
                let v: serde_json::Value = serde_json::from_slice(body.as_bytes()).expect("value");
                let c: Command = serde::Deserialize::deserialize(&v["cmd"]).expect("command");
                c
            });
            black_box(c);
            st.add(d);
        }
        println!(
            "{label:<20} invoke body {:>8.1} KB  parse+deserialize mean {:>8.1} us max {:>8.1} us",
            body.len() as f64 / 1024.0,
            st.mean_us(),
            st.max_us()
        );
    }
}

/// How much of a UI snapshot is the same from one second to the next.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_snapshot_size() {
    let (mut e, now) = slate_engine(8, 56);
    let snap: UiSnapshot = e.tick(now + 1_000);
    let part = |v: serde_json::Value| v.to_string().len();
    let full = serde_json::to_value(&snap).expect("value");
    println!("snapshot JSON {} bytes", full.to_string().len());
    if let serde_json::Value::Object(map) = full {
        let mut parts: Vec<(String, usize)> = map.into_iter().map(|(k, v)| (k, part(v))).collect();
        parts.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        for (k, n) in parts.iter().take(8) {
            println!("  {k:<12} {n:>8} bytes");
        }
    }
}

/// Snapshots the desktop shell sends per second on the frame path (ez-006 PERF-4). Each decoded
/// tile samples once a second through the 300-frame game / commercial / game script, each at
/// its own phase, so break calls and returns happen. "every sample" is the shell before PERF-4
/// (one emit per frame command plus the polling loop's); "decisions" sends a frame's snapshot
/// only when `UiSnapshot::decisions_differ` from the tick before.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_frame_emits() {
    println!(
        "{:>5} | {:>18} {:>18} | {:>12}",
        "tiles", "every sample /s", "decisions /s", "frame ticks"
    );
    for tiles in [1usize, 2, 4, 6, 8] {
        let (mut e, mut now) = slate_engine(tiles, 0);
        let decoded: Vec<u8> = e
            .tiles
            .iter()
            .filter(|t| t.detection == crate::model::DetectionMode::DataAndScorebug)
            .map(|t| t.index)
            .collect();
        let mut last: UiSnapshot;
        let secs = 300u32;
        let (mut frames, mut decided) = (0u32, 0u32);
        for i in 0..secs {
            now += 1_000;
            // The polling loop's tick, always sent.
            last = e.tick(now);
            for (k, tile) in decoded.iter().enumerate() {
                let (f, _) = script_frame((i + k as u32 * 37) % 300);
                let at = now + 1 + k as u64;
                e.command(at, observe(*tile, &f, None));
                let snap = e.tick(at);
                frames += 1;
                if last.decisions_differ(&snap) {
                    decided += 1;
                }
                last = snap;
            }
        }
        let s = f64::from(secs);
        println!(
            "{:>5} | {:>18.2} {:>18.2} | {:>12}",
            decoded.len(),
            1.0 + f64::from(frames) / s,
            1.0 + f64::from(decided) / s,
            frames
        );
    }
}

/// Samples per second with the director-score split (ez-006, Spectra's decision): the seed-11
/// slate's tiles get decoded stream sources, the webview offers a frame per tile every second,
/// and the engine takes what each tile's interval allows (what the webview captures once it
/// follows `sampleMs`). "core ms/s" is the frame path for the accepted samples.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_ranked_sampling() {
    use crate::engine::TileSource;
    use crate::model::SourceKind;
    use std::collections::BTreeMap;
    println!(
        "{:>5} | {:>12} {:>12} | {:>12} {:>12} | {:>16}",
        "tiles", "offered /s", "taken /s", "core ms/s", "split off", "slow tiles (end)"
    );
    for tiles in [1usize, 2, 4, 6, 8] {
        let mut row = Vec::new();
        let mut slow_end = 0;
        for split in [true, false] {
            let (mut e, mut now) = slate_engine(tiles, 0);
            let mut cfg = EngineConfig::default();
            cfg.director.sampling.enabled = split;
            e.apply_config(&cfg);
            let sources: BTreeMap<u8, TileSource> = e
                .tiles
                .iter()
                .map(|t| {
                    (
                        t.index,
                        TileSource {
                            id: format!("s{}", t.index),
                            label: "HLS stream URL".into(),
                            type_label: "HLS stream URL".into(),
                            detail: "stream.example.org".into(),
                            kind: SourceKind::StreamUrl {
                                url: format!("https://stream.example.org/{}.m3u8", t.index),
                                headers: vec![],
                            },
                        },
                    )
                })
                .collect();
            let all = e.tiles.clone();
            e.set_tiles(all, sources);
            let decoded: Vec<u8> = e.tiles.iter().map(|t| t.index).collect();
            let mut snap = e.tick(now);
            let (mut offered, mut taken) = (0u32, 0u32);
            let mut core = Duration::ZERO;
            let secs = 300u32;
            for i in 0..secs {
                now += 1_000;
                snap = e.tick(now);
                for (k, tile) in decoded.iter().enumerate() {
                    offered += 1;
                    let at = now + 1 + k as u64;
                    if !e.frame_due(*tile, at) {
                        continue;
                    }
                    taken += 1;
                    let (f, _) = script_frame((i + k as u32 * 37) % 300);
                    let cmd = observe(*tile, &f, None);
                    let started = Instant::now();
                    e.command(at, cmd);
                    black_box(e.tick(at));
                    core += started.elapsed();
                }
            }
            if split {
                slow_end = snap.tiles.iter().filter(|t| t.sample_ms > 1_000).count();
            }
            let s = f64::from(secs);
            row.push((
                f64::from(offered) / s,
                f64::from(taken) / s,
                core.as_secs_f64() * 1e3 / s,
            ));
        }
        println!(
            "{:>5} | {:>12.2} {:>12.2} | {:>12.2} {:>12.2} | {:>16}",
            tiles, row[0].0, row[0].1, row[0].2, row[1].2, slow_end
        );
    }
    println!(
        "split off = the same run with DirectorConfig::sampling turned off (every sample taken)"
    );
}

/// The search for a see-through network mark (ez-047) on a broadcast that pans and cuts: with a mark
/// to find, and with none, where the search goes on.
#[test]
#[ignore = "timing harness; run in release with --ignored --nocapture"]
fn perf_see_through_mark() {
    use crate::breaks::watermark::scenes::{Broadcast, Show};
    for (name, opacity) in [
        ("no mark", None),
        ("solid mark", Some(1.0)),
        ("30% mark", Some(0.3)),
    ] {
        let mut shown = Broadcast::new(5, opacity);
        let frames: Vec<(GrayFrame, Vec<ScreenWord>)> = (0..1_200)
            .map(|i| {
                let f = shown.next(Show::Live);
                (f, words(i, true))
            })
            .collect();
        let mut watch = PictureWatch::default();
        let mut phases = [Stat::new(), Stat::new()];
        for (i, (frame, read)) in frames.iter().enumerate() {
            let (up, d) = time(|| watch.push_read(frame, Some(read), None));
            phases[usize::from(i >= 60)].add(d);
            black_box(up);
        }
        println!(
            "{name:<11} first minute mean {:>6.1} us  max {:>6.1} us | next 19 minutes mean {:>6.1} us  max {:>6.1} us",
            phases[0].mean_us(),
            phases[0].max_us(),
            phases[1].mean_us(),
            phases[1].max_us()
        );
    }
}
