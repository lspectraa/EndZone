//! Team logo cache (ADR-003 amendment, 2026-11-17: team logos from the data feeds are shown by
//! default).
//!
//! Thin wrapper over [`crate::imgcache`] with the logo limits below. The data adapters hand the
//! UI an https logo URL per team. The webview never loads those remote URLs: the shell downloads
//! each logo once into the app cache dir and the snapshot carries a local
//! `ezlogo://localhost/<key>` URL instead (`http://ezlogo.localhost/<key>` on Windows and
//! Android), served by the `ezlogo` URI scheme. Until a logo is cached the team has no logo and
//! the UI draws its monogram.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use endzone_core::bracket::BracketView;
use endzone_core::engine::GameView;
use endzone_core::model::{CatalogTeam, LeagueMark};
use endzone_core::playoffs::PlayoffView;

use crate::imgcache::{self, ImageCache};

// The tests in this module were written against these names. Keep the imports they glob in.
#[allow(unused_imports)]
use std::fs;

/// URI scheme the webview loads cached logos from (allowed in the CSP `img-src`).
pub const SCHEME: &str = "ezlogo";
/// Largest logo file accepted.
pub const MAX_FILE: usize = 512 * 1024;
/// Total cache size before the oldest files are evicted.
pub const MAX_TOTAL: u64 = 48 * 1024 * 1024;
/// Downloads running at once.
pub const MAX_WORKERS: usize = 3;
/// Redirect hops followed per download.
#[allow(dead_code)] // shared hop check lives in imgcache; the logo limit stays here
pub const MAX_REDIRECTS: usize = imgcache::MAX_REDIRECTS;
/// A cached logo is re-fetched after a week (served from the cache meanwhile).
pub const TTL_MS: u64 = 7 * 24 * 3600 * 1000;
/// Wait after a failed download before trying that URL again.
pub const RETRY_MS: u64 = 30 * 60 * 1000;

#[cfg(test)]
pub use imgcache::Fetched;
pub use imgcache::Fetcher;
#[cfg(test)]
pub use imgcache::{key, valid_key, Kind};

/// The logo limits passed to the shared cache.
pub fn spec() -> imgcache::CacheSpec {
    imgcache::CacheSpec {
        scheme: SCHEME,
        max_file: MAX_FILE,
        max_total: MAX_TOTAL,
        ttl_ms: TTL_MS,
        workers: MAX_WORKERS,
        retry_ms: RETRY_MS,
    }
}

/// Check a downloaded body against the logo size cap.
#[cfg(test)]
pub fn validate(f: &Fetched) -> Result<Kind, String> {
    imgcache::validate(f, MAX_FILE)
}

/// The URL the webview loads a cached logo from.
#[cfg(test)]
pub fn local_url(key: &str) -> String {
    imgcache::local_url(SCHEME, key)
}

/// The logo cache. Cheap to share (`Arc`); all state sits behind the shared image cache.
pub struct LogoCache {
    inner: Arc<ImageCache>,
    drawn: Mutex<Drawn>,
}

/// The last games [`LogoCache::rewrite`] was given and what it made of them, by place on the board.
#[derive(Default)]
struct Drawn {
    changes: u64,
    games: Vec<DrawnGame>,
}

struct DrawnGame {
    /// As the engine sent it, with the feed's addresses.
    from: Arc<GameView>,
    to: Arc<GameView>,
    /// When a logo on it has to be asked for again.
    until: u64,
}

impl LogoCache {
    /// Open (and index) the cache in `dir`.
    pub fn new(dir: PathBuf, fetcher: Arc<dyn Fetcher>) -> LogoCache {
        LogoCache {
            inner: Arc::new(ImageCache::new(dir, spec(), fetcher)),
            drawn: Mutex::default(),
        }
    }

