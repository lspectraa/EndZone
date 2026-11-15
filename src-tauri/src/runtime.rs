//! Shell runtime: owns the engine (demo or live), the settings store and the polling state.
//! No Tauri types here so it can be unit-tested; `lib.rs` wraps it in commands and a thread.

use crate::settings::{SecretKind, SettingsView, Store, Stored};
use endzone_core::data::cfbd::CfbdAdapter;
use endzone_core::data::espn::EspnAdapter;
use endzone_core::data::{AdapterKind, DataAdapter};
use endzone_core::demo::{DemoDriver, DEMO_SEED};
use endzone_core::engine::{Command, CommandResult, Engine, EngineMode, UiSnapshot};
use endzone_core::health::{self, DataStatus, FetchFailure};
use endzone_core::http::HttpRequest;
use endzone_core::media;
use endzone_core::model::{DetectionMode, Millis};
use endzone_core::session::{self, civil_date, slate_query_for, LivePoller, PollTarget};
use endzone_core::sources::addon::{AcceptedStream, StreamTriage};
use endzone_core::sources::lineup::Channel;
use std::time::Instant;

const NEWS_EVERY_MS: u64 = 10 * 60_000;
const CLIPS_EVERY_MS: u64 = 15 * 60_000;
const ERROR_TOAST_EVERY_MS: u64 = 60_000;
const BUDGET_SAVE_EVERY_MS: u64 = 60_000;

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
    News { label: String },
    Clips,
}

#[derive(Debug, Clone)]
pub struct Job {
    pub kind: JobKind,
    pub request: HttpRequest,
}

/// Most tuner/playlist channels remembered for `add_channel`.
const MAX_OFFERED: usize = 2_000;

pub struct Runtime {
    store: Store,
    pub stored: Stored,
    mode: Mode,
    last: Option<UiSnapshot>,
    triage: Option<((String, String, String), StreamTriage)>,
    /// Channels the shell itself read from a tuner or an M3U playlist. `add_channel` only takes
    /// one of these, so the webview can't invent a URL or clear a channel's DRM flag.
    offered: Vec<Channel>,
    next_news: Millis,
    next_clips: Millis,
    last_error_toast: Millis,
    last_budget_save: Millis,
}

fn month_of(now: Millis) -> String {
    let (y, m, _) = civil_date(now);
    format!("{y:04}-{m:02}")
}

impl Runtime {
    pub fn new(store: Store, now: Millis) -> Self {
        let stored = store.load();
        let mut rt = Self {
            store,
            stored,
            mode: Mode::Demo {
                driver: Box::new(DemoDriver::new(DEMO_SEED, Default::default())),
                started: Instant::now(),
            },
            last: None,
            triage: None,
            offered: Vec::new(),
            next_news: 0,
            next_clips: 0,
            last_error_toast: 0,
            last_budget_save: now,
        };
        rt.rebuild(now);
        rt
    }

    fn live_adapter(&self) -> Option<AdapterKind> {
        let has_key = !self.stored.secret(SecretKind::Cfbd).is_empty();
        self.stored.prefs.live_adapter(has_key)
    }

    /// Demo data unless the user has a data adapter configured or has added a stream.
    pub fn wants_live(&self) -> bool {
        self.live_adapter().is_some() || self.stored.session.has_streams()
    }

    pub fn is_demo(&self) -> bool {
        matches!(self.mode, Mode::Demo { .. })
    }

    /// Recreate the engine for the current settings (mode or adapter changed).
    pub fn rebuild(&mut self, now: Millis) {
        let cfg = self.stored.prefs.engine_config();
        if !self.wants_live() {
            self.mode = Mode::Demo {
                driver: Box::new(DemoDriver::new(DEMO_SEED, cfg)),
                started: Instant::now(),
            };
            self.last = None;
            return;
        }
        let mut engine = Engine::new(EngineMode::Live, cfg);
        let poller = self.live_adapter().map(|kind| {
            let adapter: Box<dyn DataAdapter> = match kind {
                AdapterKind::Cfbd => {
                    Box::new(CfbdAdapter::new(self.stored.secret(SecretKind::Cfbd)))
                }
                AdapterKind::Espn => Box::new(EspnAdapter::new(true)),
            };
            let used = self.stored.used_this_month(&month_of(now));
            Box::new(LivePoller::new(adapter, slate_query_for(now), used))
        });
        // Streams only (no adapter) is explained by the status line in the snapshot.
        if self.live_adapter() == Some(AdapterKind::Espn) {
            engine.info(now, endzone_core::data::espn::PERSONAL_USE_NOTICE);
        }
        self.mode = Mode::Live {
            engine: Box::new(engine),
            poller,
        };
        self.next_news = 0;
        self.next_clips = 0;
        self.last = None;
        self.refresh_tiles();
    }

