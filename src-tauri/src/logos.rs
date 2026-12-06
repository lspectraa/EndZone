//! Team logo cache (ADR-003 amendment, 2026-11-17: team logos from the data feeds are shown by
//! default).
//!
//! The data adapters hand the UI an https logo URL per team. The webview never loads those
//! remote URLs: the shell downloads each logo once into the app cache dir and the snapshot
//! carries a local `ezlogo://localhost/<key>` URL instead (`http://ezlogo.localhost/<key>` on
//! Windows), served by the `ezlogo` URI scheme handler below. Until a logo is cached the team has
//! no logo and the UI draws its monogram.
//!
//! Rules: https only (every redirect hop too, at most [`MAX_REDIRECTS`]), no cookies, no
//! credentials, a per-file size cap, the body must sniff as PNG/JPEG/GIF/WebP (no SVG, so no
//! script-capable markup is ever served), at most [`MAX_WORKERS`] downloads at once, a total
//! cache size cap with oldest-first eviction, re-fetch after [`TTL_MS`] (the old file keeps being
//! served meanwhile) and a back-off after a failed download.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use endzone_core::data::parse::https_logo;
use endzone_core::engine::GameView;
use endzone_core::model::Team;

/// URI scheme the webview loads cached logos from (allowed in the CSP `img-src`).
pub const SCHEME: &str = "ezlogo";
/// Largest logo file accepted.
pub const MAX_FILE: usize = 512 * 1024;
/// Total cache size before the oldest files are evicted.
pub const MAX_TOTAL: u64 = 48 * 1024 * 1024;
/// Downloads running at once.
pub const MAX_WORKERS: usize = 3;
/// Redirect hops followed per download.
pub const MAX_REDIRECTS: usize = 3;
/// A cached logo is re-fetched after a week (served from the cache meanwhile).
pub const TTL_MS: u64 = 7 * 24 * 3600 * 1000;
/// Wait after a failed download before trying that URL again.
pub const RETRY_MS: u64 = 30 * 60 * 1000;
/// Most queued downloads (a scoreboard has a few hundred teams at most).
const MAX_QUEUE: usize = 512;

/// One downloaded body.
pub struct Fetched {
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

/// Downloads one logo. Injected so the cache is tested without a network.
pub trait Fetcher: Send + Sync {
    fn fetch(&self, url: &str) -> Result<Fetched, String>;
}

/// Image types we keep, sniffed from the bytes (the header alone is not trusted).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Png,
    Jpeg,
    Gif,
    Webp,
}

impl Kind {
    pub fn sniff(b: &[u8]) -> Option<Kind> {
        if b.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Kind::Png)
        } else if b.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(Kind::Jpeg)
        } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
            Some(Kind::Gif)
        } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
            Some(Kind::Webp)
        } else {
            None
        }
    }

    pub fn mime(self) -> &'static str {
        match self {
            Kind::Png => "image/png",
            Kind::Jpeg => "image/jpeg",
            Kind::Gif => "image/gif",
            Kind::Webp => "image/webp",
        }
    }

    fn ext(self) -> &'static str {
        match self {
            Kind::Png => "png",
            Kind::Jpeg => "jpg",
            Kind::Gif => "gif",
            Kind::Webp => "webp",
        }
    }

    fn from_ext(ext: &str) -> Option<Kind> {
        match ext {
            "png" => Some(Kind::Png),
            "jpg" => Some(Kind::Jpeg),
            "gif" => Some(Kind::Gif),
            "webp" => Some(Kind::Webp),
            _ => None,
        }
    }
}

/// Check a downloaded body: an image content type (when the server sends one), within the size
/// cap, and bytes that really are one of the accepted image formats.
pub fn validate(f: &Fetched) -> Result<Kind, String> {
    if f.body.is_empty() {
        return Err("empty body".into());
    }
    if f.body.len() > MAX_FILE {
        return Err("logo too large".into());
    }
    if let Some(ct) = &f.content_type {
        let ct = ct.trim().to_ascii_lowercase();
        if !ct.starts_with("image/") && !ct.starts_with("application/octet-stream") {
            return Err("not an image".into());
        }
    }
    Kind::sniff(&f.body).ok_or_else(|| "unsupported image format".into())
}

/// Stable file key for a URL: 128 bits from two FNV-1a passes, as 32 hex digits.
pub fn key(url: &str) -> String {
    let fnv = |seed: u64| {
        url.bytes().fold(seed, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
        })
    };
    format!(
        "{:016x}{:016x}",
        fnv(0xcbf2_9ce4_8422_2325),
        fnv(0x84222325_cbf29ce4 ^ url.len() as u64)
    )
}

