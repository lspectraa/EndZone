//! EndZone Tauri shell. Commands, events, settings store and the polling loop.
//! All decision logic lives in `endzone-core`; this file only wires it to the webview.

#[cfg(target_os = "android")]
mod android_ca;
mod android_update;
mod fullscreen_win;
mod gamepad;
mod imgcache;
mod keep_awake;
mod logos;
mod meter;
mod mobile;
mod net;
mod ocr;
mod outbox;
mod runtime;
mod settings;
mod startup;
mod window_away;

use endzone_core::clips::{self, ClipAddress, ClipSourceCheck, ClipSourceStatus};
use endzone_core::display::{self, DisplayMode, GameModeInfo, LaunchFlags};
use endzone_core::engine::{Command, CommandResult, UiSnapshot};
use endzone_core::health::FetchFailure;
use endzone_core::http::{CallKind, Header, HttpRequest};
use endzone_core::model::Millis;
use endzone_core::session::SourcesState;
use endzone_core::sources::addon::{self, AddonClient, CatalogDecl, HandlingLine, StreamTriage};
use endzone_core::sources::check;
use endzone_core::sources::detect;
use endzone_core::sources::entries::{ChannelView, EntryKind, FoundStream};
use endzone_core::sources::lineup::{self, Channel};
use endzone_core::sources::url::{parse_http_url, MAX_URL_LEN};
use fullscreen_win::window_mode;
use keep_awake::keep_awake;
use outbox::{Outbox, Whole};
use runtime::Runtime;
use serde::Serialize;
use settings::{SecretKind, SettingsView};
use std::collections::BTreeSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

/// Largest M3U text accepted from the UI.
const MAX_M3U: usize = 2 * 1024 * 1024;
/// Longest id / name string accepted from the UI (ids are short; names are capped again later).
const MAX_ARG: usize = 256;

/// Reject oversized string arguments from the webview before doing any work.
fn arg(s: &str, what: &str) -> Result<(), String> {
    if s.len() > MAX_ARG {
        Err(format!("That {what} is too long"))
    } else {
        Ok(())
    }
}

/// Refuse a change to a tile that no longer shows what the page saw there (ez-075). The caller keeps
/// `rt` locked until it has made the change. Without `was` the viewer asked for it.
fn unchanged(rt: &Runtime, tile: u8, was: Option<&runtime::TileWas>) -> Result<(), String> {
    let Some(was) = was else { return Ok(()) };
    arg(was.game_id.as_deref().unwrap_or(""), "game id")?;
    arg(was.source_id.as_deref().unwrap_or(""), "source id")?;
    rt.still_shows(tile, was)
}

#[derive(Clone)]
struct AppState {
    runtime: Arc<Mutex<Runtime>>,
    /// Tiles whose frame is being read. A second sample for that tile is skipped.
    reading: Arc<Mutex<BTreeSet<u8>>>,
    /// A stream-list prefetch is already walking the channel cache.
    prefetching: Arc<AtomicBool>,
    /// The channel list the prefetch thread should walk next. A newer list replaces
    /// one that has not been taken yet, so a second read is not dropped.
    prefetch_next: Arc<Mutex<Option<Vec<LinearChannel>>>>,
    /// Held while the add-on catalogs are walked for the channel list, so a second read
    /// waits and takes the stored list instead of walking them again.
    listing: Arc<Mutex<()>>,
    /// The snapshot the page has. Never locked together with `runtime`.
    outbox: Arc<Mutex<Outbox>>,
}

impl AppState {
    fn new(runtime: Runtime) -> Self {
        Self {
            runtime: Arc::new(Mutex::new(runtime)),
            reading: Arc::new(Mutex::new(BTreeSet::new())),
            prefetching: Arc::new(AtomicBool::new(false)),
            prefetch_next: Arc::new(Mutex::new(None)),
            listing: Arc::new(Mutex::new(())),
            outbox: Arc::default(),
        }
    }

    fn outbox(&self) -> MutexGuard<'_, Outbox> {
        self.outbox.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn lock(&self) -> MutexGuard<'_, Runtime> {
        self.runtime.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Apply a recognition result. Returns true when the frame should be skipped.
fn finish_frame(cmd: &mut Command, outcome: ocr::Outcome) -> bool {
    let Command::ObserveFrame { read, .. } = cmd else {
        return false;
    };
    match outcome {
        ocr::Outcome::Words(words) => {
            *read = Some(words);
            false
        }
        ocr::Outcome::Failed => true,
        ocr::Outcome::Unavailable => false,
    }
}

/// Reads the words on a frame. The fake in the tests checks the runtime lock is free.
#[cfg(test)]
trait FrameReader {
    fn read(&self, sample: &endzone_core::engine::OcrSample) -> ocr::Outcome;
}

/// Recognise before locking `runtime`.
#[cfg(test)]
fn read_frame(cmd: &mut Command, reader: &impl FrameReader) -> bool {
    let Command::ObserveFrame { ocr, .. } = cmd else {
        return false;
    };
    let Some(sample) = ocr.take() else {
        return false;
    };
    finish_frame(cmd, reader.read(&sample))
}

fn now_ms() -> Millis {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as Millis)
        .unwrap_or(0)
}

/// Run blocking network work off the main thread.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "Background task failed".to_string())?
}

// ---- engine ----

/// How often the webview asked for a snapshot (the smoke test checks the IPC path works under
/// the capability ACL and the CSP).
static UI_SNAPSHOT_CALLS: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
fn get_snapshot(state: State<'_, AppState>) -> Whole {
    UI_SNAPSHOT_CALLS.fetch_add(1, Ordering::Relaxed);
    let snap = state.lock().snapshot(now_ms());
    state.outbox().whole(snap)
}

/// Tell the page what changed since the last snapshot it was sent. The runtime must be unlocked.
fn send_snapshot(app: &AppHandle, state: &AppState, snap: Arc<UiSnapshot>) {
    let update = state.outbox().next(snap);
    let _ = app.emit("snapshot", &update);
}

#[tauri::command]
async fn engine_command(
    app: AppHandle,
    state: State<'_, AppState>,
    cmd: Command,
) -> Result<CommandResult, String> {
    if let Command::MapTile {
        game_id: Some(g), ..
    } = &cmd
    {
        if let Err(e) = arg(g, "game id") {
            return Ok(CommandResult {
                ok: false,
                message: Some(e),
                label: None,
            });
        }
    }
    let frame = matches!(cmd, Command::ObserveFrame { .. });
    let prepared = prepare_command(&state, cmd).await;
    let cmd = match prepared {
        Prepared::Ready(cmd) => cmd,
        Prepared::Busy => {
            return Ok(CommandResult {
                ok: true,
                message: None,
                label: None,
            });
        }
        Prepared::Unreadable => {
            let mut rt = state.lock();
            rt.tick(now_ms());
            let snap = frame_snapshot(&mut rt, None);
            drop(rt);
            if let Some(snap) = snap {
                send_snapshot(&app, &state, snap);
            }
            return Ok(CommandResult {
                ok: true,
                message: None,
                label: None,
            });
        }
    };
    let mut rt = state.lock();
    let ticks = rt.tick_count();
    let res = rt.command(now_ms(), cmd);
    let snap = if frame {
        frame_snapshot(&mut rt, Some(ticks))
    } else {
        Some(rt.snapshot(now_ms()))
    };
    drop(rt);
    if let Some(snap) = snap {
        send_snapshot(&app, &state, snap);
    }
    Ok(res)
}

/// The snapshot to send after a picture sample, if any (ez-006 PERF-4). A sample that came
/// early (no tick since `ticks_before`) sends nothing, and neither does one whose tick changed
/// nothing the viewer acts on: the polling loop sends the next snapshot within one pass (at
/// most 1 s). A break call, a mute, a cut or a toast from the sample goes out at once.
fn frame_snapshot(rt: &mut Runtime, ticks_before: Option<u64>) -> Option<Arc<UiSnapshot>> {
    let ticked = ticks_before.is_none_or(|n| rt.tick_count() != n);
    (ticked && rt.last_tick_decided()).then(|| rt.snapshot(now_ms()))
}

enum Prepared {
    Ready(Command),
    /// The system text engine could not read the frame.
    Unreadable,
    /// This tile already has a sample being read.
    Busy,
}

async fn prepare_command(state: &AppState, mut cmd: Command) -> Prepared {
    let tile = match &cmd {
        Command::ObserveFrame {
            tile, ocr: Some(_), ..
        } => *tile,
        _ => return Prepared::Ready(cmd),
    };
    // An early sample is dropped by the runtime before any text read. Check that
    // first, and do not hold the runtime lock across recognition.
    if !state.lock().frame_due(tile, now_ms()) {
        return Prepared::Ready(cmd);
    }
    {
        let mut reading = state.reading.lock().unwrap_or_else(|e| e.into_inner());
        if !reading.insert(tile) {
            return Prepared::Busy;
        }
    }
    let sample = match &mut cmd {
        Command::ObserveFrame { ocr, .. } => ocr.take(),
        _ => None,
    };
    let Some(sample) = sample else {
        state
            .reading
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&tile);
        return Prepared::Ready(cmd);
    };
    let outcome = tauri::async_runtime::spawn_blocking(move || ocr::recognize(&sample))
        .await
        .unwrap_or(ocr::Outcome::Failed);
    state
        .reading
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&tile);
    if finish_frame(&mut cmd, outcome) {
        Prepared::Unreadable
    } else {
        Prepared::Ready(cmd)
    }
}

// ---- settings ----

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> SettingsView {
    state.lock().settings()
}

#[tauri::command]
fn save_settings(
    state: State<'_, AppState>,
    patch: serde_json::Value,
) -> Result<SettingsView, String> {
    state.lock().save_settings(now_ms(), &patch)
}

// ---- display: Steam Deck Game Mode (ez-002) ----

/// Game Mode detection and the launch flags, read once at startup. Only `XDG_CURRENT_DESKTOP`,
/// `SteamOS` and `SteamGamepadUI` are read, and none of them is logged.
struct DisplayState {
    game_mode: GameModeInfo,
    flags: LaunchFlags,
}

impl DisplayState {
    fn from_process() -> Self {
        Self {
            game_mode: display::detect_game_mode(|k| std::env::var(k).ok()),
            flags: display::parse_launch_args(std::env::args_os().skip(1)),
        }
    }
}

