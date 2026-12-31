//! Property / fuzz tests for everything that parses untrusted input (backlog item 2).
//!
//! No extra dependencies: inputs come from the core's deterministic `sim::Rng`, so every run
//! checks the same cases and a failure prints the input that broke. Each test mixes random
//! strings with mutations of valid inputs (hostile fragments spliced in, characters dropped or
//! replaced) and checks invariants, not just "doesn't panic". All hosts are `example.*`
//! placeholders or private addresses.

use endzone_core::model::SourceKind;
use endzone_core::news::BUILTIN_FEEDS;
use endzone_core::secret::Secret;
use endzone_core::session::{DataAdapterId, Prefs};
use endzone_core::sim::Rng;
use endzone_core::sources::addon::{self, IgnoredReason};
use endzone_core::sources::lineup;
use endzone_core::sources::url::{self, UrlError, MAX_URL_LEN};
use endzone_core::sources::{clean_headers, MAX_HEADERS, MAX_LABEL};
use serde_json::{json, Value};

const SEEDS: [&str; 10] = [
    "https://stream.example.org/live/index.m3u8?token=abc",
    "http://192.168.1.50:5004/auto/v4.1",
    "https://addons.example.net/my-channels/manifest.json",
    "http://[2001:db8::1]:8080/x.m3u8",
    "https://cdn.example.com/a.mp4#t=10",
    "http://tuner.local/lineup.json",
    "https://example.org./x",
    "http://10.0.0.2/a.ts",
    "https://feeds.example.org/rss.xml",
    "https://www.example.com/watch/channel-4",
];

const FRAGMENTS: [&str; 34] = [
    "@",
    "user:pw@",
    ":11470",
    ":0",
    ":65536",
    ":",
    "[",
    "]",
    "[::1]",
    "[::ffff:7f00:1]",
    "[0:0:0:0:0:0:0:1]",
    "[0::1]",
    "[::ffff:127.0.0.1]",
    "::ffff:127.0.0.1",
    "..",
    "%00",
    "%2F",
    "\u{0}",
    "\r\n",
    "\t",
    " ",
    "\u{202e}",
    "ä",
    "javascript:",
    "file://",
    "//",
    "magnet:?xt=urn:btih:",
    "0x7f000001",
    "2130706433",
    "127.1",
    "#",
    "?",
    "\\",
    "localhost",
];

fn pick<'a, T>(rng: &mut Rng, xs: &'a [T]) -> &'a T {
    &xs[(rng.next_u64() % xs.len() as u64) as usize]
}

fn random_string(rng: &mut Rng, max: usize) -> String {
    const ALPHA: &[char] = &[
        'a', 'z', 'A', '0', '9', '.', '-', '_', '~', ':', '/', '?', '#', '[', ']', '@', '!', '$',
        '&', '\'', '(', ')', '*', '+', ',', ';', '=', '%', ' ', '\t', '\n', '\r', '\u{0}',
        '\u{7f}', '\u{85}', 'é', 'ß', '\u{202e}', '"', '<', '>', '\\', '{', '}',
    ];
    let n = (rng.next_u64() % max as u64) as usize;
    (0..n).map(|_| *pick(rng, ALPHA)).collect()
}

/// A valid seed with one to three mutations.
fn mutated_url(rng: &mut Rng) -> String {
    let mut s: Vec<char> = pick(rng, &SEEDS).chars().collect();
    for _ in 0..=(rng.next_u64() % 3) {
        let at = (rng.next_u64() % (s.len() as u64 + 1)) as usize;
        match rng.next_u64() % 3 {
            0 => {
                let frag: Vec<char> = pick(rng, &FRAGMENTS).chars().collect();
                s.splice(at..at, frag);
            }
            1 if at < s.len() => {
                s.remove(at);
            }
            _ => {
                let c = random_string(rng, 2).chars().next().unwrap_or('x');
                if at < s.len() {
                    s[at] = c;
                }
            }
        }
    }
    s.into_iter().collect()
}

fn url_input(rng: &mut Rng) -> String {
    match rng.next_u64() % 4 {
        0 => random_string(rng, 40),
        1 => format!("https://{}", random_string(rng, 30)),
        _ => mutated_url(rng),
    }
}