    #[cfg(test)]
    fn lock(&self) -> std::sync::MutexGuard<'_, imgcache::Inner> {
        self.inner.lock()
    }

    /// The local URL for a feed logo when it is cached, else `None` (the UI shows the monogram).
    /// Missing or stale logos are queued for download; call [`LogoCache::pump`] to start them.
    pub fn resolve(&self, remote: &str, now: u64) -> Option<String> {
        self.inner.resolve(remote, now)
    }

    /// Swap every feed logo in a snapshot for its cached local URL (or none yet), and the flag of
    /// every fighter on a card. A game that is the same as last time keeps the same `Arc`, so
    /// this runs once a second for only the games that changed.
    pub fn rewrite(&self, games: &mut [Arc<GameView>], now: u64) {
        let mut drawn = self.drawn.lock().unwrap_or_else(|p| p.into_inner());
        // Read first: a download that ends while the logos are looked up is seen next time.
        let changes = self.inner.changes();
        let same_files = drawn.changes == changes;
        drawn.changes = changes;
        drawn.games.truncate(games.len());
        for (at, g) in games.iter_mut().enumerate() {
            let was = drawn.games.get(at).filter(|w| Arc::ptr_eq(&w.from, g));
            if let Some(w) = was.filter(|w| same_files && now < w.until) {
                *g = w.to.clone();
                continue;
            }
            let (view, until) = self.local(g, now);
            let to = match was {
                Some(w) if *w.to == view => w.to.clone(),
                _ => Arc::new(view),
            };
            let from = std::mem::replace(g, to.clone());
            let row = DrawnGame { from, to, until };
            match drawn.games.get_mut(at) {
                Some(old) => *old = row,
                None => drawn.games.push(row),
            }
        }
    }

    /// One game with local addresses, and until when they hold.
    fn local(&self, game: &GameView, now: u64) -> (GameView, u64) {
        let mut g = game.clone();
        let mut until = u64::MAX;
        let mut swap = |url: &mut Option<String>| {
            if let Some(remote) = url.take() {
                let (local, at) = self.inner.resolve_until(&remote, now);
                *url = local;
                until = until.min(at);
            }
        };
        swap(&mut g.home.logo);
        swap(&mut g.away.logo);
        let bouts = g.fight_card.iter_mut().flat_map(|card| &mut card.bouts);
        for f in bouts.flat_map(|bout| &mut bout.fighters) {
            swap(&mut f.flag);
        }
        (g, until)
    }

    /// Swap the league marks (ez-012 sport-level news thumbnails) for their cached local URLs.
    /// A mark not cached yet is queued and shown as the drawn fallback meanwhile.
    pub fn rewrite_marks(&self, marks: &mut [LeagueMark], now: u64) {
        for m in marks {
            m.logo = m.logo.as_deref().and_then(|u| self.resolve(u, now));
            m.logo_dark = m.logo_dark.as_deref().and_then(|u| self.resolve(u, now));
        }
    }

    /// Local URLs for the teams in the brackets: those of games on the board (ez-090), and of the
    /// playoffs the user opened (ez-091).
    pub fn rewrite_brackets(
        &self,
        brackets: &mut [Arc<BracketView>],
        playoffs: &mut [Arc<PlayoffView>],
        now: u64,
    ) {
        for logo in bracket_logos(brackets, playoffs) {
            *logo = logo.as_deref().and_then(|u| self.resolve(u, now));
        }
    }

    /// Local URLs for the starred teams a news thumbnail can show. Unlike a full league list
    /// these are few, so missing logos are queued.
    pub fn rewrite_news_teams(&self, teams: &mut [CatalogTeam], now: u64) {
        for t in teams {
            t.logo = t.logo.as_deref().and_then(|u| self.resolve(u, now));
        }
    }

    /// Local URLs for a league list. Does not queue downloads: a full college list would
    /// fill the queue ahead of the teams that are actually on screen. An uncached logo
    /// becomes the monogram.
    pub fn rewrite_roster(&self, teams: &mut [CatalogTeam], now: u64) {
        for t in teams {
            t.logo = t.logo.as_deref().and_then(|u| self.inner.cached(u, now));
        }
    }

    /// Download the next queued logo, if any. Returns false when the queue is empty.
    #[cfg(test)]
    pub fn process_one(&self, now: u64) -> bool {
        self.inner.process_one(now)
    }

    /// Start background downloads for the queue, at most [`MAX_WORKERS`] at a time.
    pub fn pump(self: &Arc<Self>) {
        self.inner.pump();
    }

    /// Bytes and type of a cached logo for the URI scheme handler.
    #[cfg(test)]
    pub fn read(&self, k: &str) -> Option<(Kind, Vec<u8>)> {
        self.inner.read(k)
    }

    #[cfg(test)]
    fn queued_len(&self) -> usize {
        self.inner.queued_len()
    }

    #[cfg(test)]
    pub(crate) fn idle(&self) -> bool {
        self.inner.idle()
    }
}