/// Startup in Game Mode (or with `--fullscreen`): gamescope has no window shell, so the window
/// fullscreens itself.
#[cfg(desktop)]
fn apply_display_at_start(app: &AppHandle, display: &DisplayState) {
    if display::fullscreen_at_start(display.flags, display.game_mode.detected) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.set_fullscreen(true);
        }
    }
}

#[cfg(not(desktop))]
fn apply_display_at_start(_app: &AppHandle, _display: &DisplayState) {}

/// Game Mode detection, the launch flag and the window's fullscreen state.
#[tauri::command]
fn get_display_mode(app: AppHandle, display: State<'_, DisplayState>) -> DisplayMode {
    DisplayMode {
        game_mode: display.game_mode.clone(),
        launch_fullscreen: display.flags.fullscreen,
        fullscreen: main_fullscreen(&app),
    }
}

#[cfg(desktop)]
fn main_fullscreen(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_fullscreen().ok())
        .unwrap_or(false)
}

#[cfg(not(desktop))]
fn main_fullscreen(_app: &AppHandle) -> bool {
    false
}

#[tauri::command]
fn set_secret(
    state: State<'_, AppState>,
    kind: SecretKind,
    value: String,
) -> Result<SettingsView, String> {
    state.lock().set_secret(kind, &value)
}

/// "Retry now" on the data status line.
#[tauri::command]
fn retry_data(state: State<'_, AppState>) -> Result<(), String> {
    let mut rt = state.lock();
    rt.retry_data()?;
    rt.tick(now_ms());
    Ok(())
}

// ---- sources ----

#[tauri::command]
fn list_sources(state: State<'_, AppState>) -> SourcesState {
    state.lock().sources()
}

/// How many streams are saved. The page asks every few seconds, and the list itself can be
/// hundreds of kilobytes (ez-039).
#[tauri::command]
fn source_count(state: State<'_, AppState>) -> usize {
    state.lock().source_count()
}

/// How many channels to show from one manifest. Each catalog is one page.
const MAX_CHANNELS: usize = 200;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ManifestRead {
    name: String,
    version: String,
    supports_live: bool,
    has_streams: bool,
    catalogs: Vec<CatalogDecl>,
    handling: Vec<HandlingLine>,
    channels: Vec<ListedChannel>,
}

#[derive(Serialize)]
struct ListedChannel {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    name: String,
    description: Option<String>,
    catalog: String,
    /// "game" for a matchup title, "channel" for a linear network.
    role: addon::CatalogRole,
}

#[tauri::command]
async fn read_manifest(url: String) -> Result<ManifestRead, String> {
    blocking(move || {
        let client = AddonClient::from_manifest_url(&url).map_err(|e| e.to_string())?;
        let body = net::fetch(&client.manifest_request())?;
        let m = addon::parse_manifest(&body).map_err(|_| "That isn't an add-on manifest")?;
        let s = m.summary();
        // Every live catalog, using the type the manifest declared. Movie and series catalogs
        // are already filtered out of `s.catalogs`.
        let mut channels = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        let mut any_ok = false;
        for c in &s.catalogs {
            if channels.len() >= MAX_CHANNELS {
                break;
            }
            let Ok(body) = net::fetch(&client.catalog_request(&c.kind, &c.id)) else {
                continue;
            };
            let Ok(metas) = addon::parse_catalog(&body) else {
                continue;
            };
            any_ok = true;
            let catalog_name = c
                .name
                .clone()
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| c.id.clone());
            for m in metas {
                if channels.len() >= MAX_CHANNELS {
                    break;
                }
                if !seen.insert(m.id.clone()) {
                    continue;
                }
                let kind = if addon::is_listable_type(&m.kind) {
                    m.kind
                } else {
                    c.kind.clone()
                };
                channels.push(ListedChannel {
                    id: m.id,
                    kind,
                    name: m.name.clone(),
                    description: m.description,
                    catalog: catalog_name.clone(),
                    role: addon::catalog_role(&m.name),
                });
            }
        }
        if !s.catalogs.is_empty() && !any_ok {
            return Err("The add-on catalogs could not be read".into());
        }
        Ok(ManifestRead {
            name: s.name,
            version: s.version,
            supports_live: s.supports_live,
            has_streams: s.has_streams,
            catalogs: s.catalogs,
            handling: s.handling,
            channels,
        })
    })
    .await
}

#[derive(Clone)]
struct AddonChannel {
    id: String,
    kind: String,
    name: String,
    description: String,
}

/// Catalogs for one game: search extras first, then matchup titles, then networks.
fn addon_channels_for_game(
    url: &str,
    off: &BTreeSet<String>,
    game: &endzone_core::model::Game,
) -> Result<Vec<AddonChannel>, String> {
    addon_channels_for(url, off, Some(game))
}

fn addon_channels_for(
    url: &str,
    off: &BTreeSet<String>,
    game: Option<&endzone_core::model::Game>,
) -> Result<Vec<AddonChannel>, String> {
    let client = AddonClient::from_manifest_url(url).map_err(|e| e.to_string())?;
    let body = net::fetch(&client.manifest_request())?;
    let m = addon::parse_manifest(&body).map_err(|_| "That isn't an add-on manifest")?;
    let summary = m.summary();
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    if let Some(game) = game {
        for query in game_search_queries(game) {
            for c in &summary.catalogs {
                if out.len() >= MAX_CHANNELS {
                    break;
                }
                if off.contains(&format!("{}/{}", c.kind, c.id)) || !c.supports_search() {
                    continue;
                }
                let Ok(body) = net::fetch(&client.catalog_search(&c.kind, &c.id, &query)) else {
                    continue;
                };
                let Ok(metas) = addon::parse_catalog(&body) else {
                    continue;
                };
                push_addon_metas(&mut out, &mut seen, metas, &c.kind);
            }
        }
    }
    let mut networks = Vec::new();
    for c in &summary.catalogs {
        if off.contains(&format!("{}/{}", c.kind, c.id)) {
            continue;
        }
        let Ok(body) = net::fetch(&client.catalog_request(&c.kind, &c.id)) else {
            continue;
        };
        let Ok(metas) = addon::parse_catalog(&body) else {
            continue;
        };
        for meta in metas {
            let channel = addon_channel_from_meta(meta, &c.kind);
            if game.is_some() && addon::catalog_role(&channel.name) == addon::CatalogRole::Channel {
                networks.push(channel);
                continue;
            }
            if out.len() >= MAX_CHANNELS {
                break;
            }
            if seen.insert(channel.id.clone()) {
                out.push(channel);
            }
        }
    }
    for channel in networks {
        if out.len() >= MAX_CHANNELS {
            break;
        }
        if seen.insert(channel.id.clone()) {
            out.push(channel);
        }
    }
    Ok(out)
}

fn game_search_queries(game: &endzone_core::model::Game) -> Vec<String> {
    let mut out = Vec::new();
    for team in [&game.away, &game.home] {
        for name in [team.short_name.as_str(), team.name.as_str()] {
            let q = name.trim();
            if q.len() >= 2 && !out.iter().any(|have: &String| have.eq_ignore_ascii_case(q)) {
                out.push(q.to_string());
            }
        }
    }
    out
}

fn push_addon_metas(
    out: &mut Vec<AddonChannel>,
    seen: &mut BTreeSet<String>,
    metas: Vec<addon::MetaPreview>,
    catalog_kind: &str,
) {
    for meta in metas {
        if out.len() >= MAX_CHANNELS {
            break;
        }
        let channel = addon_channel_from_meta(meta, catalog_kind);
        if seen.insert(channel.id.clone()) {
            out.push(channel);
        }
    }
}

fn addon_channel_from_meta(meta: addon::MetaPreview, catalog_kind: &str) -> AddonChannel {
    let kind = if addon::is_listable_type(&meta.kind) {
        meta.kind
    } else {
        catalog_kind.to_string()
    };
    AddonChannel {
        id: meta.id,
        kind,
        name: meta.name,
        description: meta.description.unwrap_or_default(),
    }
}

fn catalog_search_queries(query: &str) -> Vec<String> {
    let mut out = vec![query.trim().to_string()];
    let flat: String = query
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if !flat.is_empty() && !out.iter().any(|q| q.eq_ignore_ascii_case(&flat)) {
        out.push(flat);
    }
    out
}

fn catalog_source_id(entry_id: &str, kind: &str, channel_id: &str) -> String {
    format!("cat:{entry_id}:{kind}:{channel_id}")
}

fn parse_catalog_source_id(id: &str) -> Option<(&str, &str, &str)> {
    let rest = id.strip_prefix("cat:")?;
    let mut parts = rest.splitn(3, ':');
    Some((parts.next()?, parts.next()?, parts.next()?))
}

struct FoundChannel {
    name: String,
    description: String,
    stream: addon::AcceptedStream,
    siblings: Vec<addon::AcceptedStream>,
}

fn channel_score(
    text: &str,
    game: &endzone_core::model::Game,
    slate: &endzone_core::sources::matching::Slate,
) -> Option<endzone_core::sources::matching::MatchRank> {
    use endzone_core::model::{Source, SourceKind};
    let source = Source {
        id: String::new(),
        label: text.to_string(),
        kind: SourceKind::Demo,
        broadcast_hint: Some(text.to_string()),
        match_text: text.to_string(),
        origin: String::new(),
        linear: false,
        breaks_off: false,
    };
    slate.fit_rank(&source, game)
}

/// Catalogs first. Stream lists are fetched one channel at a time by the caller,
/// so a channel that stays on a tile does not pull the rest.
fn rank_channels(
    urls: &[(String, BTreeSet<String>)],
    game: &endzone_core::model::Game,
    games: &[endzone_core::model::Game],
) -> Result<Vec<(String, AddonChannel)>, String> {
    let slate = endzone_core::sources::matching::Slate::new(games);
    let mut ranked = Vec::new();
    for (url, off) in urls {
        let Ok(channels) = addon_channels_for_game(url, off, game) else {
            continue;
        };
        for channel in channels {
            let blob = addon::channel_blob(&channel.name, &channel.description);
            if let Some(score) = channel_score(&blob, game, &slate) {
                ranked.push((score, url.clone(), channel));
            }
        }
    }
    if ranked.is_empty() {
        return Err("No stream in your sources for this game".into());
    }
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.2.name.cmp(&b.2.name)));
    Ok(ranked
        .into_iter()
        .map(|(_, url, channel)| (url, channel))
        .collect())
}

