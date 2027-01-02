//! Shell runtime: owns the engine (demo or live), the settings store and the polling state.
//! No Tauri types here so it can be unit-tested; `lib.rs` wraps it in commands and a thread.

use self::old_games::reason_for;
use crate::imgcache::NewsImageCache;
use crate::logos::LogoCache;
use crate::net::FeedFetch;
use crate::settings::{SecretKind, SettingsView, Store, Stored};
use endzone_core::clips::{ClipBook, ClipSourceStatus};
use endzone_core::data::espn::EspnAdapter;
use endzone_core::data::{AdapterKind, DataAdapter};
use endzone_core::demo::{self, DemoDriver, DEMO_SEED};
use endzone_core::engine::{Command, CommandResult, Engine, EngineMode, UiSnapshot};
use endzone_core::health::{self, DataStatus, FetchFailure};
use endzone_core::http::HttpRequest;
use endzone_core::model::{CatalogTeam, Game, GameStatus, Millis, Situation, Sport, Team};
use endzone_core::news::schedule::{self, FeedState, SchedulePolicy};
use endzone_core::news::store::{NewsPage, NewsQuery, NewsStore, RankCtx};
use endzone_core::news::{self, FeedRun, FeedStatusView, ItemFeed, NewsCard};
use endzone_core::open_times::RemovalReason;
use endzone_core::session::{self, previous_day_at, slate_query_at, LivePoller, PollTarget};
use endzone_core::sources::addon::{self, AcceptedStream, StreamTriage};
use endzone_core::sources::entries::FallbackStep;
#[cfg(test)]
use endzone_core::sources::lineup::Channel;
use endzone_core::sources::match_book::MatchBook;
use endzone_core::sources::matching::FindGame;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;
use std::time::Instant;

mod entries;
mod old_games;
pub use entries::{CheckTarget, EntryChange, Held, SaveRequest};

/// Scoreboard date in the machine's local civil day. UTC would drop an evening game
/// after midnight UTC and leave the stream unmatched.
fn local_slate_query(unix_ms: Millis) -> endzone_core::data::SlateQuery {
    slate_query_at(unix_ms, local_offset_secs())
}

/// The local day before that one. A game that passes midnight is only on its board (ez-024).
fn local_previous_day(unix_ms: Millis) -> session::PreviousDay {
    previous_day_at(unix_ms, local_offset_secs())
}

/// Windows reports bias as minutes to add to local time to get UTC.
/// `daylight` is true when the zone is currently on daylight time.
/// Used by the Windows path and by tests; the Unix path reads `tm_gmtoff` directly.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn offset_from(bias_min: i32, daylight_bias_min: i32, daylight: bool) -> i64 {
    let extra = if daylight { daylight_bias_min } else { 0 };
    -i64::from(bias_min.saturating_add(extra)) * 60
}

fn local_offset_secs() -> i64 {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetTimeZoneInformation(info: *mut i32) -> u32;
        }
        let mut info = [0i32; 43];
        let rc = unsafe { GetTimeZoneInformation(info.as_mut_ptr()) };
        if rc == 0xFFFF_FFFF {
            return 0;
        }
        // DaylightBias is the last field of TIME_ZONE_INFORMATION.
        offset_from(info[0], info[42], rc == 2)
    }
    #[cfg(unix)]
    {
        let mut now: libc::time_t = 0;
        if unsafe { libc::time(&mut now) } == -1 {
            return 0;
        }
        let mut tm = unsafe { std::mem::zeroed::<libc::tm>() };
        if unsafe { libc::localtime_r(&now, &mut tm) }.is_null() {
            return 0;
        }
        tm.tm_gmtoff
    }
    #[cfg(not(any(unix, windows)))]
    {
        0
    }
}

/// News fetches running at once.
const MAX_NEWS_IN_FLIGHT: usize = 4;
const ERROR_TOAST_EVERY_MS: u64 = 60_000;

enum Mode {
    Demo {
        driver: Box<DemoDriver>,
        started: Instant,
    },
    Live {
        engine: Box<Engine>,
        poller: Option<Box<LivePoller>>,
    },
}

/// A request the polling thread should make, and where its body goes.
#[derive(Debug, Clone)]
pub enum JobKind {
    Data(PollTarget),
    News {
        feed_id: String,
    },
    /// One clip channel or playlist, from its public feed or, `keyed`, through the video API.
    Clips {
        source_id: String,
        keyed: bool,
    },
    /// ESPN summary for a game whose page or stats panel is open.
    Detail {
        game_id: String,
    },
}

/// How long one open game page or stats panel keeps a summary poll alive.
const DETAIL_LEASE_MS: Millis = 150_000;
const DETAIL_DESKTOP_MS: Millis = 60_000;
const DETAIL_PHONE_WIFI_MS: Millis = 120_000;
const DETAIL_METERED_MS: Millis = 180_000;
/// Before a game starts its summary barely moves: injuries, the line, the forecast (ez-023).
const DETAIL_PREGAME_MS: Millis = 10 * 60_000;

/// One summary poll. Opening another game replaces it.
struct DetailLease {
    game_id: String,
    until: Millis,
    /// A final summary is fetched once and then served from the cache.
    fetched_final: bool,
}

#[derive(Debug, Clone)]
pub struct Job {
    pub kind: JobKind,
    pub request: HttpRequest,
    /// Which adapter built this request. A rebuild drops anything older.
    pub generation: u64,
}

/// How long a mirror that failed to play stays out of the rotation.
const MIRROR_FAIL_TTL_MS: Millis = 10 * 60 * 1000;

/// Streams to try after `index`, then the ones listed before it.
fn siblings_after(accepted: &[AcceptedStream], index: usize) -> Vec<AcceptedStream> {
    let mut out = Vec::new();
    if index < accepted.len() {
        out.extend(accepted.iter().skip(index + 1).cloned());
        out.extend(accepted.iter().take(index).cloned());
    }
    out
}

/// One linear network from a saved add-on, remembered for this session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedChannel {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub description: String,
    pub manifest_url: String,
    /// Remote https mark from the catalog. The webview never sees this; the shell
    /// swaps it for a local cache URL before the list leaves the process.
    pub logo: Option<String>,
}

pub struct Runtime {
    store: Store,
    pub stored: Stored,
    mode: Mode,
    last: Option<Arc<UiSnapshot>>,
    /// Ticks run so far, so the shell can tell whether a command ticked (ez-006 PERF-4).
    ticks: u64,
    /// The last tick changed something the viewer acts on ([`UiSnapshot::decisions_differ`]).
    decided: bool,
    /// Stream lists read this session, keyed by manifest URL, content type, and channel id,
    /// with the time each was read. Used for `addon::STREAM_LIST_TTL_MS`, then read again.
    /// Not written to the settings file.
    stream_cache: BTreeMap<(String, String, String), (Millis, StreamTriage)>,
    /// Channel cards from the last catalog read, for this set of manifest URLs.
    channel_list: Option<(Vec<String>, Arc<[CachedChannel]>)>,
    /// Clip sources: when each is read, and the clips it gave. Kept across a rebuild.
    clip_book: ClipBook,
    last_error_toast: Millis,
    /// Delay learned for a game whose stream was taken off the grid for a period break.
    return_delay: BTreeMap<String, (u64, bool)>,
    /// Games this process has seen in progress, at halftime, or in an intermission.
    /// A final that was never one of those stays off the grid.
    seen_live: BTreeSet<String>,
    /// Mirrors that failed to play, per game, with the time they failed.
    failed_mirrors: BTreeMap<String, BTreeMap<String, Millis>>,
    /// Bumped in [`Runtime::rebuild`]. In-flight jobs from the previous adapter are dropped.
    data_generation: u64,
    /// The next toast of the shell's own: the settings file had to be repaired, or a tile closed.
    notice: Option<String>,
    /// When to look for old saved streams next. ADR-019, see docs/adrs/019-old-games.md.
    sweep_at: Millis,
    /// Right after a start: until when a saved tile waits for its game to be on a board.
    hold_until: Option<Millis>,
    /// Other add-on streams from the same channel, in the order to try them.
    /// Keyed by the source id currently on a tile.
    failover: BTreeMap<String, Vec<AcceptedStream>>,
    /// Sources the user put on a tile. A halftime or intermission does not take these off.
    watched: BTreeSet<String>,
    /// Stream addresses already shown for a game. A later "find another" skips these.
    /// Kept for this process only.
    tried_urls: BTreeMap<String, BTreeSet<String>>,
    /// Feed team logos, downloaded once and served locally (see `logos.rs`). `None` in tests.
    logos: Option<Arc<LogoCache>>,
    /// News and clip pictures. `None` until a cache is attached, so cards have no image.
    news_images: Option<Arc<NewsImageCache>>,
    /// Which games every saved stream names, kept between passes over the board.
    matches: MatchBook,
    news_store: NewsStore,
    news_path: std::path::PathBuf,
    news_in_flight: BTreeSet<String>,
    news_dirty: bool,
    last_news_save: Millis,
    /// Desktop is never metered and never backgrounded. Android updates this from the plugin.
    schedule_policy: SchedulePolicy,
    /// `0` until the phone reports a reading. Readings are reused for 60 s.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    meter_checked_at: Millis,
    /// Summary poll for the open stats panel. None until `game_detail` asks.
    detail_lease: Option<DetailLease>,
    /// When each game's summary was last asked for, by an open page or the plays poll (the same
    /// body), so going back to a page does not ask again early.
    summary_asked: HashMap<String, Millis>,
    /// Android Wi-Fi cadence (120 s). Desktop stays at 60 s. Metered is separate.
    detail_on_phone: bool,
    /// Last board signature relevance was computed against.
    news_board: String,
    /// Starred teams found in the league lists, for news thumbnail logos (ez-012). Rebuilt with
    /// the board signature.
    news_teams: Vec<CatalogTeam>,
    /// Source entries removed in the last ten seconds, so Undo can put them back.
    /// Kept in memory only: closing the app makes a removal final.
    pending_removals: Vec<endzone_core::sources::entries::RemovedEntry>,
    /// The playlist or tuner lineup the shell read for the paste-box preview. Saving takes
    /// these channels, never a list from the webview.
    held: Option<Held>,
}

/// Why a stream did not open before the game's scheduled start (ez-035). The UI blocks the
/// control and says the time; this is the shell's own answer when a command gets here anyway.
pub const NOT_STARTED: &str =
    "This game hasn't started yet. You can watch it from its scheduled start";

/// Why a stream found for a tile was not put on it (ez-075). The page looks for this text
/// (`TILE_CHANGED` in `src/lib/streamFallback.ts`).
pub const TILE_CHANGED: &str = "This tile changed, so its stream was left alone";

/// What a tile showed when a search for another stream of its game began. The search takes seconds.
/// By its end the viewer, the director or a new match can have put something else there.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileWas {
    /// `None` is a tile that had no game yet, and is not compared.
    pub game_id: Option<String>,
    pub source_id: Option<String>,
}

/// How Watch opens one game. `Search` has not touched a stream list yet.
pub enum WatchStep {
    Playing(u8),
    Saved(String),
    Search {
        game: Box<endzone_core::model::Game>,
        games: Vec<endzone_core::model::Game>,
        urls: Vec<String>,
    },
}

/// A catalog search that must not reopen a stream already tried for this game.
pub struct AnotherSearch {
    pub tile: u8,
    pub was: TileWas,
    pub game: endzone_core::model::Game,
    pub games: Vec<endzone_core::model::Game>,
    pub urls: Vec<String>,
    /// [`SourceKind::playback_key`] values to leave out.
    pub skip: Vec<String>,
}

/// Why Watch could not put a stream on a tile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenError {
    /// Every tile already has a stream. Nothing was saved.
    BoardFull,
    Message(String),
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OpenError::BoardFull => write!(
                f,
                "All {} tiles are in use",
                endzone_core::sources::MAX_TILES
            ),
            OpenError::Message(m) => f.write_str(m),
        }
    }
}

/// Read a band sample with the system text engine and attach the words.
/// A failed read skips the frame, so the built-in matcher does not decide it.
fn skip_unreadable_frame(cmd: &mut Command) -> bool {
    let Command::ObserveFrame { read, ocr, .. } = cmd else {
        return false;
    };
    let Some(sample) = ocr.take() else {
        return false;
    };
    match crate::ocr::recognize(&sample) {
        crate::ocr::Outcome::Words(words) => {
            *read = Some(words);
            false
        }
        crate::ocr::Outcome::Failed => true,
        crate::ocr::Outcome::Unavailable => false,
    }
}

impl Runtime {
    pub fn new(store: Store, now: Millis) -> Self {
        let (mut stored, notice) = store.load_report();
        // A first run has no file, so the built-in feeds are filled in here.
        stored.prefs.sanitize();
        let watched = stored.session.watched.clone();
        let news_path = store.dir().join("news").join("store.json");
        let news_store = read_news_store(&news_path);
        let mut rt = Self {
            store,
            stored,
            // Only until `rebuild` below. Not a demo: that plays three hours of games to get to its
            // start, which was nearly all of the app's startup (ez-039).
            mode: Mode::Live {
                engine: Box::new(Engine::new(EngineMode::Live, Default::default())),
                poller: None,
            },
            last: None,
            ticks: 0,
            decided: true,
            stream_cache: BTreeMap::new(),
            channel_list: None,
            clip_book: ClipBook::default(),
            last_error_toast: 0,
            return_delay: BTreeMap::new(),
            seen_live: BTreeSet::new(),
            failed_mirrors: BTreeMap::new(),
            failover: BTreeMap::new(),
            watched,
            tried_urls: BTreeMap::new(),
            logos: None,
            news_images: None,
            matches: MatchBook::default(),
            news_store,
            news_path,
            news_in_flight: BTreeSet::new(),
            news_dirty: false,
            last_news_save: now,
            schedule_policy: SchedulePolicy::DESKTOP,
            meter_checked_at: 0,
            detail_lease: None,
            summary_asked: HashMap::new(),
            detail_on_phone: cfg!(target_os = "android"),
            news_board: String::new(),
            news_teams: Vec::new(),
            data_generation: 0,
            notice,
            sweep_at: now,
            hold_until: None,
            pending_removals: Vec::new(),
            held: None,
        };
        rt.sync_entries();
        rt.close_old_at_start(now);
        rt.rebuild(now);
        rt
    }

    fn live_adapter(&self) -> Option<AdapterKind> {
        self.stored.prefs.live_adapter()
    }

    /// Demo data unless the user has a data adapter configured or has added a stream.
    pub fn wants_live(&self) -> bool {
        self.live_adapter().is_some() || self.stored.session.has_streams()
    }

    pub fn is_demo(&self) -> bool {
        matches!(self.mode, Mode::Demo { .. })
    }

    /// Recreate the engine for the current settings (mode or adapter changed).
    /// The engine the UI is talking to (demo or live).
    fn engine_ref(&self) -> &Engine {
        match &self.mode {
            Mode::Demo { driver, .. } => driver.engine(),
            Mode::Live { engine, .. } => engine,
        }
    }

    pub fn rebuild(&mut self, now: Millis) {
        self.data_generation = self.data_generation.saturating_add(1);
        let cfg = self.stored.prefs.engine_config();
        // The phone's screens carry over to the new engine; the layer resets its times when the
        // new clock is behind the old one.
        let slots = self.engine_ref().slot_layer().clone();
        if !self.wants_live() {
            let mut driver = Box::new(DemoDriver::new(DEMO_SEED, cfg));
            driver.engine_mut().set_slot_layer(slots);
            self.mode = Mode::Demo {
                driver,
                started: Instant::now(),
            };
            self.last = None;
            return;
        }
        let mut engine = Engine::new(EngineMode::Live, cfg);
        engine.set_slot_layer(slots);
        // So does the day's Moments list, from one live engine to the next (ez-056).
        if let Mode::Live { engine: old, .. } = &self.mode {
            engine.set_day_log(old.day_log().clone());
            engine.set_bracket_book(old.bracket_book().clone());
            engine.set_playoff_book(old.playoff_book().clone());
        }
        let poller = self.live_adapter().map(|kind| {
            let adapter: Box<dyn DataAdapter> = match kind {
                AdapterKind::Espn => Box::new(
                    EspnAdapter::new(true)
                        .with_sport_paths(self.stored.prefs.espn_paths())
                        .with_favorites(&self.stored.prefs.favorite_sports),
                ),
            };
            let mut poller = LivePoller::new(adapter, local_slate_query(now));
            poller.set_poll_intervals(&self.stored.prefs.budget_config());
            Box::new(poller)
        });
        engine.set_feed(poller.is_some());
        // Streams only (no adapter) is explained by the status line in the snapshot.
        if self.live_adapter() == Some(AdapterKind::Espn) {
            engine.info(now, endzone_core::data::espn::PERSONAL_USE_NOTICE);
        }
        self.mode = Mode::Live {
            engine: Box::new(engine),
            poller,
        };
        self.last = None;
        self.follow_clip_sources();
        self.refresh_tiles();
    }

    /// Push the session's tiles to the live engine (after sources change or a scoreboard).
    fn refresh_tiles(&mut self) {
        let waiting = self.waiting_tiles();
        let released = {
            let Mode::Live { engine, poller } = &mut self.mode else {
                return;
            };
            let mut tiles = self.stored.session.engine_tiles(poller.is_some());
            tiles.retain(|t| !waiting.contains(&t.index));
            // Keep engine-side manual mapping and delay edits for tiles that still exist.
            for t in &mut tiles {
                if let Some(e) = engine.tiles.iter().find(|e| e.index == t.index) {
                    if e.matched_by.as_deref() == Some("manual") {
                        t.game_id = e.game_id.clone();
                        t.matched_by = e.matched_by.clone();
                    }
                    t.delay_ms = e.delay_ms;
                    t.delay_locked = e.delay_locked;
                }
            }
            self.stored.session.recall_games(&mut tiles);
            let games: Vec<_> = engine.slate.games().collect();
            let (sources, book) = (&self.stored.session.sources.sources, &mut self.matches);
            book.sync(sources, &games);
            let find: FindGame = &|s, keep| book.best(s, &games, keep);
            let fill = self.stored.session.without_barred(&games);
            session::auto_map_with(&mut tiles, sources, &fill, find);
            self.stored.session.drop_moved_keeps(&tiles);
            let tile_sources = self.stored.session.tile_sources();
            let previous: Vec<(u8, Option<String>)> = engine
                .tiles
                .iter()
                .map(|t| (t.index, t.source_id.clone()))
                .collect();
            engine.set_tiles(tiles, tile_sources);
            let current = engine.tiles.clone();
            // A keep stays when only the mapped game changes. It goes when the
            // stream leaves the tile.
            previous
                .into_iter()
                .filter(|(index, source)| {
                    current
                        .iter()
                        .find(|t| t.index == *index)
                        .is_none_or(|t| &t.source_id != source)
                })
                .map(|(index, _)| index)
                .collect::<Vec<_>>()
        };
        for index in released {
            self.stored.session.kept.remove(&index);
        }
        let kept = self.stored.session.kept.clone();
        if let Mode::Live { engine, .. } = &mut self.mode {
            engine.restore_kept(&kept);
        }
    }

    /// Re-check the tile↔game mapping after new scoreboard data.
    fn remap_if_needed(&mut self, now: Millis) {
        if self.reconcile_board(now) || self.hold_until.is_some() {
            self.refresh_tiles();
            return;
        }
        let Mode::Live { engine, .. } = &mut self.mode else {
            return;
        };
        let games: Vec<_> = engine.slate.games().collect();
        let mut tiles = engine.tiles.clone();
        self.stored.session.recall_games(&mut tiles);
        let (sources, book) = (&self.stored.session.sources.sources, &mut self.matches);
        book.sync(sources, &games);
        let find: FindGame = &|s, keep| book.best(s, &games, keep);
        let fill = self.stored.session.without_barred(&games);
        session::auto_map_with(&mut tiles, sources, &fill, find);
        if tiles != engine.tiles {
            self.stored.session.drop_moved_keeps(&tiles);
            let sources = self.stored.session.tile_sources();
            engine.set_tiles(tiles, sources);
            // A tile whose game is only now on the board keeps its "Keep watching".
            engine.restore_kept(&self.stored.session.kept);
        }
    }

    /// Drop duplicate streams, take period breaks off the grid, and put a stream back
    /// when the picture's clock says play has resumed.
    fn reconcile_board(&mut self, now: Millis) -> bool {
        let Mode::Live { engine, .. } = &self.mode else {
            return false;
        };
        let games: Vec<_> = engine.slate.games().collect();
        let sources = &self.stored.session.sources.sources;
        self.matches.sync(sources, &games);
        let mut changed = false;
        let keep: BTreeSet<String> = self
            .stored
            .session
            .tiles
            .iter()
            .filter_map(|t| t.source_id.clone())
            .collect();
        // Whether a stream is stale does not depend on the others, so both lists come off together.
        let dupes = self.matches.duplicate_source_ids(sources, &keep);
        let stale = self.matches.stale_addon_ids(sources, &games, &keep);
        let stale: Vec<(String, Option<Arc<Game>>)> = stale
            .into_iter()
            .map(|id| {
                let src = sources.iter().find(|s| s.id == id);
                let over = |g: &Game| g.status.is_over();
                let ended = src.and_then(|s| self.matches.best(s, &games, over));
                let ended = ended.and_then(|g| engine.slate.shared_game(&g.id).cloned());
                (id, ended)
            })
            .collect();
        for id in dupes {
            self.watched.remove(&id);
            self.stored.session.watched.remove(&id);
            changed |= self.stored.session.remove_source(&id);
        }
        for (id, ended) in stale {
            changed |= self.drop_stale_stream(now, &id, ended.as_deref());
        }
        changed |= self.drop_unopened_finals(now);
        changed |= self.keep_one_copy();
        changed |= self.park_period_breaks(now);
        changed |= self.place_idle_sources(now);
        if changed {
            // A stream link is its entry, so they leave Sources together.
            self.sync_entries();
            let _ = self.store.save(&self.stored);
        }
        changed
    }