    /// Push the session's tiles to the live engine (after sources change or a scoreboard).
    fn refresh_tiles(&mut self) {
        let Mode::Live { engine, poller } = &mut self.mode else {
            return;
        };
        let session = &self.stored.session;
        let mut tiles = session.engine_tiles(poller.is_some());
        // Keep engine-side manual mapping and delay edits for tiles that still exist.
        for t in &mut tiles {
            if let Some(e) = engine.tiles.iter().find(|e| e.index == t.index) {
                if e.matched_by.as_deref() == Some("manual") {
                    t.game_id = e.game_id.clone();
                    t.matched_by = e.matched_by.clone();
                }
                t.delay_ms = e.delay_ms;
            }
        }
        let games: Vec<_> = engine.slate.games().cloned().collect();
        session::auto_map(&mut tiles, &session.sources.sources, &games);
        // The scorebug matcher is in the core, but sampling frames from the players isn't wired
        // in this MVP, so live tiles run data-only detection (and say so in the sources table).
        for t in &mut tiles {
            t.detection = DetectionMode::DataOnly;
        }
        engine.set_tiles(tiles, session.tile_sources());
    }

    /// Re-check the tile↔game mapping after new scoreboard data.
    fn remap_if_needed(&mut self) {
        let Mode::Live { engine, .. } = &mut self.mode else {
            return;
        };
        let games: Vec<_> = engine.slate.games().cloned().collect();
        let mut tiles = engine.tiles.clone();
        session::auto_map(&mut tiles, &self.stored.session.sources.sources, &games);
        if tiles != engine.tiles {
            let sources = self.stored.session.tile_sources();
            engine.set_tiles(tiles, sources);
        }
    }

    pub fn tick(&mut self, now: Millis) -> UiSnapshot {
        let snap = match &mut self.mode {
            Mode::Demo { driver, started } => {
                driver.snapshot_at(started.elapsed().as_millis() as u64)
            }
            Mode::Live { engine, .. } => engine.tick(now),
        };
        let mut snap = snap;
        snap.data_status = self.data_status(now);
        self.last = Some(snap.clone());
        snap
    }

    pub fn snapshot(&mut self, now: Millis) -> UiSnapshot {
        match &self.last {
            Some(s) => s.clone(),
            None => self.tick(now),
        }
    }

    pub fn command(&mut self, now: Millis, cmd: Command) -> CommandResult {
        let res = match &mut self.mode {
            Mode::Demo { driver, started } => {
                driver.command(started.elapsed().as_millis() as u64, cmd)
            }
            Mode::Live { engine, .. } => {
                let r = engine.command(now, cmd);
                let tiles = engine.tiles.clone();
                self.stored.session.sync_from_engine(&tiles);
                let _ = self.store.save(&self.stored);
                r
            }
        };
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
        let feeds_changed = next.news_feeds != self.stored.prefs.news_feeds
            || next.clip_playlists != self.stored.prefs.clip_playlists;
        self.stored.prefs = next;
        self.store.save(&self.stored)?;
        if self.live_adapter() != before_adapter || self.wants_live() == self.is_demo() {
            self.rebuild(now);
        } else {
            let cfg = self.stored.prefs.engine_config();
            match &mut self.mode {
                Mode::Demo { driver, .. } => driver.engine_mut().apply_config(&cfg),
                Mode::Live { engine, .. } => {
                    engine.apply_config(&cfg);
                    if feeds_changed {
                        engine.clear_media();
                        self.next_news = 0;
                        self.next_clips = 0;
                    }
                }
            }
        }
        Ok(self.stored.view())
    }

    pub fn set_secret(
        &mut self,
        now: Millis,
        kind: SecretKind,
        value: &str,
    ) -> Result<SettingsView, String> {
        self.stored.set_secret(kind, value)?;
        self.store.save(&self.stored)?;
        if kind == SecretKind::Cfbd {
            self.rebuild(now);
        } else {
            self.next_clips = 0;
        }
        Ok(self.stored.view())
    }

    // ---- sources ----

    pub fn sources(&self) -> session::SourcesState {
        self.stored.session.state()
    }

    fn after_sources_change(&mut self, now: Millis) -> Result<session::SourcesState, String> {
        self.store.save(&self.stored)?;
        if self.wants_live() == self.is_demo() {
            self.rebuild(now);
        } else {
            self.refresh_tiles();
        }
        self.tick(now);
        Ok(self.sources())
    }