fn load_found(url: &str, channel: &AddonChannel) -> Result<FoundChannel, String> {
    let triage = fetch_triage(url, &channel.kind, &channel.id)?;
    let Some((stream, siblings)) = addon::choose_mirror(&triage.accepted) else {
        return Err("No playable stream for this game".into());
    };
    Ok(FoundChannel {
        name: channel.name.clone(),
        description: channel.description.clone(),
        stream,
        siblings,
    })
}

fn load_other(
    url: &str,
    channel: &AddonChannel,
    played: &[String],
) -> Result<FoundChannel, String> {
    let triage = fetch_triage(url, &channel.kind, &channel.id)?;
    let Some((stream, siblings)) = addon::choose_other_mirror(&triage.accepted, played) else {
        return Err("No other stream for this game".into());
    };
    Ok(FoundChannel {
        name: channel.name.clone(),
        description: channel.description.clone(),
        stream,
        siblings,
    })
}

/// Look up one stream for one game. Saved sources are used as they are. A
/// manifest is asked for a stream list only after Watch, and only for the
/// channel that names this game.
#[tauri::command]
async fn watch_game(state: State<'_, AppState>, game_id: String) -> Result<u8, String> {
    arg(&game_id, "game")?;
    let step = state.lock().watch_step(now_ms(), &game_id)?;
    match step {
        runtime::WatchStep::Playing(tile) => Ok(tile),
        runtime::WatchStep::Saved(id) => state.lock().assign_saved(now_ms(), &id),
        runtime::WatchStep::Search { game, games, urls } => {
            let ranked = blocking({
                let urls = with_catalogs_off(state.inner(), &urls);
                let game = (*game).clone();
                let games = games.clone();
                move || rank_channels(&urls, &game, &games)
            })
            .await?;
            let mut last = "No playable stream for this game".to_string();
            for (url, channel) in ranked.into_iter().take(4) {
                let loaded = blocking({
                    let url = url.clone();
                    let channel = channel.clone();
                    move || load_found(&url, &channel)
                })
                .await;
                let found = match loaded {
                    Ok(found) => found,
                    Err(e) => {
                        last = e;
                        continue;
                    }
                };
                match state.lock().open_fetched(
                    now_ms(),
                    &found.name,
                    &found.description,
                    &found.stream,
                    &found.siblings,
                    false,
                    Some(&url),
                ) {
                    Ok(tile) => return Ok(tile),
                    Err(runtime::OpenError::BoardFull) => {
                        return Err(runtime::OpenError::BoardFull.to_string());
                    }
                    Err(e) => last = e.to_string(),
                }
            }
            Err(last)
        }
    }
}

/// Search the catalogs again and replace the stream on this tile with one whose
/// address has not already played. `was` is what the page saw on the tile.
#[tauri::command]
async fn find_another_stream(
    state: State<'_, AppState>,
    tile: u8,
    was: Option<runtime::TileWas>,
) -> Result<u8, String> {
    let search = {
        let mut rt = state.lock();
        unchanged(&rt, tile, was.as_ref())?;
        rt.another_search(now_ms(), tile)?
    };
    let ranked = blocking({
        let urls = with_catalogs_off(state.inner(), &search.urls);
        let game = search.game.clone();
        let games = search.games.clone();
        move || rank_channels(&urls, &game, &games)
    })
    .await?;
    let mut last = "No other stream for this game".to_string();
    for (url, channel) in ranked.into_iter().take(8) {
        // A tile that changed needs no other stream, so the rest is not asked for.
        state.lock().still_shows(search.tile, &search.was)?;
        let loaded = blocking({
            let url = url.clone();
            let channel = channel.clone();
            let skip = search.skip.clone();
            move || load_other(&url, &channel, &skip)
        })
        .await;
        let found = match loaded {
            Ok(found) => found,
            Err(e) => {
                last = e;
                continue;
            }
        };
        match state.lock().replace_stream(
            now_ms(),
            &search,
            &found.stream,
            &found.name,
            &found.description,
            &found.siblings,
            Some(&url),
        ) {
            Ok(tile) => return Ok(tile),
            Err(e) => last = e,
        }
    }
    Err(last)
}

fn fetch_triage(
    manifest_url: &str,
    content_type: &str,
    channel_id: &str,
) -> Result<StreamTriage, String> {
    if !addon::is_listable_type(content_type) {
        return Err("That catalog type isn't a live channel list".into());
    }
    let client = AddonClient::from_manifest_url(manifest_url).map_err(|e| e.to_string())?;
    let body = net::fetch(&client.stream_request(content_type, channel_id))?;
    addon::parse_streams(&body).map_err(|_| "The add-on sent an unreadable stream list".into())
}

#[tauri::command]
async fn add_addon_stream(
    state: State<'_, AppState>,
    manifest_url: String,
    channel_id: String,
    channel_name: String,
    index: usize,
    content_type: String,
) -> Result<SourcesState, String> {
    arg(&channel_id, "channel id")?;
    arg(&channel_name, "channel name")?;
    arg(&content_type, "content type")?;
    let cached =
        state
            .lock()
            .cached_choice(now_ms(), &manifest_url, &content_type, &channel_id, index);
    let (stream, siblings) = match cached {
        Some(pair) => pair,
        None => {
            let (m, k, c) = (
                manifest_url.clone(),
                content_type.clone(),
                channel_id.clone(),
            );
            let t = blocking(move || fetch_triage(&m, &k, &c)).await?;
            state.lock().cache_triage(
                now_ms(),
                &manifest_url,
                &content_type,
                &channel_id,
                t.clone(),
            );
            let stream = t
                .accepted
                .get(index)
                .cloned()
                .ok_or("That stream is no longer offered")?;
            let mut siblings = Vec::new();
            siblings.extend(t.accepted.iter().skip(index + 1).cloned());
            siblings.extend(t.accepted.iter().take(index).cloned());
            (stream, siblings)
        }
    };
    let linear = {
        let games = state.lock().slate_games();
        endzone_core::sources::matching::is_linear_source(
            &channel_name,
            &[&stream.label, &stream.match_text],
            &games,
        )
    };
    state.lock().add_addon_stream(
        now_ms(),
        &stream,
        &channel_name,
        "",
        &siblings,
        linear,
        Some(&manifest_url),
    )
}

/// Each manifest address with the catalogs the user switched off.
fn with_catalogs_off(state: &AppState, urls: &[String]) -> Vec<(String, BTreeSet<String>)> {
    let rt = state.lock();
    urls.iter()
        .map(|u| (u.clone(), rt.catalogs_off(u)))
        .collect()
}

#[derive(Clone, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
struct LinearChannel {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    name: String,
    description: String,
    manifest_url: String,
    /// Local cache URL once the mark has been downloaded. Never a remote address.
    #[serde(skip_serializing_if = "Option::is_none")]
    logo: Option<String>,
}

impl From<&LinearChannel> for runtime::CachedChannel {
    fn from(c: &LinearChannel) -> Self {
        Self {
            id: c.id.clone(),
            kind: c.kind.clone(),
            name: c.name.clone(),
            description: c.description.clone(),
            manifest_url: c.manifest_url.clone(),
            logo: c.logo.clone(),
        }
    }
}

/// The list the webview may render. A remote mark stays in the session cache and is
/// replaced here with the local URL, or omitted until that download has landed.
fn channels_for_ui(channels: &[runtime::CachedChannel], state: &AppState) -> Vec<LinearChannel> {
    let now = now_ms();
    let cache = state.lock().logo_cache();
    channels
        .iter()
        .map(|c| LinearChannel {
            id: c.id.clone(),
            kind: c.kind.clone(),
            name: c.name.clone(),
            description: c.description.clone(),
            manifest_url: c.manifest_url.clone(),
            logo: cache
                .as_ref()
                .and_then(|cache| c.logo.as_deref().and_then(|url| cache.resolve(url, now))),
        })
        .collect()
}

/// The channel list for the page. The page asks every few seconds and nearly always has the list
/// already: then only its number goes back (ez-039).
#[derive(Serialize)]
struct ChannelAnswer {
    /// Made from the list, so the same list has the same number.
    rev: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    channels: Option<Vec<LinearChannel>>,
}

impl ChannelAnswer {
    fn new(channels: Vec<LinearChannel>, known: Option<u64>) -> Self {
        let mut hash = DefaultHasher::new();
        channels.hash(&mut hash);
        // A number in the page holds 53 bits.
        let rev = hash.finish() >> 11;
        Self {
            rev,
            channels: (known != Some(rev)).then_some(channels),
        }
    }
}

fn sort_channels(channels: &mut [LinearChannel]) {
    channels.sort_by(|a, b| {
        addon::channel_list_key(&a.name)
            .cmp(&addon::channel_list_key(&b.name))
            .then(a.manifest_url.cmp(&b.manifest_url))
            .then(a.id.cmp(&b.id))
    });
}

/// One add-on's network listings, read within `budget` (shared by every add-on in this read,
/// see `addon::linear_listings`).
fn linear_from_manifest(
    url: &str,
    off: &BTreeSet<String>,
    budget: &mut addon::ListingBudget,
) -> Vec<LinearChannel> {
    if budget.listings == 0 || budget.requests == 0 {
        return Vec::new();
    }
    let Ok(client) = AddonClient::from_manifest_url(url) else {
        return Vec::new();
    };
    let Ok(body) = net::fetch(&client.manifest_request()) else {
        return Vec::new();
    };
    let Ok(manifest) = addon::parse_manifest(&body) else {
        return Vec::new();
    };
    let catalogs: Vec<CatalogDecl> = manifest
        .summary()
        .catalogs
        .into_iter()
        .filter(|c| !off.contains(&format!("{}/{}", c.kind, c.id)))
        .collect();
    let mut seen = BTreeSet::new();
    addon::linear_listings(&catalogs, budget, &mut seen, |kind, id, skip| {
        let body = net::fetch(&client.catalog_page(kind, id, skip)).ok()?;
        addon::parse_catalog(&body).ok()
    })
    .into_iter()
    .map(|meta| LinearChannel {
        logo: meta.network_logo(),
        id: meta.id,
        kind: meta.kind,
        name: meta.name,
        description: meta.description.unwrap_or_default(),
        manifest_url: url.to_string(),
    })
    .collect()
}