fn check_parsed(input: &str, p: &url::ParsedUrl) {
    assert!(p.scheme == "http" || p.scheme == "https", "{input:?}");
    assert_eq!(p.url, input.trim(), "{input:?}");
    assert!(p.url.len() <= MAX_URL_LEN);
    assert!(
        !p.url.chars().any(|c| c.is_whitespace() || c.is_control()),
        "{input:?}"
    );
    let authority = p.url.split_once("://").unwrap().1;
    let authority = authority.split(['/', '?', '#']).next().unwrap();
    assert!(!authority.contains('@'), "credentials kept: {input:?}");
    assert!(!p.host.is_empty() && p.host.is_ascii(), "{input:?}");
    assert!(
        p.host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-.[]:".contains(c)),
        "{input:?}"
    );
    assert!(p.port != Some(0), "{input:?}");
    assert!(
        p.port != Some(11470),
        "streaming-server port accepted: {input:?}"
    );
    assert!(p.path.starts_with('/'));
    // Parsing is idempotent.
    assert_eq!(url::parse_http_url(&p.url).as_ref(), Ok(p), "{input:?}");
}

#[test]
fn url_parser_never_panics_and_keeps_its_invariants() {
    let mut rng = Rng::new(0xE2D2);
    let (mut ok, mut err) = (0, 0);
    for _ in 0..30_000 {
        let input = url_input(&mut rng);
        match url::parse_http_url(&input) {
            Ok(p) => {
                ok += 1;
                check_parsed(&input, &p);
            }
            Err(_) => err += 1,
        }
        if let Ok((p, base)) = url::validate_manifest_url(&input) {
            assert!(p.path.ends_with("/manifest.json"), "{input:?}");
            assert!(p.url.starts_with(&base), "{input:?}");
        }
    }
    // The generator exercises both sides.
    assert!(ok > 3_000 && err > 3_000, "ok {ok} err {err}");
}

#[test]
fn redirects_never_leave_the_rules() {
    let mut rng = Rng::new(0x5ED1);
    for _ in 0..10_000 {
        let from = pick(&mut rng, &SEEDS).to_string();
        let to = url_input(&mut rng);
        let keyed = rng.chance(0.5);
        if url::redirect_allowed(&from, &to, keyed).is_ok() {
            let f = url::parse_http_url(&from).unwrap();
            let t = url::parse_http_url(&to).expect("allowed redirect parses");
            check_parsed(&to, &t);
            assert!(
                !(f.scheme == "https" && t.scheme == "http"),
                "{from} -> {to}"
            );
            if keyed {
                assert_eq!((f.host, f.port), (t.host, t.port), "{from} -> {to}");
            }
        }
    }
}

fn header_pool(rng: &mut Rng) -> Vec<(String, String)> {
    const NAMES: [&str; 12] = [
        "Referer",
        "User-Agent",
        "Host",
        "Cookie",
        "Authorization",
        "X-Ok",
        "Bad Name",
        "",
        "Sec-Fetch-Site",
        "Proxy-Connection",
        "X-Comma",
        "Origin",
    ];
    (0..rng.next_u64() % 20)
        .map(|_| {
            let k = pick(rng, &NAMES).to_string();
            let v = if rng.chance(0.3) {
                random_string(rng, 20)
            } else {
                "https://example.org/".to_string()
            };
            (k, v)
        })
        .collect()
}

fn check_headers(h: &[(String, String)]) {
    assert!(h.len() <= MAX_HEADERS);
    assert_eq!(clean_headers(h), h, "clean_headers is idempotent");
    for (k, v) in h {
        let lk = k.to_ascii_lowercase();
        assert!(!["host", "cookie", "authorization", "origin"].contains(&lk.as_str()));
        assert!(!lk.starts_with("sec-") && !lk.starts_with("proxy-"));
        assert!(!v.chars().any(|c| c.is_control() || c == ','), "{v:?}");
        assert!(!k.contains([' ', ':']));
    }
}

#[test]
fn header_cleaning_is_safe_for_any_input() {
    let mut rng = Rng::new(0x4EAD);
    for _ in 0..5_000 {
        let raw = header_pool(&mut rng);
        check_headers(&clean_headers(&raw));
    }
}