/// Every team logo in the brackets, to swap or to take out.
pub fn bracket_logos<'a>(
    brackets: &'a mut [Arc<BracketView>],
    playoffs: &'a mut [Arc<PlayoffView>],
) -> impl Iterator<Item = &'a mut Option<String>> {
    let opened = playoffs
        .iter_mut()
        .filter_map(|p| Arc::make_mut(p).bracket.as_mut());
    brackets
        .iter_mut()
        .map(Arc::make_mut)
        .chain(opened)
        .flat_map(|b| &mut b.rounds)
        .flat_map(|round| &mut round.matchups)
        .flat_map(|m| &mut m.slots)
        .filter_map(|slot| Some(&mut slot.team.as_mut()?.logo))
}

/// Answer an `ezlogo://localhost/<key>` request from the cache.
pub fn respond(cache: Option<&LogoCache>, path: &str) -> tauri::http::Response<Vec<u8>> {
    imgcache::respond(cache.map(|c| c.inner.as_ref()), path)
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
        let game = game([Some(URL), Some("http://cdn.example.org/x.png")]);
        let mut games = vec![game.clone()];
        cache.rewrite(&mut games, 0);
        assert_eq!(games[0].home.logo, None, "not cached yet");
        assert_eq!(games[0].away.logo, None, "never a remote or http URL");
        cache.process_one(1);
        games = vec![game];
        cache.rewrite(&mut games, 2);
        let local = local_url(&key(URL));
        assert_eq!(games[0].home.logo.as_deref(), Some(local.as_str()));
        let _ = fs::remove_dir_all(dir);
    }

    /// A game off the demo slate, as the engine sends it, with these logos.
    fn game([home, away]: [Option<&str>; 2]) -> Arc<GameView> {
        let slate = endzone_core::demo::export_timeline(1, 1, 1_000);
        let mut g = GameView::clone(&slate[0].games[0]);
        g.home.logo = home.map(str::to_string);
        g.away.logo = away.map(str::to_string);
        Arc::new(g)
    }

    #[test]
    fn a_game_that_did_not_change_is_drawn_once_until_a_logo_does() {
        const OTHER: &str = "https://cdn.example.org/lks/500-dark/2.png";
        let dir = tmp("drawn");
        let fake = Fake::png();
        let cache = LogoCache::new(dir.clone(), fake.clone());
        let board = [game([Some(URL), None]), game([None, None])];
        let draw = |at: u64| {
            let mut games = board.to_vec();
            cache.rewrite(&mut games, at);
            games
        };
        let same = |a: &[Arc<GameView>], b: &[Arc<GameView>]| {
            let at = a.iter().zip(b);
            at.map(|(a, b)| Arc::ptr_eq(a, b)).collect::<Vec<_>>()
        };

        let first = draw(0);
        assert_eq!(first[0].home.logo, None);
        assert_eq!(same(&first, &draw(1)), [true, true]);

        // The logo arrives. Only the game it is on is drawn again.
        assert!(cache.process_one(2));
        let cached = draw(3);
        assert_eq!(same(&first, &cached), [false, true]);
        assert_eq!(cached[0].home.logo, Some(local_url(&key(URL))));

        // One for something else arrives: these two stay as they are.
        cache.resolve(OTHER, 4);
        assert!(cache.process_one(5));
        assert_eq!(same(&cached, &draw(6)), [true, true]);

        // A week later it is stale. Still shown, and asked for again.
        assert_eq!(cache.queued_len(), 0);
        assert_eq!(same(&cached, &draw(2 + TTL_MS)), [true, true]);
        assert_eq!(cache.queued_len(), 1);

        // The board loses its first game, so the second one moves up.
        let mut rest = board[1..].to_vec();
        cache.rewrite(&mut rest, 3 + TTL_MS);
        assert_eq!(*rest[0], *board[1]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn bracket_teams_get_local_urls_only() {
        use endzone_core::bracket::{Matchup, RoundView, Slot};
        use endzone_core::model::{GameStatus, Sport};
        use endzone_core::playoffs::PlayoffState;
        let dir = tmp("bracket");
        let cache = LogoCache::new(dir.clone(), Fake::png());
        let side = |logo: &str| Slot {
            team: Some(game([Some(logo), None]).home.clone()),
            ..Slot::default()
        };
        let sent = Arc::new(BracketView {
            id: "cup".into(),
            sport: Sport::Hockey,
            title: "Harbor Cup".into(),
            short: "Cup".into(),
            rounds: vec![RoundView {
                name: "Final".into(),
                matchups: vec![Matchup {
                    id: "r1-1".into(),
                    game_id: None,
                    site: None,
                    next: None,
                    status: GameStatus::Scheduled,
                    clock_label: String::new(),
                    starts_at: None,
                    score_pending: false,
                    broadcasts: Vec::new(),
                    slots: [side(URL), side("http://cdn.example.org/x.png")],
                    group: None,
                    series: None,
                }],
            }],
            current: 0,
        });
        let opened = Arc::new(PlayoffView {
            sport: Sport::Hockey,
            state: PlayoffState::Ready,
            season: String::new(),
            projected: None,
            as_of: None,
            off_season: false,
            partial: false,
            bracket: Some((*sent).clone()),
        });
        let logos = |now| {
            let (mut all, mut opened) = (vec![sent.clone()], vec![opened.clone()]);
            cache.rewrite_brackets(&mut all, &mut opened, now);
            let logos: Vec<_> = bracket_logos(&mut all, &mut opened)
                .map(|l| l.clone())
                .collect();
            logos
        };
        assert_eq!(logos(0), [None, None, None, None], "not cached yet");
        assert!(cache.process_one(1));
        let local = || Some(local_url(&key(URL)));
        assert_eq!(logos(2), [local(), None, local(), None]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn league_marks_and_starred_teams_get_local_urls_only() {
        use endzone_core::model::Sport;
        let dir = tmp("marks");
        let cache = LogoCache::new(dir.clone(), Fake::png());
        let mark = || LeagueMark {
            sport: Sport::Hockey,
            label: "ICL".into(),
            name: "Ice Club League".into(),
            logo: Some(URL.into()),
            logo_dark: Some("http://cdn.example.org/dark.png".into()),
        };
        let starred = || CatalogTeam {
            id: "9".into(),
            name: "Lakeshire".into(),
            abbr: "LKS".into(),
            sport: Sport::Hockey,
            color: "#123456".into(),
            logo: Some(URL.into()),
            location: String::new(),
            mascot: String::new(),
        };
        let mut marks = vec![mark()];
        let mut teams = vec![starred()];
        cache.rewrite_marks(&mut marks, 0);
        cache.rewrite_news_teams(&mut teams, 0);
        assert_eq!(marks[0].logo, None, "not cached yet");
        assert_eq!(marks[0].logo_dark, None, "never a remote or http URL");
        assert_eq!(teams[0].logo, None);
        assert!(cache.queued_len() >= 1, "a starred team's logo is queued");
        cache.process_one(1);
        let mut marks = vec![mark()];
        let mut teams = vec![starred()];
        cache.rewrite_marks(&mut marks, 2);
        cache.rewrite_news_teams(&mut teams, 2);
        let local = local_url(&key(URL));
        assert_eq!(marks[0].logo.as_deref(), Some(local.as_str()));
        assert_eq!(marks[0].logo_dark, None);
        assert_eq!(teams[0].logo.as_deref(), Some(local.as_str()));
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