fn prefetch_streams(state: AppState, channels: Vec<LinearChannel>) {
    *state
        .prefetch_next
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(channels);
    if state
        .prefetching
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    std::thread::spawn(move || loop {
        let batch = state
            .prefetch_next
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        let Some(batch) = batch else {
            state.prefetching.store(false, Ordering::Release);
            let queued = state
                .prefetch_next
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_some();
            if queued
                && state
                    .prefetching
                    .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                    .is_ok()
            {
                continue;
            }
            break;
        };
        for channel in batch {
            if state
                .lock()
                .cached_triage(now_ms(), &channel.manifest_url, &channel.kind, &channel.id)
                .is_some()
            {
                continue;
            }
            let Ok(triage) = fetch_triage(&channel.manifest_url, &channel.kind, &channel.id) else {
                continue;
            };
            // A fresher list stored while this one was in flight stays.
            state.lock().cache_prefetched(
                now_ms(),
                &channel.manifest_url,
                &channel.kind,
                &channel.id,
                triage,
            );
        }
    });
}

/// Network listings from the user's saved add-ons, at most `addon::MAX_LINEAR_CHANNELS`
/// from a bounded number of catalog pages. Matchup titles are left out; those stay on the
/// game path. The list stays in memory until the add-ons change or the app exits.
/// `known`: the number of the list the page has.
#[tauri::command]
async fn list_linear_channels(
    state: State<'_, AppState>,
    known: Option<u64>,
) -> Result<ChannelAnswer, String> {
    let urls = state.lock().addon_manifest_urls();
    let cached = state.lock().cached_channels(&urls);
    let (stored, fresh) = if let Some(cached) = cached {
        (cached, false)
    } else {
        let st = state.inner().clone();
        blocking(move || {
            // One walk at a time: a second read waits here, then takes the stored list.
            let _walk = st.listing.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(cached) = st.lock().cached_channels(&urls) {
                return Ok((cached, false));
            }
            let urls_for_fetch = with_catalogs_off(&st, &urls);
            let mut budget = addon::ListingBudget::default();
            let mut found = Vec::new();
            for (url, off) in &urls_for_fetch {
                found.extend(linear_from_manifest(url, off, &mut budget));
            }
            sort_channels(&mut found);
            let stored: Arc<[runtime::CachedChannel]> =
                found.iter().map(runtime::CachedChannel::from).collect();
            st.lock().store_channels(urls, stored.clone());
            Ok((stored, true))
        })
        .await?
    };
    let listed = channels_for_ui(&stored, state.inner());
    // Only the first few (featured networks first) are read ahead, once, when the catalog is.
    // The rest are read on Watch. Later calls only refresh marks that have finished downloading.
    if fresh {
        let ahead = listed
            .iter()
            .take(addon::PREFETCH_CHANNELS)
            .cloned()
            .collect();
        prefetch_streams(state.inner().clone(), ahead);
    }
    Ok(ChannelAnswer::new(listed, known))
}