fn random_stream(rng: &mut Rng) -> Value {
    let mut o = serde_json::Map::new();
    let maybe = |rng: &mut Rng| rng.chance(0.35);
    if maybe(rng) {
        o.insert("name".into(), json!(random_string(rng, 120)));
    }
    if maybe(rng) {
        o.insert("url".into(), json!(url_input(rng)));
    }
    if maybe(rng) {
        let id = if rng.chance(0.5) {
            "dQw4w9WgXcQ".to_string()
        } else {
            random_string(rng, 15)
        };
        o.insert("ytId".into(), json!(id));
    }
    if maybe(rng) {
        o.insert("externalUrl".into(), json!(url_input(rng)));
    }
    if rng.chance(0.2) {
        o.insert(
            "infoHash".into(),
            json!("0123456789abcdef0123456789abcdef01234567"),
        );
        o.insert("fileIdx".into(), json!(0));
    }
    if rng.chance(0.1) {
        o.insert("nzbUrl".into(), json!("https://indexer.example.net/x.nzb"));
    }
    if rng.chance(0.1) {
        o.insert("servers".into(), json!(["nntps://news.example.net"]));
    }
    if rng.chance(0.1) {
        o.insert(
            "rarUrls".into(),
            json!([{"url": "https://example.net/a.rar"}]),
        );
    }
    if maybe(rng) {
        let req: serde_json::Map<String, Value> = header_pool(rng)
            .into_iter()
            .map(|(k, v)| (k, json!(v)))
            .collect();
        o.insert(
            "behaviorHints".into(),
            json!({"notWebReady": rng.chance(0.5), "proxyHeaders": {"request": req}}),
        );
    }
    Value::Object(o)
}

#[test]
fn addon_streams_are_not_refused_for_peer_usenet_or_archive_fields() {
    let mut rng = Rng::new(0xADD0);
    let mut accepted = 0;
    let mut extra_fields_kept = 0;
    for _ in 0..3_000 {
        let streams: Vec<Value> = (0..1 + rng.next_u64() % 6)
            .map(|_| random_stream(&mut rng))
            .collect();
        let body = json!({ "streams": streams }).to_string();
        let t = addon::parse_streams(&body).expect("well-formed body parses");
        assert!(t.accepted.len() + t.ignored.len() <= streams.len());
        for (_, reason) in &t.ignored {
            assert!(matches!(
                reason,
                IgnoredReason::BadUrl | IgnoredReason::NoSource
            ));
            let words = reason.words().to_ascii_lowercase();
            assert!(
                !words.contains("peer") && !words.contains("usenet") && !words.contains("archive")
            );
        }
        for s in &streams {
            let has_extra = ["infoHash", "nzbUrl", "servers", "rarUrls", "zipUrls"]
                .iter()
                .any(|k| s.get(*k).is_some());
            let Some(url) = s.get("url").and_then(|v| v.as_str()) else {
                continue;
            };
            let Ok(parsed) = url::parse_http_url(url) else {
                continue;
            };
            if has_extra {
                extra_fields_kept += 1;
                assert!(
                    t.accepted.iter().any(|a| {
                        matches!(&a.kind, SourceKind::StreamUrl { url, .. } if url == &parsed.url)
                    }),
                    "{body}"
                );
            }
        }
        for a in &t.accepted {
            accepted += 1;
            assert!(a.label.chars().count() <= MAX_LABEL && !a.label.is_empty());
            assert!(!a.label.chars().any(char::is_control));
            match &a.kind {
                SourceKind::StreamUrl { url, headers } => {
                    check_parsed(url, &url::parse_http_url(url).unwrap());
                    check_headers(headers);
                }
                SourceKind::VideoEmbed { video_id } => assert!(addon::video_id_ok(video_id)),
                SourceKind::ProviderWindow { external_url } => {
                    url::parse_http_url(external_url).unwrap();
                }
                other => panic!("unexpected kind {other:?}"),
            }
        }
    }
    assert!(accepted > 500, "{accepted}");
    assert!(extra_fields_kept > 0, "{extra_fields_kept}");
}