    /// Place a newly added source on a free tile; if all tiles are used it stays listed.
    fn place(&mut self, id: String) {
        let _ = self.stored.session.assign_next(&id);
    }

    pub fn add_stream_url(
        &mut self,
        now: Millis,
        url: &str,
        hint: Option<String>,
    ) -> Result<session::SourcesState, String> {
        let hint = hint.map(|h| h.trim().to_string()).filter(|h| !h.is_empty());
        let id = self
            .stored
            .session
            .sources
            .add_stream_url(url, hint)
            .map_err(|e| e.to_string())?
            .id
            .clone();
        self.place(id);
        self.after_sources_change(now)
    }

    pub fn cache_triage(
        &mut self,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
        t: StreamTriage,
    ) {
        self.triage = Some((
            (manifest_url.into(), content_type.into(), channel_id.into()),
            t,
        ));
    }

    pub fn cached_stream(
        &self,
        manifest_url: &str,
        content_type: &str,
        channel_id: &str,
        index: usize,
    ) -> Option<AcceptedStream> {
        let ((m, kind, c), t) = self.triage.as_ref()?;
        (m == manifest_url && kind == content_type && c == channel_id)
            .then(|| t.accepted.get(index).cloned())
            .flatten()
    }

    pub fn add_addon_stream(
        &mut self,
        now: Millis,
        stream: &AcceptedStream,
        channel_name: &str,
    ) -> Result<session::SourcesState, String> {
        let name: String = channel_name.trim().chars().take(60).collect();
        let id = self
            .stored
            .session
            .sources
            .add_addon_stream(stream, &name)
            .id
            .clone();
        self.place(id);
        self.after_sources_change(now)
    }

    /// Remember the channels last read from a tuner or playlist (capped).
    pub fn offer_channels(&mut self, channels: &[Channel]) {
        self.offered = channels.iter().take(MAX_OFFERED).cloned().collect();
    }

    pub fn add_channel(
        &mut self,
        now: Millis,
        channel: &Channel,
    ) -> Result<session::SourcesState, String> {
        // Use the shell's own copy (URL, DRM flag and headers as read), never the UI's.
        let offered = self
            .offered
            .iter()
            .find(|c| c.url == channel.url)
            .cloned()
            .ok_or("Read the tuner or playlist again, then pick the channel")?;
        endzone_core::sources::url::parse_http_url(&offered.url).map_err(|e| e.to_string())?;
        let id = self
            .stored
            .session
            .sources
            .add_channel(&offered)
            .ok_or("That channel is copy-protected and can't be played")?
            .id
            .clone();
        self.place(id);
        self.after_sources_change(now)
    }

    pub fn remove_source(
        &mut self,
        now: Millis,
        id: &str,
    ) -> Result<session::SourcesState, String> {
        if !self.stored.session.remove_source(id) {
            return Err("No such source".into());
        }
        self.after_sources_change(now)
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
        let Mode::Live { engine, poller } = &mut self.mode else {
            return vec![];
        };
        let mut jobs: Vec<Job> = poller
            .as_mut()
            .map(|p| p.due(now, engine))
            .unwrap_or_default()
            .into_iter()
            .map(|j| Job {
                kind: JobKind::Data(j.target),
                request: j.request,
            })
            .collect();
        if now >= self.next_news {
            self.next_news = now + NEWS_EVERY_MS;
            for f in &self.stored.prefs.news_feeds {
                if let Ok(request) = media::feed_request(&f.url) {
                    jobs.push(Job {
                        kind: JobKind::News {
                            label: f.label.clone(),
                        },
                        request,
                    });
                }
            }
        }
        if now >= self.next_clips {
            self.next_clips = now + CLIPS_EVERY_MS;
            let key = self.stored.secret(SecretKind::Youtube);
            if !key.is_empty() {
                for p in &self.stored.prefs.clip_playlists {
                    let id = media::uploads_playlist_id(p).unwrap_or_else(|| p.clone());
                    jobs.push(Job {
                        kind: JobKind::Clips,
                        request: media::playlist_request(&id, &key),
                    });
                }
            }
        }
        jobs
    }

