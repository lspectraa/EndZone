//! Local image caches served to the webview through a custom URI scheme.
//!
//! Team logos (`ezlogo:`) and news and clip pictures (`ezimg:`) share this cache. The webview never
//! loads a remote image URL: the shell downloads each file once into the app cache dir and the snapshot
//! carries a local `scheme://localhost/<key>` URL (`http://scheme.localhost/<key>` on Windows and
//! Android). Until a file is cached the UI gets `None`.
//!
//! Rules: https only (every redirect hop too, at most [`MAX_REDIRECTS`]), no cookies, no
//! credentials, a per-file size cap from the [`CacheSpec`], the body must sniff as PNG/JPEG/GIF/WebP
//! (no SVG), a worker cap, a total cache size cap with oldest-first eviction, re-fetch after the
//! spec's TTL (the old file keeps being served meanwhile) and a back-off after a failed download.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::Read;
use std::net::{SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use endzone_core::data::parse::https_logo;

/// Redirect hops followed per download. Every hop is checked again.
pub const MAX_REDIRECTS: usize = 3;
/// Most queued downloads.
const MAX_QUEUE: usize = 512;

/// News pictures, and the clips' pictures from YouTube (ez-036) (`ezimg:`).
pub const NEWS_SCHEME: &str = "ezimg";
/// Largest news picture accepted.
pub const NEWS_MAX_FILE: usize = 1024 * 1024;
/// Total news-picture cache before the oldest files are evicted.
pub const NEWS_MAX_TOTAL: u64 = 64 * 1024 * 1024;
/// News-picture downloads running at once.
pub const NEWS_WORKERS: usize = 2;
/// A cached news picture is re-fetched after a week (served from the cache meanwhile).
pub const NEWS_TTL_MS: u64 = 7 * 24 * 3600 * 1000;
/// Wait after a failed news-picture download before trying that URL again.
pub const NEWS_RETRY_MS: u64 = 30 * 60 * 1000;

/// Limits for one cache instance. The directory is chosen when the cache is opened.
#[derive(Debug, Clone, Copy)]
pub struct CacheSpec {
    pub scheme: &'static str,
    pub max_file: usize,
    pub max_total: u64,
    pub ttl_ms: u64,
    pub workers: usize,
    pub retry_ms: u64,
}

/// The news-picture limits.
pub fn news_spec() -> CacheSpec {
    CacheSpec {
        scheme: NEWS_SCHEME,
        max_file: NEWS_MAX_FILE,
        max_total: NEWS_MAX_TOTAL,
        ttl_ms: NEWS_TTL_MS,
        workers: NEWS_WORKERS,
        retry_ms: NEWS_RETRY_MS,
    }
}

/// `<app_cache_dir>/news/img/`.
pub fn news_cache_dir(app_cache: &Path) -> PathBuf {
    app_cache.join("news").join("img")
}

/// One downloaded body.
pub struct Fetched {
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

/// Downloads one image. Injected so the cache is tested without a network.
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
/// cap, and bytes that really are one of the accepted image formats. SVG never passes the sniff.
pub fn validate(f: &Fetched, max_file: usize) -> Result<Kind, String> {
    if f.body.is_empty() {
        return Err("empty body".into());
    }
    if f.body.len() > max_file {
        return Err("image too large".into());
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

/// The URL the webview loads a cached image from.
pub fn local_url(scheme: &str, key: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://{scheme}.localhost/{key}")
    } else {
        format!("{scheme}://localhost/{key}")
    }
}

/// Whether one redirect hop may be followed: under the hop cap, and https with the same host
/// rules as a logo URL (no credentials, no local hosts, no non-public IP literals).
pub fn allow_redirect(previous_hops: usize, url: &str) -> bool {
    previous_hops < MAX_REDIRECTS && https_logo(Some(url)).is_some()
}

#[derive(Debug, Clone)]
pub(crate) struct Ready {
    kind: Kind,
    pub(crate) size: u64,
    fetched_at: u64,
}

#[derive(Default)]
pub(crate) struct Inner {
    pub(crate) ready: HashMap<String, Ready>,
    failed: HashMap<String, u64>,
    queued: HashSet<String>,
    queue: VecDeque<(String, String)>,
}

/// One on-disk image cache. Cheap to share (`Arc`); all state sits behind one mutex that is never
/// held across a download.
pub struct ImageCache {
    dir: PathBuf,
    spec: CacheSpec,
    fetcher: Arc<dyn Fetcher>,
    inner: Mutex<Inner>,
    workers: AtomicUsize,
    /// Moves when a download ends, with a file or without (see [`ImageCache::changes`]).
    changes: AtomicU64,
}

impl ImageCache {
    /// Open (and index) the cache in `dir`. Files that don't look like ours are ignored.
    pub fn new(dir: PathBuf, spec: CacheSpec, fetcher: Arc<dyn Fetcher>) -> ImageCache {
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
        ImageCache {
            dir,
            spec,
            fetcher,
            inner: Mutex::new(inner),
            workers: AtomicUsize::new(0),
            changes: AtomicU64::new(0),
        }
    }

    pub(crate) fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The local URL when `remote` is cached, else `None`. Missing or stale files are queued.
    pub fn resolve(&self, remote: &str, now: u64) -> Option<String> {
        self.resolve_until(remote, now).0
    }

    /// Any answer of [`ImageCache::resolve_until`] may be out of date once this has moved.
    pub fn changes(&self) -> u64 {
        self.changes.load(Ordering::Acquire)
    }

    /// [`ImageCache::resolve`], and until when asking again would do nothing: a file goes stale, a
    /// failed one may be tried again. A finished download ends that sooner
    /// ([`ImageCache::changes`]).
    pub fn resolve_until(&self, remote: &str, now: u64) -> (Option<String>, u64) {
        let Some(remote) = https_logo(Some(remote)) else {
            return (None, u64::MAX);
        };
        let k = key(&remote);
        let mut st = self.lock();
        let stale_at = st
            .ready
            .get(&k)
            .map(|r| r.fetched_at.saturating_add(self.spec.ttl_ms));
        let retry_at = st
            .failed
            .get(&k)
            .map(|at| at.saturating_add(self.spec.retry_ms));
        let local = stale_at.map(|_| local_url(self.spec.scheme, &k));
        let until = if let Some(at) = stale_at.filter(|at| now < *at) {
            at
        } else if let Some(at) = retry_at.filter(|at| now < *at) {
            at
        } else if st.queued.contains(&k) {
            u64::MAX
        } else if st.queue.len() < MAX_QUEUE {
            st.queued.insert(k.clone());
            st.queue.push_back((k, remote));
            u64::MAX
        } else {
            now
        };
        (local, until)
    }

    /// The local URL when the file is already on disk. Does not queue a download.
    pub fn cached(&self, remote: &str, _now: u64) -> Option<String> {
        let remote = https_logo(Some(remote))?;
        let k = key(&remote);
        self.lock()
            .ready
            .contains_key(&k)
            .then(|| local_url(self.spec.scheme, &k))
    }

    /// Download the next queued image, if any. Returns false when the queue is empty.
    pub fn process_one(&self, now: u64) -> bool {
        let Some((k, url)) = self.lock().queue.pop_front() else {
            return false;
        };
        let result = self.fetcher.fetch(&url).and_then(|f| {
            let kind = validate(&f, self.spec.max_file)?;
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
        self.changes.fetch_add(1, Ordering::AcqRel);
        true
    }

    /// Start background downloads for the queue, at most `spec.workers` at a time.
    pub fn pump(self: &Arc<Self>) {
        if self.lock().queue.is_empty() {
            return;
        }
        let name = if self.spec.scheme == "ezlogo" {
            "endzone-logo"
        } else {
            "endzone-img"
        };
        while self.claim_worker() {
            let me = Arc::clone(self);
            let spawned = std::thread::Builder::new()
                .name(name.into())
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

    fn claim_worker(&self) -> bool {
        let mut n = self.workers.load(Ordering::Acquire);
        while n < self.spec.workers {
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

    /// Bytes and type of a cached image for the URI scheme handler.
    pub fn read(&self, k: &str) -> Option<(Kind, Vec<u8>)> {
        if !valid_key(k) {
            return None;
        }
        let kind = self.lock().ready.get(k)?.kind;
        let body = fs::read(self.path(k, kind)).ok()?;
        (body.len() <= self.spec.max_file && Kind::sniff(&body) == Some(kind))
            .then_some((kind, body))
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

    /// Oldest-first eviction down to `spec.max_total`.
    fn evict(&self, st: &mut Inner) {
        let mut total: u64 = st.ready.values().map(|r| r.size).sum();
        if total <= self.spec.max_total {
            return;
        }
        let mut by_age: Vec<(String, u64, u64, Kind)> = st
            .ready
            .iter()
            .map(|(k, r)| (k.clone(), r.fetched_at, r.size, r.kind))
            .collect();
        by_age.sort_by_key(|(_, at, _, _)| *at);
        for (k, _, size, kind) in by_age {
            if total <= self.spec.max_total {
                break;
            }
            let _ = fs::remove_file(self.path(&k, kind));
            st.ready.remove(&k);
            total = total.saturating_sub(size);
        }
    }

    #[cfg(test)]
    pub(crate) fn queued_len(&self) -> usize {
        self.lock().queue.len()
    }

    /// Nothing is waiting or downloading (the timing harness starts from here).
    #[cfg(test)]
    pub(crate) fn idle(&self) -> bool {
        self.lock().queued.is_empty()
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Looks a host name up. The real one asks the system resolver; tests inject answers.
pub type Lookup = dyn Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync;

fn system_lookup(host: &str) -> std::io::Result<Vec<SocketAddr>> {
    (host, 0).to_socket_addrs().map(Iterator::collect)
}

/// The resolver of the picture client: a name a feed gave us connects only to public addresses
/// (Dec 10 audit E10). Each redirect hop to a new host resolves through here again. A proxy the
/// environment names is the one exception, since the proxy then looks the picture's host up;
/// [`PublicDns::check_proxied`] covers that host instead.
pub struct PublicDns {
    lookup: Arc<Lookup>,
    proxies: HashSet<String>,
}

impl PublicDns {
    pub fn new(lookup: Arc<Lookup>, proxies: HashSet<String>) -> PublicDns {
        PublicDns { lookup, proxies }
    }

    /// The addresses `host` may be reached at; an error when it has none.
    pub fn addresses(&self, host: &str) -> Result<Vec<SocketAddr>, String> {
        self.public(host, true)
    }

    /// Best-effort check before a download a proxy carries (2026-12-12 audit E1). The client
    /// then sends `CONNECT host:443` and the proxy looks the host up, so [`Self::addresses`]
    /// never sees it. The host is looked up here first and needs a public address, with no
    /// proxy exception. The proxy's own answer still decides where it connects. IP literals
    /// need no lookup: `https_logo` already applied the public rule to them.
    pub fn check_proxied(&self, url: &reqwest::Url) -> Result<(), String> {
        url.domain()
            .map_or(Ok(()), |host| self.public(host, false).map(drop))
    }

    fn public(&self, host: &str, proxy_exempt: bool) -> Result<Vec<SocketAddr>, String> {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        let proxy = proxy_exempt && self.proxies.contains(&host);
        if !proxy && endzone_core::sources::url::host_is_intranet(&host) {
            return Err("not a public host".into());
        }
        let found = (self.lookup)(&host).map_err(|_| "image host not found".to_string())?;
        let keep: Vec<SocketAddr> = found
            .into_iter()
            .filter(|a| proxy || endzone_core::sources::url::ip_is_public(a.ip()))
            .collect();
        if keep.is_empty() {
            return Err("image host is not on the public internet".into());
        }
        Ok(keep)
    }
}

impl reqwest::dns::Resolve for PublicDns {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let dns = PublicDns {
            lookup: self.lookup.clone(),
            proxies: self.proxies.clone(),
        };
        Box::pin(DnsJob::spawn(dns, name.as_str().to_string()))
    }
}

type DnsSlot = (
    Option<Result<Vec<SocketAddr>, String>>,
    Option<std::task::Waker>,
);

/// One lookup on a helper thread: the system lookup blocks, and the client's runtime must not.
struct DnsJob {
    slot: Arc<Mutex<DnsSlot>>,
}

impl DnsJob {
    fn spawn(dns: PublicDns, host: String) -> DnsJob {
        let slot: Arc<Mutex<DnsSlot>> = Arc::new(Mutex::new((None, None)));
        let shared = slot.clone();
        let started = std::thread::Builder::new()
            .name("ezimg-dns".into())
            .spawn(move || {
                let out = dns.addresses(&host);
                let mut s = shared.lock().unwrap_or_else(|e| e.into_inner());
                s.0 = Some(out);
                if let Some(w) = s.1.take() {
                    w.wake();
                }
            });
        if started.is_err() {
            slot.lock().unwrap_or_else(|e| e.into_inner()).0 =
                Some(Err("image host lookup failed".into()));
        }
        DnsJob { slot }
    }
}

impl std::future::Future for DnsJob {
    type Output = Result<reqwest::dns::Addrs, Box<dyn std::error::Error + Send + Sync>>;

    fn poll(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Self::Output> {
        let mut s = self.slot.lock().unwrap_or_else(|e| e.into_inner());
        match s.0.take() {
            Some(Ok(addrs)) => std::task::Poll::Ready(Ok(Box::new(addrs.into_iter()))),
            Some(Err(e)) => std::task::Poll::Ready(Err(e.into())),
            None => {
                s.1 = Some(cx.waker().clone());
                std::task::Poll::Pending
            }
        }
    }
}

/// Host names of the proxies the environment names. Values are never logged. On macOS and
/// Windows desktop builds reqwest also follows the OS proxy settings, which this doesn't read:
/// its `system-proxy` feature comes on through `tauri-plugin-updater`'s default features.
fn env_proxy_hosts() -> HashSet<String> {
    [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ]
    .iter()
    .filter_map(|k| std::env::var(k).ok())
    .filter_map(|v| proxy_host(&v))
    .collect()
}

/// `http://user:pw@proxy.corp:3128/` → `proxy.corp`.
fn proxy_host(value: &str) -> Option<String> {
    let rest = value.trim();
    let rest = rest.split_once("://").map_or(rest, |(_, r)| r);
    let rest = rest.rsplit_once('@').map_or(rest, |(_, r)| r);
    let host = if let Some(v6) = rest.strip_prefix('[') {
        v6.split(']').next()?
    } else {
        rest.split([':', '/']).next()?
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    (!host.is_empty()).then_some(host)
}

/// Which proxy the picture client uses.
enum ClientProxy {
    /// None: the client looks every host up itself, through [`PublicDns`] (tests).
    #[cfg(test)]
    Off,
    /// The proxies reqwest finds: the environment (`HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`) and,
    /// on macOS and Windows desktop builds, the OS proxy settings.
    Env,
    /// One proxy for every https download (tests: a loopback stand-in).
    #[cfg(test)]
    Fixed(String),
}

/// Whether one redirect hop may be followed: [`allow_redirect`], and when the client checks
/// hosts first (always in the app), [`PublicDns::check_proxied`] too. That lookup blocks the
/// client's runtime thread for the hop, which is fine for background picture downloads.
fn hop_allowed(previous_hops: usize, url: &reqwest::Url, proxied: Option<&PublicDns>) -> bool {
    allow_redirect(previous_hops, url.as_str())
        && proxied.is_none_or(|dns| dns.check_proxied(url).is_ok())
}

/// The real downloader: https only on every hop, few redirects, no cookies (reqwest keeps no
/// cookie store without the `cookies` feature), short timeouts, body read up to the cap, and
/// only public addresses ([`PublicDns`]; through a proxy, [`PublicDns::check_proxied`]).
pub struct HttpFetcher {
    client: reqwest::blocking::Client,
    max_file: usize,
    /// Set in the app: each host is checked before it is requested and on each redirect hop.
    proxied: Option<Arc<PublicDns>>,
}

/// An [`HttpFetcher`] that is made for the first picture and not before (ez-039). Making one reads
/// the trusted certificates, and the caches are opened while the window waits.
pub struct LazyFetcher {
    max_file: usize,
    made: OnceLock<Result<HttpFetcher, String>>,
}

impl LazyFetcher {
    pub fn new(max_file: usize) -> Self {
        Self {
            max_file,
            made: OnceLock::new(),
        }
    }
}

impl Fetcher for LazyFetcher {
    fn fetch(&self, url: &str) -> Result<Fetched, String> {
        self.made
            .get_or_init(|| HttpFetcher::new(self.max_file))
            .as_ref()
            .map_err(Clone::clone)?
            .fetch(url)
    }
}

impl HttpFetcher {
    pub fn new(max_file: usize) -> Result<HttpFetcher, String> {
        let dns = PublicDns::new(Arc::new(system_lookup), env_proxy_hosts());
        Self::with_dns(max_file, dns, ClientProxy::Env)
    }

    fn with_dns(
        max_file: usize,
        dns: PublicDns,
        proxy: ClientProxy,
    ) -> Result<HttpFetcher, String> {
        let dns = Arc::new(dns);
        // The app checks every host first, proxy or not: a proxy from the OS settings (macOS,
        // Windows) can't be seen here, so an empty environment doesn't mean no proxy. Without a
        // proxy (or for a NO_PROXY host) that costs one more lookup per download and hop and is
        // harmless, since the resolver checks the host again when it connects.
        let proxied = match &proxy {
            #[cfg(test)]
            ClientProxy::Off => false,
            ClientProxy::Env => true,
            #[cfg(test)]
            ClientProxy::Fixed(_) => true,
        }
        .then(|| dns.clone());
        let hop_check = proxied.clone();
        let policy = reqwest::redirect::Policy::custom(move |attempt| {
            if hop_allowed(
                attempt.previous().len(),
                attempt.url(),
                hop_check.as_deref(),
            ) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        let builder = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(5))
            .redirect(policy)
            .https_only(true)
            .dns_resolver(dns);
        let builder = match proxy {
            #[cfg(test)]
            ClientProxy::Off => builder.no_proxy(),
            ClientProxy::Env => builder,
            #[cfg(test)]
            ClientProxy::Fixed(url) => {
                builder.proxy(reqwest::Proxy::https(url).map_err(|e| e.to_string())?)
            }
        };
        // Same trust roots as the data fetcher (on Android the webpki roots plus the device CA
        // store with user-added CAs; the OS store elsewhere).
        let client = crate::net::tls_roots(builder)
            .build()
            .map_err(|e| e.to_string())?;
        Ok(HttpFetcher {
            client,
            max_file,
            proxied,
        })
    }
}

impl Fetcher for HttpFetcher {
    fn fetch(&self, url: &str) -> Result<Fetched, String> {
        if https_logo(Some(url)).is_none() {
            return Err("not an https image URL".into());
        }
        if let Some(dns) = &self.proxied {
            let parsed = reqwest::Url::parse(url).map_err(|_| "not an https image URL")?;
            dns.check_proxied(&parsed)?;
        }
        let resp = self
            .client
            .get(url)
            .header(
                reqwest::header::ACCEPT,
                "image/png,image/webp,image/*;q=0.8",
            )
            .send()
            .map_err(|_| "image download failed".to_string())?;
        if !resp.status().is_success() {
            return Err(format!(
                "image download returned {}",
                resp.status().as_u16()
            ));
        }
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let mut body = Vec::new();
        resp.take(self.max_file as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|_| "image download failed".to_string())?;
        Ok(Fetched { content_type, body })
    }
}

/// The news-picture cache. A distinct type so the shell can manage it beside the logo cache.
pub struct NewsImageCache {
    inner: Arc<ImageCache>,
}

impl NewsImageCache {
    pub fn new(dir: PathBuf, fetcher: Arc<dyn Fetcher>) -> NewsImageCache {
        NewsImageCache {
            inner: Arc::new(ImageCache::new(dir, news_spec(), fetcher)),
        }
    }

    pub fn cache(&self) -> &ImageCache {
        &self.inner
    }

    pub fn resolve(&self, remote: &str, now: u64) -> Option<String> {
        self.inner.resolve(remote, now)
    }

    pub fn cached(&self, remote: &str, now: u64) -> Option<String> {
        self.inner.cached(remote, now)
    }

    #[cfg(test)]
    pub fn process_one(&self, now: u64) -> bool {
        self.inner.process_one(now)
    }

    #[cfg(test)]
    pub fn read(&self, k: &str) -> Option<(Kind, Vec<u8>)> {
        self.inner.read(k)
    }

    pub fn pump(self: &Arc<Self>) {
        self.inner.pump();
    }
}

/// Answer a `scheme://localhost/<key>` request from the cache. Only a 32-hex key is served.
pub fn respond(cache: Option<&ImageCache>, path: &str) -> tauri::http::Response<Vec<u8>> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_client_is_made_for_the_first_picture() {
        let lazy = LazyFetcher::new(1_000);
        assert!(lazy.made.get().is_none(), "opening a cache makes none");
        // The same rules as the client itself: this one is refused before anything is sent.
        let refused = lazy.fetch("http://cdn.example.org/a.png").err().unwrap();
        assert_eq!(refused, "not an https image URL");
        assert!(lazy.made.get().is_some_and(Result::is_ok));
        assert!(lazy.fetch("http://cdn.example.org/a.png").is_err());
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    const URL: &str = "https://cdn.example.org/news/story.png";

    type Answer = Box<dyn Fn(&str) -> Result<Fetched, String> + Send + Sync>;

    struct Fake {
        answer: Answer,
    }

    impl Fake {
        fn png() -> Arc<Self> {
            Arc::new(Fake {
                answer: Box::new(|_| {
                    Ok(Fetched {
                        content_type: Some("image/png".into()),
                        body: PNG.to_vec(),
                    })
                }),
            })
        }

        fn body(body: Vec<u8>) -> Arc<Self> {
            Arc::new(Fake {
                answer: Box::new(move |_| {
                    Ok(Fetched {
                        content_type: Some("image/png".into()),
                        body: body.clone(),
                    })
                }),
            })
        }
    }

    impl Fetcher for Fake {
        fn fetch(&self, url: &str) -> Result<Fetched, String> {
            (self.answer)(url)
        }
    }

    fn answers(host: &str) -> std::io::Result<Vec<SocketAddr>> {
        let ips: &[&str] = match host {
            "pics.example" => &["10.0.0.5"],
            "mixed.example" => &["127.0.0.1", "93.184.216.34", "fd00::1"],
            "cgnat.example" => &["100.64.0.9"],
            "proxy.corp" => &["10.0.0.1"],
            _ => &[],
        };
        if ips.is_empty() {
            return Err(std::io::ErrorKind::NotFound.into());
        }
        Ok(ips
            .iter()
            .map(|ip| SocketAddr::new(ip.parse().unwrap(), 0))
            .collect())
    }

    #[test]
    fn picture_hosts_resolve_to_public_addresses_only() {
        // Dec 10 audit E10: a feed could name a host that resolves into the local network.
        let dns = PublicDns::new(Arc::new(answers), HashSet::from(["proxy.corp".to_string()]));
        assert!(dns.addresses("pics.example").is_err());
        assert!(dns.addresses("cgnat.example").is_err());
        let mixed = dns.addresses("mixed.example").unwrap();
        assert_eq!(
            mixed,
            vec![SocketAddr::new("93.184.216.34".parse().unwrap(), 0)]
        );
        assert!(dns.addresses("router").is_err());
        assert!(dns.addresses("nas.lan").is_err());
        // The proxy from the environment looks the picture's host up itself.
        assert!(dns.addresses("proxy.corp").is_ok());
    }

    #[test]
    fn a_private_answer_stops_the_download_before_it_connects() {
        let asked = Arc::new(AtomicUsize::new(0));
        let seen = asked.clone();
        let lookup = move |host: &str| {
            seen.fetch_add(1, Ordering::SeqCst);
            answers(host)
        };
        let dns = PublicDns::new(Arc::new(lookup), HashSet::new());
        // No proxy, so the only network step would be the (injected) lookup.
        let fetcher = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Off).unwrap();
        assert!(fetcher.fetch("https://pics.example/a.png").is_err());
        assert_eq!(asked.load(Ordering::SeqCst), 1, "it failed at the lookup");
    }

    fn counting_lookup() -> (Arc<AtomicUsize>, PublicDns) {
        let asked = Arc::new(AtomicUsize::new(0));
        let seen = asked.clone();
        let lookup = move |host: &str| {
            seen.fetch_add(1, Ordering::SeqCst);
            answers(host)
        };
        (asked, PublicDns::new(Arc::new(lookup), HashSet::new()))
    }

    #[test]
    fn the_client_dials_a_literal_address_without_asking_its_resolver() {
        // 2026-12-11 audit E1, checked here: reqwest 0.13 / hyper-util 0.1 connect to an IP
        // literal straight away, so `PublicDns` never sees it and `https_logo` must refuse it.
        // Loopback only: a one-shot server reads the first byte (the TLS hello) and hangs up.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = server.local_addr().unwrap();
        let first_byte = std::thread::spawn(move || {
            let (mut conn, _) = server.accept().ok()?;
            let mut b = [0u8; 1];
            (conn.read(&mut b).ok()? == 1).then_some(b[0])
        });
        let (asked, dns) = counting_lookup();
        let fetcher = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Off).unwrap();
        let sent = fetcher
            .client
            .get(format!("https://127.0.0.1:{}/a.png", addr.port()))
            .send();
        // Unblocks the server if the client never came (that connection sends nothing).
        let _ = std::net::TcpStream::connect(addr);
        assert!(sent.is_err(), "the one-shot server speaks no TLS");
        assert_eq!(
            first_byte.join().unwrap(),
            Some(0x16),
            "the client connected and sent a TLS handshake"
        );
        assert_eq!(asked.load(Ordering::SeqCst), 0, "without any lookup");
    }

    #[test]
    fn a_non_public_literal_address_is_refused_before_any_connection() {
        let (asked, dns) = counting_lookup();
        let fetcher = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Off).unwrap();
        for url in [
            "https://100.64.0.1/a.png",
            "https://100.100.100.100:8443/x.png",
            "https://169.254.169.254/latest/meta-data/",
            "https://[fd00:ec2::254]/a.png",
            "https://[64:ff9b::a00:5]/x.png",
            "https://[::ffff:10.0.0.1]/a.png",
            "https://224.0.0.1/a.png",
        ] {
            assert_eq!(
                fetcher.fetch(url).err().as_deref(),
                Some("not an https image URL"),
                "{url}"
            );
        }
        assert_eq!(
            asked.load(Ordering::SeqCst),
            0,
            "the guard needs no resolver"
        );
    }

    #[test]
    fn literal_addresses_follow_the_public_rule_in_the_cache_and_on_redirects() {
        let dir = tmp("literals");
        let cache = ImageCache::new(dir.clone(), news_spec(), Fake::png());
        for bad in [
            "https://100.64.0.1/a.png",
            "https://198.18.0.1/a.png",
            "https://169.254.169.254/a.png",
            "https://[64:ff9b::a00:5]/a.png",
            "https://[::ffff:192.168.0.1]/a.png",
            "https://[ff02::1]/a.png",
        ] {
            assert_eq!(cache.resolve(bad, 0), None, "{bad}");
            assert_eq!(cache.cached(bad, 0), None, "{bad}");
            assert!(!allow_redirect(0, bad), "{bad}");
        }
        assert_eq!(cache.queued_len(), 0);
        // Public literal addresses still work, first request and redirect hop alike.
        let public = "https://93.184.216.34/a.png";
        assert!(allow_redirect(0, public));
        assert!(allow_redirect(1, "https://[2001:4860::8888]/b.png"));
        assert_eq!(cache.resolve(public, 0), None);
        assert_eq!(cache.queued_len(), 1);
        assert!(cache.process_one(1));
        assert!(cache
            .resolve(public, 2)
            .is_some_and(|u| u.ends_with(&key(public))));
        let _ = fs::remove_dir_all(dir);
    }

    /// A loopback stand-in for a corporate proxy. It records the first line of each request
    /// (`CONNECT host:443 HTTP/1.1`) and refuses it, so nothing leaves the machine.
    fn fake_proxy() -> (String, Arc<Mutex<Vec<String>>>) {
        use std::io::{BufRead, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for conn in server.incoming() {
                let Ok(mut conn) = conn else { return };
                let Ok(read_half) = conn.try_clone() else {
                    return;
                };
                let mut reader = std::io::BufReader::new(read_half);
                let mut first = String::new();
                let _ = reader.read_line(&mut first);
                loop {
                    let mut line = String::new();
                    match reader.read_line(&mut line) {
                        Ok(n) if n > 2 => continue,
                        _ => break,
                    }
                }
                // Logged before the answer, so a finished `fetch` has always been seen here.
                log.lock().unwrap().push(first.trim_end().to_string());
                let _ = conn.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
            }
        });
        (url, seen)
    }

    /// `intranet.example.com` and `proxy.corp` have only private addresses.
    fn proxied_lookup() -> (Arc<AtomicUsize>, PublicDns) {
        let asked = Arc::new(AtomicUsize::new(0));
        let seen = asked.clone();
        let lookup = move |host: &str| {
            seen.fetch_add(1, Ordering::SeqCst);
            match host {
                "intranet.example.com" => Ok(vec![SocketAddr::new([10, 0, 0, 1].into(), 0)]),
                "cdn.example.org" => Ok(vec![SocketAddr::new([93, 184, 216, 34].into(), 0)]),
                _ => answers(host),
            }
        };
        let proxies = HashSet::from(["proxy.corp".to_string()]);
        (asked, PublicDns::new(Arc::new(lookup), proxies))
    }

    #[test]
    fn a_proxied_picture_host_is_still_checked_for_public_addresses() {
        // 2026-12-12 audit E1: through a proxy the client sends `CONNECT host:443` and the proxy
        // looks the host up, so `PublicDns` never sees it when connecting.
        let (proxy, seen) = fake_proxy();
        let (asked, dns) = proxied_lookup();
        let fetcher = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Fixed(proxy)).unwrap();
        // A public host goes through the proxy. The one lookup was the check; the client did
        // not resolve the name itself.
        assert!(
            fetcher.fetch("https://cdn.example.org/a.png").is_err(),
            "the proxy says 403"
        );
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            ["CONNECT cdn.example.org:443 HTTP/1.1"]
        );
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        // Hosts with only private addresses never reach the proxy, the proxy's own name included.
        for url in [
            "https://intranet.example.com/a.png",
            "https://INTRANET.example.com./a.png",
            "https://proxy.corp/a.png",
        ] {
            assert_eq!(
                fetcher.fetch(url).err().as_deref(),
                Some("image host is not on the public internet"),
                "{url}"
            );
        }
        assert_eq!(seen.lock().unwrap().len(), 1, "no CONNECT for them");
        // Without a proxy the resolver checks the host when it connects, so no extra lookup.
        let (asked, dns) = proxied_lookup();
        let direct = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Off).unwrap();
        assert!(direct.proxied.is_none());
        assert!(direct.fetch("https://intranet.example.com/a.png").is_err());
        assert_eq!(asked.load(Ordering::SeqCst), 1, "only the resolver asked");
    }

    #[test]
    fn a_proxied_redirect_hop_is_checked_for_public_addresses() {
        // The same rule on each redirect hop (`Policy::custom` calls `hop_allowed`).
        let (asked, dns) = proxied_lookup();
        let url = |s: &str| reqwest::Url::parse(s).unwrap();
        let hop = url("https://intranet.example.com/a.png");
        assert!(!hop_allowed(1, &hop, Some(&dns)));
        assert!(!hop_allowed(
            1,
            &url("https://proxy.corp/a.png"),
            Some(&dns)
        ));
        assert!(hop_allowed(
            1,
            &url("https://cdn.example.org/b.png"),
            Some(&dns)
        ));
        assert!(hop_allowed(
            1,
            &url("https://93.184.216.34/b.png"),
            Some(&dns)
        ));
        assert_eq!(asked.load(Ordering::SeqCst), 3, "a literal needs no lookup");
        // Without a proxy the hop is left to the resolver; the old rules still apply.
        assert!(hop_allowed(1, &hop, None));
        assert!(!hop_allowed(1, &url("https://10.0.0.5/a.png"), None));
        assert!(!hop_allowed(
            MAX_REDIRECTS,
            &url("https://cdn.example.org/b.png"),
            Some(&dns)
        ));
        assert_eq!(asked.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn the_app_client_checks_hosts_first_even_with_no_proxy_in_the_environment() {
        // 2026-12-12 audit E1: on macOS and Windows desktop builds reqwest also follows the OS
        // proxy settings (`system-proxy`, on through tauri-plugin-updater's defaults), which
        // EndZone can't see. So the app's client checks each host first even when the
        // environment names no proxy. Building the client makes no network call.
        let dns = PublicDns::new(Arc::new(answers), HashSet::new());
        let fetcher = HttpFetcher::with_dns(NEWS_MAX_FILE, dns, ClientProxy::Env).unwrap();
        assert!(fetcher.proxied.is_some());
    }

    #[test]
    fn proxy_hosts_from_environment_values() {
        assert_eq!(
            proxy_host("http://user:pw@Proxy.Corp:3128/").as_deref(),
            Some("proxy.corp")
        );
        assert_eq!(proxy_host("10.0.0.1:8080").as_deref(), Some("10.0.0.1"));
        assert_eq!(
            proxy_host("socks5://[fd00::1]:1080").as_deref(),
            Some("fd00::1")
        );
        assert_eq!(proxy_host("  "), None);
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("endzone-ezimg-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn news_image_cache_refuses_svg_and_oversize() {
        let svg = Fetched {
            content_type: Some("image/svg+xml".into()),
            body: b"<svg onload=alert(1)/>".to_vec(),
        };
        assert!(validate(&svg, NEWS_MAX_FILE).is_err());
        let labeled = Fetched {
            content_type: Some("image/png".into()),
            body: b"<svg><script>alert(1)</script></svg>".to_vec(),
        };
        assert!(validate(&labeled, NEWS_MAX_FILE).is_err());
        let over = Fetched {
            content_type: Some("image/png".into()),
            body: [PNG, &vec![0u8; NEWS_MAX_FILE]].concat(),
        };
        assert!(validate(&over, NEWS_MAX_FILE).is_err());
        let exact = Fetched {
            content_type: Some("image/png".into()),
            body: [PNG, &vec![0u8; NEWS_MAX_FILE - PNG.len()]].concat(),
        };
        assert_eq!(validate(&exact, NEWS_MAX_FILE), Ok(Kind::Png));
        assert_eq!(news_spec().max_file, NEWS_MAX_FILE);
    }

    #[test]
    fn news_image_cache_https_only_every_hop() {
        let cache = ImageCache::new(tmp("hops"), news_spec(), Fake::png());
        for bad in [
            "http://cdn.example.org/a.png",
            "https://127.0.0.1/a.png",
            "https://user:pw@cdn.example.org/a.png",
            "file:///etc/passwd",
        ] {
            assert_eq!(cache.resolve(bad, 0), None, "{bad}");
        }
        assert_eq!(cache.queued_len(), 0);
        assert!(allow_redirect(0, "https://cdn.example.org/a.png"));
        assert!(allow_redirect(
            MAX_REDIRECTS - 1,
            "https://cdn.example.org/a.png"
        ));
        assert!(
            !allow_redirect(MAX_REDIRECTS, "https://cdn.example.org/a.png"),
            "the hop past the cap is refused"
        );
        assert!(!allow_redirect(0, "http://cdn.example.org/a.png"));
        assert!(!allow_redirect(1, "https://127.0.0.1/a.png"));
        assert!(!allow_redirect(1, "https://10.0.0.5/a.png"));
        assert!(!allow_redirect(1, "https://user:pw@cdn.example.org/a.png"));
        let _ = fs::remove_dir_all(cache.dir);
    }

    #[test]
    fn ezimg_serves_only_valid_keys() {
        let dir = tmp("keys");
        let cache = NewsImageCache::new(dir.clone(), Fake::png());
        assert!(cache.read("../secret").is_none());
        assert!(cache.read("ABCDEF0123456789abcdef0123456789").is_none());
        assert_eq!(respond(Some(cache.cache()), "/../secret").status(), 404);
        assert_eq!(respond(None, "/0123").status(), 404);
        assert_eq!(cache.resolve(URL, 0), None);
        assert!(cache.process_one(1));
        let local = cache.resolve(URL, 2).expect("cached");
        assert!(local.contains(NEWS_SCHEME));
        assert!(!local.contains("example.org"));
        assert!(local.ends_with(&key(URL)));
        let res = respond(Some(cache.cache()), &format!("/{}", key(URL)));
        assert_eq!(res.status(), 200);
        assert_eq!(
            res.headers()
                .get("X-Content-Type-Options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        assert_eq!(respond(Some(cache.cache()), "/nope").status(), 404);
        // An empty queue starts no workers.
        Arc::new(cache).pump();
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn news_cache_total_cap_evicts_oldest() {
        let dir = tmp("evict");
        // A small cap exercises the same oldest-first eviction the 64 MiB news cache uses.
        let mut spec = news_spec();
        let big = [PNG, &vec![0u8; 8 * 1024]].concat();
        spec.max_total = (big.len() as u64) * 3;
        spec.max_file = big.len() + 16;
        let body = big.clone();
        let cache = ImageCache::new(dir.clone(), spec, Fake::body(body));
        let n = 6;
        for i in 0..n {
            let u = format!("https://cdn.example.org/{i}.png");
            cache.resolve(&u, i);
            cache.process_one(i);
        }
        let total: u64 = cache.lock().ready.values().map(|r| r.size).sum();
        assert!(total <= spec.max_total);
        assert!(
            cache.read(&key("https://cdn.example.org/0.png")).is_none(),
            "oldest evicted"
        );
        assert!(cache
            .read(&key(&format!("https://cdn.example.org/{}.png", n - 1)))
            .is_some());
        assert_eq!(news_spec().max_total, NEWS_MAX_TOTAL);
        assert_eq!(NEWS_MAX_TOTAL, 64 * 1024 * 1024);
        let _ = fs::remove_dir_all(dir);
    }
}