/// Open one linear network on a tile. Commercial detection stays off for it.
#[tauri::command]
async fn watch_channel(
    state: State<'_, AppState>,
    manifest_url: String,
    channel_id: String,
    content_type: String,
    name: String,
) -> Result<u8, String> {
    arg(&channel_id, "channel id")?;
    arg(&content_type, "content type")?;
    arg(&name, "channel name")?;
    if addon::catalog_role(&name) != addon::CatalogRole::Channel {
        return Err("That listing is a game".into());
    }
    let cached = state
        .lock()
        .cached_triage(now_ms(), &manifest_url, &content_type, &channel_id);
    let triage = match cached {
        Some(t) => t,
        None => {
            let (url, kind, id) = (
                manifest_url.clone(),
                content_type.clone(),
                channel_id.clone(),
            );
            let t = blocking(move || fetch_triage(&url, &kind, &id)).await?;
            state.lock().cache_triage(
                now_ms(),
                &manifest_url,
                &content_type,
                &channel_id,
                t.clone(),
            );
            t
        }
    };
    let Some((stream, siblings)) = addon::choose_mirror(&triage.accepted) else {
        return Err("No playable stream for this channel".into());
    };
    // A game whose mirror is named like a network stays a game, and a network that a game on
    // the board names as its broadcast is saved as a normal stream (same rule as Sources).
    let games = state.lock().slate_games();
    if endzone_core::sources::matching::listing_game(&stream.label, &stream.match_text, &games)
        .is_some_and(|g| g.before_start(now_ms()))
    {
        return Err(runtime::NOT_STARTED.into());
    }
    let (open_name, linear) = endzone_core::sources::matching::channel_to_open(
        &name,
        &stream.label,
        &stream.match_text,
        &games,
    );
    let found = FoundChannel {
        name: open_name,
        description: String::new(),
        stream,
        siblings,
    };
    state
        .lock()
        .open_fetched(
            now_ms(),
            &found.name,
            &found.description,
            &found.stream,
            &found.siblings,
            linear,
            Some(&manifest_url),
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_source(state: State<'_, AppState>, id: String) -> Result<SourcesState, String> {
    arg(&id, "source id")?;
    state.lock().remove_source(now_ms(), &id)
}

/// With `was`, only while the tile still shows that (ez-075).
#[tauri::command]
fn assign_source(
    state: State<'_, AppState>,
    tile: u8,
    source_id: Option<String>,
    was: Option<runtime::TileWas>,
) -> Result<SourcesState, String> {
    arg(source_id.as_deref().unwrap_or(""), "source id")?;
    let mut rt = state.lock();
    unchanged(&rt, tile, was.as_ref())?;
    rt.assign_source(now_ms(), tile, source_id.as_deref())
}

/// With `was`, only while the tile still shows that (ez-075).
#[tauri::command]
fn try_mirror(
    app: AppHandle,
    state: State<'_, AppState>,
    tile: u8,
    was: Option<runtime::TileWas>,
) -> Result<SourcesState, String> {
    let mut rt = state.lock();
    unchanged(&rt, tile, was.as_ref())?;
    let res = rt.try_mirror(now_ms(), tile);
    let snap = res.is_ok().then(|| rt.snapshot(now_ms()));
    drop(rt);
    if let Some(snap) = snap {
        send_snapshot(&app, &state, snap);
    }
    res
}

// ---- Settings › Sources ----

/// What an add-on provides, for the preview and its manage view.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AddonInfo {
    name: String,
    version: String,
    supports_live: bool,
    has_streams: bool,
    catalogs: Vec<CatalogInfo>,
    /// The add-on's own settings page (`…/configure`), opened in the browser.
    configure_url: String,
    /// "Add-on updated: 1.0 → 1.1" when the version changed since the last check.
    update: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CatalogInfo {
    /// `type/id`, the key the catalog toggles use.
    key: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    on: bool,
}

/// The paste box's preview: what was found, checks, and what the address returned.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SourcePreview {
    #[serde(flatten)]
    detection: detect::Detection,
    addon: Option<AddonInfo>,
}

fn read_addon(
    url: &str,
    off: &BTreeSet<String>,
    last_version: &str,
) -> Result<AddonInfo, check::Verdict> {
    let (_, base) =
        endzone_core::sources::url::validate_manifest_url(url).map_err(|e| check::Verdict {
            ok: false,
            reason: e.to_string(),
            next_step: "Copy the add-on's install link; it ends in /manifest.json.".into(),
        })?;
    let client = AddonClient::from_manifest_url(url).map_err(|e| check::Verdict {
        ok: false,
        reason: e.to_string(),
        next_step: "Check the address.".into(),
    })?;
    let body = net::fetch_classified(&client.manifest_request())
        .map_err(|f| check::failure_verdict(&f))?;
    let m = addon::parse_manifest(&body).map_err(|_| check::Verdict {
        ok: false,
        reason: "That address doesn't return an add-on manifest.".into(),
        next_step: "Copy the add-on's install link again; it ends in /manifest.json.".into(),
    })?;
    let s = m.summary();
    Ok(AddonInfo {
        update: check::addon_update(last_version, &s.version),
        name: s.name,
        version: s.version,
        supports_live: s.supports_live,
        has_streams: s.has_streams,
        catalogs: s
            .catalogs
            .iter()
            .map(|c| {
                let key = format!("{}/{}", c.kind, c.id);
                CatalogInfo {
                    on: !off.contains(&key),
                    key,
                    name: c.name.clone().unwrap_or_else(|| c.id.clone()),
                    kind: c.kind.clone(),
                }
            })
            .collect(),
        configure_url: format!("{base}/configure"),
    })
}

/// Read a tuner's lineup (`discover.json`, then its lineup).
fn read_lineup(host: &str) -> Result<Vec<Channel>, String> {
    let bare = host
        .trim()
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();
    if bare.is_empty() || bare.contains(['/', '?', '#', '@']) || bare.contains(char::is_whitespace)
    {
        return Err("Enter the tuner's address, e.g. 192.168.1.50".into());
    }
    let body = net::fetch(
        &lineup::discover_request(&bare)
            .map_err(|_| "Enter the tuner's address, e.g. 192.168.1.50".to_string())?,
    )?;
    let (lineup_url, _name) =
        lineup::parse_discover(&body).map_err(|_| "No tuner answered at that address")?;
    parse_http_url(&lineup_url).map_err(|_| "The tuner didn't report a lineup")?;
    let body = net::fetch(&lineup::lineup_request(&lineup_url))?;
    lineup::parse_lineup_json(&body).map_err(|_| "The tuner sent an unreadable lineup".into())
}

/// The stream request a Test or Check makes: any type, plus the stream's own headers.
fn stream_request(url: &str, headers: &[(String, String)]) -> HttpRequest {
    let mut req = HttpRequest {
        kind: CallKind::Lineup,
        url: url.to_string(),
        headers: vec![Header::plain("Accept", "*/*")],
    };
    for (k, v) in endzone_core::sources::clean_headers(headers) {
        req = req.with_header(Header::plain(k, v));
    }
    req
}

fn probe_stream(url: &str, headers: &[(String, String)]) -> check::Verdict {
    if let Err(e) = parse_http_url(url) {
        return check::Verdict {
            ok: false,
            reason: e.to_string(),
            next_step: "Copy the full address again and paste it here.".into(),
        };
    }
    let outcome = match net::probe(&stream_request(url, headers), check::PROBE_BYTES) {
        Ok((content_type, head)) => check::ProbeOutcome::Answered { content_type, head },
        Err(f) => check::ProbeOutcome::Failed(f),
    };
    check::stream_verdict(&outcome)
}

fn problem_from(v: &check::Verdict) -> detect::Problem {
    detect::Problem {
        reason: v.reason.clone(),
        next_step: v.next_step.clone(),
    }
}

fn playlist_preview(d: &mut detect::Detection, body: &str) -> (Vec<Channel>, usize) {
    let (preview, channels) = detect::preview_m3u(body);
    let skipped = preview.skipped;
    let n = preview.channels;
    d.checks.push(detect::Check {
        ok: n > 0,
        text: format!("Read {n} channel{}", if n == 1 { "" } else { "s" }),
    });
    if skipped > 0 {
        d.checks.push(detect::Check {
            ok: false,
            text: format!(
                "{skipped} line{} skipped (no usable address)",
                if skipped == 1 { "" } else { "s" }
            ),
        });
    }
    if n == 0 {
        d.problem = Some(detect::Problem {
            reason: "The playlist answered, but has no channels EndZone can play.".into(),
            next_step: "Check the address with the source, or paste the playlist text instead."
                .into(),
        });
    }
    d.playlist = Some(preview);
    (channels, skipped)
}

/// Look at what the address returns, so the preview can show channels and checks.
/// Returns the preview and, for a playlist or tuner, the channels to hold for saving.
fn preview_online(mut d: detect::Detection) -> (SourcePreview, Option<runtime::Held>) {
    use detect::DetectedKind as K;
    let mut addon_info = None;
    let mut held = None;
    match d.kind {
        K::PlaylistUrl => match net::fetch_classified(&HttpRequest {
            kind: CallKind::Lineup,
            url: d.address.clone(),
            headers: vec![Header::plain("Accept", "*/*")],
        }) {
            Ok(body) => {
                let (channels, skipped) = playlist_preview(&mut d, &body);
                held = Some(runtime::Held {
                    kind: EntryKind::Playlist,
                    address: d.address.clone(),
                    channels,
                    skipped,
                });
            }
            Err(f) => d.problem = Some(problem_from(&check::failure_verdict(&f))),
        },
        K::StreamLink => {
            let head = net::probe(&stream_request(&d.address, &[]), check::PROBE_BYTES);
            let channel_list = head
                .as_ref()
                .is_ok_and(|(_, h)| detect::looks_like_channel_list(h));
            if channel_list {
                // An .m3u8 address that lists channels is a playlist, not one stream.
                d.kind = K::PlaylistUrl;
                d.checks.clear();
                d.checks.push(detect::Check {
                    ok: true,
                    text: "The address lists channels, so it's a playlist".into(),
                });
                return preview_online(d);
            }
            let outcome = match head {
                Ok((content_type, head)) => check::ProbeOutcome::Answered { content_type, head },
                Err(f) => check::ProbeOutcome::Failed(f),
            };
            let v = check::stream_verdict(&outcome);
            d.checks.push(detect::Check {
                ok: v.ok,
                text: v.reason.clone(),
            });
            if !v.ok {
                d.problem = Some(problem_from(&v));
            }
        }
        K::Addon => match read_addon(&d.address, &BTreeSet::new(), "") {
            Ok(info) => {
                if !info.name.trim().is_empty() {
                    d.name = info.name.clone();
                }
                d.checks.push(detect::Check {
                    ok: true,
                    text: format!(
                        "Add-on answers: {} live catalog{}",
                        info.catalogs.len(),
                        if info.catalogs.len() == 1 { "" } else { "s" }
                    ),
                });
                if !info.has_streams {
                    d.checks.push(detect::Check {
                        ok: false,
                        text: "It doesn't say it provides streams".into(),
                    });
                }
                addon_info = Some(info);
            }
            Err(v) => d.problem = Some(problem_from(&v)),
        },
        K::Tuner => match read_lineup(&d.address) {
            Ok(channels) => {
                let usable: Vec<Channel> = channels.into_iter().filter(|c| !c.drm).collect();
                d.checks.push(detect::Check {
                    ok: !usable.is_empty(),
                    text: format!("Tuner answers with {} channels", usable.len()),
                });
                d.playlist = Some(detect::PlaylistPreview {
                    channels: usable.len(),
                    first: usable
                        .iter()
                        .take(detect::PREVIEW_FIRST)
                        .map(|c| c.name.clone())
                        .collect(),
                    ..Default::default()
                });
                held = Some(runtime::Held {
                    kind: EntryKind::Tuner,
                    address: d.address.clone(),
                    channels: usable,
                    skipped: 0,
                });
            }
            Err(e) => {
                d.problem = Some(detect::Problem {
                    reason: e,
                    next_step: "Check the tuner is on and on the same network, then try again."
                        .into(),
                })
            }
        },
        K::M3uText | K::Unknown => {}
    }
    (
        SourcePreview {
            detection: d,
            addon: addon_info,
        },
        held,
    )
}

/// The paste box (or a dropped `.m3u` file): detect the type, then look at the address.
#[tauri::command]
async fn detect_source(
    state: State<'_, AppState>,
    text: String,
    file_name: Option<String>,
    kind: Option<detect::DetectedKind>,
) -> Result<SourcePreview, String> {
    if text.len() > MAX_M3U {
        return Err("That's too large to paste. Use the playlist's address instead.".into());
    }
    arg(file_name.as_deref().unwrap_or(""), "file name")?;
    let d = match (&file_name, kind) {
        (Some(f), _) => detect::detect_file(f, &text),
        (None, Some(k)) => detect::detect_as(&text, k),
        (None, None) => detect::detect_paste(&text),
    };
    let (preview, held) = blocking(move || Ok(preview_online(d))).await?;
    if let Some(h) = held {
        state.lock().hold_preview(h);
    }
    Ok(preview)
}

#[tauri::command]
fn save_source(
    state: State<'_, AppState>,
    request: runtime::SaveRequest,
) -> Result<SourcesState, String> {
    if request.text.len() > MAX_M3U {
        return Err("That playlist is too large".into());
    }
    arg(&request.name, "name")?;
    arg(&request.carries, "what it carries")?;
    state.lock().save_source(now_ms(), &request)
}

#[tauri::command]
fn edit_source(
    state: State<'_, AppState>,
    id: String,
    change: runtime::EntryChange,
) -> Result<SourcesState, String> {
    arg(&id, "source id")?;
    state.lock().edit_entry(now_ms(), &id, &change)
}

#[tauri::command]
fn remove_source_entry(state: State<'_, AppState>, id: String) -> Result<SourcesState, String> {
    arg(&id, "source id")?;
    state.lock().remove_entry(now_ms(), &id)
}

#[tauri::command]
fn undo_remove_source(state: State<'_, AppState>, id: String) -> Result<SourcesState, String> {
    arg(&id, "source id")?;
    state.lock().undo_remove(now_ms(), &id)
}

#[tauri::command]
fn list_channels(state: State<'_, AppState>, id: String) -> Result<Vec<ChannelView>, String> {
    arg(&id, "source id")?;
    state.lock().channels_of(&id)
}

fn run_check(target: runtime::CheckTarget) -> (check::Verdict, Option<String>) {
    use runtime::CheckTarget as T;
    match target {
        T::Stream { url, headers } => (probe_stream(&url, &headers), None),
        T::Playlist { url } => {
            let read = net::fetch_classified(&HttpRequest {
                kind: CallKind::Lineup,
                url,
                headers: vec![Header::plain("Accept", "*/*")],
            });
            let v = match &read {
                Ok(body) => check::playlist_verdict(Ok(detect::preview_m3u(body).0.channels)),
                Err(f) => check::playlist_verdict(Err(f)),
            };
            (v, None)
        }
        T::Addon { url, version } => match read_addon(&url, &BTreeSet::new(), &version) {
            Ok(info) => (
                check::Verdict {
                    ok: true,
                    reason: info.update.clone().unwrap_or_default(),
                    next_step: String::new(),
                },
                Some(info.version),
            ),
            Err(v) => (v, None),
        },
        T::Tuner { host } => match read_lineup(&host) {
            Ok(_) => (
                check::Verdict {
                    ok: true,
                    reason: String::new(),
                    next_step: String::new(),
                },
                None,
            ),
            Err(e) => (
                check::Verdict {
                    ok: false,
                    reason: e,
                    next_step: "Check the tuner is on and on the same network.".into(),
                },
                None,
            ),
        },
        T::Local { channels } => (check::playlist_verdict(Ok(channels)), None),
    }
}

/// Check one source, or every source that is switched on (`id` = None). Manual only.
#[tauri::command]
async fn check_source(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<SourcesState, String> {
    arg(id.as_deref().unwrap_or(""), "source id")?;
    let all = id.is_none();
    let ids: Vec<String> = match id {
        Some(id) => vec![id],
        None => state
            .lock()
            .sources()
            .entries
            .iter()
            .filter(|e| e.enabled)
            .map(|e| e.id.clone())
            .collect(),
    };
    for id in ids {
        let Ok(target) = state.lock().check_target(&id) else {
            continue;
        };
        let (verdict, version) = blocking(move || Ok(run_check(target))).await?;
        if all {
            state
                .lock()
                .record_check_in_run(now_ms(), &id, &verdict, version.as_deref())?;
        } else {
            state
                .lock()
                .record_check(now_ms(), &id, &verdict, version.as_deref())?;
        }
    }
    Ok(state.lock().sources())
}

/// "Refresh now": read a playlist or tuner again from its address.
#[tauri::command]
async fn refresh_source(state: State<'_, AppState>, id: String) -> Result<SourcesState, String> {
    arg(&id, "source id")?;
    let (kind, address) = state.lock().refresh_target(&id)?;
    let read = blocking(move || match kind {
        EntryKind::Tuner => {
            read_lineup(&address).map(|c| (c.into_iter().filter(|c| !c.drm).collect::<Vec<_>>(), 0))
        }
        _ => {
            let body = net::fetch(&HttpRequest {
                kind: CallKind::Lineup,
                url: address,
                headers: vec![Header::plain("Accept", "*/*")],
            })?;
            let (preview, channels) = detect::preview_m3u(&body);
            Ok((channels, preview.skipped))
        }
    })
    .await;
    match read {
        Ok((channels, skipped)) => state
            .lock()
            .refresh_entry(now_ms(), &id, &channels, skipped),
        Err(e) => {
            let v = check::Verdict {
                ok: false,
                reason: e.clone(),
                next_step: "Try again later; the channels you have stay saved.".into(),
            };
            state.lock().record_check(now_ms(), &id, &v, None)?;
            Err(e)
        }
    }
}

#[tauri::command]
async fn find_streams(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<FoundStream>, String> {
    arg(&query, "search")?;
    let (mut found, games, addons) = {
        let rt = state.lock();
        (
            rt.find_streams(&query),
            rt.slate_games(),
            rt.addon_find_entries(),
        )
    };
    let extra = blocking({
        let query = query.clone();
        move || Ok(search_addon_catalogs(&addons, &games, &query))
    })
    .await?;
    for hit in extra {
        if found
            .iter()
            .any(|f| f.label == hit.label && f.game_id == hit.game_id)
        {
            continue;
        }
        found.push(hit);
        if found.len() >= endzone_core::sources::entries::MAX_FOUND {
            break;
        }
    }
    Ok(found)
}

fn search_addon_catalogs(
    addons: &[endzone_core::sources::entries::SourceEntry],
    games: &[endzone_core::model::Game],
    query: &str,
) -> Vec<FoundStream> {
    let asked = endzone_core::sources::entries::CatalogQuery::new(games, query);
    let mut out = Vec::new();
    for addon in addons {
        let Ok(client) = AddonClient::from_manifest_url(&addon.address) else {
            continue;
        };
        let Ok(body) = net::fetch(&client.manifest_request()) else {
            continue;
        };
        let Ok(manifest) = addon::parse_manifest(&body) else {
            continue;
        };
        let summary = manifest.summary();
        let mut seen = BTreeSet::new();
        for c in &summary.catalogs {
            if addon.catalogs_off.contains(&format!("{}/{}", c.kind, c.id)) {
                continue;
            }
            let mut metas = Vec::new();
            if c.supports_search() {
                for q in catalog_search_queries(query) {
                    if let Ok(body) = net::fetch(&client.catalog_search(&c.kind, &c.id, &q)) {
                        if let Ok(found) = addon::parse_catalog(&body) {
                            metas.extend(found);
                        }
                    }
                }
            }
            if let Ok(body) = net::fetch(&client.catalog_request(&c.kind, &c.id)) {
                if let Ok(found) = addon::parse_catalog(&body) {
                    metas.extend(found);
                }
            }
            for meta in metas {
                if !seen.insert(meta.id.clone()) {
                    continue;
                }
                let description = meta.description.clone().unwrap_or_default();
                let Some((game_id, game, reason)) = asked.hit(&meta.name, &description) else {
                    continue;
                };
                let kind = if addon::is_listable_type(&meta.kind) {
                    meta.kind.clone()
                } else {
                    c.kind.clone()
                };
                out.push(FoundStream {
                    source_id: catalog_source_id(&addon.id, &kind, &meta.id),
                    entry_id: addon.id.clone(),
                    entry_name: addon.name.clone(),
                    entry_kind: EntryKind::Addon,
                    entry_enabled: addon.enabled,
                    label: meta.name,
                    game_id,
                    game,
                    reason,
                    pinned: false,
                });
                if out.len() >= endzone_core::sources::entries::MAX_FOUND {
                    return out;
                }
            }
        }
    }
    out
}

/// Test a saved stream (`source_id`) or an address being edited. Only checks that it
/// answers; nothing plays.
#[tauri::command]
async fn test_stream(
    state: State<'_, AppState>,
    source_id: Option<String>,
    url: Option<String>,
    headers: Option<Vec<(String, String)>>,
) -> Result<check::Verdict, String> {
    arg(source_id.as_deref().unwrap_or(""), "source id")?;
    let (url, headers) = match (source_id, url) {
        (Some(id), _) if parse_catalog_source_id(&id).is_some() => {
            let (manifest, kind, channel_id) = state.lock().catalog_stream_target(&id)?;
            let loaded = blocking({
                let manifest = manifest.clone();
                let channel = AddonChannel {
                    id: channel_id.clone(),
                    kind: kind.clone(),
                    name: channel_id,
                    description: String::new(),
                };
                move || load_found(&manifest, &channel)
            })
            .await?;
            match loaded.stream.kind {
                endzone_core::model::SourceKind::StreamUrl { url, headers } => (url, headers),
                _ => return Err("That add-on stream cannot be tested here.".into()),
            }
        }
        (Some(id), _) => state.lock().test_target(&id)?,
        (None, Some(url)) => (url, headers.unwrap_or_default()),
        (None, None) => return Err("Nothing to test".into()),
    };
    blocking(move || Ok(probe_stream(&url, &headers))).await
}

#[tauri::command]
async fn pin_stream(
    state: State<'_, AppState>,
    game_id: String,
    source_id: Option<String>,
) -> Result<SourcesState, String> {
    arg(&game_id, "game")?;
    arg(source_id.as_deref().unwrap_or(""), "source id")?;
    let source_id = match source_id {
        Some(id) if parse_catalog_source_id(&id).is_some() => {
            let (manifest, kind, channel_id) = state.lock().catalog_stream_target(&id)?;
            let loaded = blocking({
                let manifest = manifest.clone();
                let channel = AddonChannel {
                    id: channel_id.clone(),
                    kind,
                    name: channel_id,
                    description: String::new(),
                };
                move || load_found(&manifest, &channel)
            })
            .await?;
            let channel_name = if loaded.stream.label.trim().is_empty() {
                loaded.name.clone()
            } else {
                loaded.stream.label.clone()
            };
            let saved = state.lock().add_addon_stream(
                now_ms(),
                &loaded.stream,
                &channel_name,
                "",
                &loaded.siblings,
                false,
                Some(&manifest),
            )?;
            endzone_core::sources::matching::saved_source_id(
                &saved.sources,
                &channel_name,
                &loaded.stream.kind,
            )
            .or_else(|| saved.sources.last().map(|s| s.id.clone()))
        }
        other => other,
    };
    state
        .lock()
        .pin_stream(now_ms(), &game_id, source_id.as_deref())
}

/// What an add-on provides, with its catalog toggles and its own settings page.
#[tauri::command]
async fn addon_details(state: State<'_, AppState>, id: String) -> Result<AddonInfo, String> {
    arg(&id, "source id")?;
    let (url, off, version) = {
        let rt = state.lock();
        let view = rt
            .sources()
            .entries
            .into_iter()
            .find(|e| e.id == id)
            .ok_or("That source is no longer in the list")?;
        let off: BTreeSet<String> = view.catalogs_off.into_iter().collect();
        (view.address, off, view.version)
    };
    if url.is_empty() {
        return Err("Paste the add-on's address first".into());
    }
    blocking(move || {
        read_addon(&url, &off, &version).map_err(|v| format!("{} {}", v.reason, v.next_step))
    })
    .await
}

// ---- outside the app ----

/// Headlines for the News page. Images are local `ezimg:` URLs or absent.
#[tauri::command]
fn get_news(
    state: State<'_, AppState>,
    query: Option<endzone_core::news::store::NewsQuery>,
) -> endzone_core::news::store::NewsPage {
    let mut query = query.unwrap_or_default();
    query.limit = query.limit.clamp(1, 60);
    query.ids.truncate(60);
    state.lock().get_news(now_ms(), query)
}

/// Teams from the league list, including ones with no game on this date.
#[tauri::command]
fn team_catalog(state: State<'_, AppState>) -> Vec<endzone_core::model::CatalogTeam> {
    state.lock().team_catalog(now_ms())
}

/// Every feed in the user's order, with its last result.
#[tauri::command]
fn get_feeds(state: State<'_, AppState>) -> Vec<endzone_core::news::FeedStatusView> {
    state.lock().get_feeds()
}

/// Probe a URL before it is saved. Nothing is written.
#[tauri::command]
async fn check_feed(url: String) -> Result<endzone_core::news::FeedCheck, String> {
    arg(&url, "feed url")?;
    let parsed = parse_http_url(&url).map_err(|e| e.to_string())?;
    blocking(move || {
        let req = HttpRequest::get(CallKind::News, parsed.url.clone());
        match net::fetch_feed(&req) {
            Ok(net::FeedFetch::Body {
                bytes,
                content_type,
                ..
            }) => Ok(endzone_core::news::detect(
                &parsed.url,
                &content_type,
                &bytes,
                now_ms(),
            )),
            Ok(net::FeedFetch::NotModified) => {
                Ok(endzone_core::news::detect(&parsed.url, "", b"", now_ms()))
            }
            Err(failure) => Ok(endzone_core::news::failed_check(&failure)),
        }
    })
    .await
}

/// How each saved clip channel or playlist was last read.
#[tauri::command]
fn get_clip_sources(state: State<'_, AppState>) -> Vec<ClipSourceStatus> {
    state.lock().clip_sources()
}

/// What a pasted YouTube link, `@handle` or id leads to. Nothing is saved.
#[tauri::command]
async fn check_clip_source(text: String) -> Result<ClipSourceCheck, String> {
    if text.len() > MAX_URL_LEN {
        return Err("That's too long to be a link".into());
    }
    blocking(move || Ok(look_up_clip_source(&text, now_ms(), net::fetch_classified))).await
}

/// Read the address, then YouTube's page for it when it names a channel by handle, then the
/// public feed. `get` is the HTTP client, or canned answers in tests.
fn look_up_clip_source(
    text: &str,
    now: Millis,
    get: impl Fn(&HttpRequest) -> Result<String, FetchFailure>,
) -> ClipSourceCheck {
    let id = match clips::read_address(text) {
        Err(why) => return ClipSourceCheck::problem(None, why),
        Ok(ClipAddress::Source(id)) => id,
        Ok(ClipAddress::Page(url)) => match get(&clips::page_request(&url)) {
            Ok(html) => match clips::channel_in_page(&html) {
                Some(id) => id,
                None => {
                    return ClipSourceCheck::problem(
                        None,
                        "YouTube didn't say which channel that is. Paste a link with \
                         /channel/ in it, or a playlist link.",
                    )
                }
            },
            Err(FetchFailure::Http { status: 404, .. }) => {
                return ClipSourceCheck::problem(None, "YouTube has no channel by that name.")
            }
            Err(e) => return ClipSourceCheck::problem(None, e.to_string()),
        },
    };
    let body = get(&clips::feed_request(&id));
    ClipSourceCheck::of_feed(id, body.as_deref(), now)
}

/// Mark one feed, or every enabled feed, due now.
#[tauri::command]
fn refresh_news(state: State<'_, AppState>, feed_id: Option<String>) -> Result<(), String> {
    if let Some(id) = &feed_id {
        arg(id, "feed id")?;
    }
    state.lock().refresh_news(feed_id.as_deref())
}

/// The open game page's facts: the cached ESPN summary and what the scoreboard has. Renews a
/// 150 s lease that keeps the summary coming. The demo returns a fictional matchup, and an
/// unacknowledged ESPN adapter returns nothing.
#[tauri::command]
fn game_detail(
    state: State<'_, AppState>,
    game_id: String,
) -> Result<Option<endzone_core::detail::GameDetail>, String> {
    arg(&game_id, "game id")?;
    Ok(state.lock().game_detail(now_ms(), &game_id))
}

/// Open the stored link for a headline. The webview sends an id, never a URL.
#[tauri::command]
fn open_news(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    arg(&id, "story id")?;
    let url = state.lock().news_url(&id)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "Couldn't open the browser".to_string())
}

/// Open a news/clip link in the system browser (http/https only).
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let p = parse_http_url(&url).map_err(|e| e.to_string())?;
    app.opener()
        .open_url(p.url, None::<&str>)
        .map_err(|_| "Couldn't open the browser".to_string())
}

/// Save the learned state now (Dec 6 audit, E7). The desktop updater's Windows install exits the
/// process from inside `downloadAndInstall`, and a macOS or Linux relaunch restarts it, both
/// without the main window's `Destroyed` handler, so the UI calls this first. Desktop only
/// (`desktop.json` grants it). Takes no arguments.
#[tauri::command]
fn save_state_now(state: State<'_, AppState>) {
    persist_before_update_exit(&state);
}

fn persist_before_update_exit(state: &AppState) {
    state.lock().persist();
}

/// Provider window: the service's own page in a separate window (remote-control mode). It has
/// no IPC access (capabilities cover the main window only), can only navigate to http(s)
/// pages, and is never frame-captured. Desktop only: mobile has no second window, and the
/// mobile capability doesn't grant this command (provider sign-in isn't offered on Android).
#[tauri::command]
async fn open_provider_window(app: AppHandle, tile: u8, url: String) -> Result<(), String> {
    let p = parse_http_url(&url).map_err(|e| e.to_string())?;
    let target: tauri::Url = p.url.parse().map_err(|_| "Invalid URL".to_string())?;
    if usize::from(tile) >= endzone_core::sources::MAX_TILES {
        return Err("No such tile".into());
    }
    provider_window(&app, tile, target)
}

#[cfg(desktop)]
fn provider_window(app: &AppHandle, tile: u8, target: tauri::Url) -> Result<(), String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let label = format!("provider-{tile}");
    if let Some(w) = app.get_webview_window(&label) {
        w.navigate(target).map_err(|e| e.to_string())?;
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(target))
        .title(format!("Provider window · Tile {}", u16::from(tile) + 1))
        .inner_size(960.0, 540.0)
        .on_navigation(|u| matches!(u.scheme(), "http" | "https"))
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Phone builds: provider windows are desktop-only. The webview never gets here, because only the
/// desktop capability grants `open_provider_window`, so Tauri's ACL refuses the call first (the
/// UI hides the button on Android and turns the refusal into plain text). The stub keeps the
/// command list the same on every platform.
#[cfg(mobile)]
fn provider_window(_app: &AppHandle, _tile: u8, _target: tauri::Url) -> Result<(), String> {
    Err("Provider windows open in the desktop app".into())
}

// ---- phone ----

/// The Android media bridge (see `mobile.rs`). Granted by the Android capability only.
#[tauri::command]
async fn mobile_media(
    app: AppHandle,
    cmd: mobile::MediaCommand,
) -> Result<serde_json::Value, String> {
    cmd.validate()?;
    native_media(&app, cmd).await
}

/// Android in-app updates (Texture Manager 2's APK updater; `android_update.rs`). Desktop answers
/// `unsupported` or an error, and only `mobile.json` grants these five.
#[tauri::command]
async fn android_check_app_update(app: AppHandle) -> Result<serde_json::Value, String> {
    android_update::check_app_update(app).await
}

#[tauri::command]
async fn android_download_app_update(app: AppHandle) -> Result<serde_json::Value, String> {
    android_update::download_app_update(app).await
}

#[tauri::command]
async fn android_install_app_update(app: AppHandle, path: String) -> Result<(), String> {
    android_update::install_app_update(app, path).await
}

#[tauri::command]
async fn android_can_install_packages(app: AppHandle) -> Result<bool, String> {
    android_update::can_install_packages(app).await
}

#[tauri::command]
async fn android_open_install_permission_settings(app: AppHandle) -> Result<(), String> {
    android_update::open_install_permission_settings(app).await
}

#[cfg(not(target_os = "android"))]
async fn native_media(
    _app: &AppHandle,
    _cmd: mobile::MediaCommand,
) -> Result<serde_json::Value, String> {
    Err("Phone features are only in the Android app".into())
}

#[cfg(target_os = "android")]
async fn native_media(
    app: &AppHandle,
    cmd: mobile::MediaCommand,
) -> Result<serde_json::Value, String> {
    let handle = app
        .try_state::<mobile::android::Media<tauri::Wry>>()
        .map(|m| Arc::clone(&m.0))
        .ok_or("The phone media plugin isn't loaded")?;
    handle
        .run_mobile_plugin_async::<serde_json::Value>(cmd.method(), cmd.payload())
        .await
        .map_err(|e| e.to_string())
}

// ---- polling loop ----

fn spawn_loop(app: AppHandle, state: AppState) {
    std::thread::Builder::new()
        .name("endzone-poll".into())
        .spawn(move || loop {
            #[cfg(target_os = "android")]
            refresh_meter(&app, &state, now_ms());
            let jobs = state.lock().due_jobs(now_ms());
            for job in jobs {
                let st = state.clone();
                // One short-lived thread per request so a slow host can't stall the tick.
                let _ = std::thread::Builder::new()
                    .name("endzone-fetch".into())
                    .spawn(move || {
                        if matches!(job.kind, runtime::JobKind::News { .. }) {
                            let fetched = net::fetch_feed(&job.request);
                            st.lock().ingest_news(now_ms(), &job, fetched);
                        } else {
                            let body = net::fetch_classified(&job.request);
                            st.lock().ingest(now_ms(), &job, body);
                        }
                    });
            }
            let snap = state.lock().tick(now_ms());
            send_snapshot(&app, &state, snap);
            // Loop cadence follows Settings → Commercial check (never slower than 1 s); read
            // each pass so a change applies at once. Bound first: the lock must not be held
            // across the sleep.
            let every = state.lock().loop_interval_ms();
            std::thread::sleep(Duration::from_millis(every));
        })
        .expect("polling thread");
}

/// Ask the phone whether the network is metered, at most once a minute.
#[cfg(target_os = "android")]
fn refresh_meter(app: &AppHandle, state: &AppState, now: Millis) {
    if !state.lock().meter_refresh_due(now) {
        return;
    }
    let Some(media) = app.try_state::<mobile::android::Media<tauri::Wry>>() else {
        return;
    };
    let handle = Arc::clone(&media.0);
    let Ok(v) = handle.run_mobile_plugin::<serde_json::Value>("isMetered", serde_json::json!({}))
    else {
        state.lock().note_meter_failed(now);
        return;
    };
    let metered = v.get("metered").and_then(|b| b.as_bool()).unwrap_or(true);
    let background = v
        .get("background")
        .and_then(|b| b.as_bool())
        .unwrap_or(false);
    state.lock().note_meter(now, metered, background);
}

/// `ENDZONE_SMOKE_EXIT_MS=<ms>`: exit cleanly after a delay (headless smoke test).
fn smoke_exit(app: &AppHandle) {
    let Some(ms) = std::env::var("ENDZONE_SMOKE_EXIT_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
    else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(ms));
        if let Some(st) = app.try_state::<AppState>() {
            let snap = st.lock().snapshot(now_ms());
            println!(
                "endzone smoke: mode={:?} tiles={} games={} featured={:?} ui_ipc_calls={}",
                snap.mode,
                snap.tiles.len(),
                snap.games.len(),
                snap.featured,
                UI_SNAPSHOT_CALLS.load(Ordering::Relaxed)
            );
        }
        app.exit(0);
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let display = DisplayState::from_process();
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    // Desktop app updater and relaunch, as in Texture Manager 2 (latest.json on the GitHub release,
    // minisign-checked against plugins.updater.pubkey). Never built for Android or iOS.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(mobile::android::init())
        .plugin(mobile::android::init_ocr())
        .plugin(android_update::android::init());
    builder
        .plugin(startup::init(display))
        .register_uri_scheme_protocol(logos::SCHEME, |ctx, request| {
            let cache = ctx
                .app_handle()
                .try_state::<Arc<logos::LogoCache>>()
                .map(|s| Arc::clone(&s));
            logos::respond(cache.as_deref(), request.uri().path())
        })
        .register_uri_scheme_protocol(imgcache::NEWS_SCHEME, |ctx, request| {
            let cache = ctx
                .app_handle()
                .try_state::<Arc<imgcache::NewsImageCache>>()
                .map(|s| Arc::clone(&s));
            imgcache::respond(cache.as_deref().map(|c| c.cache()), request.uri().path())
        })
        // The state behind the commands is managed already (startup.rs): the page can call them
        // before this closure runs.
        .setup(|app| {
            apply_display_at_start(app.handle(), &app.state::<DisplayState>());
            // Controllers, read natively: the webview's Gamepad API can't be relied on.
            gamepad::spawn(app.handle().clone());
            let state = app.state::<AppState>().inner().clone();
            spawn_loop(app.handle().clone(), state);
            smoke_exit(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    if let Some(st) = window.app_handle().try_state::<AppState>() {
                        persist_before_update_exit(&st);
                    }
                }
            }
            fullscreen_win::watch(window, event);
            window_away::watch(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            engine_command,
            get_settings,
            save_settings,
            set_secret,
            retry_data,
            list_sources,
            source_count,
            read_manifest,
            add_addon_stream,
            remove_source,
            assign_source,
            try_mirror,
            detect_source,
            save_source,
            edit_source,
            remove_source_entry,
            undo_remove_source,
            list_channels,
            check_source,
            refresh_source,
            find_streams,
            test_stream,
            pin_stream,
            addon_details,
            find_another_stream,
            watch_game,
            list_linear_channels,
            watch_channel,
            get_news,
            team_catalog,
            get_feeds,
            check_feed,
            get_clip_sources,
            check_clip_source,
            refresh_news,
            open_news,
            game_detail,
            open_external,
            open_provider_window,
            save_state_now,
            get_display_mode,
            window_mode,
            keep_awake,
            mobile_media,
            android_check_app_update,
            android_download_app_update,
            android_install_app_update,
            android_can_install_packages,
            android_open_install_permission_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EndZone");
}

#[cfg(test)]
mod clip_lookup_tests {
    use super::*;

    #[test]
    fn a_known_channel_list_is_not_sent_again() {
        let channel = |id: &str, logo: Option<&str>| LinearChannel {
            id: id.into(),
            kind: "tv".into(),
            name: "Harbor Sports".into(),
            description: String::new(),
            manifest_url: "https://addon.example.com/manifest.json".into(),
            logo: logo.map(Into::into),
        };
        let first = ChannelAnswer::new(vec![channel("a", None)], None);
        assert_eq!(first.channels.as_ref().unwrap().len(), 1);
        assert!(first.rev < 1 << 53, "a number in the page is exact to here");
        let again = ChannelAnswer::new(vec![channel("a", None)], Some(first.rev));
        assert_eq!(again.rev, first.rev);
        assert_eq!(
            serde_json::to_value(&again).unwrap(),
            serde_json::json!({ "rev": first.rev })
        );
        // A mark that finished downloading is a new list.
        let marked = vec![channel("a", Some("ezlogo://localhost/a"))];
        let marked = ChannelAnswer::new(marked, Some(first.rev));
        assert_ne!(marked.rev, first.rev);
        assert!(marked.channels.is_some());
        // An empty list is also a list the page has to be told about once.
        assert!(ChannelAnswer::new(Vec::new(), None).channels.is_some());
    }
    use std::cell::RefCell;

    const FEED: &str = include_str!("../../crates/endzone-core/fixtures/clips/channel.xml");
    const NBA: &str = "UCWJ2lWNubArHWmf3FIHbfcQ";

    /// Looks `text` up against canned answers. Returns the result and the addresses asked for.
    fn look_up(
        text: &str,
        answer: impl Fn(&str) -> Result<String, FetchFailure>,
    ) -> (ClipSourceCheck, Vec<String>) {
        let asked = RefCell::new(Vec::new());
        let check = look_up_clip_source(text, 1_794_679_200_000, |req| {
            assert!(!req.headers.iter().any(|h| h.is_sensitive()));
            asked.borrow_mut().push(req.url.clone());
            answer(&req.url)
        });
        (check, asked.into_inner())
    }

    #[test]
    fn a_handle_is_read_from_its_page_and_then_its_feed() {
        let page = format!(
            r#"<link rel="alternate" type="application/rss+xml" href="https://www.youtube.com/feeds/?channel_id={NBA}">"#
        );
        let (check, asked) = look_up("youtube.com/@NBA", |url| {
            Ok(if url.contains("/@") {
                page.clone()
            } else {
                FEED.into()
            })
        });
        assert_eq!(check.id.as_deref(), Some(NBA));
        assert_eq!(check.title, "Placeholder Sports");
        assert_eq!(check.problem, None);
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[0], "https://www.youtube.com/@NBA");
        assert!(asked[1].ends_with(&format!("?channel_id={NBA}")));
    }

    #[test]
    fn nothing_is_fetched_for_a_bad_address_and_every_failure_says_why() {
        let (check, asked) = look_up("https://example.org/@NBA", |_| panic!("no request"));
        assert!(asked.is_empty() && check.id.is_none());
        assert!(check.problem.unwrap().contains("YouTube link"));

        let status = |status| {
            move |_: &str| {
                Err(FetchFailure::Http {
                    host: "www.youtube.com".into(),
                    status,
                })
            }
        };
        let (check, _) = look_up("@nobody", status(404));
        assert_eq!(check.id, None);
        assert!(check.problem.unwrap().contains("no channel by that name"));
        let (check, _) = look_up("@NBA", |_| Ok("<html>a consent page</html>".into()));
        assert!(check.problem.unwrap().contains("/channel/"));
        // The id is known, so it can still be saved.
        let (check, _) = look_up("PLfictional-one", status(404));
        assert_eq!(check.id.as_deref(), Some("PLfictional-one"));
        assert!(check.problem.unwrap().contains("no public feed"));
    }
}

#[cfg(test)]
mod security_tests;

#[cfg(test)]
mod android_config_tests;

#[cfg(test)]
mod release_config_tests;

#[cfg(test)]
mod update_exit_tests {
    use super::{persist_before_update_exit, AppState};
    use crate::settings::Store;
    use crate::Runtime;

    #[test]
    fn the_state_is_saved_before_an_update_exits() {
        let dir = std::env::temp_dir().join(format!("endzone-update-exit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let state = AppState::new(Runtime::new(Store::new(&dir), 0));
        assert!(
            std::fs::read_dir(&dir).unwrap().next().is_none(),
            "nothing saved yet"
        );
        persist_before_update_exit(&state);
        let saved = Store::new(&dir).load_report();
        assert!(saved.1.is_none(), "{:?}", saved.1);
        assert!(
            std::fs::read_dir(&dir).unwrap().next().is_some(),
            "the settings file was written"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod frame_tests {
    use super::{read_frame, FrameReader};
    use crate::settings::Store;
    use crate::Runtime;
    use endzone_core::engine::{Command, OcrSample};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    struct Holding {
        runtime: Arc<Mutex<Runtime>>,
        started: Arc<AtomicBool>,
    }

    impl FrameReader for Holding {
        fn read(&self, _sample: &OcrSample) -> crate::ocr::Outcome {
            assert!(
                self.runtime.try_lock().is_ok(),
                "recognition ran while the runtime mutex was held"
            );
            self.started.store(true, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(200));
            crate::ocr::Outcome::Unavailable
        }
    }

    fn sample() -> OcrSample {
        OcrSample {
            width: 2,
            height: 2,
            top: 1,
            top_frac: 0.5,
            bottom_frac: 0.5,
            gray: "AAAA".into(),
        }
    }

    #[test]
    fn recognition_does_not_hold_the_runtime_lock() {
        let dir = std::env::temp_dir().join(format!("endzone-ocr-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let runtime = Arc::new(Mutex::new(Runtime::new(Store::new(&dir), 0)));
        let started = Arc::new(AtomicBool::new(false));
        let reader = Holding {
            runtime: Arc::clone(&runtime),
            started: Arc::clone(&started),
        };
        let rt2 = Arc::clone(&runtime);
        let started2 = Arc::clone(&started);
        let other = std::thread::spawn(move || {
            while !started2.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            let began = Instant::now();
            let mut guard = rt2.lock().unwrap_or_else(|e| e.into_inner());
            let _ = guard.command(1, Command::Unpin);
            began.elapsed()
        });
        let mut cmd = Command::ObserveFrame {
            tile: 0,
            width: 2,
            height: 2,
            gray: String::new(),
            read: None,
            ocr: Some(sample()),
        };
        assert!(!read_frame(&mut cmd, &reader));
        let elapsed = other.join().expect("thread");
        assert!(
            elapsed < Duration::from_millis(150),
            "a non-frame command waited {elapsed:?} on recognition"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ez-006 PERF-15: no system text engine (a Windows PC with no OCR language) leaves the
    /// frame to the core's own reader. Only a failed read skips it.
    #[test]
    fn a_frame_with_no_text_engine_goes_to_the_core_reader() {
        let frame = || Command::ObserveFrame {
            tile: 0,
            width: 2,
            height: 2,
            gray: String::new(),
            read: None,
            ocr: None,
        };
        let mut cmd = frame();
        assert!(!super::finish_frame(
            &mut cmd,
            crate::ocr::Outcome::Unavailable
        ));
        assert!(matches!(cmd, Command::ObserveFrame { read: None, .. }));
        let mut cmd = frame();
        assert!(super::finish_frame(&mut cmd, crate::ocr::Outcome::Failed));
        let mut cmd = frame();
        assert!(!super::finish_frame(
            &mut cmd,
            crate::ocr::Outcome::Words(Vec::new())
        ));
        assert!(matches!(cmd, Command::ObserveFrame { read: Some(_), .. }));
    }

    /// ez-006 PERF-4: a picture sample sends a snapshot only when its tick changed a decision.
    #[test]
    fn an_early_or_quiet_frame_sends_no_snapshot() {
        let dir = std::env::temp_dir().join(format!("endzone-emit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut rt = Runtime::new(Store::new(&dir), 0);
        rt.tick(0);
        assert!(
            super::frame_snapshot(&mut rt, None).is_some(),
            "the first tick has nothing to compare with, so it is sent"
        );
        for _ in 0..3 {
            rt.tick(0);
        }
        let before = rt.tick_count();
        assert!(
            super::frame_snapshot(&mut rt, Some(before)).is_none(),
            "an early frame did not tick"
        );
        rt.tick(0);
        assert!(!rt.last_tick_decided());
        assert!(
            super::frame_snapshot(&mut rt, Some(before)).is_none(),
            "a tick that changed nothing the viewer acts on"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