#[test]
fn addon_parsers_survive_mangled_bodies() {
    let bodies = [
        include_str!("../fixtures/addon/manifest.json"),
        include_str!("../fixtures/addon/catalog_tv.json"),
        include_str!("../fixtures/addon/meta_tv.json"),
        include_str!("../fixtures/addon/streams_tv.json"),
    ];
    let mut rng = Rng::new(0xB0D1);
    for _ in 0..4_000 {
        let mut b: Vec<char> = pick(&mut rng, &bodies).chars().collect();
        for _ in 0..1 + rng.next_u64() % 4 {
            if b.is_empty() {
                break;
            }
            let at = (rng.next_u64() % b.len() as u64) as usize;
            match rng.next_u64() % 3 {
                0 => {
                    b.remove(at);
                }
                1 => b.insert(
                    at,
                    *pick(&mut rng, &['"', '{', '}', '[', ']', ',', ':', '\\']),
                ),
                _ => b.truncate(at),
            }
        }
        let body: String = b.into_iter().collect();
        let _ = addon::parse_manifest(&body).map(|m| m.summary());
        let _ = addon::parse_catalog(&body);
        let _ = addon::parse_meta(&body);
        if let Ok(t) = addon::parse_streams(&body) {
            for a in t.accepted {
                if let SourceKind::StreamUrl { headers, .. } = a.kind {
                    check_headers(&headers);
                }
            }
        }
    }
}

#[test]
fn m3u_and_lineup_parsers_only_return_valid_channels() {
    let mut rng = Rng::new(0x3A3B);
    for _ in 0..2_000 {
        let mut text = String::from("#EXTM3U\n");
        for _ in 0..rng.next_u64() % 12 {
            match rng.next_u64() % 5 {
                0 => text.push_str(&format!(
                    "#EXTINF:-1 tvg-chno=\"{}\" group-title=\"{}\",{}\n",
                    random_string(&mut rng, 8),
                    random_string(&mut rng, 10),
                    random_string(&mut rng, 200)
                )),
                1 => text.push_str(&format!(
                    "#EXTVLCOPT:http-referrer={}\n#EXTVLCOPT:http-user-agent={}\n",
                    url_input(&mut rng),
                    random_string(&mut rng, 30)
                )),
                2 => text.push_str(&random_string(&mut rng, 60)),
                _ => text.push_str(&url_input(&mut rng)),
            }
            text.push('\n');
        }
        let m = lineup::parse_m3u(&text);
        for c in &m.channels {
            url::parse_http_url(&c.url).expect("channel URL validates");
            check_headers(&c.headers);
            assert!(!c.name.is_empty() && c.name.chars().count() <= MAX_LABEL);
            assert!(!c.name.chars().any(char::is_control));
        }

        let rows: Vec<Value> = (0..rng.next_u64() % 8)
            .map(|_| {
                json!({
                    "GuideNumber": random_string(&mut rng, 30),
                    "GuideName": random_string(&mut rng, 200),
                    "URL": url_input(&mut rng),
                    "HD": rng.next_u64() % 2,
                    "DRM": rng.next_u64() % 2,
                })
            })
            .collect();
        let chans = lineup::parse_lineup_json(&Value::Array(rows).to_string()).unwrap();
        for c in chans {
            url::parse_http_url(&c.url).expect("lineup URL validates");
            assert!(c.name.chars().count() <= MAX_LABEL);
            assert!(c.number.as_ref().is_none_or(|n| n.chars().count() <= 16));
        }
    }
}

#[test]
fn settings_patches_from_the_ui_are_clamped() {
    let mut rng = Rng::new(0x5E77);
    let keys = [
        "directorMargin",
        "directorStickiness",
        "highlightDiscount",
        "sensitivity",
        "dataAdapter",
        "espnPersonalUseAck",
        "newsFeeds",
        "newsOnLive",
        "newsFillTiles",
        "newsImagesOnMetered",
        "autoLayoutSettleMs",
        "autoLayoutFocus",
        "clipPlaylists",
        "clipSources",
        "youtubeKeyHint",
        "unknownKey",
    ];
    for _ in 0..3_000 {
        let mut patch = serde_json::Map::new();
        for _ in 0..1 + rng.next_u64() % 4 {
            let k = *pick(&mut rng, &keys);
            let v = match rng.next_u64() % 7 {
                0 => json!(rng.next_u64() % 300),
                1 => json!(-5),
                // "cfbd" is the retired adapter; a stored one must still load.
                2 => json!(pick(&mut rng, &["demo", "cfbd", "espn", "nope"])),
                3 => json!(rng.chance(0.5)),
                4 => json!((0..rng.next_u64() % 30)
                    .map(|_| json!({
                        "id": random_string(&mut rng, 24),
                        "label": random_string(&mut rng, 80),
                        "url": url_input(&mut rng),
                        "enabled": rng.chance(0.5),
                        "builtin": rng.chance(0.3),
                        "sport": pick(&mut rng, &["college_football", "nope", "soccer"]),
                        "team": random_string(&mut rng, 80),
                    }))
                    .collect::<Vec<_>>()),
                5 => json!((0..rng.next_u64() % 20)
                    .map(|_| json!(random_string(&mut rng, 80)))
                    .collect::<Vec<_>>()),
                _ => json!(random_string(&mut rng, 20)),
            };
            patch.insert(k.into(), v);
        }
        if let Ok(p) = Prefs::default().patched(&Value::Object(patch.clone())) {
            assert!((0.0..=40.0).contains(&p.director_margin), "{patch:?}");
            assert!((0.0..=20.0).contains(&p.director_stickiness), "{patch:?}");
            assert!((0.1..=1.0).contains(&p.highlight_discount), "{patch:?}");
            assert!(p.data_adapter != DataAdapterId::Espn || p.espn_personal_use_ack);
            let users = p.news_feeds.iter().filter(|f| !f.builtin).count();
            assert!(
                users <= 20
                    && p.news_feeds.len() <= 20 + BUILTIN_FEEDS.len()
                    && p.clip_sources.len() <= 20
            );
            for c in &p.clip_sources {
                assert!(addon::video_id_ok(&c.id) && c.label.chars().count() <= 40);
            }
            for f in &p.news_feeds {
                url::parse_http_url(&f.url).unwrap();
                assert!(!f.label.is_empty() && f.label.chars().count() <= 40);
            }
        }
    }
}