/// A key as produced by [`key`]: exactly 32 lowercase hex digits (rejects any path tricks).
pub fn valid_key(k: &str) -> bool {
    k.len() == 32
        && k.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The URL the webview loads a cached logo from.
pub fn local_url(key: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://{SCHEME}.localhost/{key}")
    } else {
        format!("{SCHEME}://localhost/{key}")
    }
}

#[derive(Debug, Clone)]
struct Ready {
    kind: Kind,
    size: u64,
    fetched_at: u64,
}

#[derive(Default)]
struct Inner {
    ready: HashMap<String, Ready>,
    failed: HashMap<String, u64>,
    queued: HashSet<String>,
    queue: VecDeque<(String, String)>,
}

/// The logo cache. Cheap to share (`Arc`); all state sits behind one mutex that is never held
/// across a download.
pub struct LogoCache {
    dir: PathBuf,
    fetcher: Arc<dyn Fetcher>,
    inner: Mutex<Inner>,
    workers: AtomicUsize,
}

impl LogoCache {
    /// Open (and index) the cache in `dir`. Files that don't look like ours are ignored.
    pub fn new(dir: PathBuf, fetcher: Arc<dyn Fetcher>) -> LogoCache {
        let mut inner = Inner::default();
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                let (Some(stem), Some(ext)) = (
                    p.file_stem().and_then(|s| s.to_str()),
                    p.extension().and_then(|s| s.to_str()),
                ) else {
                    continue;
                };
                let (Some(kind), true) = (Kind::from_ext(ext), valid_key(stem)) else {
                    continue;
                };
                let Ok(meta) = e.metadata() else { continue };
                let fetched_at = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64);
                inner.ready.insert(
                    stem.to_string(),
                    Ready {
                        kind,
                        size: meta.len(),
                        fetched_at,
                    },
                );
            }
        }
        LogoCache {
            dir,
            fetcher,
            inner: Mutex::new(inner),
            workers: AtomicUsize::new(0),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The local URL for a feed logo when it is cached, else `None` (the UI shows the monogram).
    /// Missing or stale logos are queued for download; call [`LogoCache::pump`] to start them.
    pub fn resolve(&self, remote: &str, now: u64) -> Option<String> {
        let remote = https_logo(Some(remote))?;
        let k = key(&remote);
        let mut st = self.lock();
        let hit = st
            .ready
            .get(&k)
            .map(|r| now.saturating_sub(r.fetched_at) < TTL_MS);
        let backing_off = st
            .failed
            .get(&k)
            .is_some_and(|at| now.saturating_sub(*at) < RETRY_MS);
        if hit != Some(true)
            && !backing_off
            && !st.queued.contains(&k)
            && st.queue.len() < MAX_QUEUE
        {
            st.queued.insert(k.clone());
            st.queue.push_back((k.clone(), remote));
        }
        hit.map(|_| local_url(&k))
    }

    /// Swap every feed logo in a snapshot for its cached local URL (or none yet).
    pub fn rewrite(&self, games: &mut [GameView], now: u64) {
        self.rewrite_teams(
            games.iter_mut().flat_map(|g| [&mut g.home, &mut g.away]),
            now,
        );
    }

    fn rewrite_teams<'a>(&self, teams: impl IntoIterator<Item = &'a mut Team>, now: u64) {
        for t in teams {
            t.logo = t.logo.as_deref().and_then(|u| self.resolve(u, now));
        }
    }

    /// Download the next queued logo, if any. Returns false when the queue is empty.
    pub fn process_one(&self, now: u64) -> bool {
        let Some((k, url)) = self.lock().queue.pop_front() else {
            return false;
        };
        let result = self.fetcher.fetch(&url).and_then(|f| {
            let kind = validate(&f)?;
            self.store(&k, kind, &f.body).map(|size| (kind, size))
        });
        let mut st = self.lock();
        st.queued.remove(&k);
        match result {
            Ok((kind, size)) => {
                st.failed.remove(&k);
                st.ready.insert(
                    k,
                    Ready {
                        kind,
                        size,
                        fetched_at: now,
                    },
                );
                self.evict(&mut st);
            }
            Err(_) => {
                st.failed.insert(k, now);
            }
        }
        true
    }

    /// Start background downloads for the queue, at most [`MAX_WORKERS`] at a time.
    pub fn pump(self: &Arc<Self>) {
        if self.lock().queue.is_empty() {
            return;
        }
        while self.claim_worker() {
            let me = Arc::clone(self);
            let spawned = std::thread::Builder::new()
                .name("endzone-logo".into())
                .spawn(move || {
                    while me.process_one(now_ms()) {}
                    me.workers.fetch_sub(1, Ordering::AcqRel);
                });
            if spawned.is_err() {
                self.workers.fetch_sub(1, Ordering::AcqRel);
                break;
            }
            if self.lock().queue.len() <= self.workers.load(Ordering::Acquire) {
                break;
            }
        }
    }

    /// Take a worker slot if fewer than [`MAX_WORKERS`] are running.
    fn claim_worker(&self) -> bool {
        let mut n = self.workers.load(Ordering::Acquire);
        while n < MAX_WORKERS {
            match self
                .workers
                .compare_exchange(n, n + 1, Ordering::AcqRel, Ordering::Acquire)
            {
                Ok(_) => return true,
                Err(cur) => n = cur,
            }
        }
        false
    }

    /// Bytes and type of a cached logo for the URI scheme handler.
    pub fn read(&self, k: &str) -> Option<(Kind, Vec<u8>)> {
        if !valid_key(k) {
            return None;
        }
        let kind = self.lock().ready.get(k)?.kind;
        let body = fs::read(self.path(k, kind)).ok()?;
        (body.len() <= MAX_FILE && Kind::sniff(&body) == Some(kind)).then_some((kind, body))
    }

    fn path(&self, k: &str, kind: Kind) -> PathBuf {
        self.dir.join(format!("{k}.{}", kind.ext()))
    }

    /// Write atomically (temp file + rename) and drop an older file of another type.
    fn store(&self, k: &str, kind: Kind, body: &[u8]) -> Result<u64, String> {
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!("{k}.part"));
        fs::write(&tmp, body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, self.path(k, kind)).map_err(|e| e.to_string())?;
        for other in [Kind::Png, Kind::Jpeg, Kind::Gif, Kind::Webp] {
            if other != kind {
                let _ = fs::remove_file(self.path(k, other));
            }
        }
        Ok(body.len() as u64)
    }

    /// Oldest-first eviction down to [`MAX_TOTAL`].
    fn evict(&self, st: &mut Inner) {
        let mut total: u64 = st.ready.values().map(|r| r.size).sum();
        if total <= MAX_TOTAL {
            return;
        }
        let mut by_age: Vec<(String, u64, u64, Kind)> = st
            .ready
            .iter()
            .map(|(k, r)| (k.clone(), r.fetched_at, r.size, r.kind))
            .collect();
        by_age.sort_by_key(|(_, at, _, _)| *at);
        for (k, _, size, kind) in by_age {
            if total <= MAX_TOTAL {
                break;
            }
            let _ = fs::remove_file(self.path(&k, kind));
            st.ready.remove(&k);
            total = total.saturating_sub(size);
        }
    }

    #[cfg(test)]
    fn queued_len(&self) -> usize {
        self.lock().queue.len()
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The real downloader: https only on every hop, few redirects, no cookies (reqwest keeps no
/// cookie store without the `cookies` feature), short timeouts, body read up to the cap.
pub struct HttpFetcher {
    client: reqwest::blocking::Client,
}

impl HttpFetcher {
    pub fn new() -> Result<HttpFetcher, String> {
        let policy = reqwest::redirect::Policy::custom(|attempt| {
            let ok = attempt.previous().len() < MAX_REDIRECTS
                && attempt.url().scheme() == "https"
                && https_logo(Some(attempt.url().as_str())).is_some();
            if ok {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        let builder = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(5))
            .redirect(policy)
            .https_only(true);
        // Same trust roots as the data fetcher (on Android the webpki roots plus the device CA
        // store with user-added CAs; the OS store elsewhere).
        let client = crate::net::tls_roots(builder)
            .build()
            .map_err(|e| e.to_string())?;
        Ok(HttpFetcher { client })
    }
}

impl Fetcher for HttpFetcher {
    fn fetch(&self, url: &str) -> Result<Fetched, String> {
        if https_logo(Some(url)).is_none() {
            return Err("not an https logo URL".into());
        }
        let resp = self
            .client
            .get(url)
            .header(
                reqwest::header::ACCEPT,
                "image/png,image/webp,image/*;q=0.8",
            )
            .send()
            .map_err(|_| "logo download failed".to_string())?;
        if !resp.status().is_success() {
            return Err(format!("logo download returned {}", resp.status().as_u16()));
        }
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let mut body = Vec::new();
        resp.take(MAX_FILE as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|_| "logo download failed".to_string())?;
        Ok(Fetched { content_type, body })
    }
}

/// Answer an `ezlogo://localhost/<key>` request from the cache.
pub fn respond(cache: Option<&LogoCache>, path: &str) -> tauri::http::Response<Vec<u8>> {
    let k = path.trim_start_matches('/');
    let hit = cache.and_then(|c| c.read(k));
    let builder = tauri::http::Response::builder()
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "max-age=86400")
        // The hidden measuring image reads pixels with crossOrigin. These are local cache bytes.
        .header("Access-Control-Allow-Origin", "*");
    match hit {
        Some((kind, body)) => builder
            .status(200)
            .header("Content-Type", kind.mime())
            .body(body),
        None => builder.status(404).body(Vec::new()),
    }
    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

/// Cache directory under the app's cache dir.
pub fn cache_dir(app_cache: &Path) -> PathBuf {
    app_cache.join("logos")
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    type Answer = Box<dyn Fn(&str) -> Result<Fetched, String> + Send + Sync>;

    struct Fake {
        calls: Mutex<Vec<String>>,
        answer: Answer,
    }

    impl Fake {
        fn new(
            answer: impl Fn(&str) -> Result<Fetched, String> + Send + Sync + 'static,
        ) -> Arc<Self> {
            Arc::new(Fake {
                calls: Mutex::new(vec![]),
                answer: Box::new(answer),
            })
        }
        fn png() -> Arc<Self> {
            Fake::new(|_| {
                Ok(Fetched {
                    content_type: Some("image/png".into()),
                    body: PNG.to_vec(),
                })
            })
        }
        fn calls(&self) -> usize {
            self.calls.lock().unwrap().len()
        }
    }

    impl Fetcher for Fake {
        fn fetch(&self, url: &str) -> Result<Fetched, String> {
            self.calls.lock().unwrap().push(url.to_string());
            (self.answer)(url)
        }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("endzone-logos-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    const URL: &str = "https://cdn.example.org/lks/500-dark/1.png";

    #[test]
    fn downloads_once_then_serves_the_local_url() {
        let dir = tmp("once");
        let fake = Fake::png();
        let cache = LogoCache::new(dir.clone(), fake.clone());
        assert_eq!(cache.resolve(URL, 1_000), None, "not cached yet: monogram");
        assert_eq!(cache.resolve(URL, 1_001), None);
        assert_eq!(cache.queued_len(), 1, "queued once");
        assert!(cache.process_one(2_000));
        assert!(!cache.process_one(2_001));
        let local = cache.resolve(URL, 3_000).expect("cached");
        assert!(local.ends_with(&key(URL)) && local.contains(SCHEME));
        assert!(
            !local.contains("example.org"),
            "the webview never sees the remote host"
        );
        assert_eq!(fake.calls(), 1);
        let (kind, body) = cache.read(&key(URL)).unwrap();
        assert_eq!((kind, body.as_slice()), (Kind::Png, PNG));
        // A new cache over the same directory finds the file again.
        let again = LogoCache::new(dir.clone(), Fake::png());
        assert!(again.read(&key(URL)).is_some());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_non_https_local_and_credentialed_urls() {
        let fake = Fake::png();
        let cache = LogoCache::new(tmp("reject"), fake.clone());
        for bad in [
            "http://cdn.example.org/a.png",
            "https://127.0.0.1/a.png",
            "https://user:pw@cdn.example.org/a.png",
            "file:///etc/passwd",
            "data:image/png;base64,AAAA",
        ] {
            assert_eq!(cache.resolve(bad, 0), None, "{bad}");
        }
        assert_eq!(cache.queued_len(), 0);
        assert_eq!(fake.calls(), 0);
    }

    #[test]
    fn refuses_bodies_that_are_not_small_images() {
        let cases: Vec<(Option<&str>, Vec<u8>)> = vec![
            (Some("text/html"), PNG.to_vec()),
            (Some("image/png"), b"<html>nope</html>".to_vec()),
            (Some("image/svg+xml"), b"<svg onload=alert(1)/>".to_vec()),
            (Some("image/png"), vec![]),
            (Some("image/png"), [PNG, &vec![0u8; MAX_FILE]].concat()),
        ];
        for (ct, body) in cases {
            let f = Fetched {
                content_type: ct.map(str::to_string),
                body,
            };
            assert!(validate(&f).is_err(), "{ct:?}");
        }
        assert_eq!(
            validate(&Fetched {
                content_type: None,
                body: b"RIFF\0\0\0\0WEBPVP8 ".to_vec()
            }),
            Ok(Kind::Webp)
        );
    }

    #[test]
    fn backs_off_after_a_failure_and_retries_later() {
        let fake = Fake::new(|_| Err("offline".into()));
        let cache = LogoCache::new(tmp("backoff"), fake.clone());
        assert_eq!(cache.resolve(URL, 0), None);
        cache.process_one(10);
        assert_eq!(cache.resolve(URL, 20), None);
        assert_eq!(cache.queued_len(), 0, "no retry inside the back-off window");
        assert_eq!(cache.resolve(URL, 10 + RETRY_MS), None);
        assert_eq!(cache.queued_len(), 1, "retried after the back-off");
    }

    #[test]
    fn refetches_a_stale_logo_and_keeps_serving_it_meanwhile() {
        let dir = tmp("stale");
        let fake = Fake::png();
        let cache = LogoCache::new(dir.clone(), fake.clone());
        cache.resolve(URL, 0);
        cache.process_one(0);
        assert!(cache.resolve(URL, TTL_MS - 1).is_some());
        assert_eq!(cache.queued_len(), 0);
        // Stale: still served (no flash back to the monogram) but queued for a re-fetch...
        assert!(cache.resolve(URL, TTL_MS + 1).is_some());
        assert_eq!(cache.queued_len(), 1);
        assert!(
            cache.read(&key(URL)).is_some(),
            "file still served while re-fetching"
        );
        cache.process_one(TTL_MS + 2);
        assert!(cache.resolve(URL, TTL_MS + 3).is_some());
        assert_eq!(fake.calls(), 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rewrites_snapshot_logos_to_local_urls_only() {
        let dir = tmp("rewrite");
        let cache = LogoCache::new(dir.clone(), Fake::png());
        let team = |logo: Option<&str>| Team {
            id: "1".into(),
            abbr: "LKS".into(),
            name: "Lakeshire".into(),
            color: "#123456".into(),
            rank: None,
            short_name: String::new(),
            aliases: Vec::new(),
            logo: logo.map(str::to_string),
            conference: None,
        };
        let mut home = team(Some(URL));
        let mut away = team(Some("http://cdn.example.org/x.png"));
        cache.rewrite_teams([&mut home, &mut away], 0);
        assert_eq!(home.logo, None, "not cached yet");
        assert_eq!(away.logo, None, "never a remote or http URL");
        cache.process_one(1);
        home.logo = Some(URL.into());
        cache.rewrite_teams([&mut home], 2);
        assert_eq!(home.logo.as_deref(), Some(local_url(&key(URL)).as_str()));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keys_are_stable_hex_and_paths_cannot_escape() {
        assert_eq!(key(URL), key(URL));
        assert_ne!(key(URL), key("https://cdn.example.org/other.png"));
        assert!(valid_key(&key(URL)));
        for bad in [
            "../../etc/passwd",
            "",
            "ABCDEF0123456789abcdef0123456789",
            "zz",
        ] {
            assert!(!valid_key(bad), "{bad}");
        }
        let cache = LogoCache::new(tmp("keys"), Fake::png());
        assert!(cache.read("../secret").is_none());
        assert_eq!(respond(Some(&cache), "/../secret").status(), 404);
        assert_eq!(respond(None, "/0123").status(), 404);
    }

    #[test]
    fn cached_logo_responses_allow_cross_origin_reads_and_keep_nosniff() {
        let dir = tmp("cors");
        let cache = LogoCache::new(dir.clone(), Fake::png());
        cache.resolve(URL, 0);
        assert!(cache.process_one(1));
        let res = respond(Some(&cache), &format!("/{}", key(URL)));
        assert_eq!(res.status(), 200);
        assert_eq!(
            res.headers()
                .get("Access-Control-Allow-Origin")
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        assert_eq!(
            res.headers()
                .get("X-Content-Type-Options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn evicts_the_oldest_logos_past_the_size_cap() {
        let dir = tmp("evict");
        let big = [PNG, &vec![0u8; 400 * 1024]].concat();
        let body = big.clone();
        let cache = LogoCache::new(
            dir.clone(),
            Fake::new(move |_| {
                Ok(Fetched {
                    content_type: Some("image/png".into()),
                    body: body.clone(),
                })
            }),
        );
        let n = (MAX_TOTAL / big.len() as u64) as usize + 3;
        for i in 0..n {
            let u = format!("https://cdn.example.org/{i}.png");
            cache.resolve(&u, i as u64);
            cache.process_one(i as u64);
        }
        let total: u64 = cache.lock().ready.values().map(|r| r.size).sum();
        assert!(total <= MAX_TOTAL);
        assert!(
            cache.read(&key("https://cdn.example.org/0.png")).is_none(),
            "oldest evicted"
        );
        assert!(cache
            .read(&key(&format!("https://cdn.example.org/{}.png", n - 1)))
            .is_some());
        let _ = fs::remove_dir_all(dir);
    }
}