    /// Feed a finished request back in. Data-feed failures go to the poller's health (backoff
    /// and the status line in the snapshot); other errors become a rate-limited toast. Nothing
    /// shown ever includes a key.
    pub fn ingest(&mut self, now: Millis, job: &Job, body: Result<String, FetchFailure>) {
        let Mode::Live { engine, poller } = &mut self.mode else {
            return;
        };
        let host = crate::net::host_of(&job.request.url).to_string();
        let mut feed_reported = false;
        let result: Result<(), String> = match &job.kind {
            JobKind::Data(t) => match poller.as_mut() {
                Some(p) => {
                    let r = p.ingest_response(engine, now, t, &host, body.as_deref());
                    // Scoreboard failures and feed-wide ones (offline, rate limit, refused key)
                    // are on the status line; a single play-by-play page failing is not.
                    feed_reported = r.is_err()
                        && (matches!(t, PollTarget::Scoreboard(_))
                            || body.as_ref().err().is_some_and(FetchFailure::is_global));
                    r
                }
                None => Err("no adapter".into()),
            },
            JobKind::News { label } => body.map_err(|e| e.to_string()).map(|b| {
                for item in media::parse_feed(&b, label, now, 6).into_iter().rev() {
                    engine.add_news(item);
                }
            }),
            JobKind::Clips => body.map_err(|e| e.to_string()).and_then(|b| {
                let clips = media::parse_playlist_items(&b, now).map_err(|e| e.to_string())?;
                for c in clips.into_iter().rev() {
                    engine.add_clip(c);
                }
                Ok(())
            }),
        };
        if let Err(e) = result {
            // The status line already explains feed-wide problems; toast the rest.
            if !feed_reported && now.saturating_sub(self.last_error_toast) >= ERROR_TOAST_EVERY_MS {
                self.last_error_toast = now;
                let what = match job.kind {
                    JobKind::Data(_) => "Data",
                    JobKind::News { .. } => "News feed",
                    JobKind::Clips => "Clips",
                };
                let msg = format!("{what}: {e}");
                let msg = endzone_core::secret::scrub(&msg, &self.stored.secret(SecretKind::Cfbd));
                let msg =
                    endzone_core::secret::scrub(&msg, &self.stored.secret(SecretKind::Youtube));
                engine.info(now, msg);
            }
        }
        if matches!(job.kind, JobKind::Data(PollTarget::Scoreboard(_))) {
            self.remap_if_needed();
        }
        self.note_budget(now);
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
            Some(p) => p.health.status(now).map(|mut s| {
                s.message =
                    endzone_core::secret::scrub(&s.message, &self.stored.secret(SecretKind::Cfbd));
                s
            }),
            None => Some(health::no_adapter_status()),
        }
    }

    fn note_budget(&mut self, now: Millis) {
        let Mode::Live {
            poller: Some(p), ..
        } = &self.mode
        else {
            return;
        };
        let used = p.used_this_month();
        self.stored.note_budget(&month_of(now), used);
        if now.saturating_sub(self.last_budget_save) >= BUDGET_SAVE_EVERY_MS {
            self.last_budget_save = now;
            let _ = self.store.save(&self.stored);
        }
    }

    pub fn persist(&self) {
        let _ = self.store.save(&self.stored);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use endzone_core::model::Sport;
    use std::path::PathBuf;

    const NOW: Millis = 1_794_679_200_000;

    fn rt(name: &str) -> (Runtime, PathBuf) {
        let d = std::env::temp_dir().join(format!("endzone-rt-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        (Runtime::new(Store::new(&d), NOW), d)
    }

    #[test]
    fn first_run_is_demo_with_no_sources_and_no_calls() {
        let (mut r, d) = rt("demo");
        assert!(r.is_demo());
        assert!(r.sources().sources.is_empty());
        assert!(r.due_jobs(NOW).is_empty());
        let s = r.tick(NOW);
        assert_eq!(s.mode, EngineMode::Demo);
        assert!(!s.tiles.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn adding_a_stream_switches_to_live_and_removing_it_returns_to_demo() {
        let (mut r, d) = rt("streams");
        let st = r
            .add_stream_url(
                NOW,
                "https://stream.example.org/live/index.m3u8",
                Some("Ch 4".into()),
            )
            .unwrap();
        assert_eq!(st.sources.len(), 1);
        assert_eq!(st.tiles[0].source_id.as_deref(), Some("src-1"));
        assert!(!r.is_demo());
        let snap = r.tick(NOW + 1_000);
        assert_eq!(snap.mode, EngineMode::Live);
        assert_eq!(snap.tiles.len(), 1);
        assert_eq!(snap.tiles[0].detection, DetectionMode::DataOnly);
        assert_eq!(
            snap.tiles[0].source.as_ref().unwrap().type_label,
            "HLS stream URL"
        );
        // Streams only: no data adapter, so nothing is polled, and the status line says why.
        assert!(r.due_jobs(NOW + 2_000).is_empty());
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
    fn cfbd_key_and_adapter_start_live_polling_without_leaking_the_key() {
        let (mut r, d) = rt("cfbd");
        r.save_settings(NOW, &serde_json::json!({"dataAdapter": "cfbd"}))
            .unwrap();
        assert!(r.is_demo(), "no key yet → still demo");
        let v = r
            .set_secret(NOW, SecretKind::Cfbd, "cfbd-key-not-real-1234")
            .unwrap();
        assert_eq!(v.cfbd_key_hint, "set (…1234)");
        assert!(!r.is_demo());
        let jobs = r.due_jobs(NOW);
        assert!(matches!(
            jobs[0].kind,
            JobKind::Data(PollTarget::Scoreboard(Sport::CollegeFootball))
        ));
        assert!(!jobs[0].request.url.contains("cfbd-key-not-real"));
        let body = include_str!("../../crates/endzone-core/fixtures/cfbd/scoreboard.json");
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
                host: "api.example.org".into(),
                status: 401,
            }),
        );
        let snap = r.tick(NOW + 3_000);
        let st = snap.data_status.clone().expect("status line");
        assert_eq!(st.kind, health::DataStatusKind::BadKey);
        assert!(st.actions.contains(&health::Recovery::OpenSettings));
        let json = serde_json::to_string(&snap).unwrap();
        assert!(!json.contains("cfbd-key-not-real"));
        assert!(snap.toasts.iter().all(|t| !t.text.starts_with("Data:")));
        assert!(
            r.due_jobs(NOW + 600_000).is_empty(),
            "refused key: no polling"
        );
        r.retry_data().unwrap();
        assert!(
            !r.due_jobs(NOW + 600_000).is_empty(),
            "retry now polls again"
        );
        // A non-feed-wide failure (one play-by-play page) still toasts, scrubbed.
        let plays = Job {
            kind: JobKind::Data(PollTarget::Plays("g1".into())),
            request: sb.request.clone(),
        };
        r.ingest(
            NOW + 700_000,
            &plays,
            Err(FetchFailure::Other {
                host: "api.example.org".into(),
                why: "bad cfbd-key-not-real-1234".into(),
            }),
        );
        let snap = r.tick(NOW + 700_001);
        assert!(snap
            .toasts
            .iter()
            .all(|t| !t.text.contains("cfbd-key-not-real")));
        assert!(snap.toasts.iter().any(|t| t.text.starts_with("Data:")));
        let file = std::fs::read_to_string(d.join(crate::settings::FILE_NAME)).unwrap();
        assert!(file.contains("cfbd-key-not-real-1234"), "stored locally");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn settings_apply_without_rebuilding_the_demo() {
        let (mut r, d) = rt("settings");
        let v = r
            .save_settings(
                NOW,
                &serde_json::json!({"sensitivity": 6, "breakPresentation": "collapse"}),
            )
            .unwrap();
        assert_eq!(v.prefs.sensitivity, 6);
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
        // Nothing offered yet: the UI can't add a channel the shell never read.
        assert!(r.add_channel(NOW, &ok).is_err());
        r.offer_channels(&[ch.clone(), ok.clone()]);
        assert!(r.add_channel(NOW, &ch).is_err());
        // Forging drm=false in the UI copy doesn't help: the shell's copy wins.
        let forged = Channel {
            drm: false,
            ..ch.clone()
        };
        assert!(r.add_channel(NOW, &forged).is_err());
        // A URL that was never offered is refused.
        let invented = Channel {
            url: "http://192.168.1.99/auto/v9.1".into(),
            ..ok.clone()
        };
        assert!(r.add_channel(NOW, &invented).is_err());
        let st = r.add_channel(NOW, &ok).unwrap();
        assert_eq!(st.sources[0].label, "Antenna tuner · ch 4.1");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn news_feeds_are_polled_in_live_mode_only() {
        let (mut r, d) = rt("news");
        r.save_settings(
            NOW,
            &serde_json::json!({"newsFeeds": [{"label": "Mine", "url": "https://news.example.org/rss"}]}),
        )
        .unwrap();
        assert!(r.due_jobs(NOW).is_empty());
        r.add_stream_url(NOW, "https://stream.example.org/a.m3u8", None)
            .unwrap();
        let jobs = r.due_jobs(NOW);
        assert_eq!(jobs.len(), 1);
        let rss = r#"<rss><channel><item><title>Lakeshire wins</title><link>https://news.example.org/a</link><description>body</description></item></channel></rss>"#;
        r.ingest(NOW, &jobs[0], Ok(rss.into()));
        let snap = r.tick(NOW + 1);
        assert_eq!(snap.news[0].headline, "Lakeshire wins");
        assert!(
            r.due_jobs(NOW + 1_000).is_empty(),
            "not again for 10 minutes"
        );
        let _ = std::fs::remove_dir_all(d);
    }
}