#[test]
fn secrets_never_print() {
    let mut rng = Rng::new(0x5EC2);
    for _ in 0..500 {
        let key: String = (0..16 + rng.next_u64() % 40)
            .map(|_| *pick(&mut rng, &['a', 'b', 'Q', '7', '9', 'x', 'K']))
            .collect();
        let s = Secret::new(key.clone());
        for shown in [format!("{s:?}"), format!("{s}"), s.hint()] {
            assert!(!shown.contains(&key), "{shown}");
            assert!(!shown.contains(&key[..8]), "{shown}");
        }
        let msg = format!("request to api.example.org failed: bad key {key}");
        assert!(!endzone_core::secret::scrub(&msg, &s).contains(&key));
    }
}

#[test]
fn feed_parser_survives_mangled_bodies() {
    use std::path::PathBuf;

    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/news");
    let mut bodies = Vec::new();
    for ent in std::fs::read_dir(&dir).unwrap() {
        let path = ent.unwrap().path();
        if path.is_file() {
            bodies.push(std::fs::read(&path).unwrap());
        }
    }
    assert!(!bodies.is_empty());
    let mut rng = Rng::new(0xFEE6);
    for i in 0..2_000 {
        let src = &bodies[i % bodies.len()];
        let mut mangled = src.clone();
        if mangled.is_empty() {
            continue;
        }
        let at = (rng.next_u64() as usize) % mangled.len();
        match rng.next_u64() % 3 {
            0 => mangled[at] ^= 1 + (rng.next_u64() as u8) % 255,
            1 => {
                mangled.remove(at);
            }
            _ => mangled.insert(at, (rng.next_u64() as u8).saturating_add(1)),
        }
        if let Ok(feed) = endzone_core::news::parse::parse(&mangled) {
            for item in &feed.items {
                let n = item.title.chars().count();
                assert!((1..=200).contains(&n), "headline {n} chars: {}", item.title);
            }
        }
    }
}

#[test]
fn sanitizer_never_panics() {
    let mut rng = Rng::new(0x5A41);
    let alphabet: Vec<char> = "<>/&;\"'abcdefghijklmnopqrstuvwxyz \n\u{202E}\u{0001}"
        .chars()
        .collect();
    for _ in 0..2_000 {
        let n = 1 + (rng.next_u64() as usize % 80);
        let html: String = (0..n)
            .map(|_| alphabet[(rng.next_u64() as usize) % alphabet.len()])
            .collect();
        let text = endzone_core::news::sanitize::to_plain(&html, 200);
        assert!(text.chars().all(|c| !c.is_control()));
        assert!(text.chars().count() <= 200);
    }
}

#[test]
fn url_errors_are_user_words_not_echoes() {
    // Error text never repeats the input (which may hold a token).
    for input in [
        "https://u:secrettoken@example.org/x",
        "https://example.org:99999/secrettoken",
        "http://ex<secrettoken>.org/",
    ] {
        let e: UrlError = url::parse_http_url(input).unwrap_err();
        assert!(!e.to_string().contains("secrettoken"), "{e}");
    }
}