    /// How far this game's stream sits behind the feed. Remembered across a period break
    /// so the tile does not come back while the picture is still in the break.
    fn delay_for(&self, game_id: &str) -> (u64, bool) {
        if let Mode::Live { engine, .. } = &self.mode {
            if let Some(t) = engine
                .tiles
                .iter()
                .find(|t| t.game_id.as_deref() == Some(game_id) && t.source_id.is_some())
            {
                return (t.delay_ms, t.delay_locked);
            }
        }
        if let Some(t) = self
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.game_id.as_deref() == Some(game_id) && t.delay_ms > 0)
        {
            return (t.delay_ms, t.delay_locked);
        }
        self.return_delay
            .get(game_id)
            .copied()
            .unwrap_or((0, false))
    }

    /// The scoreboard the stream is showing, shifted by its delay.
    fn on_the_stream(
        &self,
        game: &endzone_core::model::Game,
        now: Millis,
    ) -> endzone_core::model::GameStatus {
        let (delay, _) = self.delay_for(&game.id);
        let Mode::Live { engine, .. } = &self.mode else {
            return game.status;
        };
        let at = now.saturating_sub(delay);
        engine
            .slate
            .game_as_of(&game.id, at)
            .map(|g| g.status)
            .unwrap_or(game.status)
    }

    /// A game that is already over when this run first sees it leaves the grid.
    /// One that went final while its stream was up stays until it auto-closes (ADR-016)
    /// or the user removes it. A tile with no stream lets go as soon as the game is
    /// final. The game's own stream leaves Sources too (ADR-019). A final the user kept stays.
    fn drop_unopened_finals(&mut self, now: Millis) -> bool {
        let (live, finished) = {
            let Mode::Live { engine, .. } = &self.mode else {
                return false;
            };
            let mut live = Vec::new();
            let mut finished = Vec::new();
            for t in &engine.tiles {
                let Some(id) = t.game_id.clone() else {
                    continue;
                };
                let Some(status) = engine.slate.game(&id).map(|g| g.status) else {
                    continue;
                };
                match status {
                    endzone_core::model::GameStatus::InProgress
                    | endzone_core::model::GameStatus::Halftime
                    | endzone_core::model::GameStatus::Intermission => live.push(id),
                    // Already final when this run first sees it: take the tile down.
                    // A game that went final while it was on a stream stays up. A tile
                    // with no stream has nothing to keep watching, so it lets go.
                    // A final the user kept stays across a restart.
                    endzone_core::model::GameStatus::Final
                    | endzone_core::model::GameStatus::Postponed
                        if !self.stored.session.kept.contains(&t.index)
                            && (t.source_id.is_none() || !self.seen_live.contains(&id)) =>
                    {
                        finished.push((t.index, status));
                    }
                    _ => {}
                }
            }
            (live, finished)
        };
        for id in live {
            self.seen_live.insert(id);
        }
        let mut changed = false;
        for (index, status) in finished {
            if self.retire_tile(now, index, reason_for(status)) {
                changed = true;
                continue;
            }
            if let Some(t) = self
                .stored
                .session
                .tiles
                .iter_mut()
                .find(|t| t.index == index)
            {
                t.game_id = None;
                t.matched_by = None;
            }
            if self.stored.session.assign(index, None).is_ok() {
                changed = true;
            } else if let Mode::Live { engine, .. } = &mut self.mode {
                if let Some(t) = engine
                    .tiles
                    .iter_mut()
                    .find(|t| t.index == index && t.game_id.is_some())
                {
                    t.game_id = None;
                    t.matched_by = None;
                    changed = true;
                }
            }
        }
        changed
    }

    /// A second tile for a game already on the grid steps aside. The source stays saved
    /// so it can be tried if the one on screen fails.
    fn keep_one_copy(&mut self) -> bool {
        let games: Vec<_> = match &self.mode {
            Mode::Live { engine, .. } => engine.slate.games().collect(),
            Mode::Demo { .. } => return false,
        };
        let sources = &self.stored.session.sources.sources;
        self.matches.sync(sources, &games);
        let mut tiles = self.stored.session.tiles.clone();
        self.stored.session.recall_games(&mut tiles);
        let extra = endzone_core::sources::matching::extra_tiles_for_same_game(
            &tiles,
            sources,
            &games,
            &self.watched,
            &|s, keep| self.matches.best(s, &games, keep),
        );
        let mut changed = false;
        for index in extra {
            if self.stored.session.assign(index, None).is_ok() {
                changed = true;
            }
        }
        changed
    }

    /// A halftime or an intermission leaves the grid, except a source the user put up.
    /// That one stays, muted, until they take it off. The source stays saved either way.
    /// Between two bouts of a fight card the tile first shows the finish and its replay.
    fn park_period_breaks(&mut self, now: Millis) -> bool {
        let parked: Vec<(u8, String, u64, bool)> = {
            let Mode::Live { engine, .. } = &self.mode else {
                return false;
            };
            engine
                .tiles
                .iter()
                .filter_map(|t| {
                    let id = t.game_id.clone()?;
                    let source = t.source_id.clone()?;
                    // The user asked for this one. It stays up, muted, through the break.
                    if self.watched.contains(&source) {
                        return None;
                    }
                    let at = now.saturating_sub(t.delay_ms);
                    if engine.slate.bout_just_ended(&id, at).is_some() {
                        return None;
                    }
                    let status = engine
                        .slate
                        .game_as_of(&id, at)
                        .or_else(|| engine.slate.game(&id))
                        .map(|g| g.status)?;
                    matches!(
                        status,
                        endzone_core::model::GameStatus::Halftime
                            | endzone_core::model::GameStatus::Intermission
                    )
                    .then_some((t.index, id, t.delay_ms, t.delay_locked))
                })
                .collect()
        };
        let mut changed = false;
        for (index, id, delay, locked) in parked {
            if delay > 0 {
                self.return_delay.insert(id.clone(), (delay, locked));
            }
            if let Some(t) = self
                .stored
                .session
                .tiles
                .iter_mut()
                .find(|t| t.index == index)
            {
                t.game_id = Some(id);
                t.delay_ms = delay;
                t.delay_locked = locked;
            }
            if self.stored.session.assign(index, None).is_ok() {
                changed = true;
            }
        }
        changed
    }

    /// Saved sources open on a free tile when the stream's clock says the game is in progress.
    /// One source per game. A game that was taken off stays off, and so does a channel the user
    /// took off (ADR-019).
    fn place_idle_sources(&mut self, now: Millis) -> bool {
        let session = &self.stored.session;
        let full = session.tiles.len() >= endzone_core::sources::MAX_TILES
            && session.tiles.iter().all(|t| t.source_id.is_some());
        if full {
            return false;
        }
        let Mode::Live { engine, .. } = &self.mode else {
            return false;
        };
        let games: Vec<_> = engine.slate.games().collect();
        let barred = session.barred();
        let on = |g: &&endzone_core::model::Game| {
            !barred.contains(g.id.as_str())
                && self.on_the_stream(g, now) == endzone_core::model::GameStatus::InProgress
        };
        let playing: Vec<bool> = games.iter().map(on).collect();
        if !playing.contains(&true) {
            return false;
        }
        let list = &session.sources;
        self.matches.sync(&list.sources, &games);
        let best = |at: usize, s| self.matches.best_at(at, s, &games, |i, _| playing[i]);
        let assigned: BTreeSet<&str> = session
            .tiles
            .iter()
            .filter_map(|t| t.source_id.as_deref())
            .collect();
        // The game each stream would open for, and the games that already have one on a tile.
        let mut idle: HashMap<&str, &str> = HashMap::new();
        let mut taken: BTreeSet<String> = BTreeSet::new();
        for (at, s) in list.sources.iter().enumerate() {
            let on_tile = assigned.contains(s.id.as_str());
            if !on_tile && (s.origin == "Add-on manifest" || list.taken_off.contains(&s.id)) {
                continue;
            }
            match best(at, s) {
                Some(g) if on_tile => _ = taken.insert(g.id.clone()),
                Some(g) => _ = idle.insert(&s.id, &g.id),
                None => {}
            }
        }
        // Pinned streams first, then the user's ranking. Paused sources and hidden channels
        // never open by themselves.
        let on_now = games.iter().zip(&playing).filter(|(_, on)| **on);
        let mut picks: Vec<(String, String)> = on_now
            .filter_map(|(g, _)| {
                let pin = list.pin_for(&g.id)?;
                (list.usable(pin) && !assigned.contains(pin))
                    .then(|| (pin.to_string(), g.id.clone()))
            })
            .collect();
        idle.retain(|_, game| !taken.contains(*game));
        if !idle.is_empty() {
            let ranked = list.ranked_usable().into_iter();
            picks.extend(
                ranked.filter_map(|s| Some((s.id.clone(), idle.get(s.id.as_str())?.to_string()))),
            );
        }
        let mut placed = false;
        for (id, game_id) in picks {
            if !taken.insert(game_id.clone()) {
                continue;
            }
            let slot = self
                .stored
                .session
                .tiles
                .iter()
                .find(|t| t.source_id.is_none() && t.game_id.as_deref() == Some(game_id.as_str()))
                .map(|t| t.index);
            if self.stored.session.place_again(slot, &id, &game_id).is_ok() {
                if let Some((delay, locked)) = self.return_delay.get(&game_id).copied() {
                    if let Some(t) = self
                        .stored
                        .session
                        .tiles
                        .iter_mut()
                        .find(|t| t.source_id.as_deref() == Some(id.as_str()))
                    {
                        if t.delay_ms == 0 {
                            t.delay_ms = delay;
                            t.delay_locked = locked;
                        }
                    }
                }
                placed = true;
            }
        }
        placed
    }

    /// Manifest addresses of the add-ons that are switched on, best-ranked first.
    pub fn addon_manifest_urls(&self) -> Vec<String> {
        self.stored
            .session
            .sources
            .entries
            .iter()
            .filter(|e| {
                e.enabled
                    && e.kind == endzone_core::sources::entries::EntryKind::Addon
                    && !e.address.is_empty()
            })
            .map(|e| e.address.clone())
            .collect()
    }

    /// Enabled add-ons Find streams should search, including ones with catalogs switched off.
    pub fn addon_find_entries(&self) -> Vec<endzone_core::sources::entries::SourceEntry> {
        self.stored
            .session
            .sources
            .entries
            .iter()
            .filter(|e| {
                e.enabled
                    && e.kind == endzone_core::sources::entries::EntryKind::Addon
                    && !e.address.is_empty()
            })
            .cloned()
            .collect()
    }

    /// Manifest address and catalog channel for a Find streams catalog hit (`cat:…`).
    pub fn catalog_stream_target(
        &self,
        source_id: &str,
    ) -> Result<(String, String, String), String> {
        let rest = source_id
            .strip_prefix("cat:")
            .ok_or("That stream is no longer saved")?;
        let mut parts = rest.splitn(3, ':');
        let entry_id = parts.next().unwrap_or("");
        let kind = parts.next().unwrap_or("");
        let channel_id = parts.next().unwrap_or("");
        if entry_id.is_empty() || kind.is_empty() || channel_id.is_empty() {
            return Err("That stream is no longer saved".into());
        }
        let entry = self
            .stored
            .session
            .sources
            .entry(entry_id)
            .ok_or("That add-on is no longer saved")?;
        if entry.kind != endzone_core::sources::entries::EntryKind::Addon
            || entry.address.is_empty()
        {
            return Err("That add-on is no longer saved".into());
        }
        Ok((
            entry.address.clone(),
            kind.to_string(),
            channel_id.to_string(),
        ))
    }

    pub fn slate_games(&self) -> Vec<endzone_core::model::Game> {
        match &self.mode {
            Mode::Live { engine, .. } => engine.slate.games().cloned().collect(),
            Mode::Demo { driver, .. } => driver.engine().slate.games().cloned().collect(),
        }
    }

    fn tile_playing(&self, game_id: &str) -> Option<u8> {
        let from_engine = match &self.mode {
            Mode::Live { engine, .. } => engine.tiles.iter().find_map(|t| {
                (t.game_id.as_deref() == Some(game_id) && t.source_id.is_some()).then_some(t.index)
            }),
            Mode::Demo { .. } => None,
        };
        from_engine.or_else(|| {
            self.stored.session.tiles.iter().find_map(|t| {
                (t.game_id.as_deref() == Some(game_id) && t.source_id.is_some()).then_some(t.index)
            })
        })
    }

    /// What Watch should do. A saved source is used as it is. A search is only
    /// the list of manifests; the stream list is fetched after the caller picks
    /// one channel. Nothing opens before the game's scheduled start (ez-035).
    pub fn watch_step(&self, now: Millis, game_id: &str) -> Result<WatchStep, String> {
        let games = self.slate_games();
        let game = games
            .iter()
            .find(|g| g.id == game_id)
            .cloned()
            .ok_or_else(|| "That game isn't on the board".to_string())?;
        if game.before_start(now) {
            return Err(NOT_STARTED.into());
        }
        if let Some(index) = self.tile_playing(game_id) {
            return Ok(WatchStep::Playing(index));
        }
        if let Some(id) = self.saved_for(&game, &games) {
            return Ok(WatchStep::Saved(id));
        }
        let urls = self.addon_manifest_urls();
        if urls.is_empty() {
            return Err("No stream in your sources for this game".into());
        }
        Ok(WatchStep::Search {
            game: Box::new(game),
            games,
            urls,
        })
    }

    /// Search the catalogs again for the game on this tile, skipping streams already shown.
    /// Not before the game's scheduled start (ez-035).
    pub fn another_search(&mut self, now: Millis, tile: u8) -> Result<AnotherSearch, String> {
        if self.is_demo() {
            return Err("No other stream for this game".into());
        }
        let (source_id, linear) = {
            let t = self
                .stored
                .session
                .tiles
                .iter()
                .find(|t| t.index == tile)
                .ok_or("No such tile")?;
            (t.source_id.clone(), t.linear)
        };
        if source_id.is_none() {
            return Err("This tile has no stream".into());
        }
        if linear {
            return Err("A channel isn't matched to a game".into());
        }
        let game_id = self.game_on(tile).ok_or("That tile isn't on a game")?;
        let games = self.slate_games();
        let game = games
            .iter()
            .find(|g| g.id == game_id)
            .cloned()
            .ok_or_else(|| "That game isn't on the board".to_string())?;
        if game.before_start(now) {
            return Err(NOT_STARTED.into());
        }
        self.note_played(tile);
        let mut skip = self.tried_urls.get(&game_id).cloned().unwrap_or_default();
        let other_ids: Vec<String> = self
            .stored
            .session
            .tiles
            .iter()
            .filter(|t| t.index != tile)
            .filter_map(|t| t.source_id.clone())
            .collect();
        for id in other_ids {
            if let Some(key) = self.source_key(Some(&id)) {
                skip.insert(key);
            }
        }
        let urls = self.addon_manifest_urls();
        if urls.is_empty() {
            return Err("No other stream for this game".into());
        }
        Ok(AnotherSearch {
            tile,
            was: TileWas {
                game_id: Some(game_id),
                source_id,
            },
            game,
            games,
            urls,
            skip: skip.into_iter().collect(),
        })
    }

    /// The game a tile shows. The engine matches streams to games by itself, and the session hears of
    /// it with the next command that changes a tile, so the engine is asked first.
    fn game_on(&self, tile: u8) -> Option<String> {
        let on = |tiles: &[endzone_core::model::Tile]| {
            let t = tiles.iter().find(|t| t.index == tile)?;
            t.game_id.clone()
        };
        let engine = match &self.mode {
            Mode::Live { engine, .. } => on(&engine.tiles),
            Mode::Demo { .. } => None,
        };
        engine.or_else(|| on(&self.stored.session.tiles))
    }

    /// Fails with [`TILE_CHANGED`] unless the tile still shows what it did (ez-075). Ask under the same
    /// lock as the change that depends on it.
    pub fn still_shows(&self, tile: u8, was: &TileWas) -> Result<(), String> {
        let tiles = &self.stored.session.tiles;
        let source = tiles.iter().find(|t| t.index == tile);
        let same_source = source.is_some_and(|t| t.source_id == was.source_id);
        let same_game = was.game_id.is_none() || self.game_on(tile) == was.game_id;
        if same_source && same_game {
            Ok(())
        } else {
            Err(TILE_CHANGED.into())
        }
    }

    /// Put the `stream` a search found on its tile, in place of the one playing. The game stays.
    /// A tile that has changed since the search began is left alone.
    pub fn replace_stream(
        &mut self,
        now: Millis,
        search: &AnotherSearch,
        stream: &AcceptedStream,
        channel_name: &str,
        description: &str,
        siblings: &[AcceptedStream],
        manifest_url: Option<&str>,
    ) -> Result<u8, String> {
        let tile = search.tile;
        self.still_shows(tile, &search.was)?;
        let current_id = search.was.source_id.clone();
        let incoming = stream.kind.playback_key();
        if incoming.is_some() && self.source_key(current_id.as_deref()) == incoming {
            return Err("That stream is already on this tile".into());
        }
        let other_ids: Vec<String> = self
            .stored
            .session
            .tiles
            .iter()
            .filter(|t| t.index != tile)
            .filter_map(|t| t.source_id.clone())
            .collect();
        if incoming.as_ref().is_some_and(|key| {
            other_ids
                .iter()
                .any(|id| self.source_key(Some(id)).as_ref() == Some(key))
        }) {
            return Err("That stream is already on another tile".into());
        }
        let name = endzone_core::sources::clean_label(
            channel_name.trim(),
            endzone_core::sources::MAX_LABEL,
        );
        // Match an already saved stream by its address. The channel title is the game,
        // so a name match would hand back the source already on this tile.
        let saved =
            incoming.as_ref().and_then(|key| {
                self.stored.session.sources.sources.iter().find_map(|s| {
                    (s.kind.playback_key().as_ref() == Some(key)).then(|| s.id.clone())
                })
            });
        if saved
            .as_deref()
            .is_some_and(|id| current_id.as_deref() == Some(id))
        {
            return Err("That stream is already on this tile".into());
        }
        let reused = saved.is_some();
        // The add-on must still be in the list: a watch never brings back one the user removed.
        let home = self.addon_home(manifest_url, false)?;
        let id = if let Some(id) = saved {
            id
        } else {
            let id = self
                .stored
                .session
                .sources
                .add_addon_stream(stream, &name)
                .ok_or("The stream could not be saved")?
                .id
                .clone();
            if let Some(eid) = &home {
                self.stored.session.sources.attach(eid, &id);
            }
            id
        };
        if self
            .stored
            .session
            .tiles
            .iter()
            .any(|t| t.index != tile && t.source_id.as_deref() == Some(id.as_str()))
        {
            return Err("That stream is already on another tile".into());
        }
        if !reused {
            self.keep_channel_text(&id, channel_name, description, stream);
        }
        self.note_played(tile);
        self.stored
            .session
            .swap_source(tile, &id)
            .map_err(|e| e.to_string())?;
        self.apply_linear(&id, false);
        self.hold(&id);
        self.remember_failover(&id, siblings);
        if let Some(key) = stream.kind.playback_key() {
            let tried = self.tried_urls.entry(search.game.id.clone()).or_default();
            tried.insert(key);
        }
        self.after_sources_change(now)?;
        Ok(tile)
    }

    fn source_key(&self, id: Option<&str>) -> Option<String> {
        let id = id?;
        self.stored
            .session
            .sources
            .get(id)
            .and_then(|s| s.kind.playback_key())
    }

    /// Remember the address currently on this tile, under its game.
    fn note_played(&mut self, tile: u8) {
        let Some(t) = self.stored.session.tiles.iter().find(|t| t.index == tile) else {
            return;
        };
        let source_id = t.source_id.clone();
        let Some(game_id) = self.game_on(tile) else {
            return;
        };
        let Some(key) = self.source_key(source_id.as_deref()) else {
            return;
        };
        self.tried_urls.entry(game_id).or_default().insert(key);
    }

    fn saved_for(
        &self,
        game: &endzone_core::model::Game,
        games: &[endzone_core::model::Game],
    ) -> Option<String> {
        let busy: BTreeSet<&str> = self
            .stored
            .session
            .tiles
            .iter()
            .filter_map(|t| {
                let sid = t.source_id.as_deref()?;
                let other = t.game_id.as_deref().is_some_and(|id| id != game.id);
                other.then_some(sid)
            })
            .collect();
        let list = &self.stored.session.sources;
        if let Some(pin) = list.pin_for(&game.id) {
            if !busy.contains(pin) && list.usable(pin) {
                return Some(pin.to_string());
            }
        }
        // Best match wins; between equal matches, the higher-ranked source.
        let slate = endzone_core::sources::matching::Slate::new(games);
        list.ranked_usable()
            .into_iter()
            .enumerate()
            .filter(|(_, s)| !busy.contains(s.id.as_str()))
            .filter_map(|(i, s)| Some((slate.fit_rank(s, game)?, std::cmp::Reverse(i), s)))
            .max_by_key(|(rank, i, _)| (*rank, *i))
            .map(|(_, _, s)| s.id.clone())
    }

    /// Put a saved source on a free tile. A source already on a tile stays there.
    pub fn assign_saved(&mut self, now: Millis, source_id: &str) -> Result<u8, String> {
        if let Some(index) = self
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.source_id.as_deref() == Some(source_id))
            .map(|t| t.index)
        {
            self.hold(source_id);
            return Ok(index);
        }
        let index = self
            .stored
            .session
            .assign_next(source_id)
            .map_err(|e| e.to_string())?;
        self.watched.insert(source_id.to_string());
        self.after_sources_change(now)?;
        Ok(index)
    }

    /// Save one channel's chosen mirror and return the tile it landed on.
    ///
    /// A saved stream can be taken straight back off the tile (another copy of the game
    /// was already up, or the board reconciled before the tile was held). This tries the
    /// chosen mirror, then the other streams from that channel, until one stays.
    pub fn open_fetched(
        &mut self,
        now: Millis,
        channel_name: &str,
        description: &str,
        stream: &AcceptedStream,
        siblings: &[AcceptedStream],
        linear: bool,
        manifest_url: Option<&str>,
    ) -> Result<u8, OpenError> {
        // Checked before anything is saved: the fetch took seconds, and the user may have
        // removed or paused the add-on meanwhile.
        self.addon_home(manifest_url, false)
            .map_err(OpenError::Message)?;
        let mut queue = Vec::new();
        queue.push(stream.clone());
        for next in siblings {
            if queue.iter().any(|s| s.kind == next.kind) {
                continue;
            }
            queue.push(next.clone());
        }
        let mut last = OpenError::Message("The stream could not be saved".into());
        for candidate in queue.into_iter().take(4) {
            let rest: Vec<AcceptedStream> = siblings
                .iter()
                .filter(|s| s.kind != candidate.kind)
                .cloned()
                .collect();
            match self.open_one(
                now,
                channel_name,
                description,
                &candidate,
                &rest,
                linear,
                manifest_url,
            ) {
                Ok(index) => return Ok(index),
                Err(OpenError::BoardFull) => return Err(OpenError::BoardFull),
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    fn tile_of(&self, id: &str) -> Option<u8> {
        self.stored
            .session
            .tiles
            .iter()
            .find(|t| t.source_id.as_deref() == Some(id))
            .map(|t| t.index)
    }

    fn open_one(
        &mut self,
        now: Millis,
        channel_name: &str,
        description: &str,
        stream: &AcceptedStream,
        siblings: &[AcceptedStream],
        linear: bool,
        manifest_url: Option<&str>,
    ) -> Result<u8, OpenError> {
        let name = endzone_core::sources::clean_label(
            channel_name.trim(),
            endzone_core::sources::MAX_LABEL,
        );
        let existing = endzone_core::sources::matching::saved_source_id(
            &self.stored.session.sources.sources,
            &name,
            &stream.kind,
        );
        if let Some(id) = &existing {
            if let Some(index) = self.tile_of(id) {
                self.apply_linear(id, linear);
                let _ = self.after_sources_change(now);
                return Ok(index);
            }
        }
        if !self.has_room() {
            return Err(OpenError::BoardFull);
        }
        let added = existing.is_none();
        let home = self
            .addon_home(manifest_url, false)
            .map_err(OpenError::Message)?;
        let id = self
            .save_addon_stream(
                stream,
                channel_name,
                description,
                siblings,
                linear,
                home.as_deref(),
            )
            .map_err(OpenError::Message)?;
        // Watch puts the stream on a tile (adding from Settings never does).
        if self.tile_of(&id).is_none() {
            if self.place(&id).is_ok() {
                self.hold(&id);
            }
        } else {
            self.hold(&id);
        }
        self.after_sources_change(now).map_err(OpenError::Message)?;
        if let Some(index) = self.tile_of(&id) {
            return Ok(index);
        }
        if added {
            self.forget_source(&id);
        }
        Err(OpenError::Message(
            "The stream was saved, but it did not stay on a tile".into(),
        ))
    }

    fn has_room(&self) -> bool {
        self.stored
            .session
            .tiles
            .iter()
            .any(|t| t.source_id.is_none())
            || self.stored.session.tiles.len() < endzone_core::sources::MAX_TILES
    }

    /// Take a source back out when Watch saved it and no tile kept it.
    fn forget_source(&mut self, id: &str) {
        self.stored.session.remove_source(id);
        self.watched.remove(id);
        self.stored.session.watched.remove(id);
        let _ = self.store.save(&self.stored);
    }

    fn live_games(&self) -> Vec<endzone_core::model::Game> {
        match &self.mode {
            Mode::Live { engine, .. } => engine
                .slate
                .games()
                .filter(|g| {
                    matches!(
                        g.status,
                        endzone_core::model::GameStatus::InProgress
                            | endzone_core::model::GameStatus::Halftime
                            | endzone_core::model::GameStatus::Intermission
                            | endzone_core::model::GameStatus::Delayed
                    )
                })
                .cloned()
                .collect(),
            Mode::Demo { .. } => Vec::new(),
        }
    }

    /// Take down finals whose deadline has arrived. Kept finals have no deadline.
    /// Demo mode closes on the demo clock and only drops the demo tile; nothing is saved.
    fn close_expired_finals(&mut self, now: Millis) -> bool {
        if let Mode::Demo { driver, .. } = &mut self.mode {
            let due = driver.finals_due();
            if due.is_empty() {
                return false;
            }
            let line = final_closed_line(driver.engine(), &due);
            driver.close_finals(&due);
            if let Some(text) = line {
                self.notice = Some(text);
            }
            return true;
        }
        let Mode::Live { engine, .. } = &self.mode else {
            return false;
        };
        let due = engine.finals_due(now);
        if due.is_empty() {
            return false;
        }
        let line = final_closed_line(engine, &due);
        let due: Vec<(u8, GameStatus)> = due
            .into_iter()
            .map(|index| {
                let t = engine.tiles.iter().find(|t| t.index == index);
                let game = t.and_then(|t| engine.slate.game(t.game_id.as_deref()?));
                (index, game.map_or(GameStatus::Final, |g| g.status))
            })
            .collect();
        let mut changed = false;
        for (index, status) in due {
            if self.retire_tile(now, index, reason_for(status)) {
                changed = true;
                self.note_closed();
                continue;
            }
            if let Some(t) = self
                .stored
                .session
                .tiles
                .iter_mut()
                .find(|t| t.index == index)
            {
                if t.game_id.is_some() {
                    t.game_id = None;
                    t.matched_by = None;
                    changed = true;
                }
            }
            if self.stored.session.assign(index, None).is_ok() {
                changed = true;
            }
            self.stored.session.kept.remove(&index);
        }
        if changed {
            self.sync_entries();
            self.refresh_tiles();
            let _ = self.store.save(&self.stored);
        }
        if let Some(text) = line {
            self.notice = Some(text);
        }
        changed
    }

    pub fn tick(&mut self, now: Millis) -> Arc<UiSnapshot> {
        self.release_waiting(now);
        // Both run every time: one settles what is on the grid, the other looks at how old it is.
        let settled = self.reconcile_board(now);
        if self.close_old_games(now) || settled {
            self.refresh_tiles();
        }
        let mut snap = match &mut self.mode {
            Mode::Demo { driver, started } => {
                driver.snapshot_at(started.elapsed().as_millis() as u64)
            }
            Mode::Live { engine, .. } => {
                engine.set_local_offset(local_offset_secs());
                engine.tick(now)
            }
        };
        if self.close_expired_finals(now) {
            snap = match &mut self.mode {
                Mode::Demo { driver, started } => {
                    driver.snapshot_at(started.elapsed().as_millis() as u64)
                }
                Mode::Live { engine, .. } => engine.tick(now),
            };
        }
        self.prune_failed_mirrors(now);
        for t in &mut snap.tiles {
            let of = |s: &endzone_core::engine::TileSource| {
                self.stored.session.sources.opened.get(&s.id).map(|o| o.at)
            };
            t.opened_at = t.source.as_ref().and_then(of);
        }
        snap.removals = self.recent_removals();
        snap.data_status = self.data_status(now);
        if let Some(text) = self.notice.take() {
            let engine = match &mut self.mode {
                Mode::Demo { driver, .. } => driver.engine_mut(),
                Mode::Live { engine, .. } => engine,
            };
            snap.toasts = engine.announce(now, text);
        }
        snap.news_teams = self.news_teams.clone();
        if let Some(cache) = &self.logos {
            // The webview only ever gets local `ezlogo:` URLs; downloads run off this thread.
            cache.rewrite(&mut snap.games, now);
            cache.rewrite_marks(&mut snap.league_marks, now);
            cache.rewrite_news_teams(&mut snap.news_teams, now);
            cache.rewrite_brackets(&mut snap.brackets, &mut snap.playoffs, now);
            cache.pump();
        } else {
            for m in &mut snap.league_marks {
                m.logo = None;
                m.logo_dark = None;
            }
            for t in &mut snap.news_teams {
                t.logo = None;
            }
            for logo in crate::logos::bracket_logos(&mut snap.brackets, &mut snap.playoffs) {
                *logo = None;
            }
        }
        // Before the news, so the few pictures the cards show are the first ones asked for.
        for clip in &mut snap.clips {
            clip.image = self.local_image(clip.image.as_deref(), now);
        }
        self.apply_news(now, &mut snap);
        if let Some(cache) = &self.news_images {
            cache.pump();
        }
        if self.news_dirty {
            // A change that came within 2 s of the last save is written here, not only by
            // the next ingest: Android can end the process without a clean exit (E13).
            self.save_news_debounced(now);
        }
        self.ticks = self.ticks.wrapping_add(1);
        self.decided = self
            .last
            .as_ref()
            .is_none_or(|old| old.decisions_differ(&snap));
        let snap = Arc::new(snap);
        self.last = Some(Arc::clone(&snap));
        snap
    }

    /// Ticks run so far. A command that leaves it unchanged did not tick (an early frame).
    pub fn tick_count(&self) -> u64 {
        self.ticks
    }

    /// Whether the last tick changed a decision the viewer acts on, so a picture sample's
    /// snapshot is worth sending (ez-006 PERF-4). True after a reset or a mode change.
    pub fn last_tick_decided(&self) -> bool {
        self.decided
    }

    /// Serve feed team logos from the local cache from now on.
    pub fn set_logo_cache(&mut self, cache: Arc<LogoCache>) {
        self.logos = Some(cache);
    }

    /// The logo cache, when the shell has a cache directory.
    pub fn logo_cache(&self) -> Option<Arc<LogoCache>> {
        self.logos.clone()
    }

    pub fn snapshot(&mut self, now: Millis) -> Arc<UiSnapshot> {
        match &self.last {
            Some(s) => Arc::clone(s),
            None => self.tick(now),
        }
    }

    /// League teams, including ones with no game on this date. Logos are local cache
    /// URLs when one is already on disk; nothing new is queued from this list.
    pub fn team_catalog(&self, now: Millis) -> Vec<CatalogTeam> {
        let mut teams = match &self.mode {
            Mode::Demo { .. } => demo::catalog(),
            Mode::Live { poller, .. } => poller.as_ref().map(|p| p.catalog()).unwrap_or_default(),
        };
        if let Some(cache) = &self.logos {
            cache.rewrite_roster(&mut teams, now);
        } else {
            for team in &mut teams {
                team.logo = None;
            }
        }
        teams
    }

    /// Whether a picture sample is due. Live mode uses the wall clock; demo mode uses
    /// the same elapsed clock as [`Runtime::command`]. An early frame skips the text read.
    pub fn frame_due(&self, tile: u8, now: Millis) -> bool {
        match &self.mode {
            Mode::Live { engine, .. } => engine.frame_due(tile, now),
            Mode::Demo { driver, started } => driver
                .engine()
                .frame_due(tile, started.elapsed().as_millis() as u64),
        }
    }

    /// How long the polling thread sleeps between passes (Settings → Commercial check, never
    /// slower than 1 s). Read on every pass, so a change applies without a restart.
    pub fn loop_interval_ms(&self) -> u64 {
        self.stored.prefs.loop_interval_ms()
    }

    pub fn command(&mut self, now: Millis, mut cmd: Command) -> CommandResult {
        // A picture sample sooner than the commercial check is dropped before the text read.
        if let (Command::ObserveFrame { tile, .. }, Mode::Live { engine, .. }) = (&cmd, &self.mode)
        {
            if !engine.frame_due(*tile, now) {
                return CommandResult {
                    ok: true,
                    message: None,
                    label: None,
                };
            }
        }
        if skip_unreadable_frame(&mut cmd) {
            self.tick(now);
            return CommandResult {
                ok: true,
                message: None,
                label: None,
            };
        }
        let removed = match &cmd {
            Command::RemoveSlot { tile } => Some(*tile),
            _ => None,
        };
        let res = match &mut self.mode {
            Mode::Demo { driver, started } => {
                driver.command(started.elapsed().as_millis() as u64, cmd)
            }
            Mode::Live { engine, .. } => {
                let remember = match &cmd {
                    Command::SetCommercials { tile, .. } => Some(*tile),
                    _ => None,
                };
                let before = engine.tiles.clone();
                let r = engine.command(now, cmd);
                let kept = engine.kept_tiles();
                let tiles_changed = engine.tiles != before;
                if tiles_changed {
                    let tiles = engine.tiles.clone();
                    self.stored.session.sync_from_engine(&tiles);
                }
                let saved_breaks = remember.is_some() && r.ok;
                if let Some(tile) = remember.filter(|_| r.ok) {
                    let off = engine
                        .tiles
                        .iter()
                        .find(|t| t.index == tile)
                        .is_some_and(|t| t.breaks_off);
                    self.stored.session.set_breaks_off(tile, off);
                }
                if self.stored.session.kept != kept {
                    self.stored.session.kept = kept;
                    let _ = self.store.save(&self.stored);
                } else if tiles_changed || saved_breaks {
                    let _ = self.store.save(&self.stored);
                }
                r
            }
        };
        // The engine has handed the program and the audio over. Now the tile itself goes.
        if let Some(tile) = removed.filter(|_| res.ok) {
            if self.retire_tile(now, tile, RemovalReason::ByUser) {
                if self.after_sources_change(now).is_ok() {
                    return res;
                }
                // Not saved, but gone from the screen all the same.
                self.refresh_tiles();
            }
        }
        self.tick(now);
        res
    }

    // ---- settings ----

    pub fn settings(&self) -> SettingsView {
        self.stored.view()
    }

    pub fn save_settings(
        &mut self,
        now: Millis,
        patch: &serde_json::Value,
    ) -> Result<SettingsView, String> {
        let before_adapter = self.live_adapter();
        let next = self
            .stored
            .prefs
            .patched(patch)
            .map_err(|e| e.to_string())?;
        let feeds_changed = next.news_feeds != self.stored.prefs.news_feeds;
        let clips_changed = next.clip_sources != self.stored.prefs.clip_sources;
        let boards_changed = next.favorite_sports != self.stored.prefs.favorite_sports
            || next.espn_sport_paths != self.stored.prefs.espn_sport_paths;
        self.stored.prefs = next;
        // An add-on address saved through Settings gets its source entry.
        self.sync_entries();
        self.store.save(&self.stored)?;
        if self.live_adapter() != before_adapter
            || self.wants_live() == self.is_demo()
            || boards_changed
        {
            self.rebuild(now);
        } else {
            let cfg = self.stored.prefs.engine_config();
            let budget = self.stored.prefs.budget_config();
            match &mut self.mode {
                Mode::Demo { driver, .. } => driver.engine_mut().apply_config(&cfg),
                Mode::Live { engine, poller } => {
                    engine.apply_config(&cfg);
                    // Poll intervals apply on the next pass.
                    if let Some(p) = poller {
                        p.set_poll_intervals(&budget);
                    }
                }
            }
        }
        if clips_changed {
            self.follow_clip_sources();
        }
        // In every mode: demo polls news too, and a rebuild keeps the store (Dec 10 audit E12).
        if feeds_changed {
            self.drop_removed_feeds();
        }
        Ok(self.stored.view())
    }

    /// Store or clear the video API key. The clip sources are read again on the next tick.
    pub fn set_secret(&mut self, kind: SecretKind, value: &str) -> Result<SettingsView, String> {
        self.stored.set_secret(kind, value)?;
        self.store.save(&self.stored)?;
        self.clip_book.refetch();
        Ok(self.stored.view())
    }

    // ---- sources ----

    /// The length of `sources().sources`.
    pub fn source_count(&self) -> usize {
        self.stored.session.sources.sources.len()
    }

    pub fn sources(&self) -> session::SourcesState {
        let mut state = self.stored.session.state();
        state.pending = self
            .pending_removals
            .iter()
            .map(|r| session::PendingRemoval {
                entry_id: r.entry.id.clone(),
                name: r.entry.name.clone(),
                channels: r.sources.len(),
                expires_at: r.expires_at(),
            })
            .collect();
        state
    }

    fn after_sources_change(&mut self, now: Millis) -> Result<session::SourcesState, String> {
        self.sync_entries();
        self.stored.session.stamp_open(now);
        self.prune_removals(now);
        self.store.save(&self.stored)?;
        if self.wants_live() == self.is_demo() {
            self.rebuild(now);
        } else {
            self.refresh_tiles();
        }
        self.tick(now);
        Ok(self.sources())
    }

    /// Put a saved source on a free tile (Watch only; adding a source never does this).
    /// `Err` means every tile already has one.
    fn place(&mut self, id: &str) -> Result<u8, String> {
        self.stored
            .session
            .assign_next(id)
            .map_err(|e| e.to_string())
    }

    /// This source was put up by the user. A period break leaves it on the grid.
    fn hold(&mut self, id: &str) {
        self.watched.insert(id.to_string());
        self.stored.session.watched.insert(id.to_string());
    }

    /// Save a stream address as a stream-link entry (tests; the UI uses `save_source`).
    #[cfg(test)]
    pub fn add_stream_url(
        &mut self,
        now: Millis,
        url: &str,
        hint: Option<String>,
    ) -> Result<session::SourcesState, String> {
        // Adding only saves. A stream goes on a tile from Live.
        let hint = hint.map(|h| h.trim().to_string()).unwrap_or_default();
        self.stored
            .session
            .sources
            .add_stream_link("", url, &hint, &[])
            .map_err(|e| e.to_string())?;
        self.after_sources_change(now)
    }

    pub fn cache_triage(
        &mut self,
        now: Millis,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
        t: StreamTriage,
    ) {
        self.stream_cache.insert(
            (
                manifest_url.to_string(),
                content_type.to_string(),
                channel_id.to_string(),
            ),
            (now, t),
        );
    }

    /// A read ahead of Watch. A fresh list stored while it was in flight (for example by a
    /// Watch or a Sources read) is newer and stays.
    pub fn cache_prefetched(
        &mut self,
        now: Millis,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
        t: StreamTriage,
    ) {
        if self
            .cached_triage(now, manifest_url, content_type, channel_id)
            .is_none()
        {
            self.cache_triage(now, manifest_url, content_type, channel_id, t);
        }
    }

    /// The stream list read for this channel, while it is still fresh. An older one is a miss,
    /// so its addresses are read again.
    pub fn cached_triage(
        &self,
        now: Millis,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
    ) -> Option<StreamTriage> {
        self.stream_cache
            .get(&(
                manifest_url.to_string(),
                content_type.to_string(),
                channel_id.to_string(),
            ))
            .filter(|(read_at, _)| addon::stream_list_fresh(*read_at, now))
            .map(|(_, t)| t.clone())
    }

    /// The channel cards already read for these manifests, in list order.
    pub fn cached_channels(&self, urls: &[String]) -> Option<Arc<[CachedChannel]>> {
        let (cached_urls, channels) = self.channel_list.as_ref()?;
        (cached_urls == urls).then(|| channels.clone())
    }

    pub fn store_channels(&mut self, urls: Vec<String>, channels: Arc<[CachedChannel]>) {
        self.channel_list = Some((urls, channels));
    }

    /// The chosen stream and the other streams from that channel, later ones first.
    pub fn cached_choice(
        &self,
        now: Millis,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
        index: usize,
    ) -> Option<(AcceptedStream, Vec<AcceptedStream>)> {
        let t = self.cached_triage(now, manifest_url, content_type, channel_id)?;
        let stream = t.accepted.get(index)?.clone();
        Some((stream, siblings_after(&t.accepted, index)))
    }

    /// Save a stream picked from an add-on. Adding only saves; nothing goes on a tile.
    #[allow(clippy::too_many_arguments)]
    pub fn add_addon_stream(
        &mut self,
        now: Millis,
        stream: &AcceptedStream,
        channel_name: &str,
        description: &str,
        siblings: &[AcceptedStream],
        linear: bool,
        manifest_url: Option<&str>,
    ) -> Result<session::SourcesState, String> {
        // Only this explicit Settings action may save an add-on that isn't in the list yet. It
        // happens first, so a full list fails before the stream is saved.
        let home = self.addon_home(manifest_url, true)?;
        self.save_addon_stream(
            stream,
            channel_name,
            description,
            siblings,
            linear,
            home.as_deref(),
        )?;
        self.after_sources_change(now)
    }

    /// Save (or refresh) an add-on stream and return its id. It joins the add-on's entry.
    fn save_addon_stream(
        &mut self,
        stream: &AcceptedStream,
        channel_name: &str,
        description: &str,
        siblings: &[AcceptedStream],
        linear: bool,
        home: Option<&str>,
    ) -> Result<String, String> {
        let name = endzone_core::sources::clean_label(
            channel_name.trim(),
            endzone_core::sources::MAX_LABEL,
        );
        if let Some(id) = endzone_core::sources::matching::saved_source_id(
            &self.stored.session.sources.sources,
            &name,
            &stream.kind,
        ) {
            self.refresh_saved(&id, stream, siblings, channel_name, description);
            self.apply_linear(&id, linear);
            return Ok(id);
        }
        let id = self
            .stored
            .session
            .sources
            .add_addon_stream(stream, &name)
            .ok_or("The stream could not be saved")?
            .id
            .clone();
        self.keep_channel_text(&id, channel_name, description, stream);
        self.apply_linear(&id, linear);
        self.remember_failover(&id, siblings);
        // The stream joins its add-on, so it is not left for `ensure_entries` to adopt.
        if let Some(eid) = home {
            self.stored.session.sources.attach(eid, &id);
        }
        Ok(id)
    }

    /// The add-on entry a stream from `manifest_url` belongs to, resolved before anything is
    /// saved. A watch only joins an add-on that is still in the list and on (Dec 9 audit E5);
    /// `create` (Settings › Sources' own Add) may save a new one.
    fn addon_home(
        &mut self,
        manifest_url: Option<&str>,
        create: bool,
    ) -> Result<Option<String>, String> {
        let Some(url) = manifest_url.map(str::trim).filter(|u| !u.is_empty()) else {
            return Ok(None);
        };
        let sources = &self.stored.session.sources;
        let found = sources.addon_entry(url).or_else(|| {
            endzone_core::sources::url::validate_manifest_url(url)
                .ok()
                .and_then(|(p, _)| sources.addon_entry(&p.url))
        });
        match found {
            Some(e) if create || e.enabled => Ok(Some(e.id.clone())),
            Some(_) => Err("That add-on is paused. Turn it on in Settings › Sources".into()),
            None if create => self
                .stored
                .session
                .sources
                .add_addon("Add-on", url)
                .map(Some)
                .map_err(|e| e.to_string()),
            None => Err("That add-on was removed".into()),
        }
    }

    /// Remember whether this stream is a linear network, and keep that tile unmapped.
    /// A tile the user mapped to a game is not a channel (the core's `assign_games` rule).
    fn apply_linear(&mut self, id: &str, linear: bool) {
        self.stored.session.sources.set_linear(id, linear);
        let channel = self
            .stored
            .session
            .sources
            .get(id)
            .is_some_and(endzone_core::sources::matching::is_channel_source);
        if let Some(t) = self
            .stored
            .session
            .tiles
            .iter_mut()
            .find(|t| t.source_id.as_deref() == Some(id))
        {
            t.linear = channel && t.matched_by.as_deref() != Some("manual");
            if t.linear {
                t.game_id = None;
                t.matched_by = Some("channel".into());
            }
        }
    }

    /// Remember the channel title, not the mirror's network label.
    fn keep_channel_text(
        &mut self,
        id: &str,
        channel_name: &str,
        description: &str,
        stream: &AcceptedStream,
    ) {
        let existing = self
            .stored
            .session
            .sources
            .get(id)
            .map(|s| s.match_text.clone())
            .unwrap_or_default();
        let text = endzone_core::sources::matching::channel_text_to_keep(
            channel_name,
            description,
            &stream.match_text,
            &existing,
            &self.live_games(),
        );
        let _ = self.stored.session.sources.set_match_text(id, &text);
    }

    /// The channel is already saved. Refresh the address when nothing is playing it.
    /// A tile that is already on this channel keeps its address so playback is not restarted;
    /// the new address is remembered as the next try if that one fails.
    fn refresh_saved(
        &mut self,
        id: &str,
        stream: &AcceptedStream,
        siblings: &[AcceptedStream],
        channel_name: &str,
        description: &str,
    ) {
        let on_tile = self
            .stored
            .session
            .tiles
            .iter()
            .any(|t| t.source_id.as_deref() == Some(id));
        if !on_tile {
            let _ = self
                .stored
                .session
                .sources
                .set_stream(id, stream.kind.clone(), String::new());
        }
        self.keep_channel_text(id, channel_name, description, stream);
        let stored = self.stored.session.sources.get(id).map(|s| s.kind.clone());
        let mut next = Vec::new();
        if on_tile {
            next.push(stream.clone());
        }
        next.extend(siblings.iter().cloned());
        next.retain(|s| stored.as_ref() != Some(&s.kind));
        self.remember_failover(id, &next);
    }

    fn remember_failover(&mut self, source_id: &str, siblings: &[AcceptedStream]) {
        let next: Vec<_> = siblings
            .iter()
            .filter(|s| !matches!(s.kind, endzone_core::model::SourceKind::Demo))
            .cloned()
            .collect();
        if next.is_empty() {
            self.failover.remove(source_id);
            self.stored.session.sources.clear_mirrors(source_id);
        } else {
            let kinds = next.iter().map(|s| s.kind.clone()).collect();
            self.failover.insert(source_id.to_string(), next);
            self.stored.session.sources.set_mirrors(source_id, kinds);
        }
    }

    /// Mirrors saved with the source. Used when this process has not seen the channel yet.
    fn saved_mirrors(&self, id: &str) -> Vec<AcceptedStream> {
        self.stored
            .session
            .sources
            .mirrors_of(id)
            .into_iter()
            .filter(|k| !matches!(k, endzone_core::model::SourceKind::Demo))
            .map(|kind| AcceptedStream {
                label: String::new(),
                match_text: String::new(),
                kind,
                not_web_ready: false,
                handled_as: String::new(),
            })
            .collect()
    }

    /// Put the next untried stream from the same add-on channel into the library.
    /// These addresses were saved with the channel, so a title that does not repeat
    /// the matchup is still an alternate of the stream already on the tile.
    fn take_sibling(&mut self, current: &str, skip: &BTreeSet<String>) -> Option<String> {
        let mut rest = match self.failover.remove(current) {
            Some(list) => list,
            None => self.saved_mirrors(current),
        };
        if rest.is_empty() {
            return None;
        }
        let current_kind = self
            .stored
            .session
            .sources
            .get(current)
            .map(|s| s.kind.clone());
        let name = self
            .stored
            .session
            .sources
            .get(current)
            .and_then(|s| s.broadcast_hint.clone())
            .unwrap_or_default();
        let on_tiles: BTreeSet<String> = self
            .stored
            .session
            .tiles
            .iter()
            .filter_map(|t| t.source_id.clone())
            .collect();
        while !rest.is_empty() {
            let stream = rest.remove(0);
            if current_kind.as_ref().is_some_and(|k| k == &stream.kind) {
                continue;
            }
            let existing_id = self
                .stored
                .session
                .sources
                .sources
                .iter()
                .find(|s| s.kind == stream.kind)
                .map(|s| s.id.clone());
            if let Some(id) = existing_id {
                if id != current
                    && !on_tiles.contains(&id)
                    && !skip.contains(&id)
                    && self.stored.session.sources.usable(&id)
                {
                    self.remember_failover(&id, &rest);
                    self.stored.session.sources.clear_mirrors(current);
                    return Some(id);
                }
                continue;
            }
            let was_linear = self
                .stored
                .session
                .sources
                .get(current)
                .is_some_and(|s| s.linear);
            let id = match self.stored.session.sources.add_addon_stream(&stream, &name) {
                Some(added) => added.id.clone(),
                None => continue,
            };
            if was_linear {
                self.stored.session.sources.set_linear(&id, true);
            }
            // The new address belongs to the same source entry as the one that failed.
            let entry = self
                .stored
                .session
                .sources
                .entry_of(current)
                .map(|e| e.id.clone());
            if let Some(eid) = entry {
                self.stored.session.sources.attach(&eid, &id);
            }
            self.remember_failover(&id, &rest);
            self.stored.session.sources.clear_mirrors(current);
            return Some(id);
        }
        self.stored.session.sources.clear_mirrors(current);
        None
    }

    /// Another saved add-on stream from the same channel that fits this game.
    /// A shared hint on two streams the user added is not enough.
    fn same_channel_mirror(
        &self,
        current: &str,
        skip: &BTreeSet<String>,
        game_id: Option<&str>,
        games: &[endzone_core::model::Game],
    ) -> Option<String> {
        let source = self.stored.session.sources.get(current)?;
        if source.origin != "Add-on manifest" {
            return None;
        }
        let hint = source.broadcast_hint.clone().filter(|h| !h.is_empty())?;
        let kind = source.kind.clone();
        let game = game_id.and_then(|id| games.iter().find(|g| g.id == id));
        let slate = endzone_core::sources::matching::Slate::new(games);
        self.stored
            .session
            .sources
            .ranked_usable()
            .into_iter()
            .find(|s| {
                s.id != current
                    && !skip.contains(&s.id)
                    && s.origin == "Add-on manifest"
                    && s.broadcast_hint.as_deref() == Some(hint.as_str())
                    && s.kind != kind
                    && game.is_some_and(|g| {
                        slate.fits(s, g)
                            || self.stored.session.tiles.iter().any(|t| {
                                t.source_id.as_deref() == Some(s.id.as_str())
                                    && t.game_id.as_deref() == Some(g.id.as_str())
                            })
                    })
            })
            .map(|s| s.id.clone())
    }

    /// Remove on a desktop tile, by the stream it shows. The phone's is [`Command::RemoveSlot`], and
    /// both follow the rule of old games: the game's own stream leaves Sources and the game does not
    /// open by itself again, and a channel stays saved. ADR-019, see docs/adrs/019-old-games.md.
    pub fn remove_source(
        &mut self,
        now: Millis,
        id: &str,
    ) -> Result<session::SourcesState, String> {
        let tiles = self.stored.session.tiles.iter();
        let on: Vec<u8> = tiles
            .filter(|t| t.source_id.as_deref() == Some(id))
            .map(|t| t.index)
            .collect();
        let mut removed = false;
        for index in on {
            removed |= self.retire_tile(now, index, RemovalReason::ByUser);
        }
        if !removed {
            // On no tile any more, so there is no game to go by.
            if !self.stored.session.remove_source(id) {
                return Err("No such source".into());
            }
            self.watched.remove(id);
            self.stored.session.watched.remove(id);
        }
        self.after_sources_change(now)
    }

    /// The stream on this tile failed to load. Try the next add-on mirror from the
    /// same channel, then another saved stream of the same game.
    pub fn try_mirror(&mut self, now: Millis, tile: u8) -> Result<session::SourcesState, String> {
        if self.is_demo() {
            return Err("No other stream for this game".into());
        }
        let current = {
            let t = self
                .stored
                .session
                .tiles
                .iter()
                .find(|t| t.index == tile)
                .ok_or("No such tile")?;
            t.source_id.clone().ok_or("This tile has no stream")?
        };
        let game_id = self.game_on(tile);
        // Failures are kept per game; a tile with no game yet keeps them under its own key, so
        // the same-channel fallback below doesn't cycle back to an address that just failed.
        let fail_key = game_id.clone().unwrap_or_else(|| format!("tile:{tile}"));
        self.failed_mirrors
            .entry(fail_key.clone())
            .or_default()
            .insert(current.clone(), now);
        let mut skip = self.failed_ids(&fail_key, now);
        for t in &self.stored.session.tiles {
            if t.index != tile {
                if let Some(id) = &t.source_id {
                    skip.insert(id.clone());
                }
            }
        }
        let games = match &self.mode {
            Mode::Live { engine, .. } => engine.slate.games().cloned().collect::<Vec<_>>(),
            Mode::Demo { .. } => Vec::new(),
        };
        // The user's ranking decides: the pin for this game, then enabled sources from the
        // top of the list. The failed stream's own channel mirrors are tried at its rank.
        let plan =
            self.stored
                .session
                .sources
                .fallback_order(&games, game_id.as_deref(), &current, &skip);
        let mut next = None;
        for step in plan {
            match step {
                FallbackStep::Pinned(id) | FallbackStep::Source(id) => {
                    next = Some(id);
                    break;
                }
                FallbackStep::CurrentEntry => {
                    if let Some(id) = self.take_sibling(&current, &skip) {
                        next = Some(id);
                        break;
                    }
                    if let Some(id) =
                        self.same_channel_mirror(&current, &skip, game_id.as_deref(), &games)
                    {
                        next = Some(id);
                        break;
                    }
                }
            }
        }
        let next = next.ok_or("No other stream for this game")?;
        self.note_played(tile);
        self.stored
            .session
            .swap_source(tile, &next)
            .map_err(|e| e.to_string())?;
        self.note_played(tile);
        // Keep the replacement through a period break, and drop the failed address's list.
        self.hold(&next);
        self.failover.remove(&current);
        self.stored.session.sources.clear_mirrors(&current);
        self.after_sources_change(now)
    }

    fn failed_ids(&self, game_id: &str, now: Millis) -> BTreeSet<String> {
        self.failed_mirrors
            .get(game_id)
            .map(|m| {
                m.iter()
                    .filter(|(_, at)| now.saturating_sub(**at) < MIRROR_FAIL_TTL_MS)
                    .map(|(id, _)| id.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn prune_failed_mirrors(&mut self, now: Millis) {
        for m in self.failed_mirrors.values_mut() {
            m.retain(|_, at| now.saturating_sub(*at) < MIRROR_FAIL_TTL_MS);
        }
        self.failed_mirrors.retain(|_, m| !m.is_empty());
    }

    /// A source passed Check: forget its recent mirror failures so it can be tried again.
    pub fn clear_failed_mirrors_for_entry(&mut self, entry_id: &str) {
        let mut ids: BTreeSet<String> = BTreeSet::new();
        if let Some(entry) = self.stored.session.sources.entry(entry_id) {
            ids.extend(entry.channels.iter().cloned());
        }
        let prefix = format!("cat:{entry_id}:");
        for mirrors in self.failed_mirrors.values_mut() {
            mirrors.retain(|id, _| !ids.contains(id) && !id.starts_with(&prefix));
        }
        self.failed_mirrors.retain(|_, m| !m.is_empty());
    }

    pub fn assign_source(
        &mut self,
        now: Millis,
        tile: u8,
        source_id: Option<&str>,
    ) -> Result<session::SourcesState, String> {
        self.stored
            .session
            .assign(tile, source_id)
            .map_err(|e| e.to_string())?;
        self.after_sources_change(now)
    }

    // ---- polling ----

    /// Requests due now (data per the polling budget, plus the user's feeds/playlists).
    pub fn due_jobs(&mut self, now: Millis) -> Vec<Job> {
        let generation = self.data_generation;
        let missing = self.missing_games();
        let Mode::Live { engine, poller } = &mut self.mode else {
            return self.due_news(now);
        };
        let mut jobs: Vec<Job> = poller
            .as_mut()
            .map(|p| {
                p.looking_for = missing;
                p.query = local_slate_query(now);
                p.previous_day = Some(local_previous_day(now));
                p.due(now, engine)
            })
            .unwrap_or_default()
            .into_iter()
            .map(|j| Job {
                kind: JobKind::Data(j.target),
                request: j.request,
                generation,
            })
            .collect();
        // Like news: nothing is read while the phone app is in the background.
        if !self.schedule_policy.background {
            let key = self.stored.secret(SecretKind::Youtube);
            jobs.extend(self.clip_book.due(now, &key).into_iter().map(|j| Job {
                kind: JobKind::Clips {
                    source_id: j.source_id,
                    keyed: j.keyed,
                },
                request: j.request,
                generation,
            }));
        }
        for job in &jobs {
            if let JobKind::Data(PollTarget::Plays(id)) = &job.kind {
                self.summary_asked.insert(id.clone(), now);
            }
        }
        if let Some(job) = self.due_detail(now) {
            jobs.push(job);
        }
        jobs.extend(self.due_news(now));
        jobs
    }

    /// What the game page shows: the cached summary with its gaps filled from the scoreboard, or
    /// the scoreboard's part alone. Asking also takes or renews a 150 s lease that keeps the
    /// summary coming. Without a data adapter (ESPN before its notice is acknowledged) this
    /// returns nothing and schedules nothing. The demo returns its fictional matchup.
    pub fn game_detail(
        &mut self,
        now: Millis,
        game_id: &str,
    ) -> Option<endzone_core::detail::GameDetail> {
        let page = match &self.mode {
            Mode::Demo { driver, .. } => {
                let game = driver.engine().slate.game(game_id)?;
                return endzone_core::demo::game_page(game, now);
            }
            Mode::Live {
                engine,
                poller: Some(_),
            } => {
                engine.slate.game(game_id)?;
                engine.game_page(game_id, now)
            }
            Mode::Live { .. } => return None,
        };
        let until = now.saturating_add(DETAIL_LEASE_MS);
        match self.detail_lease.as_mut() {
            Some(lease) if lease.game_id == game_id => lease.until = until,
            _ => {
                self.detail_lease = Some(DetailLease {
                    game_id: game_id.to_string(),
                    until,
                    fetched_final: false,
                });
            }
        }
        page
    }

    fn detail_interval(&self) -> Option<Millis> {
        if self.schedule_policy.metered {
            // A live lease means the panel is open: the UI renews it only while it shows.
            // A flag set once and never cleared used to stand in for this (Dec 10 audit E1).
            if self.schedule_policy.background {
                return None;
            }
            return Some(DETAIL_METERED_MS);
        }
        Some(if self.detail_on_phone {
            DETAIL_PHONE_WIFI_MS
        } else {
            DETAIL_DESKTOP_MS
        })
    }

    fn due_detail(&mut self, now: Millis) -> Option<Job> {
        let lease = self.detail_lease.as_ref()?;
        if lease.fetched_final || now >= lease.until {
            return None;
        }
        let game_id = lease.game_id.clone();
        let mut interval = self.detail_interval()?;
        let generation = self.data_generation;
        let request = {
            let Mode::Live {
                engine,
                poller: Some(poller),
            } = &self.mode
            else {
                return None;
            };
            let game = engine.slate.game(&game_id)?;
            let waiting = matches!(game.status, GameStatus::Scheduled | GameStatus::Postponed);
            match engine.detail(&game_id) {
                Some(d) if d.pre && waiting => interval = interval.max(DETAIL_PREGAME_MS),
                Some(d) if d.final_ && !waiting => return None,
                _ => {}
            }
            let asked = self.summary_asked.get(&game_id);
            if asked.is_some_and(|at| now < at.saturating_add(interval)) {
                return None;
            }
            poller.detail_request(&game_id, game.sport)?
        };
        self.summary_asked
            .retain(|_, at| now < at.saturating_add(DETAIL_PREGAME_MS));
        self.summary_asked.insert(game_id.clone(), now);
        Some(Job {
            kind: JobKind::Detail { game_id },
            request,
            generation,
        })
    }

    /// Feed a finished request back in. Data-feed failures go to the poller's health (backoff
    /// and the status line in the snapshot); other errors become a rate-limited toast. Nothing
    /// shown ever includes a key.
    pub fn ingest(&mut self, now: Millis, job: &Job, body: Result<String, FetchFailure>) {
        // Clips belong to their source, not to a data adapter, so a rebuild doesn't drop them.
        if let JobKind::Clips { source_id, keyed } = &job.kind {
            return self.ingest_clips(now, source_id, *keyed, body);
        }
        if job.generation != self.data_generation {
            return;
        }
        let Mode::Live { engine, poller } = &mut self.mode else {
            return;
        };
        let host = crate::net::host_of(&job.request.url).to_string();
        let mut feed_reported = false;
        let mut fetched_final_id: Option<String> = None;
        let result: Result<(), String> = match &job.kind {
            JobKind::Data(t) => match poller.as_mut() {
                Some(p) => {
                    let r = p.ingest_response(engine, now, t, &host, body.as_deref());
                    // Scoreboard failures and feed-wide ones (offline, rate limit, refused key)
                    // are on the status line; a single play-by-play page failing is not. One for
                    // yesterday's board stays quiet: the next round asks again.
                    feed_reported = r.is_err()
                        && (matches!(t, PollTarget::Scoreboard(_) | PollTarget::PreviousDay(_))
                            || body.as_ref().err().is_some_and(FetchFailure::is_global));
                    r
                }
                None => Err("no adapter".into()),
            },
            JobKind::News { .. } => Ok(()),
            JobKind::Detail { game_id } => match &body {
                Err(e) => Err(e.to_string()),
                Ok(text) => {
                    let sport = engine
                        .slate
                        .game(game_id)
                        .map(|g| g.sport)
                        .unwrap_or(Sport::Basketball);
                    match endzone_core::detail::parse_game_detail(game_id, sport, now, text) {
                        None => Err("could not read the game summary".into()),
                        Some(detail) => {
                            let done = detail.final_
                                || engine
                                    .slate
                                    .game(game_id)
                                    .is_some_and(|g| g.status == GameStatus::Final);
                            engine.set_detail(detail, now);
                            if done {
                                fetched_final_id = Some(game_id.clone());
                            }
                            Ok(())
                        }
                    }
                }
            },
            JobKind::Clips { .. } => Ok(()),
        };
        if let Err(e) = result {
            // The status line already explains feed-wide problems; toast the rest.
            if !feed_reported {
                let what = match job.kind {
                    JobKind::Data(_) => "Data",
                    JobKind::News { .. } => "News feed",
                    JobKind::Clips { .. } => "Clips",
                    JobKind::Detail { .. } => "Game summary",
                };
                self.toast_error(now, what, &e);
            }
        }
        if let Some(id) = fetched_final_id {
            if let Some(lease) = self.detail_lease.as_mut() {
                if lease.game_id == id {
                    lease.fetched_final = true;
                }
            }
        }
        if matches!(
            job.kind,
            JobKind::Data(PollTarget::Scoreboard(_) | PollTarget::PreviousDay(_))
        ) {
            self.remap_if_needed(now);
        }
    }

    /// A rate-limited error toast. It never includes a key.
    fn toast_error(&mut self, now: Millis, what: &str, why: &str) {
        let Mode::Live { engine, .. } = &mut self.mode else {
            return;
        };
        if now.saturating_sub(self.last_error_toast) >= ERROR_TOAST_EVERY_MS {
            self.last_error_toast = now;
            let key = self.stored.secret(SecretKind::Youtube);
            let msg = format!("{what}: {why}");
            engine.error(now, endzone_core::secret::scrub(&msg, &key));
        }
    }

    /// Take the saved clip sources and show the clips of the ones that are on.
    fn follow_clip_sources(&mut self) {
        self.clip_book.sync(&self.stored.prefs.clip_sources);
        self.show_clips();
    }

    /// The demo keeps its own fictional clips.
    fn show_clips(&mut self) {
        if let Mode::Live { engine, .. } = &mut self.mode {
            engine.set_clips(self.clip_book.clips());
        }
    }

    /// One clip source's answer. Only a problem with the user's key or the video API is a toast;
    /// a public feed that can't be read says so on its row in Settings.
    fn ingest_clips(
        &mut self,
        now: Millis,
        source_id: &str,
        keyed: bool,
        body: Result<String, FetchFailure>,
    ) {
        let body = body.as_deref();
        if let Err(why) = self.clip_book.ingest(now, source_id, keyed, body) {
            self.toast_error(now, "Clips", &why);
        }
        self.show_clips();
    }

    /// Each saved clip source's last read, for Settings › News & clips.
    pub fn clip_sources(&self) -> Vec<ClipSourceStatus> {
        self.clip_book.statuses(&self.stored.prefs.clip_sources)
    }

    /// "Retry now" on the data status line: poll on the next tick.
    pub fn retry_data(&mut self) -> Result<(), String> {
        match &mut self.mode {
            Mode::Live {
                poller: Some(p), ..
            } => {
                p.health.retry_now();
                Ok(())
            }
            _ => Err("No data adapter to retry".into()),
        }
    }

    /// The status line for the snapshot (live mode only).
    fn data_status(&self, now: Millis) -> Option<DataStatus> {
        let Mode::Live { poller, .. } = &self.mode else {
            return None;
        };
        match poller {
            // Hosts and status codes only, and the ESPN feed sends no key. The scrub stays as a
            // second line of defence (docs/SECURITY.md).
            Some(p) => p.health.status(now).map(|mut s| {
                s.message = endzone_core::secret::scrub(
                    &s.message,
                    &self.stored.secret(SecretKind::Youtube),
                );
                s
            }),
            None => Some(health::no_adapter_status()),
        }
    }

    pub fn persist(&self) {
        let _ = self.store.save(&self.stored);
        self.write_news_store();
    }

    /// News and clip pictures, served as `ezimg:` URLs. Remote image URLs never reach the webview.
    pub fn set_news_images(&mut self, cache: Arc<NewsImageCache>) {
        self.news_images = Some(cache);
    }

    /// Move the news file (the app cache dir, once the shell knows it) and reload it.
    pub fn set_news_dir(&mut self, dir: std::path::PathBuf) {
        self.news_path = dir.join("store.json");
        self.news_store = read_news_store(&self.news_path);
    }
}

/// The quiet toast for a final that closed on its own: "Final closed · ALA 24, UGA 17". A fight
/// card has no score: "Final closed · Oliveira vs. Lopes".
fn final_closed_line(engine: &Engine, due: &[u8]) -> Option<String> {
    due.iter().find_map(|index| {
        let id = engine
            .tiles
            .iter()
            .find(|t| t.index == *index)
            .and_then(|t| t.game_id.as_deref())?;
        let g = engine
            .slate
            .game(id)
            .filter(|g| g.status == GameStatus::Final)?;
        Some(if g.sport == Sport::Mma {
            format!("Final closed · {}", g.matchup())
        } else {
            format!(
                "Final closed · {} {}, {} {}",
                g.away.abbr, g.away_score, g.home.abbr, g.home_score
            )
        })
    })
}

/// The league-list entry for each starred team (same id, and the same sport when the star has
/// one). News thumbnails take its colour and logo when the team has no game on the board.
fn starred_in(
    catalog: &[CatalogTeam],
    favourites: &[endzone_core::session::FavoriteTeam],
) -> Vec<CatalogTeam> {
    favourites
        .iter()
        .filter_map(|f| {
            let sport = endzone_core::session::sport_for_favorite(&f.sport);
            catalog
                .iter()
                .find(|t| t.id == f.id && sport.is_none_or(|s| s == t.sport))
                .cloned()
        })
        .collect()
}

fn read_news_store(path: &std::path::Path) -> NewsStore {
    match std::fs::read_to_string(path) {
        Ok(text) => NewsStore::from_json(&text),
        Err(_) => NewsStore::empty(),
    }
}

impl Runtime {
    fn due_news(&mut self, now: Millis) -> Vec<Job> {
        if self.schedule_policy.background {
            return Vec::new();
        }
        let room = MAX_NEWS_IN_FLIGHT.saturating_sub(self.news_in_flight.len());
        if room == 0 {
            return Vec::new();
        }
        let generation = self.data_generation;
        let feeds = self.stored.prefs.news_feeds.clone();
        let mut jobs = Vec::new();
        for feed in feeds {
            if jobs.len() >= room {
                break;
            }
            if !feed.enabled || feed.url.is_empty() || self.news_in_flight.contains(&feed.id) {
                continue;
            }
            let state = self
                .news_store
                .feeds
                .get(&feed.id)
                .cloned()
                .unwrap_or_default();
            if !schedule::is_due(&state, now, self.schedule_policy) {
                continue;
            }
            let Ok(request) = schedule::feed_request(&feed.url, &state) else {
                continue;
            };
            self.news_in_flight.insert(feed.id.clone());
            jobs.push(Job {
                kind: JobKind::News { feed_id: feed.id },
                request,
                generation,
            });
        }
        if !jobs.is_empty() {
            // Manage feeds shows these as "Checking".
            self.news_store.touch();
        }
        jobs
    }

    /// A finished feed fetch. Works in demo and live. Failures stay on the feed; no toast.
    pub fn ingest_news(&mut self, now: Millis, job: &Job, body: Result<FeedFetch, FetchFailure>) {
        let JobKind::News { feed_id } = &job.kind else {
            return;
        };
        let feed_id = feed_id.clone();
        self.news_in_flight.remove(&feed_id);
        if job.generation != self.data_generation {
            return;
        }
        let Some(feed) = self
            .stored
            .prefs
            .news_feeds
            .iter()
            .find(|f| f.id == feed_id)
            .cloned()
        else {
            let order = self.enabled_news_order();
            self.news_store.remove_feed(&feed_id, &order);
            self.flush_news(now);
            return;
        };
        let cfg = news::config::NewsConfig::default();
        let policy = self.schedule_policy;
        match body {
            Ok(FeedFetch::NotModified) => {
                let state = self.news_store.feeds.entry(feed_id).or_default();
                schedule::plan_not_modified(state, now, &feed.id, policy, &cfg);
            }
            Ok(FeedFetch::Body {
                bytes,
                etag,
                last_modified,
                content_type: _,
            }) => match news::parse(&bytes) {
                Ok(raw) => {
                    let spec = ItemFeed {
                        id: &feed.id,
                        label: &feed.label,
                        feed_url: &feed.url,
                        site_link: &raw.site_link,
                        builtin: feed.builtin,
                        sport: feed.sport,
                    };
                    let games = self.board_games();
                    let favs = self.favourite_teams();
                    let directory = self.team_directory();
                    let matcher = news::relevance::Matcher::new(&games, &favs, &directory);
                    let mut items = Vec::new();
                    for raw_item in &raw.items {
                        if let Some(mut item) = news::item_from_raw(raw_item, &spec, now) {
                            matcher.annotate(&mut item, now);
                            items.push(item);
                        }
                    }
                    {
                        let state = self.news_store.feeds.entry(feed.id.clone()).or_default();
                        state.etag = etag;
                        state.last_modified = last_modified;
                        schedule::plan_success(state, now, &feed.id, policy, &cfg);
                    }
                    let order = self.enabled_news_order();
                    self.news_store.merge(&feed.id, items, now, &order);
                    self.news_store.prune(now, &order);
                }
                Err(_) => {
                    let state = self.news_store.feeds.entry(feed_id).or_default();
                    schedule::plan_failure(state, now, &feed.id, "not_a_feed", policy, &cfg);
                }
            },
            Err(err) => {
                let state = self.news_store.feeds.entry(feed.id.clone()).or_default();
                if let FetchFailure::RateLimited {
                    retry_after_s: Some(secs),
                    ..
                } = &err
                {
                    schedule::plan_retry_after(state, now, secs.saturating_mul(1000));
                } else {
                    let kind = match &err {
                        FetchFailure::Other { why, .. } if why == endzone_core::health::TOO_BIG => {
                            "too_big"
                        }
                        FetchFailure::Offline { .. } | FetchFailure::Timeout { .. } => "offline",
                        _ => "http",
                    };
                    schedule::plan_failure(state, now, &feed.id, kind, policy, &cfg);
                }
            }
        }
        // A 304 or a failure changes the feed's status and the page counts, not the cards.
        self.news_store.touch();
        self.news_dirty = true;
        self.save_news_debounced(now);
    }

    pub fn get_news(&mut self, now: Millis, mut query: NewsQuery) -> NewsPage {
        query.limit = query.limit.clamp(1, 60);
        let parts = self.rank_ctx(now);
        let page = self.news_store.query(&query, &parts.ctx());
        let mut page = page;
        for view in &mut page.items {
            view.item.image = self.local_image(view.item.image.as_deref(), now);
        }
        page
    }

    pub fn get_feeds(&self) -> Vec<FeedStatusView> {
        self.stored
            .prefs
            .news_feeds
            .iter()
            .enumerate()
            .map(|(i, feed)| {
                let state = self.news_store.feeds.get(&feed.id);
                let run = if !feed.enabled {
                    FeedRun::Paused
                } else if self.news_in_flight.contains(&feed.id) {
                    FeedRun::Checking
                } else if state.is_some_and(|s| s.fail_count >= 3) {
                    FeedRun::Failing
                } else if state.is_none_or(|s| s.last_attempt.is_none()) {
                    FeedRun::New
                } else {
                    FeedRun::Working
                };
                let host = crate::net::host_of(&feed.url).to_string();
                let reason = state.and_then(|s| feed_reason(&host, s));
                FeedStatusView {
                    id: feed.id.clone(),
                    label: feed.label.clone(),
                    host,
                    builtin: feed.builtin,
                    enabled: feed.enabled,
                    sport: feed.sport,
                    team: feed.team.clone(),
                    order: i as u16,
                    state: run,
                    reason,
                    last_ok_at: state.and_then(|s| s.last_ok),
                    items: state.map(|s| s.items).unwrap_or(0),
                    has_images: state.is_some_and(|s| s.has_images),
                }
            })
            .collect()
    }

    /// Classify a feed body. Nothing is written.
    #[cfg(test)]
    pub fn preview_feed(
        &self,
        url: &str,
        content_type: &str,
        body: &[u8],
        now: Millis,
    ) -> news::FeedCheck {
        news::detect(url, content_type, body, now)
    }

    pub fn refresh_news(&mut self, feed_id: Option<&str>) -> Result<(), String> {
        let ids: Vec<String> = match feed_id {
            Some(id) => {
                if !self.stored.prefs.news_feeds.iter().any(|f| f.id == id) {
                    return Err("That feed is not in the list".into());
                }
                vec![id.to_string()]
            }
            None => self.enabled_news_order(),
        };
        for id in ids {
            schedule::plan_check_now(self.news_store.feeds.entry(id).or_default());
        }
        self.news_store.touch();
        Ok(())
    }

    /// The stored http(s) URL for a headline. The webview never supplies the URL.
    pub fn news_url(&self, id: &str) -> Result<String, String> {
        let item = self
            .news_store
            .items
            .iter()
            .find(|i| i.id == id)
            .ok_or("That story is no longer saved")?;
        let url = item.url.clone().ok_or("This story has no link")?;
        let parsed = endzone_core::sources::url::parse_http_url(&url).map_err(|e| e.to_string())?;
        if parsed.scheme != "http" && parsed.scheme != "https" {
            return Err("This story has no link".into());
        }
        Ok(parsed.url)
    }

    fn drop_removed_feeds(&mut self) {
        let keep: BTreeSet<String> = self
            .stored
            .prefs
            .news_feeds
            .iter()
            .map(|f| f.id.clone())
            .collect();
        let gone: Vec<String> = self
            .news_store
            .feeds
            .keys()
            .filter(|id| !keep.contains(*id))
            .cloned()
            .collect();
        let order = self.enabled_news_order();
        for id in gone {
            self.news_store.remove_feed(&id, &order);
            self.news_in_flight.remove(&id);
        }
        // A rename or a new sport tag shows on the stories already stored.
        for feed in &self.stored.prefs.news_feeds {
            self.news_store.retag(&feed.id, &feed.label, feed.sport);
        }
        // A feed turned on, off or moved changes which copy of a story shows.
        self.news_store.redup(&order);
        self.news_dirty = true;
    }

    fn apply_news(&mut self, now: Millis, snap: &mut UiSnapshot) {
        self.note_board(now);
        let cards = self.ranked_cards(now);
        if cards.is_empty() && matches!(self.mode, Mode::Demo { .. }) {
            snap.news_rev = self.current_news_rev();
            return;
        }
        match &mut self.mode {
            Mode::Demo { driver, .. } => driver.engine_mut().set_news(cards.clone()),
            Mode::Live { engine, .. } => engine.set_news(cards.clone()),
        }
        snap.news = cards;
        snap.news_rev = self.current_news_rev();
    }

    /// Moves when the top cards change (engine) or when anything the News and Manage feeds
    /// pages draw changes (store: items, feed states, checks starting). Both only grow.
    fn current_news_rev(&self) -> u64 {
        let cards = match &self.mode {
            Mode::Demo { driver, .. } => driver.engine().news_rev(),
            Mode::Live { engine, .. } => engine.news_rev(),
        };
        cards.wrapping_add(self.news_store.rev)
    }

    fn note_board(&mut self, now: Millis) {
        let mut sig = self
            .last
            .as_ref()
            .map(|s| {
                s.tiles
                    .iter()
                    .map(|t| format!("{}:{:?}", t.index, t.game_id))
                    .collect::<String>()
            })
            .unwrap_or_default();
        // The confidence rule reads the league lists and the starred teams too (ez-012): a list
        // that arrives or a new star re-reads the stored stories.
        let lists = match &self.mode {
            Mode::Live {
                poller: Some(p), ..
            } => p.catalog_len(),
            _ => 0,
        };
        sig.push_str(&format!("|{lists}"));
        for f in &self.stored.prefs.favorite_teams {
            sig.push_str(&format!("|{}:{}", f.sport, f.id));
        }
        if sig == self.news_board {
            return;
        }
        self.news_board = sig;
        let games = self.board_games();
        let favs = self.favourite_teams();
        let catalog = self.catalog_teams();
        self.news_teams = starred_in(&catalog, &self.stored.prefs.favorite_teams);
        let directory = news::relevance::TeamDirectory::from_catalog(&catalog);
        let matcher = news::relevance::Matcher::new(&games, &favs, &directory);
        for item in &mut self.news_store.items {
            matcher.annotate(item, now);
        }
    }

    fn ranked_cards(&mut self, now: Millis) -> Vec<NewsCard> {
        let parts = self.rank_ctx(now);
        self.news_store
            .top_cards(news::SNAPSHOT_HEADLINES, &parts.ctx())
            .into_iter()
            .map(|view| {
                let image = self.local_image(view.item.image.as_deref(), now);
                NewsCard::from_item(&view.item, image, view.your_team, view.on_tile)
            })
            .collect()
    }

    /// The feeds that are on, in the user's order. Only these take part in dedup.
    fn enabled_news_order(&self) -> Vec<String> {
        self.stored
            .prefs
            .news_feeds
            .iter()
            .filter(|f| f.enabled)
            .map(|f| f.id.clone())
            .collect()
    }

    fn rank_ctx(&self, now: Millis) -> RankParts {
        let enabled = self.enabled_news_order();
        let favourite_teams: Vec<String> = self
            .stored
            .prefs
            .favorite_teams
            .iter()
            .map(|t| t.id.clone())
            .collect();
        let (live_games, on_tile) = self.live_and_tiles();
        RankParts {
            now,
            enabled,
            favourite_teams,
            live_games,
            on_tile,
            cfg: news::config::NewsConfig::default(),
        }
    }

    fn live_and_tiles(&self) -> (Vec<String>, std::collections::BTreeMap<String, u8>) {
        let mut live = Vec::new();
        let mut on_tile = std::collections::BTreeMap::new();
        let Some(snap) = &self.last else {
            return (live, on_tile);
        };
        for game in &snap.games {
            if game.status.is_live() || game.status == GameStatus::Intermission {
                live.push(game.id.clone());
            }
        }
        for tile in &snap.tiles {
            if let Some(id) = &tile.game_id {
                on_tile.insert(id.clone(), tile.index);
            }
        }
        (live, on_tile)
    }

    fn board_games(&self) -> Vec<Game> {
        let Some(snap) = &self.last else {
            return Vec::new();
        };
        snap.games
            .iter()
            .map(|g| Game {
                id: g.id.clone(),
                sport: g.sport,
                home: g.home.clone(),
                away: g.away.clone(),
                home_score: g.home_score,
                away_score: g.away_score,
                status: g.status,
                period: g.period,
                clock_secs: g.clock_secs,
                situation: Situation {
                    possession: g.possession,
                    down: None,
                    distance: None,
                    goal_to_go: false,
                    yards_to_goal: None,
                    is_red_zone: g.red_zone,
                    is_try: false,
                    ..Default::default()
                },
                win_prob: None,
                pregame: None,
                broadcasts: Vec::new(),
                last_play_text: None,
                starts_at: None,
                baseball: g.baseball.clone(),
                season_type: None,
                note: None,
                soccer: None,
                team_stats: Vec::new(),
                league: None,
                tournament_id: None,
                matchup_info: None,
                fight_card: None,
            })
            .collect()
    }

    /// The league lists the data feed has sent, for the news confidence rule (longer names,
    /// shared mascots). Empty in demo mode and until a list arrives.
    fn team_directory(&self) -> news::relevance::TeamDirectory {
        news::relevance::TeamDirectory::from_catalog(&self.catalog_teams())
    }

    /// The live feed's league lists (remote logo URLs). Empty in demo mode.
    fn catalog_teams(&self) -> Vec<CatalogTeam> {
        match &self.mode {
            Mode::Demo { .. } => Vec::new(),
            Mode::Live { poller, .. } => poller.as_ref().map(|p| p.catalog()).unwrap_or_default(),
        }
    }

    fn favourite_teams(&self) -> Vec<Team> {
        self.stored
            .prefs
            .favorite_teams
            .iter()
            .map(|t| Team {
                id: t.id.clone(),
                // A fighter's short form is a surname. In a headline that alone is anybody's.
                abbr: if t.sport == Sport::Mma.favorite_id() {
                    t.name.clone()
                } else {
                    t.abbr.clone()
                },
                name: t.name.clone(),
                color: String::new(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: true,
                location: String::new(),
                mascot: String::new(),
            })
            .collect()
    }

    /// The phone asks the plugin again when this is true.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn meter_refresh_due(&self, now: Millis) -> bool {
        crate::meter::refresh_due(self.meter_checked_at, now)
    }

    /// Store one platform reading. Being called means this process is the phone app.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn note_meter(&mut self, now: Millis, metered: bool, background: bool) {
        self.meter_checked_at = now;
        self.schedule_policy.metered = metered;
        self.schedule_policy.background = background;
        self.detail_on_phone = true;
    }

    /// The plugin could not answer. Assume metered until the next reading, which is due in
    /// the usual 60 s rather than on every loop (Dec 10 audit E13).
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn note_meter_failed(&mut self, now: Millis) {
        let background = self.schedule_policy.background;
        self.note_meter(now, true, background);
    }

    /// The cached copy of a news or clip picture. A missing one is queued, but on mobile data only
    /// when "Pictures on mobile data" is on.
    fn local_image(&self, remote: Option<&str>, now: Millis) -> Option<String> {
        let remote = remote?;
        let cache = self.news_images.as_ref()?;
        let queue = crate::meter::queue_images(
            self.schedule_policy.metered,
            self.stored.prefs.news_images_on_metered,
        );
        if queue {
            cache.resolve(remote, now)
        } else {
            cache.cached(remote, now)
        }
    }

    fn save_news_debounced(&mut self, now: Millis) {
        if now.saturating_sub(self.last_news_save) >= 2_000 {
            self.flush_news(now);
        }
    }

    fn flush_news(&mut self, now: Millis) {
        self.last_news_save = now;
        self.news_dirty = false;
        self.write_news_store();
    }

    /// Written to a temporary file and renamed over the store, so a crash or a full disk
    /// mid-write leaves the previous store rather than a truncated one (which reads as empty).
    fn write_news_store(&self) {
        if let Some(parent) = self.news_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = self.news_path.with_extension("json.tmp");
        let saved = std::fs::write(&tmp, self.news_store.to_json()).is_ok()
            && std::fs::rename(&tmp, &self.news_path).is_ok();
        if !saved {
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

struct RankParts {
    now: Millis,
    enabled: Vec<String>,
    favourite_teams: Vec<String>,
    live_games: Vec<String>,
    on_tile: std::collections::BTreeMap<String, u8>,
    cfg: news::config::NewsConfig,
}

impl RankParts {
    fn ctx(&self) -> RankCtx<'_> {
        RankCtx {
            now: self.now,
            enabled: &self.enabled,
            favourite_teams: &self.favourite_teams,
            live_games: &self.live_games,
            on_tile: &self.on_tile,
            cfg: &self.cfg,
        }
    }
}

fn feed_reason(host: &str, state: &FeedState) -> Option<String> {
    let kind = state.last_error_kind.as_deref()?;
    if state.fail_count < 3 && kind != "too_big" {
        return None;
    }
    let host = if host.is_empty() { "The site" } else { host };
    Some(match kind {
        "too_big" => format!("{host} sent a file that is too big"),
        "not_a_feed" => format!("{host} is not a news feed any more"),
        _ => format!("{host} didn't answer"),
    })
}

#[cfg(test)]
mod perf_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use endzone_core::model::{
        Board, DetectionMode, Game, GameStatus, Situation, SourceKind, Sport, Team, WinProb,
    };
    use std::path::PathBuf;

    const NOW: Millis = 1_794_679_200_000;

    pub(super) fn rt(name: &str) -> (Runtime, PathBuf) {
        let d = std::env::temp_dir().join(format!("endzone-rt-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        (Runtime::new(Store::new(&d), NOW), d)
    }

    fn rt_dir(dir: &std::path::Path) -> (Runtime, PathBuf) {
        (Runtime::new(Store::new(dir), NOW), dir.to_path_buf())
    }

    /// The ESPN adapter with its notice acknowledged: the college board only.
    pub(super) fn espn_on(r: &mut Runtime) {
        r.save_settings(
            NOW,
            &serde_json::json!({"dataAdapter": "espn", "espnPersonalUseAck": true}),
        )
        .unwrap();
        assert!(!r.is_demo());
    }

    /// Save an add-on stream and put it on a tile, as Watch does. Adding from Settings only
    /// saves, so the mirror tests use this to get a stream onto the grid.
    pub(super) fn add_on_tile(
        r: &mut Runtime,
        now: Millis,
        stream: &AcceptedStream,
        name: &str,
        description: &str,
        siblings: &[AcceptedStream],
        linear: bool,
    ) -> Result<session::SourcesState, String> {
        let id = r.save_addon_stream(stream, name, description, siblings, linear, None)?;
        if r.tile_of(&id).is_none() {
            r.place(&id)?;
        }
        r.hold(&id);
        r.after_sources_change(now)
    }

    #[test]
    fn a_job_from_a_replaced_adapter_is_ignored() {
        let (mut r, d) = rt("gen");
        espn_on(&mut r);
        let old = r.due_jobs(NOW)[0].clone();
        r.rebuild(NOW + 1);
        let before = r.tick(NOW + 2).data_status.as_ref().map(|s| s.kind);
        r.ingest(
            NOW + 3,
            &old,
            Err(FetchFailure::Other {
                host: "api.example.org".into(),
                why: "down".into(),
            }),
        );
        let after = r.tick(NOW + 4).data_status.as_ref().map(|s| s.kind);
        assert_eq!(after, before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn the_days_moments_outlive_a_rebuild_for_new_settings() {
        let (mut r, d) = rt("moments");
        assert!(!r.tick(NOW).moments.is_empty(), "the demo has its own");
        espn_on(&mut r);
        assert!(r.tick(NOW).moments.is_empty(), "and they stay in the demo");
        let mut game = football("g", GameStatus::InProgress);
        for (at, score) in [(NOW, 0), (NOW + 15_000, 7)] {
            game.away_score = score;
            let Mode::Live { engine, .. } = &mut r.mode else {
                panic!("live")
            };
            engine.ingest_scoreboard(at, vec![game.clone()]);
        }
        let before = r.tick(NOW + 15_000).moments.clone();
        assert_eq!(before.len(), 1);
        r.rebuild(NOW + 16_000);
        assert_eq!(r.tick(NOW + 17_000).moments, before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn daylight_bias_is_applied_only_while_daylight_is_in_effect() {
        assert_eq!(offset_from(300, -60, false), -5 * 3600);
        assert_eq!(offset_from(300, -60, true), -4 * 3600);
    }

    #[test]
    fn first_run_is_demo_with_no_sources_and_no_calls() {
        let (mut r, d) = rt("demo");
        assert!(r.is_demo());
        assert!(r.sources().sources.is_empty());
        let jobs = r.due_jobs(NOW);
        assert!(jobs.iter().all(|j| matches!(j.kind, JobKind::News { .. })));
        assert!(!jobs.is_empty(), "demo mode still polls news");
        let s = r.tick(NOW);
        assert_eq!(s.mode, EngineMode::Demo);
        assert!(!s.tiles.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn adding_a_stream_only_saves_and_a_stream_on_a_tile_switches_to_live() {
        let (mut r, d) = rt("streams");
        let st = r
            .add_stream_url(
                NOW,
                "https://stream.example.org/live/index.m3u8",
                Some("Ch 4".into()),
            )
            .unwrap();
        assert_eq!(st.sources.len(), 1);
        // Add only saves: no tile, no hold, nothing plays, still the demo.
        assert!(st.tiles.is_empty());
        assert!(r.watched.is_empty() && r.stored.session.watched.is_empty());
        assert!(r.is_demo());
        assert_eq!(st.entries.len(), 1);
        assert_eq!(
            st.entries[0].kind,
            endzone_core::sources::entries::EntryKind::StreamLink
        );
        // Putting it on a tile (Live) is a separate step.
        r.assign_saved(NOW, "src-1").unwrap();
        assert!(!r.is_demo());
        let snap = r.tick(NOW + 1_000);
        assert_eq!(snap.mode, EngineMode::Live);
        assert_eq!(snap.tiles.len(), 1);
        assert_eq!(snap.tiles[0].detection, DetectionMode::DataAndScorebug);
        assert_eq!(
            snap.tiles[0].source.as_ref().unwrap().type_label,
            "HLS stream URL"
        );
        // Streams only: no data adapter, so no scoreboard calls. News and clips still poll.
        let jobs = r.due_jobs(NOW + 2_000);
        assert!(jobs
            .iter()
            .all(|j| matches!(j.kind, JobKind::News { .. } | JobKind::Clips { .. })));
        let st = snap.data_status.as_ref().expect("streams-only status line");
        assert_eq!(st.kind, health::DataStatusKind::NoAdapter);
        assert_eq!(st.actions, vec![health::Recovery::OpenSettings]);
        assert!(r.retry_data().is_err());
        assert!(r
            .add_stream_url(NOW, "magnet:?xt=urn:btih:0", None)
            .is_err());
        r.remove_source(NOW, "src-1").unwrap();
        assert!(r.is_demo());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn commercial_detection_stays_off_for_that_stream_after_a_restart() {
        let (mut r, d) = rt("breaks-off");
        r.add_stream_url(
            NOW,
            "https://stream.example.org/live/index.m3u8",
            Some("Ch 4".into()),
        )
        .unwrap();
        r.assign_saved(NOW, "src-1").unwrap();
        let off = r.command(NOW + 1, Command::SetCommercials { tile: 0, on: false });
        assert!(off.ok, "{off:?}");
        assert!(r.tick(NOW + 2).tiles[0].breaks_off);
        drop(r);
        let mut again = Runtime::new(Store::new(&d), NOW + 3);
        assert!(again.tick(NOW + 4).tiles[0].breaks_off);
        let on = again.command(NOW + 5, Command::SetCommercials { tile: 0, on: true });
        assert!(on.ok, "{on:?}");
        assert!(!again.tick(NOW + 6).tiles[0].breaks_off);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn find_another_skips_urls_already_played_and_replaces_the_tile() {
        let (mut r, d) = rt("another");
        espn_on(&mut r);
        let jobs = r.due_jobs(NOW);
        let sb = jobs
            .iter()
            .find(|j| is_board(j, Sport::CollegeFootball))
            .unwrap()
            .clone();
        let body = include_str!("../../crates/endzone-core/fixtures/espn/scoreboard.json");
        r.ingest(NOW, &sb, Ok(body.into()));
        r.tick(NOW + 1);
        r.stored.prefs.saved_addons.push(session::SavedAddon {
            name: "Example".into(),
            url: "https://addons.example.net/manifest.json".into(),
        });
        r.add_stream_url(
            NOW + 2,
            "https://stream.example.org/wrong.m3u8",
            Some("Wrong".into()),
        )
        .unwrap();
        r.assign_saved(NOW + 2, "src-1").unwrap();
        let tile = r
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.source_id.is_some())
            .unwrap()
            .index;
        {
            let t = r
                .stored
                .session
                .tiles
                .iter_mut()
                .find(|t| t.index == tile)
                .unwrap();
            t.game_id = Some("801".into());
            t.matched_by = Some("manual".into());
            t.linear = false;
        }
        let search = r.another_search(NOW + 2, tile).unwrap();
        assert_eq!(search.game.id, "801");
        assert!(search.skip.iter().any(|u| u.ends_with("/wrong.m3u8")));
        let next = stream("https://stream.example.org/right.m3u8", "Right");
        r.replace_stream(
            NOW + 3,
            &search,
            &next,
            "Right",
            "USC at Lakeshire",
            &[],
            None,
        )
        .unwrap();
        let playing = r
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .unwrap();
        assert_eq!(playing.game_id.as_deref(), Some("801"));
        let src = r
            .stored
            .session
            .sources
            .get(playing.source_id.as_deref().unwrap())
            .unwrap();
        assert!(src.kind.playback_key().unwrap().ends_with("/right.m3u8"));
        let again = r.another_search(NOW + 3, tile).unwrap();
        assert!(again.skip.iter().any(|u| u.ends_with("/wrong.m3u8")));
        assert!(again.skip.iter().any(|u| u.ends_with("/right.m3u8")));
        let same = stream("https://stream.example.org/right.m3u8", "Right");
        assert!(r
            .replace_stream(NOW + 4, &again, &same, "Right", "", &[], None)
            .is_err_and(|e| e.contains("already on this tile")));
        let refreshed = stream("https://stream.example.org/right.m3u8?token=new", "Right");
        assert!(r
            .replace_stream(NOW + 5, &again, &refreshed, "Right", "", &[], None)
            .is_err_and(|e| e.contains("already on this tile")));
        let still = r
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .unwrap();
        let still_src = r
            .stored
            .session
            .sources
            .get(still.source_id.as_deref().unwrap())
            .unwrap();
        assert!(still_src
            .kind
            .playback_key()
            .unwrap()
            .ends_with("/right.m3u8"));
        let _ = std::fs::remove_dir_all(d);
    }

    fn clip_jobs(r: &mut Runtime, now: Millis) -> Vec<Job> {
        r.due_jobs(now)
            .into_iter()
            .filter(|j| matches!(j.kind, JobKind::Clips { .. }))
            .collect()
    }

    fn clip_ids(snap: &UiSnapshot) -> Vec<&str> {
        snap.clips.iter().map(|c| c.id.as_str()).collect()
    }

    const CLIP_FEED: &str = include_str!("../../crates/endzone-core/fixtures/clips/channel.xml");

    #[test]
    fn clip_playlists_reach_the_snapshot_and_the_key_stays_in_its_header() {
        const KEY: &str = "yt-key-not-real-1234";
        let (mut r, d) = rt("clips");
        espn_on(&mut r);
        r.set_secret(SecretKind::Youtube, KEY).unwrap();
        r.save_settings(
            NOW,
            &serde_json::json!({"clipSources": [
                {"id": "PLfictional-one"}, {"id": "PLfictional-two"}
            ]}),
        )
        .unwrap();
        let jobs = clip_jobs(&mut r, NOW);
        assert_eq!(jobs.len(), 2);
        for j in &jobs {
            assert!(j.request.url.starts_with(endzone_core::media::PLAYLIST_API));
            assert!(j.request.headers.iter().any(|h| h.value() == KEY));
            assert!(!j.request.url.contains(KEY));
            assert!(!format!("{j:?}").contains(KEY));
        }

        let row = |id: &str, date: &str| {
            format!(
                r#"{{"snippet":{{"title":"Clip {id}","publishedAt":"{date}","channelTitle":"Placeholder channel","resourceId":{{"videoId":"{id}"}}}}}}"#
            )
        };
        let body = |rows: &[String]| format!(r#"{{"items":[{}]}}"#, rows.join(","));
        r.ingest(
            NOW,
            &jobs[0],
            Ok(body(&[
                row("newest", "2026-11-14T12:00:00Z"),
                row("bad/id", "2026-11-14T11:00:00Z"),
            ])),
        );
        r.ingest(
            NOW,
            &jobs[1],
            Ok(body(&[row("older", "2026-11-13T12:00:00Z")])),
        );
        let snap = r.tick(NOW + 1_000);
        assert_eq!(clip_ids(&snap), ["newest", "older"]);

        // A refused key: the message names the feed, never the key.
        r.ingest(
            NOW + 2_000,
            &jobs[0],
            Err(FetchFailure::Unauthorized {
                host: "video.example.org".into(),
                status: 403,
            }),
        );
        let snap = r.tick(NOW + 3_000);
        assert_eq!(snap.clips.len(), 2, "a failed poll keeps the clips");
        let text = serde_json::to_string(&snap).unwrap();
        assert!(!text.contains(KEY));
        assert!(text.contains("Clips: video.example.org refused the request (403)"));
        // That source is read from its public feed instead, without the key.
        let jobs = clip_jobs(&mut r, NOW + 3_000);
        assert_eq!(jobs.len(), 1);
        assert!(!jobs[0].request.headers.iter().any(|h| h.is_sensitive()));
        assert!(jobs[0].request.url.ends_with("playlist_id=PLfictional-one"));

        // Changing the playlists drops clips from the old ones, and only those.
        r.save_settings(
            NOW + 4_000,
            &serde_json::json!({"clipSources": [{"id": "PLfictional-two"}]}),
        )
        .unwrap();
        assert_eq!(clip_ids(&r.tick(NOW + 5_000)), ["older"]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_new_install_has_clips_without_a_key() {
        let (mut r, d) = rt("clips-keyless");
        assert!(clip_jobs(&mut r, NOW).is_empty(), "the demo has its own");
        espn_on(&mut r);
        assert_eq!(r.settings().youtube_key_hint, "not set");
        let jobs = clip_jobs(&mut r, NOW);
        assert!(!jobs.is_empty());
        for j in &jobs {
            let JobKind::Clips { source_id, keyed } = &j.kind else {
                unreachable!()
            };
            assert!(!keyed && source_id.starts_with("UC"));
            assert_eq!(j.request, endzone_core::clips::feed_request(source_id));
            assert!(!j.request.headers.iter().any(|h| h.is_sensitive()));
        }
        r.ingest(NOW, &jobs[0], Ok(CLIP_FEED.into()));
        assert_eq!(
            clip_ids(&r.tick(NOW + 1_000)),
            ["full0000001", "full-_00002"]
        );

        // A feed that can't be read is no toast: the user didn't ask for it. Its row says so.
        let gone = FetchFailure::Http {
            host: "www.youtube.com".into(),
            status: 404,
        };
        r.ingest(NOW, &jobs[1], Err(gone));
        let snap = r.tick(NOW + 2_000);
        assert!(!snap.toasts.iter().any(|t| t.text.contains("Clips")));
        let failing: Vec<_> = r
            .clip_sources()
            .into_iter()
            .filter(|s| s.state == FeedRun::Failing)
            .collect();
        assert_eq!(failing.len(), 1);
        assert!(failing[0]
            .reason
            .as_deref()
            .unwrap()
            .contains("no public feed"));

        // Turning every source off empties the row; the demo shows its own clips again.
        r.save_settings(NOW + 3_000, &serde_json::json!({"clipSources": []}))
            .unwrap();
        assert!(r.tick(NOW + 4_000).clips.is_empty());
        assert!(clip_jobs(&mut r, NOW + 4_000).is_empty());
        r.save_settings(NOW + 5_000, &serde_json::json!({"dataAdapter": "demo"}))
            .unwrap();
        assert!(r.is_demo());
        assert!(!r.tick(NOW + 6_000).clips.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    /// Stands in for YouTube's image host: the same answer to every download, and what was asked.
    struct Pictures {
        found: bool,
        asked: std::sync::Mutex<Vec<String>>,
    }

    impl crate::imgcache::Fetcher for Pictures {
        fn fetch(&self, url: &str) -> Result<crate::imgcache::Fetched, String> {
            self.asked.lock().unwrap().push(url.into());
            if !self.found {
                return Err("image download returned 404".into());
            }
            Ok(crate::imgcache::Fetched {
                content_type: Some("image/jpeg".into()),
                body: b"\xff\xd8\xff\xe0 a picture".to_vec(),
            })
        }
    }

    impl Pictures {
        fn asked(&self) -> Vec<String> {
            let mut urls = self.asked.lock().unwrap().clone();
            urls.sort();
            urls
        }
    }

    /// A live runtime with a picture cache and the two clips of [`CLIP_FEED`], not ticked yet.
    fn clips_with_pictures(name: &str, found: bool) -> (Runtime, PathBuf, Arc<Pictures>) {
        let (mut r, d) = rt(name);
        espn_on(&mut r);
        let host = Arc::new(Pictures {
            found,
            asked: Default::default(),
        });
        let cache = NewsImageCache::new(d.join("img"), host.clone());
        r.set_news_images(Arc::new(cache));
        let jobs = clip_jobs(&mut r, NOW);
        r.ingest(NOW, &jobs[0], Ok(CLIP_FEED.into()));
        (r, d, host)
    }

    /// Ticks until `done`, since downloads run on their own threads.
    fn tick_until(r: &mut Runtime, done: impl Fn(&UiSnapshot) -> bool) -> Arc<UiSnapshot> {
        for _ in 0..1_000 {
            let snap = r.tick(NOW + 2_000);
            if done(&snap) {
                return snap;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        panic!("the pictures never came");
    }

    const CLIP_PICTURES: [&str; 2] = [
        "https://i1.ytimg.com/vi/full-_00002/hqdefault.jpg",
        "https://i1.ytimg.com/vi/full0000001/hqdefault.jpg",
    ];

    #[test]
    fn clip_pictures_reach_the_webview_only_from_the_local_cache() {
        let (mut r, d, host) = clips_with_pictures("clips-pictures", true);
        let snap = r.tick(NOW + 1_000);
        assert_eq!(snap.clips.len(), 2);
        assert!(
            snap.clips.iter().all(|c| c.image.is_none()),
            "nothing until it is downloaded"
        );
        assert!(!serde_json::to_string(&snap).unwrap().contains("ytimg"));

        let snap = tick_until(&mut r, |s| s.clips.iter().all(|c| c.image.is_some()));
        assert_eq!(host.asked(), CLIP_PICTURES, "each one once");
        assert_eq!(
            snap.clips[0].image.as_deref(),
            Some(
                crate::imgcache::local_url("ezimg", &crate::imgcache::key(CLIP_PICTURES[1]))
                    .as_str()
            )
        );
        assert!(!serde_json::to_string(&snap).unwrap().contains("ytimg"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_clip_picture_that_cannot_be_had_is_left_out_and_not_asked_for_again() {
        let (mut r, d, host) = clips_with_pictures("clips-no-pictures", false);
        tick_until(&mut r, |_| host.asked().len() == 2);
        for i in 0..20 {
            let snap = r.tick(NOW + 3_000 + i);
            assert_eq!(snap.clips.len(), 2, "the clip itself stays");
            assert!(snap.clips.iter().all(|c| c.image.is_none()));
        }
        assert_eq!(host.asked(), CLIP_PICTURES);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn clip_pictures_follow_the_mobile_data_setting() {
        let (mut r, d, host) = clips_with_pictures("clips-metered", true);
        r.note_meter(NOW, true, false);
        let snap = r.tick(NOW + 1_000);
        assert_eq!(snap.clips.len(), 2);
        let cache = r.news_images.clone().unwrap();
        assert_eq!(cache.cache().queued_len(), 0);
        assert!(host.asked().is_empty());

        r.save_settings(
            NOW + 1_500,
            &serde_json::json!({"newsImagesOnMetered": true}),
        )
        .unwrap();
        tick_until(&mut r, |s| s.clips.iter().all(|c| c.image.is_some()));
        // Off again: the ones that are here still show.
        r.save_settings(
            NOW + 2_500,
            &serde_json::json!({"newsImagesOnMetered": false}),
        )
        .unwrap();
        let snap = r.tick(NOW + 3_000);
        assert!(snap.clips.iter().all(|c| c.image.is_some()));
        assert_eq!(host.asked().len(), 2);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn clips_survive_a_rebuild_and_wait_while_the_phone_app_is_in_the_background() {
        let (mut r, d) = rt("clips-rebuild");
        espn_on(&mut r);
        r.save_settings(
            NOW,
            &serde_json::json!({"clipSources": [{"id": "PLone"}, {"id": "PLtwo"}]}),
        )
        .unwrap();
        let jobs = clip_jobs(&mut r, NOW);
        r.ingest(NOW, &jobs[0], Ok(CLIP_FEED.into()));
        // Picking a sport rebuilds the engine (as in setup) while the second answer is on its way.
        let generation = r.data_generation;
        r.save_settings(
            NOW + 1_000,
            &serde_json::json!({"favoriteSports": ["hockey"]}),
        )
        .unwrap();
        assert_ne!(r.data_generation, generation);
        assert_eq!(r.tick(NOW + 2_000).clips.len(), 2);
        let other = CLIP_FEED.replace("full0000001", "full0000009");
        r.ingest(NOW + 3_000, &jobs[1], Ok(other));
        assert!(clip_ids(&r.tick(NOW + 4_000)).contains(&"full0000009"));
        assert!(
            clip_jobs(&mut r, NOW + 5_000).is_empty(),
            "nothing read twice"
        );

        let later = NOW + endzone_core::clips::CLIPS_EVERY_MS;
        r.schedule_policy.background = true;
        assert!(clip_jobs(&mut r, later).is_empty());
        r.schedule_policy.background = false;
        assert_eq!(clip_jobs(&mut r, later + 1_000).len(), 2);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn espn_adapter_starts_live_polling_and_keys_stay_out_of_messages() {
        let (mut r, d) = rt("espn-live");
        assert!(
            r.save_settings(NOW, &serde_json::json!({"dataAdapter": "espn"}))
                .is_err(),
            "the personal-use notice comes first"
        );
        assert!(r.is_demo(), "no acknowledgement yet → still demo");
        espn_on(&mut r);
        // The video key is the only key left. Setting it doesn't rebuild the data feed.
        let generation = r.data_generation;
        let v = r
            .set_secret(SecretKind::Youtube, "yt-key-not-real-1234")
            .unwrap();
        assert_eq!(v.youtube_key_hint, "set (…1234)");
        assert_eq!(r.data_generation, generation);
        let jobs = r.due_jobs(NOW);
        assert!(is_board(&jobs[0], Sport::CollegeFootball));
        assert!(!jobs[0].request.url.contains("yt-key-not-real"));
        let body = include_str!("../../crates/endzone-core/fixtures/espn/scoreboard.json");
        let sb = jobs[0].clone();
        r.ingest(NOW, &sb, Ok(body.into()));
        let snap = r.tick(NOW + 1_000);
        assert!(!snap.games.is_empty());
        assert_eq!(snap.tiles.len(), session::DATA_ONLY_TILES);
        assert!(snap.tiles.iter().any(|t| t.game_id.is_some()));
        assert_eq!(snap.data_status, None, "healthy feed: no status line");
        // A feed-wide failure becomes the status line (not a toast), with the key nowhere.
        r.ingest(
            NOW + 2_000,
            &sb,
            Err(FetchFailure::Unauthorized {
                host: "site.example.org".into(),
                status: 403,
            }),
        );
        let snap = r.tick(NOW + 3_000);
        let st = snap.data_status.clone().expect("status line");
        assert_eq!(st.kind, health::DataStatusKind::AdapterError);
        assert_eq!(st.actions, vec![health::Recovery::RetryNow]);
        let json = serde_json::to_string(&snap).unwrap();
        assert!(!json.contains("yt-key-not-real"));
        assert!(snap.toasts.iter().all(|t| !t.text.starts_with("Data:")));
        let data_due = |r: &mut Runtime, at: Millis| {
            r.due_jobs(at)
                .iter()
                .any(|j| matches!(j.kind, JobKind::Data(_)))
        };
        assert!(!data_due(&mut r, NOW + 3_000), "a refusal backs off");
        r.retry_data().unwrap();
        assert!(data_due(&mut r, NOW + 600_000), "retry now polls again");
        // A non-feed-wide failure (one play-by-play page) still toasts, scrubbed.
        let plays = Job {
            kind: JobKind::Data(PollTarget::Plays("g1".into())),
            request: sb.request.clone(),
            generation: r.data_generation,
        };
        r.ingest(
            NOW + 700_000,
            &plays,
            Err(FetchFailure::Other {
                host: "site.example.org".into(),
                why: "bad yt-key-not-real-1234".into(),
            }),
        );
        let snap = r.tick(NOW + 700_001);
        assert!(snap
            .toasts
            .iter()
            .all(|t| !t.text.contains("yt-key-not-real")));
        assert!(snap.toasts.iter().any(|t| t.text.starts_with("Data:")));
        let file = std::fs::read_to_string(d.join(crate::settings::FILE_NAME)).unwrap();
        assert!(file.contains("yt-key-not-real-1234"), "stored locally");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn last_nights_boards_are_read_after_local_midnight() {
        let (mut r, d) = rt("midnight");
        espn_on(&mut r);
        // The next midnight on this machine's clock.
        let day: i64 = 86_400_000;
        let offset = local_offset_secs() * 1000;
        let midnight = ((NOW as i64 + offset).div_euclid(day) + 1) * day - offset;
        let now = midnight as Millis + 60_000;
        let last_night = |jobs: &[Job]| -> Vec<Job> {
            jobs.iter()
                .filter(|j| matches!(j.kind, JobKind::Data(PollTarget::PreviousDay(_))))
                .cloned()
                .collect()
        };
        let jobs = last_night(&r.due_jobs(now));
        assert_eq!(jobs.len(), 5, "every board that is one day");
        let date = local_slate_query(now - 120_000).date.unwrap();
        assert!(jobs
            .iter()
            .all(|j| j.request.url.contains(&format!("dates={date}"))));
        let nba = jobs
            .iter()
            .find(|j| {
                matches!(&j.kind, JobKind::Data(PollTarget::PreviousDay(b))
                    if *b == Board::of(Sport::Basketball))
            })
            .unwrap();
        // One that fails is asked for again. It is no toast and no status line.
        r.ingest(
            now,
            nba,
            Err(FetchFailure::Server {
                host: "site.example.org".into(),
                status: 503,
            }),
        );
        let snap = r.tick(now + 1_000);
        assert_eq!(snap.data_status, None);
        assert!(snap.toasts.iter().all(|t| !t.text.starts_with("Data:")));
        // A game still going on it reaches the score tiles.
        let body = r#"{"events":[{"id":"late","competitions":[{
            "status":{"period":4,"displayClock":"2:00","type":{"name":"STATUS_IN_PROGRESS","state":"in"}},
            "competitors":[
                {"homeAway":"home","score":"100","team":{"id":"1","abbreviation":"HOM","displayName":"Home"}},
                {"homeAway":"away","score":"100","team":{"id":"2","abbreviation":"AWY","displayName":"Away"}}]}]}]}"#;
        r.ingest(now, nba, Ok(body.into()));
        let snap = r.tick(now + 2_000);
        assert!(snap
            .tiles
            .iter()
            .any(|t| t.game_id.as_deref() == Some("late")));
        // By the afternoon there is nothing to ask yesterday's boards.
        r.ingest(now, nba, Ok(r#"{"events":[]}"#.into()));
        assert!(last_night(&r.due_jobs(now + 15 * 3_600_000)).is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_retired_cfbd_choice_runs_the_demo() {
        // CollegeFootballData was removed (ez-008): picking it now means the demo.
        let (mut r, d) = rt("retired-cfbd");
        r.save_settings(NOW, &serde_json::json!({"dataAdapter": "cfbd"}))
            .unwrap();
        assert!(r.is_demo());
        assert_eq!(r.tick(NOW + 1).mode, EngineMode::Demo);
        // The UI can no longer send a key for it: `set_secret` only takes the video key.
        assert!(serde_json::from_value::<SecretKind>(serde_json::json!("cfbd")).is_err());
        assert_eq!(
            serde_json::from_value::<SecretKind>(serde_json::json!("youtube")).unwrap(),
            SecretKind::Youtube
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn timing_settings_apply_live_without_a_rebuild() {
        let (mut r, d) = rt("timing");
        espn_on(&mut r);
        assert_eq!(r.loop_interval_ms(), 1_000, "the old 1 s tick");
        let generation = r.data_generation;
        let first = r.due_jobs(NOW);
        assert!(first
            .iter()
            .any(|j| matches!(j.kind, JobKind::Data(PollTarget::Scoreboard(_)))));
        let polls = |r: &mut Runtime, at: Millis| {
            r.due_jobs(at)
                .iter()
                .any(|j| matches!(j.kind, JobKind::Data(PollTarget::Scoreboard(_))))
        };
        assert!(!polls(&mut r, NOW + 6_000), "15 s scoreboard not up yet");
        let v = r
            .save_settings(
                NOW + 6_000,
                &serde_json::json!({
                    "scoreboardPollMs": 5_000, "playsPollMs": 45_000, "breakCheckMs": 500,
                    "bigMomentHoldMs": 25_000, "defaultStreamDelayMs": 30_000,
                    "watermarkConfidence": 0.85
                }),
            )
            .unwrap();
        assert_eq!(v.prefs.scoreboard_poll_ms, 5_000);
        assert_eq!(r.data_generation, generation, "no rebuild");
        assert_eq!(r.loop_interval_ms(), 500);
        let Mode::Live { engine, poller } = &r.mode else {
            panic!("live")
        };
        assert_eq!(poller.as_ref().unwrap().poll_intervals(), (5_000, 45_000));
        assert_eq!(engine.detector.cfg.check_interval_ms, 500);
        assert_eq!(engine.director.cfg.big_moment.hold_ms, 25_000);
        assert_eq!(engine.director.cfg.latency.default_stream_delay_ms, 30_000);
        assert_eq!(engine.director.cfg.content.watermark.enter, 0.85);
        // The faster scoreboard is due at once (5 s since the last one).
        assert!(polls(&mut r, NOW + 6_000));
        // Stored and clamped: a reload keeps them, and an out-of-range save is clamped.
        let v = r
            .save_settings(NOW + 7_000, &serde_json::json!({"scoreboardPollMs": 1}))
            .unwrap();
        assert_eq!(v.prefs.scoreboard_poll_ms, 5_000);
        let (reloaded, _) = Store::new(&d).load_report();
        assert_eq!(reloaded.prefs.plays_poll_ms, 45_000);
        assert_eq!(reloaded.prefs.default_stream_delay_ms, 30_000);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn settings_apply_without_rebuilding_the_demo() {
        let (mut r, d) = rt("settings");
        let v = r
            .save_settings(
                NOW,
                &serde_json::json!({
                    "directorMargin": 6, "breakPresentation": "collapse",
                    "masterVolume": 40, "masterMuted": true
                }),
            )
            .unwrap();
        assert_eq!(v.prefs.director_margin, 6.0);
        assert_eq!((v.prefs.master_volume, v.prefs.master_muted), (40, true));
        assert!(r.is_demo());
        assert!(r
            .save_settings(NOW, &serde_json::json!({"dataAdapter": "espn"}))
            .is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn copy_protected_channels_are_refused() {
        let (mut r, d) = rt("drm");
        let ch = Channel {
            number: Some("4.1".into()),
            name: "Ch A".into(),
            url: "http://192.168.1.50:5004/auto/v4.1".into(),
            hd: true,
            drm: true,
            group: None,
            headers: vec![],
        };
        let ok = Channel {
            drm: false,
            url: "http://192.168.1.50:5004/auto/v4.2".into(),
            ..ch.clone()
        };
        let tuner = SaveRequest {
            kind: Some(endzone_core::sources::detect::DetectedKind::Tuner),
            address: "192.168.1.50:5004".into(),
            ..Default::default()
        };
        // Nothing read yet: the webview can't save a lineup the shell never read.
        assert!(r.save_source(NOW, &tuner).is_err());
        // A lineup read for a different address is not used either.
        r.hold_preview(Held {
            kind: endzone_core::sources::entries::EntryKind::Tuner,
            address: "192.168.1.99".into(),
            channels: vec![ok.clone()],
            skipped: 0,
        });
        assert!(r.save_source(NOW, &tuner).is_err());
        r.hold_preview(Held {
            kind: endzone_core::sources::entries::EntryKind::Tuner,
            address: "192.168.1.50:5004".into(),
            channels: vec![ch.clone(), ok.clone()],
            skipped: 0,
        });
        let st = r.save_source(NOW, &tuner).unwrap();
        assert_eq!(st.sources.len(), 1, "the copy-protected channel is refused");
        assert_eq!(st.sources[0].label, "Antenna tuner · ch 4.1");
        let _ = std::fs::remove_dir_all(d);
    }

    fn rss(title: &str) -> Vec<u8> {
        format!(
            r#"<rss><channel><item><title>{title}</title><link>https://news.example.org/a</link><enclosure url="https://img.example/pic.png" type="image/png"/></item></channel></rss>"#
        )
        .into_bytes()
    }

    fn news_jobs(r: &mut Runtime, now: Millis) -> Vec<Job> {
        r.due_jobs(now)
            .into_iter()
            .filter(|j| matches!(j.kind, JobKind::News { .. }))
            .collect()
    }

    fn feed_body(bytes: Vec<u8>) -> Result<crate::net::FeedFetch, FetchFailure> {
        Ok(crate::net::FeedFetch::Body {
            bytes,
            etag: Some("\"a\"".into()),
            last_modified: None,
            content_type: "application/rss+xml".into(),
        })
    }

    #[test]
    fn news_is_polled_in_demo_mode_too() {
        let (mut r, d) = rt("news-demo");
        assert!(r.is_demo());
        let jobs = news_jobs(&mut r, NOW);
        assert!(!jobs.is_empty(), "built-in feeds are due on a fresh demo");
        assert!(jobs.len() <= 4);
        let JobKind::News { feed_id } = &jobs[0].kind else {
            panic!("news");
        };
        let feed_id = feed_id.clone();
        r.ingest_news(NOW, &jobs[0], feed_body(rss("Lakeshire wins")));
        let snap = r.tick(NOW + 1);
        assert_eq!(snap.news[0].headline, "Lakeshire wins");
        assert!(snap.news[0].image.is_none());
        let again = news_jobs(&mut r, NOW + 1_000);
        assert!(again.iter().all(|j| match &j.kind {
            JobKind::News { feed_id: id } => id != &feed_id,
            _ => true,
        }));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn disabled_builtin_is_never_fetched() {
        let (mut r, d) = rt("news-off");
        r.save_settings(
            NOW,
            &serde_json::json!({"newsFeeds": [{"id": "espn-ncf", "enabled": false, "builtin": true}]}),
        )
        .unwrap();
        let jobs = news_jobs(&mut r, NOW);
        assert!(jobs.iter().all(|j| !matches!(
            &j.kind,
            JobKind::News { feed_id } if feed_id == "espn-ncf"
        )));
        assert!(jobs.iter().all(|j| !j.request.url.contains("/ncf/")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_fetch_that_lands_in_the_background_is_due_again_on_return() {
        // Dec 10 audit E1: the phone went to the background while a fetch was in flight.
        let (mut r, d) = rt("news-bg");
        let job = news_jobs(&mut r, NOW)[0].clone();
        let JobKind::News { feed_id } = &job.kind else {
            panic!("news");
        };
        r.note_meter(NOW, false, true);
        r.ingest_news(NOW + 5, &job, feed_body(rss("Lakeshire wins")));
        assert!(r.news_store.feeds[feed_id].next_due < Millis::MAX);
        let interval = news::config::NewsConfig::default().interval_ms;
        let later = NOW + interval * 11 / 10 + 5;
        let paused = news_jobs(&mut r, later);
        assert!(paused.is_empty(), "nothing is polled in the background");
        r.note_meter(NOW + 60_000, false, false);
        let back = news_jobs(&mut r, later);
        assert!(back.iter().any(|j| matches!(
            &j.kind,
            JobKind::News { feed_id: id } if id == feed_id
        )));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn check_all_waits_out_a_servers_retry_after() {
        // Dec 10 audit E12.
        let (mut r, d) = rt("news-429");
        let job = news_jobs(&mut r, NOW)[0].clone();
        let JobKind::News { feed_id } = &job.kind else {
            panic!("news");
        };
        r.ingest_news(
            NOW,
            &job,
            Err(FetchFailure::RateLimited {
                host: "news.example".into(),
                retry_after_s: Some(3_600),
            }),
        );
        r.refresh_news(None).unwrap();
        let soon = news_jobs(&mut r, NOW + 1_000);
        assert!(soon
            .iter()
            .all(|j| !matches!(&j.kind, JobKind::News { feed_id: id } if id == feed_id)));
        assert_eq!(r.news_store.feeds[feed_id].next_due, NOW + 3_600_000);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn removing_a_feed_in_demo_mode_takes_its_stories() {
        // Dec 10 audit E12: removal was only handled in live mode without a rebuild.
        let (mut r, d) = rt("news-remove-demo");
        assert!(r.is_demo());
        let mine = serde_json::json!({"label": "Mine", "url": "https://news.example.org/rss"});
        r.save_settings(NOW, &serde_json::json!({ "newsFeeds": [mine] }))
            .unwrap();
        let id = r
            .stored
            .prefs
            .news_feeds
            .iter()
            .find(|f| !f.builtin)
            .unwrap()
            .id
            .clone();
        let job = news_jobs(&mut r, NOW)
            .into_iter()
            .find(|j| matches!(&j.kind, JobKind::News { feed_id } if feed_id == &id))
            .expect("the user's feed is due");
        r.ingest_news(NOW, &job, feed_body(rss("Lakeshire wins")));
        assert!(r.news_store.items.iter().any(|i| i.feed_id == id));
        r.save_settings(NOW + 1, &serde_json::json!({ "newsFeeds": [] }))
            .unwrap();
        assert!(r.news_store.items.iter().all(|i| i.feed_id != id));
        assert!(!r.news_store.feeds.contains_key(&id));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_renamed_and_tagged_feed_keeps_it_through_a_refresh_and_a_restart() {
        // Manage feeds ⋯ › Rename and › Sport and team.
        let (mut r, d) = rt("news-rename");
        let url = "https://news.example.org/rss";
        r.save_settings(
            NOW,
            &serde_json::json!({ "newsFeeds": [{"label": "Mine", "url": url}] }),
        )
        .unwrap();
        let id = r
            .stored
            .prefs
            .news_feeds
            .iter()
            .find(|f| !f.builtin)
            .unwrap()
            .id
            .clone();
        let job = news_jobs(&mut r, NOW)
            .into_iter()
            .find(|j| matches!(&j.kind, JobKind::News { feed_id } if feed_id == &id))
            .expect("the user's feed is due");
        r.ingest_news(NOW, &job, feed_body(rss("Lakeshire wins")));
        let renamed = serde_json::json!({
            "id": id, "label": "Hardcourt Notes", "url": url, "enabled": true,
            "sport": "basketball", "team": "texas"
        });
        r.save_settings(NOW + 1, &serde_json::json!({ "newsFeeds": [renamed] }))
            .unwrap();
        let feed = r
            .stored
            .prefs
            .news_feeds
            .iter()
            .find(|f| f.id == id)
            .unwrap();
        assert_eq!(feed.label, "Hardcourt Notes");
        assert_eq!(feed.sport, Some(endzone_core::model::Sport::Basketball));
        assert_eq!(feed.team.as_deref(), Some("texas"));
        let mine: Vec<_> = r
            .news_store
            .items
            .iter()
            .filter(|i| i.feed_id == id)
            .collect();
        assert!(!mine.is_empty());
        assert!(
            mine.iter().all(|i| i.source == "Hardcourt Notes"),
            "stored stories relabel"
        );
        // The next fetch keeps the new name, and so does a restart.
        r.ingest_news(NOW + 2, &job, feed_body(rss("Lakeshire wins again")));
        assert!(r
            .news_store
            .items
            .iter()
            .filter(|i| i.feed_id == id)
            .all(|i| i.source == "Hardcourt Notes"));
        drop(r);
        let again = Runtime::new(Store::new(&d), NOW + 3);
        let feed = again
            .stored
            .prefs
            .news_feeds
            .iter()
            .find(|f| f.id == id)
            .unwrap();
        assert_eq!(feed.label, "Hardcourt Notes");
        assert_eq!(feed.sport, Some(endzone_core::model::Sport::Basketball));
        assert_eq!(feed.team.as_deref(), Some("texas"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn in_flight_news_capped_at_4() {
        let (mut r, d) = rt("news-cap");
        let first = news_jobs(&mut r, NOW);
        assert_eq!(first.len(), 4);
        let second = news_jobs(&mut r, NOW);
        assert!(second.is_empty(), "four feeds are already in flight");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn not_modified_response_keeps_items_and_bumps_next_due() {
        let (mut r, d) = rt("news-304");
        let jobs = news_jobs(&mut r, NOW);
        let job = jobs[0].clone();
        r.ingest_news(NOW, &job, feed_body(rss("Lakeshire wins")));
        let JobKind::News { feed_id } = &job.kind else {
            panic!("news");
        };
        let due = r.news_store.feeds.get(feed_id).unwrap().next_due;
        r.ingest_news(NOW + 10, &job, Ok(crate::net::FeedFetch::NotModified));
        let state = r.news_store.feeds.get(feed_id).unwrap();
        assert!(state.next_due > due);
        let snap = r.tick(NOW + 11);
        assert_eq!(snap.news[0].headline, "Lakeshire wins");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn offline_keeps_stored_items_and_marks_stale() {
        let (mut r, d) = rt("news-offl");
        let jobs = news_jobs(&mut r, NOW);
        let job = jobs[0].clone();
        r.ingest_news(NOW, &job, feed_body(rss("Still here")));
        r.ingest_news(
            NOW + 1_000,
            &job,
            Err(FetchFailure::Offline {
                host: "news.example".into(),
            }),
        );
        let later = NOW + 4 * 60 * 60 * 1000;
        let page = r.get_news(later, endzone_core::news::store::NewsQuery::default());
        assert!(page.items.iter().any(|i| i.item.headline == "Still here"));
        assert!(page.stale);
        let _ = std::fs::remove_dir_all(d);
    }

    /// The snapshot's news revision is what the News and Manage feeds pages refetch on. It
    /// moves when a check starts and when a feed answers 304 or fails, not only when the top
    /// cards change.
    #[test]
    fn news_rev_moves_when_a_feed_status_changes() {
        let (mut r, d) = rt("news-rev");
        let jobs = news_jobs(&mut r, NOW);
        let job = jobs[0].clone();
        r.ingest_news(NOW, &job, feed_body(rss("Lakeshire wins")));
        let first = r.tick(NOW + 1).news_rev;
        r.ingest_news(NOW + 10, &job, Ok(crate::net::FeedFetch::NotModified));
        let after_304 = r.tick(NOW + 11);
        assert_eq!(after_304.news[0].headline, "Lakeshire wins");
        assert_ne!(after_304.news_rev, first, "a 304 changes the feed's status");
        r.ingest_news(
            NOW + 20,
            &job,
            Err(FetchFailure::Offline {
                host: "news.example".into(),
            }),
        );
        let after_fail = r.tick(NOW + 21).news_rev;
        assert_ne!(
            after_fail, after_304.news_rev,
            "a failure changes the feed's status"
        );
        let JobKind::News { feed_id } = &job.kind else {
            panic!("news");
        };
        r.refresh_news(Some(feed_id)).unwrap();
        let after_check = r.tick(NOW + 22).news_rev;
        assert_ne!(after_check, after_fail, "Check now shows as checking");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn relative_links_resolve_against_the_site_link() {
        let (mut r, d) = rt("news-rel");
        let jobs = news_jobs(&mut r, NOW);
        let body = br#"<rss><channel><link>https://desk.example.org/sports/</link><item><title>Relative</title><link>story/9</link></item></channel></rss>"#;
        r.ingest_news(NOW, &jobs[0], feed_body(body.to_vec()));
        let id = r.news_store.items[0].id.clone();
        assert_eq!(
            r.news_url(&id).unwrap(),
            "https://desk.example.org/sports/story/9"
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn news_store_write_leaves_no_temporary_file() {
        let (mut r, d) = rt("news-atomic");
        let jobs = news_jobs(&mut r, NOW);
        r.ingest_news(NOW + 5_000, &jobs[0], feed_body(rss("Saved")));
        r.write_news_store();
        assert!(r.news_path.exists());
        assert!(!r.news_path.with_extension("json.tmp").exists());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn open_news_opens_only_stored_http_urls() {
        let (mut r, d) = rt("news-open");
        let jobs = news_jobs(&mut r, NOW);
        r.ingest_news(NOW, &jobs[0], feed_body(rss("Lakeshire wins")));
        let id = r.news_store.items[0].id.clone();
        assert!(r
            .news_url(&id)
            .unwrap()
            .starts_with("https://news.example.org/"));
        assert!(r.news_url("missing").is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn check_feed_saves_nothing() {
        let (r, d) = rt("news-check");
        let before = r.news_store.to_json();
        let check = r.preview_feed(
            "https://news.example.org/rss",
            "application/rss+xml",
            &rss("Preview only"),
            NOW,
        );
        assert_eq!(check.kind, endzone_core::news::DetectedKind::Rss);
        assert_eq!(r.news_store.to_json(), before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn remote_image_urls_never_reach_the_snapshot() {
        let (mut r, d) = rt("news-img");
        let jobs = news_jobs(&mut r, NOW);
        r.ingest_news(NOW, &jobs[0], feed_body(rss("Picture story")));
        let snap = r.tick(NOW + 1);
        let text = serde_json::to_string(&snap.news).unwrap();
        assert!(!text.contains("img.example"));
        assert!(!text.contains("https://"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn news_store_survives_restart() {
        let (mut r, d) = rt("news-disk");
        let jobs = news_jobs(&mut r, NOW);
        r.ingest_news(NOW + 5_000, &jobs[0], feed_body(rss("Saved")));
        r.persist();
        let (mut again, _) = rt_dir(&d);
        let page = again.get_news(NOW + 6_000, endzone_core::news::store::NewsQuery::default());
        assert!(page.items.iter().any(|i| i.item.headline == "Saved"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_quick_second_ingest_is_saved_by_the_next_ticks() {
        // Dec 10 audit E13: a change inside the 2 s debounce waited for the next ingest.
        let (mut r, d) = rt("news-flush");
        let jobs = news_jobs(&mut r, NOW);
        let body = |n: u32| {
            format!(
                r#"<rss><channel><item><title>Story {n}</title><link>https://news.example.org/{n}</link></item></channel></rss>"#
            )
            .into_bytes()
        };
        r.ingest_news(NOW + 5_000, &jobs[0], feed_body(body(1)));
        r.ingest_news(NOW + 5_500, &jobs[1], feed_body(body(2)));
        r.tick(NOW + 8_500);
        let (mut again, _) = rt_dir(&d);
        let page = again.get_news(NOW + 9_000, endzone_core::news::store::NewsQuery::default());
        for n in [1, 2] {
            let headline = format!("Story {n}");
            assert!(
                page.items.iter().any(|i| i.item.headline == headline),
                "{headline}"
            );
        }
        let _ = std::fs::remove_dir_all(d);
    }

    pub(super) fn stream(url: &str, label: &str) -> AcceptedStream {
        AcceptedStream {
            label: label.into(),
            match_text: "Example at Home".into(),
            kind: SourceKind::StreamUrl {
                url: url.into(),
                headers: vec![],
            },
            not_web_ready: false,
            handled_as: "Direct URL".into(),
        }
    }

    fn triage(url: &str) -> StreamTriage {
        StreamTriage {
            accepted: vec![stream(url, "Mirror A")],
            ignored: vec![],
        }
    }

    /// Nov 28 audit E2: a channel's stream list is used for a few minutes, then read again, so
    /// Watch hours after launch does not get the launch-time (often tokenized) address.
    #[test]
    fn a_cached_stream_list_expires() {
        let (mut r, d) = rt("triage-ttl");
        let key = ("https://addons.example.net/manifest.json", "tv", "ch-1");
        r.cache_triage(
            NOW,
            key.0,
            key.1,
            key.2,
            triage("https://stream.example.org/a.m3u8"),
        );
        assert!(r.cached_triage(NOW, key.0, key.1, key.2).is_some());
        let last = NOW + addon::STREAM_LIST_TTL_MS;
        assert!(r.cached_triage(last, key.0, key.1, key.2).is_some());
        assert!(r.cached_triage(last + 1, key.0, key.1, key.2).is_none());
        assert!(r.cached_choice(last + 1, key.0, key.1, key.2, 0).is_none());
        let _ = std::fs::remove_dir_all(d);
    }

    /// A read ahead of Watch never replaces a fresh list stored while it was in flight, so the
    /// row the user picked still points at the same stream. A stale one is replaced.
    #[test]
    fn a_prefetch_keeps_a_fresher_stream_list() {
        let (mut r, d) = rt("triage-prefetch");
        let key = ("https://addons.example.net/manifest.json", "tv", "ch-1");
        let url = |t: &StreamTriage| match &t.accepted[0].kind {
            SourceKind::StreamUrl { url, .. } => url.clone(),
            other => panic!("{other:?}"),
        };
        r.cache_triage(
            NOW + 5,
            key.0,
            key.1,
            key.2,
            triage("https://stream.example.org/fresh.m3u8"),
        );
        r.cache_prefetched(
            NOW + 6,
            key.0,
            key.1,
            key.2,
            triage("https://stream.example.org/prefetch.m3u8"),
        );
        let kept = r.cached_triage(NOW + 6, key.0, key.1, key.2).unwrap();
        assert_eq!(url(&kept), "https://stream.example.org/fresh.m3u8");
        let later = NOW + 5 + addon::STREAM_LIST_TTL_MS + 1;
        r.cache_prefetched(
            later,
            key.0,
            key.1,
            key.2,
            triage("https://stream.example.org/prefetch.m3u8"),
        );
        let replaced = r.cached_triage(later, key.0, key.1, key.2).unwrap();
        assert_eq!(url(&replaced), "https://stream.example.org/prefetch.m3u8");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_failed_addon_stream_tries_the_next_mirror_from_that_channel() {
        let (mut r, d) = rt("mirrors");
        let first = stream("https://stream.example.org/a.m3u8", "Mirror A");
        let second = stream("https://stream.example.org/b.m3u8", "Mirror B");
        let third = stream("https://stream.example.org/c.m3u8", "Mirror C");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Example at Home",
            "",
            &[second, third],
            false,
        )
        .unwrap();
        let st = r.try_mirror(NOW + 1, 0).unwrap();
        assert!(
            st.sources.iter().any(
                |s| matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.ends_with("/a.m3u8"))
            ),
            "the failed address stays saved"
        );
        assert!(st.sources.iter().any(
            |s| matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.ends_with("/b.m3u8"))
        ));
        let tile_id = st.tiles[0].source_id.as_deref();
        let playing = st.sources.iter().find(|s| Some(s.id.as_str()) == tile_id);
        match playing.map(|s| &s.kind) {
            Some(SourceKind::StreamUrl { url, .. }) => {
                assert_eq!(url, "https://stream.example.org/b.m3u8");
            }
            other => panic!("unexpected source {other:?}"),
        }
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        let tile_id = st.tiles[0].source_id.as_deref();
        let playing = st.sources.iter().find(|s| Some(s.id.as_str()) == tile_id);
        match playing.map(|s| &s.kind) {
            Some(SourceKind::StreamUrl { url, .. }) => {
                assert_eq!(url, "https://stream.example.org/c.m3u8");
            }
            other => panic!("unexpected source {other:?}"),
        }
        assert_eq!(st.sources.len(), 3);
        assert!(r.try_mirror(NOW + 3, 0).is_err());
        // A cooled-down failure can be tried again, and nothing was deleted.
        let game = Game {
            id: "g".into(),
            sport: Sport::CollegeFootball,
            home: Team {
                id: "iws".into(),
                abbr: "IWS".into(),
                name: "Ironwood State".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            away: Team {
                id: "cwt".into(),
                abbr: "CWT".into(),
                name: "Coldwater Tech".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            home_score: 0,
            away_score: 0,
            status: GameStatus::InProgress,
            period: 1,
            clock_secs: 900,
            situation: Situation::default(),
            win_prob: Some(WinProb::new(0.5)),
            pregame: None,
            broadcasts: vec![],
            last_play_text: None,
            starts_at: None,
            baseball: None,
            season_type: None,
            note: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
            tournament_id: None,
            matchup_info: None,
            fight_card: None,
        };
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![game]);
        }
        r.stored.session.tiles[0].game_id = Some("g".into());
        for src in r.stored.session.sources.sources.iter_mut() {
            src.match_text = "Coldwater Tech at Ironwood State".into();
        }
        let again = r.try_mirror(NOW + MIRROR_FAIL_TTL_MS + 4, 0).unwrap();
        assert_eq!(again.sources.len(), 3);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_mapped_game_tries_a_mirror_whose_title_does_not_name_it() {
        let (mut r, d) = rt("mirror-generic");
        let first = stream("https://stream.example.org/a.m3u8", "Mirror A");
        let second = stream("https://stream.example.org/b.m3u8", "Mirror B");
        add_on_tile(&mut r, NOW, &first, "Example at Home", "", &[second], false).unwrap();
        let game = Game {
            id: "g".into(),
            sport: Sport::CollegeFootball,
            home: Team {
                id: "iws".into(),
                abbr: "IWS".into(),
                name: "Ironwood State".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            away: Team {
                id: "cwt".into(),
                abbr: "CWT".into(),
                name: "Coldwater Tech".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            home_score: 0,
            away_score: 0,
            status: GameStatus::InProgress,
            period: 1,
            clock_secs: 900,
            situation: Situation::default(),
            win_prob: Some(WinProb::new(0.5)),
            pregame: None,
            broadcasts: vec![],
            last_play_text: None,
            starts_at: None,
            baseball: None,
            season_type: None,
            note: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
            tournament_id: None,
            matchup_info: None,
            fight_card: None,
        };
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![game]);
        }
        r.stored.session.tiles[0].game_id = Some("g".into());
        let st = r.try_mirror(NOW + 1, 0).unwrap();
        let tile_id = st.tiles[0].source_id.as_deref();
        let playing = st.sources.iter().find(|s| Some(s.id.as_str()) == tile_id);
        match playing.map(|s| &s.kind) {
            Some(SourceKind::StreamUrl { url, .. }) => {
                assert_eq!(url, "https://stream.example.org/b.m3u8");
            }
            other => panic!("unexpected source {other:?}"),
        }
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_channel_mirror_is_tried_after_the_memory_list_is_gone() {
        let (mut r, d) = rt("mirror-kept");
        let first = stream("https://stream.example.org/a.m3u8", "Mirror A");
        let second = stream("https://stream.example.org/b.m3u8", "Mirror B");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[second],
            false,
        )
        .unwrap();
        r.failover.clear();
        let st = r.try_mirror(NOW + 1, 0).unwrap();
        let tile_id = st.tiles[0].source_id.clone().unwrap();
        assert!(r.watched.contains(&tile_id));
        let playing = st.sources.iter().find(|s| s.id == tile_id);
        match playing.map(|s| &s.kind) {
            Some(SourceKind::StreamUrl { url, .. }) => {
                assert_eq!(url, "https://stream.example.org/b.m3u8");
            }
            other => panic!("unexpected source {other:?}"),
        }
        let _ = std::fs::remove_dir_all(d);
    }

    pub(super) fn football(id: &str, status: GameStatus) -> Game {
        Game {
            id: id.into(),
            sport: Sport::CollegeFootball,
            home: Team {
                id: "iws".into(),
                abbr: "IWS".into(),
                name: "Ironwood State".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            away: Team {
                id: "cwt".into(),
                abbr: "CWT".into(),
                name: "Coldwater Tech".into(),
                color: "#888888".into(),
                rank: None,
                short_name: String::new(),
                aliases: Vec::new(),
                logo: None,
                conference: None,
                alternate_color: None,
                color_missing: false,
                location: String::new(),
                mascot: String::new(),
            },
            home_score: 17,
            away_score: 21,
            status,
            period: 4,
            clock_secs: 0,
            situation: Situation::default(),
            win_prob: Some(WinProb::new(0.5)),
            pregame: None,
            broadcasts: vec![],
            last_play_text: None,
            starts_at: None,
            baseball: None,
            season_type: None,
            note: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
            tournament_id: None,
            matchup_info: None,
            fight_card: None,
        }
    }

    #[test]
    fn a_bad_saved_mirror_is_not_added() {
        let (mut r, d) = rt("bad-mirror");
        let first = stream("https://stream.example.org/a.m3u8", "Main");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[],
            false,
        )
        .unwrap();
        let id = r.stored.session.tiles[0].source_id.clone().unwrap();
        r.failover.clear();
        r.stored.session.sources.set_mirrors(
            &id,
            vec![SourceKind::StreamUrl {
                url: "file:///x".into(),
                headers: vec![],
            }],
        );
        let before = r.stored.session.sources.len();
        let err = r.try_mirror(NOW + 1, 0).unwrap_err();
        assert!(err.contains("No other stream"), "{err}");
        assert_eq!(r.stored.session.sources.len(), before);
        assert!(r.stored.session.sources.sources.iter().all(
            |s| !matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.starts_with("file:"))
        ));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn the_same_hint_does_not_swap_a_different_game() {
        let (mut r, d) = rt("hint");
        r.add_stream_url(
            NOW,
            "https://stream.example.org/a.m3u8",
            Some("Saturday game".into()),
        )
        .unwrap();
        r.add_stream_url(
            NOW,
            "https://stream.example.org/b.m3u8",
            Some("Saturday game".into()),
        )
        .unwrap();
        let before = r.stored.session.sources.sources.clone();
        let err = r.try_mirror(NOW + 1, 0).unwrap_err();
        assert!(err.contains("No other stream"), "{err}");
        assert_eq!(r.stored.session.sources.sources, before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_addon_sibling_for_the_same_game_is_still_picked() {
        let (mut r, d) = rt("sibling-game");
        let first = stream("https://stream.example.org/a.m3u8", "A");
        let second = stream("https://stream.example.org/b.m3u8", "B");
        add_on_tile(&mut r, NOW, &first, "Coldwater Tech", "", &[], false).unwrap();
        add_on_tile(&mut r, NOW, &second, "Ironwood State", "", &[], false).unwrap();
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![football("g", GameStatus::InProgress)]);
        }
        r.tick(NOW + 1);
        for s in r.stored.session.sources.sources.iter_mut() {
            s.broadcast_hint = Some("Saturday game".into());
            s.match_text = "Coldwater Tech at Ironwood State".into();
            s.origin = "Add-on manifest".into();
        }
        r.stored.session.tiles[0].game_id = Some("g".into());
        if r.stored.session.tiles.len() > 1 {
            r.stored.session.assign(1, None).unwrap();
        }
        r.failover.clear();
        r.stored
            .session
            .sources
            .clear_mirrors(r.stored.session.tiles[0].source_id.as_deref().unwrap());
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        let tile_id = st.tiles[0].source_id.clone().unwrap();
        let playing = st.sources.iter().find(|s| s.id == tile_id).unwrap();
        match &playing.kind {
            SourceKind::StreamUrl { url, .. } => {
                assert_eq!(url, "https://stream.example.org/b.m3u8");
            }
            other => panic!("unexpected source {other:?}"),
        }
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_full_board_saves_nothing() {
        let (mut r, d) = rt("full");
        for i in 0..8 {
            r.add_stream_url(
                NOW,
                &format!("https://stream.example.org/{i}.m3u8"),
                Some(format!("Channel {i}")),
            )
            .unwrap();
            r.assign_saved(NOW, &format!("src-{}", i + 1)).unwrap();
        }
        let before = r.stored.session.sources.len();
        let err = r
            .open_fetched(
                NOW,
                "Coldwater Tech at Ironwood State",
                "",
                &stream("https://stream.example.org/extra.m3u8", "Extra"),
                &[],
                false,
                None,
            )
            .unwrap_err();
        assert_eq!(err, OpenError::BoardFull);
        assert_eq!(r.stored.session.sources.len(), before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_stream_that_does_not_stay_is_not_saved() {
        let (mut r, d) = rt("rollback");
        espn_on(&mut r);
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![football("g", GameStatus::InProgress)]);
        }
        r.open_fetched(
            NOW,
            "Coldwater Tech at Ironwood State",
            "",
            &stream("https://stream.example.org/a.m3u8", "A"),
            &[],
            false,
            None,
        )
        .unwrap();
        let err = r
            .open_fetched(
                NOW + 1,
                "CWT at IWS",
                "",
                &stream("https://stream.example.org/b.m3u8", "B"),
                &[],
                false,
                None,
            )
            .unwrap_err();
        assert!(matches!(err, OpenError::Message(_)), "{err}");
        assert_eq!(r.stored.session.sources.len(), 1);
        assert!(r.stored.session.sources.sources.iter().all(|s| {
            !matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.ends_with("/b.m3u8"))
        }));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_game_that_is_already_final_is_not_restored_at_startup() {
        let (mut r, d) = rt("already-final");
        espn_on(&mut r);
        let first = stream("https://stream.example.org/a.m3u8", "A");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[],
            false,
        )
        .unwrap();
        r.stored.session.tiles[0].game_id = Some("g".into());
        r.stored.session.tiles[0].matched_by = Some("manual".into());
        r.stored.session.kept.clear();
        r.store.save(&r.stored).unwrap();

        let mut again = Runtime::new(Store::new(&d), NOW + 50_000);
        if let Mode::Live { engine, .. } = &mut again.mode {
            engine.ingest_scoreboard(NOW + 50_000, vec![football("g", GameStatus::Final)]);
        }
        again.refresh_tiles();
        again.tick(NOW + 60_000);
        assert!(
            again
                .stored
                .session
                .tiles
                .iter()
                .all(|t| t.game_id.as_deref() != Some("g")),
            "a final from before this start stayed on a tile"
        );
        let snap = again.tick(NOW + 61_000);
        assert!(snap.tiles.iter().all(|t| t.game_id.as_deref() != Some("g")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_kept_final_is_still_there_after_a_restart() {
        let (mut r, d) = rt("kept");
        let first = stream("https://stream.example.org/a.m3u8", "A");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[],
            false,
        )
        .unwrap();
        let mut g = football("g", GameStatus::InProgress);
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![g.clone()]);
        }
        r.stored.session.tiles[0].game_id = Some("g".into());
        r.stored.session.tiles[0].matched_by = Some("manual".into());
        r.stored.session.tiles[0].detection = endzone_core::model::DetectionMode::DataOnly;
        r.refresh_tiles();
        r.tick(NOW + 1_000);
        g.status = GameStatus::Final;
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW + 2_000, vec![g.clone()]);
        }
        r.tick(NOW + 40_000);
        // Keep while the one-minute close is still open (ez-049).
        let kept = r.command(
            NOW + 40_000,
            endzone_core::engine::Command::KeepStream { tile: 0 },
        );
        assert!(kept.ok, "keep failed: {kept:?}");
        let mut again = Runtime::new(Store::new(&d), NOW + 50_000);
        if let Mode::Live { engine, .. } = &mut again.mode {
            engine.ingest_scoreboard(NOW + 50_000, vec![g]);
        }
        again.tick(NOW + 60_000);
        let snap = again.tick(NOW + 120_000);
        let tile = snap.tiles.iter().find(|t| t.index == 0).unwrap();
        assert!(tile.source.is_some(), "the kept final was dropped");
        assert!(tile.kept, "the keep did not survive the restart");

        let (mut fresh, d2) = rt("unkept");
        add_on_tile(
            &mut fresh,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[],
            false,
        )
        .unwrap();
        fresh.watched.clear();
        fresh.stored.session.watched.clear();
        fresh.stored.session.kept.clear();
        fresh.stored.session.tiles[0].game_id = Some("g".into());
        fresh.stored.session.tiles[0].matched_by = Some("manual".into());
        if let Mode::Live { engine, .. } = &mut fresh.mode {
            engine.ingest_scoreboard(NOW, vec![football("g", GameStatus::Final)]);
        }
        fresh.refresh_tiles();
        fresh.tick(NOW + 1_000);
        assert!(
            fresh
                .stored
                .session
                .tiles
                .iter()
                .all(|t| t.source_id.is_none()),
            "an unkept final stayed on the grid"
        );
        let _ = std::fs::remove_dir_all(d);
        let _ = std::fs::remove_dir_all(d2);
    }

    fn watch_then_final(name: &str) -> (Runtime, PathBuf, Game) {
        let (mut r, d) = rt(name);
        let first = stream("https://stream.example.org/a.m3u8", "A");
        add_on_tile(
            &mut r,
            NOW,
            &first,
            "Coldwater Tech at Ironwood State",
            "",
            &[],
            false,
        )
        .unwrap();
        let mut g = football("g", GameStatus::InProgress);
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![g.clone()]);
        }
        r.stored.session.tiles[0].game_id = Some("g".into());
        r.stored.session.tiles[0].matched_by = Some("manual".into());
        r.stored.session.tiles[0].detection = endzone_core::model::DetectionMode::DataOnly;
        r.refresh_tiles();
        r.tick(NOW + 1_000);
        g.status = GameStatus::Final;
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW + 2_000, vec![g.clone()]);
        }
        r.tick(NOW + 40_000);
        (r, d, g)
    }

    #[test]
    fn expired_final_is_unassigned_and_persisted() {
        let (mut r, d, _) = watch_then_final("expire");
        let snap = r.tick(NOW + 40_000 + 60_000);
        assert!(
            snap.tiles.iter().all(|t| t.game_id.as_deref() != Some("g")),
            "the final was still on the grid"
        );
        assert!(snap
            .toasts
            .iter()
            .any(|t| t.text.starts_with("Final closed")));
        let again = Runtime::new(Store::new(&d), NOW + 400_000);
        assert!(again
            .stored
            .session
            .tiles
            .iter()
            .all(|t| t.game_id.as_deref() != Some("g")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn kept_final_never_expires() {
        let (mut r, d, _) = watch_then_final("keep-open");
        let kept = r.command(
            NOW + 50_000,
            endzone_core::engine::Command::KeepStream { tile: 0 },
        );
        assert!(kept.ok, "{kept:?}");
        let snap = r.tick(NOW + 40_000 + 60_000);
        let tile = snap.tiles.iter().find(|t| t.index == 0).unwrap();
        assert!(tile.kept);
        assert!(tile.closes_at.is_none());
        assert!(tile.source.is_some());
        let _ = std::fs::remove_dir_all(d);
    }

    // ---- Settings › Sources ----

    /// Three stream links that all fit game "g". The first is on tile 0 and is about to fail.
    fn ranked(name: &str) -> (Runtime, PathBuf) {
        let (mut r, d) = rt(name);
        for host in ["a", "b", "c"] {
            r.add_stream_url(
                NOW,
                &format!("https://{host}.example.org/live.m3u8"),
                Some("Coldwater Tech at Ironwood State".into()),
            )
            .unwrap();
        }
        assert!(r.stored.session.tiles.is_empty(), "adding only saves");
        r.assign_saved(NOW, "src-1").unwrap();
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(NOW, vec![football("g", GameStatus::InProgress)]);
        }
        r.tick(NOW + 1);
        let t = &mut r.stored.session.tiles[0];
        t.game_id = Some("g".into());
        t.matched_by = Some("manual".into());
        (r, d)
    }

    fn on_tile0(st: &session::SourcesState) -> String {
        st.tiles
            .iter()
            .find(|t| t.index == 0)
            .and_then(|t| t.source_id.clone())
            .unwrap()
    }

    #[test]
    fn a_failed_stream_falls_back_in_the_visible_rank_and_remembers_failures() {
        let (mut r, d) = ranked("rank-order");
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-2", "the next source down the list");
        let st = r.try_mirror(NOW + 3, 0).unwrap();
        assert_eq!(
            on_tile0(&st),
            "src-3",
            "src-1 failed a moment ago, so it is skipped"
        );
        assert!(
            r.try_mirror(NOW + 4, 0).is_err(),
            "every other stream failed recently"
        );
        // Ten minutes later the failures are forgotten and the top of the list comes back.
        let st = r.try_mirror(NOW + 5 + MIRROR_FAIL_TTL_MS, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-1");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_passing_check_clears_that_entry_s_failed_mirrors_only() {
        let (mut r, d) = ranked("rank-check-clear");
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-2");
        let st = r.try_mirror(NOW + 3, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-3");
        r.clear_failed_mirrors_for_entry("ent-2");
        let st = r.try_mirror(NOW + 4, 0).unwrap();
        assert_eq!(
            on_tile0(&st),
            "src-2",
            "src-2 belongs to the checked entry; src-1 stays failed"
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_passing_check_clears_catalog_ids_for_that_entry_only() {
        let (mut r, d) = ranked("rank-check-cat");
        r.failed_mirrors
            .entry("g".into())
            .or_default()
            .insert("cat:ent-4:tv:abc".into(), NOW);
        r.failed_mirrors
            .get_mut("g")
            .unwrap()
            .insert("cat:ent-9:tv:zzz".into(), NOW);
        r.clear_failed_mirrors_for_entry("ent-4");
        let left = r.failed_mirrors.get("g").unwrap();
        assert!(!left.contains_key("cat:ent-4:tv:abc"));
        assert!(left.contains_key("cat:ent-9:tv:zzz"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn reordering_the_list_changes_which_stream_is_tried_next() {
        let (mut r, d) = ranked("rank-reorder");
        r.edit_entry(NOW + 1, "ent-3", &EntryChange::Move { to: 0 })
            .unwrap();
        let ranks: Vec<String> = r.sources().entries.iter().map(|e| e.id.clone()).collect();
        assert_eq!(ranks, vec!["ent-3", "ent-1", "ent-2"]);
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-3");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_paused_source_is_skipped_by_the_fallback() {
        let (mut r, d) = ranked("rank-paused");
        r.edit_entry(NOW + 1, "ent-2", &EntryChange::Enable { on: false })
            .unwrap();
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-3");
        // Paused add-ons are not searched either.
        r.edit_entry(NOW + 3, "ent-2", &EntryChange::Enable { on: true })
            .unwrap();
        assert!(r.sources().entries.iter().all(|e| e.enabled));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_pinned_stream_is_tried_first_for_its_game() {
        let (mut r, d) = ranked("rank-pin");
        let st = r.pin_stream(NOW + 1, "g", Some("src-3")).unwrap();
        assert_eq!(st.pins.len(), 1);
        assert_eq!(st.pins[0].source_id, "src-3");
        let st = r.try_mirror(NOW + 2, 0).unwrap();
        assert_eq!(on_tile0(&st), "src-3");
        let st = r.pin_stream(NOW + 3, "g", None).unwrap();
        assert!(st.pins.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn the_source_count_is_the_length_of_the_list() {
        let (mut r, d) = rt("count");
        assert_eq!(r.source_count(), 0);
        for name in ["a", "b"] {
            let url = format!("https://{name}.example.org/{name}.m3u8");
            r.add_stream_url(NOW, &url, None).unwrap();
            assert_eq!(r.source_count(), r.sources().sources.len());
        }
        assert_eq!(r.source_count(), 2);
        r.remove_entry(NOW, "ent-1").unwrap();
        assert_eq!(r.source_count(), r.sources().sources.len());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_removed_source_can_be_undone_for_ten_seconds_only() {
        let (mut r, d) = rt("undo");
        r.add_stream_url(NOW, "https://a.example.org/a.m3u8", None)
            .unwrap();
        r.add_stream_url(NOW, "https://b.example.org/b.m3u8", None)
            .unwrap();
        let before = r.stored.session.sources.clone();
        let st = r.remove_entry(NOW, "ent-1").unwrap();
        assert_eq!(st.entries.len(), 1);
        assert_eq!(st.pending.len(), 1);
        assert_eq!(st.pending[0].expires_at, NOW + 10_000);
        let st = r.undo_remove(NOW + 9_999, "ent-1").unwrap();
        assert!(st.pending.is_empty());
        assert_eq!(
            r.stored.session.sources, before,
            "entry, rank and channels back"
        );
        r.remove_entry(NOW + 20_000, "ent-1").unwrap();
        assert!(r.undo_remove(NOW + 30_000, "ent-1").is_err());
        assert!(
            r.sources().pending.is_empty(),
            "removal is final after ten seconds"
        );
        assert!(r.stored.session.sources.get("src-1").is_none());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn removing_an_addon_takes_its_channels_and_undo_brings_them_back() {
        let (mut r, d) = rt("undo-addon");
        let url = "https://addons.example.net/manifest.json";
        r.save_source(
            NOW,
            &SaveRequest {
                kind: Some(endzone_core::sources::detect::DetectedKind::Addon),
                address: url.into(),
                name: "Example add-on".into(),
                ..Default::default()
            },
        )
        .unwrap();
        r.add_addon_stream(
            NOW,
            &stream("https://stream.example.org/a.m3u8", "A"),
            "Example Sports 1",
            "",
            &[],
            false,
            Some(url),
        )
        .unwrap();
        assert_eq!(r.stored.prefs.saved_addons.len(), 1);
        assert_eq!(r.sources().entries[0].channel_count, 1);
        let st = r.remove_entry(NOW + 1, "ent-1").unwrap();
        assert!(st.sources.is_empty(), "its channel went with it");
        assert!(r.stored.prefs.saved_addons.is_empty());
        assert!(r.addon_manifest_urls().is_empty());
        let st = r.undo_remove(NOW + 2, "ent-1").unwrap();
        assert_eq!(st.sources.len(), 1);
        assert_eq!(r.stored.prefs.saved_addons[0].url, url);
        let _ = std::fs::remove_dir_all(d);
    }

    fn save_addon(r: &mut Runtime, now: Millis, name: &str, url: &str) {
        r.save_source(
            now,
            &SaveRequest {
                kind: Some(endzone_core::sources::detect::DetectedKind::Addon),
                address: url.into(),
                name: name.into(),
                ..Default::default()
            },
        )
        .unwrap();
    }

    /// A is paused and ranked first. C is the first enabled add-on, so an unattached
    /// stream would land there. B is the add-on the watch came from.
    fn paused_a_then_b(r: &mut Runtime) -> (String, String) {
        let a = "https://a.example.net/manifest.json";
        let c = "https://c.example.net/manifest.json";
        let b = "https://b.example.net/manifest.json";
        save_addon(r, NOW, "A", a);
        let a_id = r.sources().entries[0].id.clone();
        save_addon(r, NOW, "C", c);
        save_addon(r, NOW, "B", b);
        r.edit_entry(NOW, &a_id, &EntryChange::Enable { on: false })
            .unwrap();
        (a_id, b.to_string())
    }

    #[test]
    fn a_stream_watched_from_an_addon_stays_on_that_addon() {
        let (mut r, d) = rt("watch-addon");
        let (a_id, b) = paused_a_then_b(&mut r);
        r.open_fetched(
            NOW,
            "Example Sports 1",
            "",
            &stream("https://stream.example.org/from-b.m3u8", "B"),
            &[],
            false,
            Some(&b),
        )
        .unwrap();
        let id = r
            .stored
            .session
            .sources
            .sources
            .iter()
            .find(|s| {
                matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.ends_with("/from-b.m3u8"))
            })
            .unwrap()
            .id
            .clone();
        assert_eq!(r.stored.session.sources.entry_of(&id).unwrap().address, b);
        assert!(r.stored.session.sources.usable(&id));
        r.remove_entry(NOW + 1, &a_id).unwrap();
        assert!(
            r.stored.session.sources.get(&id).is_some(),
            "removing the paused add-on leaves the stream watched from B"
        );
        assert_eq!(r.stored.session.sources.entry_of(&id).unwrap().address, b);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn replace_stream_attaches_to_the_addon_it_came_from() {
        let (mut r, d) = rt("replace-addon");
        let (_, b) = paused_a_then_b(&mut r);
        r.add_stream_url(
            NOW,
            "https://stream.example.org/old.m3u8",
            Some("Old".into()),
        )
        .unwrap();
        let old = r
            .stored
            .session
            .sources
            .sources
            .iter()
            .find(|s| {
                matches!(&s.kind, SourceKind::StreamUrl { url, .. } if url.ends_with("/old.m3u8"))
            })
            .unwrap()
            .id
            .clone();
        r.assign_saved(NOW, &old).unwrap();
        let tile = r.stored.session.tiles[0].index;
        {
            let t = r
                .stored
                .session
                .tiles
                .iter_mut()
                .find(|t| t.index == tile)
                .unwrap();
            t.game_id = Some("g1".into());
            t.matched_by = Some("manual".into());
        }
        let search = AnotherSearch {
            tile,
            was: TileWas {
                game_id: Some("g1".into()),
                source_id: Some(old),
            },
            game: football("g1", GameStatus::InProgress),
            games: Vec::new(),
            urls: Vec::new(),
            skip: Vec::new(),
        };
        r.replace_stream(
            NOW + 1,
            &search,
            &stream("https://stream.example.org/from-b.m3u8", "From B"),
            "From B",
            "Coldwater at Ironwood",
            &[],
            Some(&b),
        )
        .unwrap();
        let id = r
            .stored
            .session
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .unwrap()
            .source_id
            .clone()
            .unwrap();
        assert_eq!(r.stored.session.sources.entry_of(&id).unwrap().address, b);
        let _ = std::fs::remove_dir_all(d);
    }

    // ---- A search that ends on a tile that changed (ez-075) ----

    /// Tile 0 plays src-1 for "g", and a search for another stream of that game has begun. "other" is
    /// on the board too.
    fn searching(name: &str) -> (Runtime, PathBuf, AnotherSearch) {
        let (mut r, d) = ranked(name);
        let mut other = football("other", GameStatus::InProgress);
        (other.home.name, other.home.abbr) = ("Lakeshire".into(), "LKS".into());
        (other.away.name, other.away.abbr) = ("Ember Ridge".into(), "ERU".into());
        on_board(&mut r, vec![football("g", GameStatus::InProgress), other]);
        let addon = "https://addons.example.net/manifest.json";
        save_addon(&mut r, NOW + 1, "Example", addon);
        let search = r.another_search(NOW + 2, 0).unwrap();
        assert_eq!(search.was, was(Some("g"), "src-1"));
        (r, d, search)
    }

    fn was(game: Option<&str>, source: &str) -> TileWas {
        TileWas {
            game_id: game.map(String::from),
            source_id: Some(source.into()),
        }
    }

    fn found_late(r: &mut Runtime, search: &AnotherSearch) -> Result<u8, String> {
        let found = stream("https://stream.example.org/late.m3u8", "Late");
        r.replace_stream(NOW + 9, search, &found, "Late", "", &[], None)
    }

    fn map_to(r: &mut Runtime, game: &str) {
        let game_id = Some(game.into());
        let res = r.command(NOW + 4, Command::MapTile { tile: 0, game_id });
        assert!(res.ok, "{res:?}");
    }

    /// The game and the source on tile 0, and how many streams are saved.
    fn tile0(r: &mut Runtime) -> (Option<String>, String, usize) {
        let snap = r.tick(NOW + 10);
        let t = snap.tiles.iter().find(|t| t.index == 0).unwrap();
        let source = t.source.as_ref().unwrap().id.clone();
        (t.game_id.clone(), source, r.source_count())
    }

    #[test]
    fn a_found_stream_goes_on_a_tile_that_has_not_changed() {
        let (mut r, d, search) = searching("late-same");
        assert_eq!(found_late(&mut r, &search), Ok(0));
        let (game, source, saved) = tile0(&mut r);
        assert_eq!((game.as_deref(), saved), (Some("g"), 4));
        assert_ne!(source, "src-1");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_found_stream_is_dropped_when_the_tile_has_another_game() {
        let (mut r, d, search) = searching("late-game");
        r.assign_source(NOW + 3, 0, Some("src-2")).unwrap();
        map_to(&mut r, "other");
        let before = tile0(&mut r);
        assert_eq!(before, (Some("other".into()), "src-2".into(), 3));
        assert_eq!(found_late(&mut r, &search), Err(TILE_CHANGED.into()));
        assert_eq!(tile0(&mut r), before, "and the stream found is not saved");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_found_stream_is_dropped_when_only_the_game_or_only_the_stream_changed() {
        // Mapped to another game with the stream it had.
        let (mut r, d, search) = searching("late-map");
        map_to(&mut r, "other");
        assert_eq!(found_late(&mut r, &search), Err(TILE_CHANGED.into()));
        assert_eq!(tile0(&mut r).1, "src-1");
        let _ = std::fs::remove_dir_all(d);
        // The user chose another stream of the same game.
        let (mut r, d, search) = searching("late-choice");
        r.assign_source(NOW + 3, 0, Some("src-3")).unwrap();
        assert_eq!(found_late(&mut r, &search), Err(TILE_CHANGED.into()));
        assert_eq!(tile0(&mut r), (Some("g".into()), "src-3".into(), 3));
        // The tile was closed.
        r.assign_source(NOW + 11, 0, None).unwrap();
        assert_eq!(found_late(&mut r, &search), Err(TILE_CHANGED.into()));
        let _ = std::fs::remove_dir_all(d);
    }

    /// The engine matches a stream to its game by itself. The session only hears of it with a later
    /// command, so the page's word is not held against the session's.
    #[test]
    fn a_tile_is_compared_with_the_game_it_shows() {
        let (mut r, d) = ranked("late-session");
        let t = &mut r.stored.session.tiles[0];
        (t.game_id, t.matched_by) = (None, None);
        on_board(&mut r, vec![football("g", GameStatus::InProgress)]);
        r.remap_if_needed(NOW);
        assert_eq!(tile0(&mut r).0.as_deref(), Some("g"));
        assert_eq!(r.stored.session.tiles[0].game_id, None);
        assert_eq!(r.still_shows(0, &was(Some("g"), "src-1")), Ok(()));
        // A tile that had no game yet is known by its stream alone.
        assert_eq!(r.still_shows(0, &was(None, "src-1")), Ok(()));
        for changed in [was(Some("other"), "src-1"), was(Some("g"), "src-2")] {
            let res = r.still_shows(0, &changed);
            assert_eq!(res, Err(TILE_CHANGED.into()), "{changed:?}");
        }
        assert!(r.still_shows(5, &was(None, "src-1")).is_err());
        // The search is for that game too, and starts without a word from the session.
        let addon = "https://addons.example.net/manifest.json";
        save_addon(&mut r, NOW + 1, "Example", addon);
        let search = r.another_search(NOW + 2, 0).unwrap();
        assert_eq!(search.was, was(Some("g"), "src-1"));
        assert!(search.skip.iter().any(|u| u.contains("a.example.org")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn the_page_says_what_a_tile_showed() {
        let read = |json: &str| serde_json::from_str::<TileWas>(json).unwrap();
        let both = r#"{"gameId":"g","sourceId":"src-1"}"#;
        assert_eq!(read(both), was(Some("g"), "src-1"));
        let no_game = r#"{"gameId":null,"sourceId":"src-1"}"#;
        assert_eq!(read(no_game), was(None, "src-1"));
    }

    #[test]
    fn a_watch_never_brings_back_an_addon_the_user_removed() {
        // Dec 9 audit E5: the add-on is removed while Watch is still fetching.
        let (mut r, d) = rt("watch-removed-addon");
        let b = "https://b.example.net/manifest.json";
        save_addon(&mut r, NOW, "B", b);
        let b_id = r.sources().entries[0].id.clone();
        r.remove_entry(NOW + 1, &b_id).unwrap();
        let sources = r.stored.session.sources.sources.len();
        let err = r
            .open_fetched(
                NOW + 2,
                "Example Sports 1",
                "",
                &stream("https://stream.example.org/from-b.m3u8", "B"),
                &[stream("https://stream.example.org/from-b-2.m3u8", "B2")],
                false,
                Some(b),
            )
            .unwrap_err();
        assert_eq!(err.to_string(), "That add-on was removed");
        assert!(r.stored.session.sources.addon_entry(b).is_none());
        assert_eq!(r.stored.session.sources.sources.len(), sources);
        // Watch channel with an address that was never saved adds no entry and no stream.
        let entries = r.sources().entries.len();
        assert!(r
            .open_fetched(
                NOW + 3,
                "Example News",
                "",
                &stream("https://stream.example.org/c.m3u8", "C"),
                &[],
                true,
                Some("https://c.example.net/manifest.json"),
            )
            .is_err());
        assert_eq!(r.sources().entries.len(), entries);
        assert_eq!(r.stored.session.sources.sources.len(), sources);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn check_all_goes_on_past_an_entry_removed_mid_run() {
        // Dec 8 audit E5: the run stopped with an error at the removed entry.
        let (mut r, d) = rt("check-all-gone");
        let ids: Vec<String> = (1..=3)
            .map(|i| {
                r.stored
                    .session
                    .sources
                    .add_stream_link(
                        &format!("Link {i}"),
                        &format!("https://s{i}.example.org/live.m3u8"),
                        "",
                        &[],
                    )
                    .unwrap()
            })
            .collect();
        let ok = endzone_core::sources::check::Verdict {
            ok: true,
            reason: "Plays".into(),
            next_step: String::new(),
        };
        r.record_check_in_run(NOW, &ids[0], &ok, None).unwrap();
        r.remove_entry(NOW, &ids[1]).unwrap();
        r.record_check_in_run(NOW, &ids[1], &ok, None).unwrap();
        r.record_check_in_run(NOW, &ids[2], &ok, None).unwrap();
        let list = &r.stored.session.sources;
        for id in [&ids[0], &ids[2]] {
            assert_eq!(
                list.entry(id).unwrap().status,
                endzone_core::sources::entries::EntryStatus::Working,
                "{id}"
            );
        }
        assert!(r.record_check(NOW, &ids[1], &ok, None).is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_full_source_list_leaves_no_orphan_stream() {
        let (mut r, d) = rt("addon-full");
        for i in 0..endzone_core::sources::entries::MAX_ENTRIES {
            let _ = r.stored.session.sources.add_stream_link(
                &format!("Link {i}"),
                &format!("https://s{i}.example.org/live.m3u8"),
                "",
                &[],
            );
        }
        let sources = r.stored.session.sources.sources.len();
        assert!(r
            .add_addon_stream(
                NOW,
                &stream("https://stream.example.org/new.m3u8", "New"),
                "Example Sports 1",
                "",
                &[],
                false,
                Some("https://new.example.net/manifest.json"),
            )
            .is_err());
        assert_eq!(r.stored.session.sources.sources.len(), sources);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn saving_a_playlist_only_saves() {
        let (mut r, d) = rt("save-playlist");
        let text = "#EXTM3U\n#EXTINF:-1 group-title=\"Sports\",Example Sports 1\nhttps://a.example.com/1.m3u8\n#EXTINF:-1,Example News\nhttps://a.example.com/n.m3u8\n";
        let st = r
            .save_source(
                NOW,
                &SaveRequest {
                    kind: Some(endzone_core::sources::detect::DetectedKind::M3uText),
                    text: text.into(),
                    name: "My list".into(),
                    groups_off: vec!["Sports".into()],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(st.entries.len(), 1);
        assert_eq!(st.entries[0].channel_count, 2);
        assert_eq!(
            st.entries[0].hidden_count, 1,
            "the group switched off in the preview"
        );
        assert!(st.tiles.is_empty(), "no tile");
        assert!(r.watched.is_empty(), "no hold");
        assert!(r.is_demo(), "nothing plays");
        // A playlist address must be read first unless the user chooses Save anyway.
        let req = SaveRequest {
            kind: Some(endzone_core::sources::detect::DetectedKind::PlaylistUrl),
            address: "https://lists.example.com/list.m3u".into(),
            ..Default::default()
        };
        assert!(r.save_source(NOW, &req).is_err());
        let st = r
            .save_source(
                NOW,
                &SaveRequest {
                    force: true,
                    failed_reason: "lists.example.com didn't answer.".into(),
                    ..req
                },
            )
            .unwrap();
        let saved = &st.entries[1];
        assert_eq!(
            saved.status,
            endzone_core::sources::entries::StatusView::Failing
        );
        assert!(saved.reason.contains("didn't answer"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn refresh_entry_stores_a_new_token_on_the_same_channel() {
        let (mut r, d) = rt("refresh-token");
        let text = "#EXTM3U\n#EXTINF:-1,Example Sports 1\nhttps://a.example.com/1.m3u8?token=old\n";
        r.save_source(
            NOW,
            &SaveRequest {
                kind: Some(endzone_core::sources::detect::DetectedKind::M3uText),
                text: text.into(),
                name: "List".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let eid = r.sources().entries[0].id.clone();
        let sid = r.stored.session.sources.entry(&eid).unwrap().channels[0].clone();
        r.failover.insert(
            sid.clone(),
            vec![stream("https://mirror.example.com/1.m3u8", "Mirror")],
        );
        r.refresh_entry(
            NOW + 1,
            &eid,
            &[Channel {
                number: None,
                name: "Example Sports 1".into(),
                url: "https://a.example.com/1.m3u8?token=new".into(),
                hd: false,
                drm: false,
                group: None,
                headers: vec![],
            }],
            0,
        )
        .unwrap();
        let (url, _) = r.test_target(&sid).unwrap();
        assert_eq!(url, "https://a.example.com/1.m3u8?token=new");
        assert!(
            !r.failover.contains_key(&sid),
            "the failover list for the old address is dropped"
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_older_settings_file_loads_into_entries() {
        let d = std::env::temp_dir().join(format!("endzone-rt-migrate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let store = Store::new(&d);
        let mut old = Stored::default();
        old.session.sources.add(
            "HLS stream URL · a.example.org".into(),
            SourceKind::StreamUrl {
                url: "https://a.example.org/a.m3u8".into(),
                headers: vec![],
            },
            Some("Ch 4".into()),
            "HLS stream URL",
        );
        old.prefs.saved_addons.push(session::SavedAddon {
            name: "Example".into(),
            url: "https://addons.example.net/manifest.json".into(),
        });
        store.save(&old).unwrap();
        let r = Runtime::new(Store::new(&d), NOW);
        let st = r.sources();
        assert_eq!(st.sources.len(), 1);
        assert_eq!(st.entries.len(), 2);
        assert_eq!(
            r.stored.prefs.saved_addons.len(),
            1,
            "the add-on list is kept"
        );
        assert_eq!(
            r.addon_manifest_urls(),
            vec!["https://addons.example.net/manifest.json"]
        );
        let _ = std::fs::remove_dir_all(d);
    }

    pub(super) fn espn_live(name: &str) -> (Runtime, PathBuf) {
        let (mut r, d) = rt(name);
        r.save_settings(
            NOW,
            &serde_json::json!({
                "dataAdapter": "espn",
                "espnPersonalUseAck": true,
                "espnSportPaths": [
                    { "sport": "pro_basketball", "path": "basketball/pro" },
                    { "sport": "hockey", "path": "hockey/pro" },
                ],
            }),
        )
        .unwrap();
        (r, d)
    }

    fn on_board(r: &mut Runtime, games: Vec<Game>) {
        let Mode::Live { engine, .. } = &mut r.mode else {
            panic!("expected a live engine");
        };
        engine.ingest_scoreboard(NOW, games);
    }

    /// The job reads today's board of this sport.
    fn is_board(job: &Job, sport: Sport) -> bool {
        matches!(&job.kind, JobKind::Data(PollTarget::Scoreboard(b)) if *b == Board::of(sport))
    }

    fn with_sport(id: &str, sport: Sport, status: GameStatus) -> Game {
        let mut g = football(id, status);
        g.sport = sport;
        g
    }

    fn detail_jobs(jobs: &[Job]) -> Vec<String> {
        jobs.iter()
            .filter_map(|j| match &j.kind {
                JobKind::Detail { game_id } => Some(game_id.clone()),
                _ => None,
            })
            .collect()
    }

    /// ez-035: no stream is looked up, reused or replaced before the scheduled start. From the
    /// start on it works as before, whether or not the feed has moved on from "scheduled".
    #[test]
    fn no_stream_opens_before_the_scheduled_start() {
        let start = NOW + 3_600_000;
        let (mut r, d) = espn_live("before-start");
        save_addon(
            &mut r,
            NOW,
            "Example",
            "https://addons.example.net/manifest.json",
        );
        let mut g = football("g", GameStatus::Scheduled);
        g.period = 0;
        g.starts_at = Some(start);
        let mut tbd = football("tbd", GameStatus::Scheduled);
        tbd.period = 0;
        tbd.home.name = "Lakeshire".into();
        tbd.home.abbr = "LKS".into();
        tbd.away.name = "Ember Ridge".into();
        tbd.away.abbr = "ERU".into();
        on_board(&mut r, vec![g.clone(), tbd]);
        let blocked = Some(NOT_STARTED.to_string());

        assert_eq!(r.watch_step(NOW, "g").err(), blocked);
        assert_eq!(r.watch_step(start - 1, "g").err(), blocked);
        assert!(matches!(
            r.watch_step(start, "g"),
            Ok(WatchStep::Search { .. })
        ));
        // No start time in the feed: nothing says it is too early.
        assert!(matches!(
            r.watch_step(NOW, "tbd"),
            Ok(WatchStep::Search { .. })
        ));

        // A stream saved for it already, then one that is on a tile.
        let a = stream("https://stream.example.org/a.m3u8", "A");
        let id = r
            .save_addon_stream(&a, "Coldwater Tech at Ironwood State", "", &[], false, None)
            .unwrap();
        assert_eq!(r.watch_step(NOW, "g").err(), blocked);
        assert!(matches!(
            r.watch_step(start, "g"),
            Ok(WatchStep::Saved(s)) if s == id
        ));
        let tile = r.assign_saved(start, &id).unwrap();
        let t = r.stored.session.tiles.iter_mut().find(|t| t.index == tile);
        t.unwrap().game_id = Some("g".into());
        assert_eq!(r.another_search(NOW, tile).err(), blocked);
        assert!(r.another_search(start, tile).is_ok());

        // In play ahead of its listed time: the feed wins.
        g.status = GameStatus::InProgress;
        g.period = 1;
        on_board(&mut r, vec![g]);
        assert!(r.watch_step(NOW, "g").is_ok());
        let _ = std::fs::remove_dir_all(d);
    }

    // ---- A fight card (ez-038) ----

    const SOON: (&str, &str) = ("STATUS_SCHEDULED", "pre");
    const ON: (&str, &str) = ("STATUS_IN_PROGRESS", "in");
    const OVER: (&str, &str) = ("STATUS_FINAL", "post");

    /// A UFC card of two bouts in these states, read from a board as the feed sends it.
    fn fight_card(start: Millis, first: (&str, &str), second: (&str, &str)) -> Game {
        let bout = |id: &str, names: [&str; 2], status: (&str, &str)| {
            let side = |i: usize| {
                serde_json::json!({
                    "id": format!("{id}{i}"), "order": i + 1,
                    "athlete": {"displayName": names[i],
                                "flag": {"href": "https://cdn.example.org/flag.png"}}
                })
            };
            serde_json::json!({
                "id": id, "competitors": [side(0), side(1)],
                "status": {"period": 1, "clock": 60,
                           "type": {"name": status.0, "state": status.1}}
            })
        };
        let board = serde_json::json!({
            "leagues": [{"slug": "ufc"}],
            "events": [{
                "id": "card", "name": "UFC 900: Alder vs. Birch",
                "competitions": [
                    bout("b1", ["Al Cedar", "Bo Dogwood"], first),
                    bout("b2", ["Cy Alder", "Di Birch"], second),
                ]
            }]
        });
        let mut games = EspnAdapter::new(true)
            .parse_scoreboard_for(&board.to_string(), Sport::Mma)
            .unwrap();
        let mut g = games.remove(0);
        g.starts_at = Some(start);
        g
    }

    #[test]
    fn a_card_opens_at_card_start_or_with_an_early_first_bout() {
        let start = NOW + 3_600_000;
        let (mut r, d) = espn_live("card-start");
        save_addon(
            &mut r,
            NOW,
            "Example",
            "https://addons.example.net/manifest.json",
        );
        on_board(&mut r, vec![fight_card(start, SOON, SOON)]);
        let blocked = Some(NOT_STARTED.to_string());
        assert_eq!(r.watch_step(start - 1, "card").err(), blocked);
        assert!(matches!(
            r.watch_step(start, "card"),
            Ok(WatchStep::Search { .. })
        ));
        // One bout ahead of the listed time opens the whole card, and so does one that is over.
        for first in [ON, OVER] {
            on_board(&mut r, vec![fight_card(start, first, SOON)]);
            assert!(r.watch_step(NOW, "card").is_ok(), "{first:?}");
        }
        // The host has no page for a card, so none is asked for.
        assert!(r.game_detail(NOW, "card").is_none());
        assert!(detail_jobs(&r.due_jobs(NOW)).is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    fn card_board(r: &mut Runtime, at: Millis, first: (&str, &str), second: (&str, &str)) {
        let Mode::Live { engine, .. } = &mut r.mode else {
            panic!("expected a live engine");
        };
        engine.ingest_scoreboard(at, vec![fight_card(NOW, first, second)]);
    }

    /// The first bout is on, and a saved stream named after the card has opened by itself.
    fn card_on_a_tile(name: &str) -> (Runtime, PathBuf) {
        let (mut r, d) = espn_live(name);
        r.add_stream_url(
            NOW,
            "https://stream.example.org/card.m3u8",
            Some("UFC 900: Alder vs. Birch".into()),
        )
        .unwrap();
        card_board(&mut r, NOW, ON, SOON);
        // It opens in the first tick. The second one sees it live on its tile.
        assert!(card_is_up(&mut r, NOW + 1_000) && card_is_up(&mut r, NOW + 1_500));
        assert!(r.watched.is_empty(), "nobody pressed Watch");
        (r, d)
    }

    /// A tick, and whether the card has a tile after it.
    fn card_is_up(r: &mut Runtime, at: Millis) -> bool {
        let snap = r.tick(at);
        snap.tiles
            .iter()
            .any(|t| t.game_id.as_deref() == Some("card") && t.source.is_some())
    }

    #[test]
    fn between_bouts_a_tile_shows_the_finish_then_leaves_until_the_next_one() {
        let (mut r, d) = card_on_a_tile("card-tile");
        let end = NOW + 60_000;
        card_board(&mut r, end, OVER, SOON);
        assert!(card_is_up(&mut r, end));
        assert!(card_is_up(&mut r, end + 29_000), "the finish and a replay");
        assert!(
            !card_is_up(&mut r, end + 30_000),
            "off the grid for the gap"
        );
        assert!(!card_is_up(&mut r, end + 600_000));
        card_board(&mut r, end + 900_000, OVER, ON);
        assert!(card_is_up(&mut r, end + 901_000), "back for the next bout");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_card_that_closed_is_named_by_its_main_event() {
        let (mut r, d) = card_on_a_tile("card-closed");
        // No picture is read here, and a decoded stream waits for its picture to end.
        for t in &mut r.stored.session.tiles {
            t.detection = DetectionMode::DataOnly;
        }
        r.refresh_tiles();
        card_board(&mut r, NOW + 2_000, OVER, OVER);
        assert!(card_is_up(&mut r, NOW + 40_000));
        let snap = r.tick(NOW + 40_000 + 60_000);
        let toasts: Vec<&str> = snap.toasts.iter().map(|t| t.text.as_str()).collect();
        assert!(
            toasts.contains(&"Final closed · Alder vs. Birch"),
            "{toasts:?}"
        );
        let _ = std::fs::remove_dir_all(d);
    }

    /// The webview may only load the shell's own copies (CSP), so no remote flag reaches it.
    #[test]
    fn a_fighters_flag_is_a_cached_copy_like_a_team_logo() {
        use crate::logos::{Fetched, Fetcher, LogoCache};
        struct Png;
        impl Fetcher for Png {
            fn fetch(&self, _: &str) -> Result<Fetched, String> {
                Ok(Fetched {
                    content_type: Some("image/png".into()),
                    body: b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec(),
                })
            }
        }
        let (mut r, d) = espn_live("card-flags");
        on_board(&mut r, vec![fight_card(NOW, ON, SOON)]);
        let cache = LogoCache::new(d.join("logos"), Arc::new(Png));
        let flags = |r: &mut Runtime, at: Millis| -> Vec<Option<String>> {
            let mut snap = Arc::unwrap_or_clone(r.tick(at));
            cache.rewrite(&mut snap.games, at);
            let game = snap.games.remove(0);
            let bouts = game.fight_card.iter().flat_map(|card| &card.bouts);
            bouts
                .flat_map(|b| b.fighters.iter().map(|f| f.flag.clone()))
                .chain([game.home.logo.clone(), game.away.logo.clone()])
                .collect()
        };
        assert!(flags(&mut r, NOW + 1_000).iter().all(Option::is_none));
        assert!(cache.process_one(NOW + 1_500), "queued");
        assert!(!cache.process_one(NOW + 1_500), "one country, one download");
        let cached = flags(&mut r, NOW + 2_000);
        assert_eq!(cached.len(), 6);
        assert!(cached
            .iter()
            .flatten()
            .all(|u| u.starts_with("ezlogo") || u.starts_with("http://ezlogo.localhost")));
        assert!(cached.iter().all(Option::is_some));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_starred_fighter_is_looked_for_by_full_name_in_the_news() {
        let (mut r, d) = rt("card-news");
        let star = |id: &str, name: &str, abbr: &str, sport: &str| session::FavoriteTeam {
            id: id.into(),
            name: name.into(),
            abbr: abbr.into(),
            sport: sport.into(),
        };
        r.stored.prefs.favorite_teams = vec![
            star("b20", "Cy Alder", "Alder", "mma"),
            star("9", "Lakeshire", "LKS", "hockey"),
        ];
        let abbrs: Vec<String> = r.favourite_teams().into_iter().map(|t| t.abbr).collect();
        assert_eq!(abbrs, ["Cy Alder", "LKS"]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn detail_is_demand_driven_for_non_football() {
        let (mut r, d) = espn_live("detail-demand");
        on_board(
            &mut r,
            vec![
                football("fb", GameStatus::InProgress),
                with_sport("bb", Sport::Basketball, GameStatus::InProgress),
                with_sport("sc", Sport::Soccer, GameStatus::InProgress),
            ],
        );
        assert!(r.game_detail(NOW, "fb").is_none());
        assert!(
            detail_jobs(&r.due_jobs(NOW)).is_empty(),
            "football comes from the plays fetch"
        );
        // Every sport has a game page (ez-023), so soccer asks for its summary too.
        assert!(r.game_detail(NOW, "sc").is_none());
        assert_eq!(detail_jobs(&r.due_jobs(NOW)), vec!["sc".to_string()]);
        assert!(r.game_detail(NOW, "bb").is_none());
        let jobs = r.due_jobs(NOW);
        assert_eq!(detail_jobs(&jobs), vec!["bb".to_string()]);
        assert!(jobs
            .iter()
            .any(|j| j.request.url.contains("summary?event=bb")));
        assert!(detail_jobs(&r.due_jobs(NOW + 59_000)).is_empty());
        assert_eq!(
            detail_jobs(&r.due_jobs(NOW + 60_000)),
            vec!["bb".to_string()]
        );

        let (mut phone, dp) = espn_live("detail-phone");
        phone.detail_on_phone = true;
        on_board(
            &mut phone,
            vec![with_sport("bb", Sport::Basketball, GameStatus::InProgress)],
        );
        phone.game_detail(NOW, "bb");
        assert_eq!(detail_jobs(&phone.due_jobs(NOW)), vec!["bb".to_string()]);
        assert!(detail_jobs(&phone.due_jobs(NOW + 119_000)).is_empty());
        assert_eq!(
            detail_jobs(&phone.due_jobs(NOW + 120_000)),
            vec!["bb".to_string()]
        );

        let (mut metered, dm) = espn_live("detail-metered");
        metered.schedule_policy.metered = true;
        metered.schedule_policy.background = true;
        on_board(
            &mut metered,
            vec![with_sport("bb", Sport::Basketball, GameStatus::InProgress)],
        );
        metered.game_detail(NOW, "bb");
        assert!(
            detail_jobs(&metered.due_jobs(NOW)).is_empty(),
            "metered and backgrounded stays quiet"
        );
        metered.schedule_policy.background = false;
        assert_eq!(detail_jobs(&metered.due_jobs(NOW)), vec!["bb".to_string()]);
        // The panel stays open, so the UI renews the 150 s lease inside the 180 s gap.
        metered.game_detail(NOW + 60_000, "bb");
        assert!(detail_jobs(&metered.due_jobs(NOW + 179_000)).is_empty());
        assert_eq!(
            detail_jobs(&metered.due_jobs(NOW + 180_000)),
            vec!["bb".to_string()]
        );
        let _ = std::fs::remove_dir_all(d);
        let _ = std::fs::remove_dir_all(dp);
        let _ = std::fs::remove_dir_all(dm);
    }

    #[test]
    fn detail_lease_expires() {
        let (mut r, d) = espn_live("detail-lease");
        on_board(
            &mut r,
            vec![with_sport("bb", Sport::Basketball, GameStatus::InProgress)],
        );
        r.game_detail(NOW, "bb");
        assert_eq!(detail_jobs(&r.due_jobs(NOW)), vec!["bb".to_string()]);
        assert!(
            detail_jobs(&r.due_jobs(NOW + 150_000)).is_empty(),
            "the lease ends at 150 s when the panel stops renewing"
        );
        // On metered data the panel has to ask again after its lease ran out.
        r.schedule_policy.metered = true;
        assert!(detail_jobs(&r.due_jobs(NOW + 400_000)).is_empty());
        r.game_detail(NOW + 400_000, "bb");
        assert_eq!(
            detail_jobs(&r.due_jobs(NOW + 400_000)),
            vec!["bb".to_string()]
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn detail_never_fetched_without_an_acknowledged_espn_adapter() {
        let (mut r, d) = rt("detail-gate");
        assert!(r.game_detail(NOW, "bb").is_none());
        assert!(detail_jobs(&r.due_jobs(NOW)).is_empty());
        assert!(r
            .save_settings(NOW, &serde_json::json!({"dataAdapter": "espn"}))
            .is_err());
        assert!(detail_jobs(&r.due_jobs(NOW)).is_empty());
        // Streams only: live, but no data adapter.
        r.add_stream_url(NOW, "https://stream.example.org/a.m3u8", None)
            .unwrap();
        r.assign_saved(NOW, "src-1").unwrap();
        assert!(!r.is_demo());
        on_board(
            &mut r,
            vec![with_sport("bb", Sport::Basketball, GameStatus::InProgress)],
        );
        assert!(r.game_detail(NOW, "bb").is_none());
        assert!(detail_jobs(&r.due_jobs(NOW)).is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn final_detail_fetched_once() {
        let (mut r, d) = espn_live("detail-final");
        on_board(
            &mut r,
            vec![with_sport("bb", Sport::Basketball, GameStatus::Final)],
        );
        r.game_detail(NOW, "bb");
        let job = r
            .due_jobs(NOW)
            .into_iter()
            .find(|j| matches!(j.kind, JobKind::Detail { .. }))
            .expect("the first summary");
        r.ingest(
            NOW,
            &job,
            Ok(
                include_str!("../../crates/endzone-core/fixtures/espn/synthetic-no-leaders.json")
                    .to_string(),
            ),
        );
        assert!(
            detail_jobs(&r.due_jobs(NOW + 60_000)).is_empty(),
            "a final summary is not fetched again"
        );
        assert!(r.game_detail(NOW + 60_000, "bb").is_some());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn one_lease_at_a_time() {
        let (mut r, d) = espn_live("detail-one");
        on_board(
            &mut r,
            vec![
                with_sport("bb", Sport::Basketball, GameStatus::InProgress),
                with_sport("sc", Sport::Soccer, GameStatus::InProgress),
            ],
        );
        r.game_detail(NOW, "bb");
        r.game_detail(NOW, "sc");
        assert_eq!(detail_jobs(&r.due_jobs(NOW)), vec!["sc".to_string()]);
        let _ = std::fs::remove_dir_all(d);
    }

    fn summary_job(jobs: Vec<Job>) -> Job {
        jobs.into_iter()
            .find(|j| matches!(j.kind, JobKind::Detail { .. }))
            .expect("a summary job")
    }

    #[test]
    fn a_pregame_page_asks_every_ten_minutes_until_the_start() {
        let pre = include_str!("../../crates/endzone-core/fixtures/espn/pregame-basketball.json");
        let (mut r, d) = espn_live("detail-pregame");
        let game = |status| with_sport("bb", Sport::Basketball, status);
        on_board(&mut r, vec![game(GameStatus::Scheduled)]);
        assert!(r.game_detail(NOW, "bb").is_none());
        let job = summary_job(r.due_jobs(NOW));
        // A failed fetch is asked for again at the usual pace.
        let failed = FetchFailure::Server {
            host: "stats.example".into(),
            status: 500,
        };
        r.ingest(NOW, &job, Err(failed));
        r.game_detail(NOW + 60_000, "bb");
        let job = summary_job(r.due_jobs(NOW + 60_000));
        r.ingest(NOW + 60_000, &job, Ok(pre.to_string()));
        let page = r.game_detail(NOW + 60_000, "bb").unwrap();
        assert!(page.team_stats.is_empty() && page.matchup.is_some());
        let mut t = NOW + 60_000;
        while t < NOW + 60_000 + 9 * 60_000 {
            t += 60_000;
            r.game_detail(t, "bb");
            assert!(detail_jobs(&r.due_jobs(t)).is_empty(), "quiet at {t}");
        }
        t += 60_000;
        r.game_detail(t, "bb");
        let job = summary_job(r.due_jobs(t));
        r.ingest(t, &job, Ok(pre.to_string()));
        // Tip-off: the pregame summary is stale, so the live pace applies at once.
        on_board(&mut r, vec![game(GameStatus::InProgress)]);
        r.game_detail(t + 60_000, "bb");
        assert_eq!(detail_jobs(&r.due_jobs(t + 60_000)), vec!["bb".to_string()]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn going_back_to_a_page_does_not_ask_early() {
        let (mut r, d) = espn_live("detail-return");
        on_board(
            &mut r,
            vec![
                with_sport("bb", Sport::Basketball, GameStatus::InProgress),
                with_sport("sc", Sport::Soccer, GameStatus::InProgress),
            ],
        );
        r.game_detail(NOW, "bb");
        assert_eq!(detail_jobs(&r.due_jobs(NOW)), vec!["bb".to_string()]);
        r.game_detail(NOW + 5_000, "sc");
        assert_eq!(
            detail_jobs(&r.due_jobs(NOW + 5_000)),
            vec!["sc".to_string()]
        );
        r.game_detail(NOW + 10_000, "bb");
        assert!(detail_jobs(&r.due_jobs(NOW + 10_000)).is_empty());
        assert_eq!(
            detail_jobs(&r.due_jobs(NOW + 60_000)),
            vec!["bb".to_string()]
        );
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_football_page_asks_only_when_the_plays_poll_does_not_cover_it() {
        let (mut r, d) = espn_live("detail-football");
        on_board(&mut r, vec![football("fb", GameStatus::Scheduled)]);
        r.game_detail(NOW, "fb");
        assert_eq!(
            detail_jobs(&r.due_jobs(NOW)),
            vec!["fb".to_string()],
            "no plays are polled before kickoff"
        );
        // Live, the plays poll fetches the same body, so the page adds nothing.
        on_board(&mut r, vec![football("fb", GameStatus::InProgress)]);
        let mut t = NOW + 60_000;
        while t < NOW + 6 * 60_000 {
            r.game_detail(t, "fb");
            assert!(detail_jobs(&r.due_jobs(t)).is_empty(), "covered at {t}");
            t += 10_000;
        }
        let _ = std::fs::remove_dir_all(d);
    }

    /// ez-059: the director reads a close hockey game's summary for who is on the ice. The page reads
    /// the same body, so one request serves both. In any other game the page asks for itself.
    #[test]
    fn a_hockey_page_shares_a_close_games_summary_and_asks_itself_otherwise() {
        let (mut r, d) = espn_live("detail-hockey");
        let hockey = |home_score| {
            let mut g = with_sport("hk", Sport::Hockey, GameStatus::InProgress);
            (g.home_score, g.away_score) = (home_score, 1);
            g
        };
        let list = |jobs: Vec<Job>| {
            jobs.into_iter()
                .find(|j| matches!(&j.kind, JobKind::Data(PollTarget::Plays(id)) if id == "hk"))
        };
        on_board(&mut r, vec![hockey(4)]);
        r.game_detail(NOW, "hk");
        let jobs = r.due_jobs(NOW);
        assert_eq!(detail_jobs(&jobs), vec!["hk".to_string()]);
        assert!(list(jobs).is_none());

        on_board(&mut r, vec![hockey(2)]);
        assert!(r.game_detail(NOW + 60_000, "hk").is_none());
        let jobs = r.due_jobs(NOW + 60_000);
        assert!(
            detail_jobs(&jobs).is_empty(),
            "the director's request covers it"
        );
        let job = list(jobs).expect("the summary");
        let body = include_str!(
            "../../crates/endzone-core/fixtures/espn/recorded/summary-detail-hockey.json"
        );
        r.ingest(NOW + 60_000, &job, Ok(body.to_string()));
        let page = r.game_detail(NOW + 60_000, "hk").expect("the page");
        assert!(!page.team_stats.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn note_meter_sets_the_phone_policy() {
        let (mut r, d) = espn_live("meter-note");
        assert!(r.meter_refresh_due(1));
        r.note_meter(5_000, true, false);
        assert!(r.schedule_policy.metered);
        assert!(!r.schedule_policy.background);
        assert!(r.detail_on_phone);
        assert!(!r.meter_refresh_due(5_000 + 59_000));
        assert!(r.meter_refresh_due(5_000 + 60_000));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_failed_meter_reading_assumes_metered_and_waits() {
        // Dec 10 audit E13: a plugin error left the desktop default and retried every loop.
        let (mut r, d) = espn_live("meter-fail");
        assert!(!r.schedule_policy.metered);
        r.note_meter_failed(5_000);
        assert!(r.schedule_policy.metered);
        assert!(!r.meter_refresh_due(5_000 + 59_000));
        assert!(r.meter_refresh_due(5_000 + 60_000));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn starred_teams_are_found_in_the_league_lists_by_sport() {
        use endzone_core::session::FavoriteTeam;
        let entry = |id: &str, sport: Sport| CatalogTeam {
            id: id.into(),
            name: format!("Team {id}"),
            abbr: "TM".into(),
            sport,
            color: "#123456".into(),
            logo: Some(format!("https://cdn.example.org/{id}.png")),
            location: String::new(),
            mascot: String::new(),
        };
        let catalog = vec![
            entry("7", Sport::Hockey),
            entry("7", Sport::CollegeFootball),
            entry("8", Sport::Baseball),
        ];
        let fav = |id: &str, sport: &str| FavoriteTeam {
            id: id.into(),
            name: String::new(),
            abbr: String::new(),
            sport: sport.into(),
        };
        let found = starred_in(
            &catalog,
            &[
                fav("7", "college_football"),
                fav("8", ""),
                fav("9", "hockey"),
            ],
        );
        assert_eq!(found.len(), 2, "a star not in the lists is skipped");
        assert_eq!(
            (found[0].id.as_str(), found[0].sport),
            ("7", Sport::CollegeFootball)
        );
        assert_eq!(found[1].id, "8", "a star with no sport matches by id");
    }
}
