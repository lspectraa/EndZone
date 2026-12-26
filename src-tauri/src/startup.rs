//! What the commands need, registered before the webview exists (ez-040).
//!
//! Tauri builds the windows of `tauri.conf.json` first and only then runs the app's `.setup()`
//! closure. On Android the page is loaded on another thread and can call `get_settings` while that
//! closure is still reading files. The call then fails with "state not managed for field `state` on
//! command `get_settings`" and the UI stays on its default settings, so a saved ESPN choice looks
//! lost. Plugin setup hooks run before any window is built, so the state is managed in one.

use crate::runtime::Runtime as EngineRuntime;
use crate::settings::Store;
use crate::{imgcache, logos, now_ms, AppState, DisplayState};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

/// The app's own folders.
pub(crate) struct Dirs {
    /// `settings.json` and the learned state.
    pub config: PathBuf,
    /// Logos, news and news pictures. Without it the UI draws monograms and cards with no picture.
    pub cache: Option<PathBuf>,
}

impl Dirs {
    /// Asked first in [`manage`]: on Android the answer comes from the activity, so nothing that
    /// reads the device over JNI (the CA store behind the HTTP clients) runs before it is there.
    fn of<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Self> {
        Ok(Self {
            config: app.path().app_config_dir()?,
            cache: app.path().app_cache_dir().ok(),
        })
    }
}

/// Register it after the platform plugins and before the app is built.
pub(crate) fn init<R: Runtime>(display: DisplayState) -> TauriPlugin<R> {
    plugin(display, Dirs::of)
}

fn plugin<R: Runtime>(
    display: DisplayState,
    dirs: impl FnOnce(&AppHandle<R>) -> tauri::Result<Dirs> + Send + 'static,
) -> TauriPlugin<R> {
    Builder::new("endzone-state")
        .setup(move |app, _api| {
            manage(app, dirs(app)?, display);
            Ok(())
        })
        .build()
}

/// Everything a command or a URI scheme handler takes from the app.
fn manage<R: Runtime>(app: &AppHandle<R>, dirs: Dirs, display: DisplayState) {
    let state = AppState::new(EngineRuntime::new(Store::new(&dirs.config), now_ms()));
    if let Some(dir) = dirs.cache {
        // Team logos from the data feeds, cached on disk and served as `ezlogo:` URLs.
        if let Ok(fetcher) = logos::HttpFetcher::new() {
            let cache = Arc::new(logos::LogoCache::new(
                logos::cache_dir(&dir),
                Arc::new(fetcher),
            ));
            app.manage(Arc::clone(&cache));
            state.lock().set_logo_cache(cache);
        }
        // News pictures, cached on disk and served as `ezimg:` URLs. Remote image URLs never
        // reach the webview.
        state.lock().set_news_dir(dir.join("news"));
        if let Ok(fetcher) = imgcache::HttpFetcher::new(imgcache::NEWS_MAX_FILE) {
            let cache = Arc::new(imgcache::NewsImageCache::new(
                imgcache::news_cache_dir(&dir),
                Arc::new(fetcher),
            ));
            app.manage(Arc::clone(&cache));
            state.lock().set_news_images(cache);
        }
    }
    app.manage(display);
    app.manage(state);
}

// Tauri's mock app does not link into a test binary on Windows without the app's manifest.
#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::webview::InvokeRequest;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("endzone-start-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    /// The app as `run` builds it, with its files in `dir`. `ran` turns true once `.setup()` runs.
    fn app(dir: &std::path::Path, ran: &Arc<AtomicBool>) -> tauri::App<MockRuntime> {
        let config = dir.to_path_buf();
        let ran = Arc::clone(ran);
        mock_builder()
            .plugin(plugin(DisplayState::from_process(), move |_| {
                Ok(Dirs {
                    config,
                    cache: None,
                })
            }))
            .setup(move |_| {
                ran.store(true, Ordering::Relaxed);
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                crate::get_settings,
                crate::save_settings,
                crate::get_snapshot
            ])
            .build(mock_context(noop_assets()))
            .expect("mock app")
    }

    fn page(app: &tauri::App<MockRuntime>) -> tauri::WebviewWindow<MockRuntime> {
        tauri::WebviewWindowBuilder::new(app, "main", Default::default())
            .build()
            .expect("mock window")
    }

    fn call(
        page: &tauri::WebviewWindow<MockRuntime>,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<serde_json::Value, serde_json::Value> {
        get_ipc_response(
            page,
            InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().expect("url"),
                body: body.into(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize().expect("json"))
    }

    /// The real-phone report: the page asked for the settings before `.setup()` had run and got
    /// "state not managed".
    #[test]
    fn a_page_that_is_faster_than_setup_gets_its_answers() {
        let dir = temp("early");
        let ran = Arc::new(AtomicBool::new(false));
        let app = app(&dir, &ran);
        let page = page(&app);
        let settings = call(&page, "get_settings", serde_json::json!({}));
        assert!(settings.is_ok(), "{settings:?}");
        let snapshot = call(&page, "get_snapshot", serde_json::json!({}));
        assert!(snapshot.is_ok(), "{snapshot:?}");
        assert!(app.try_state::<DisplayState>().is_some());
        assert!(
            !ran.load(Ordering::Relaxed),
            "the page asked before `.setup()`"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The ESPN confirmation and the data choice, saved in one run and read by the first call of
    /// the next one.
    #[test]
    fn the_espn_choice_is_there_after_a_restart() {
        let dir = temp("espn");
        let ran = Arc::new(AtomicBool::new(false));
        {
            let app = app(&dir, &ran);
            let page = page(&app);
            let first = call(&page, "get_settings", serde_json::json!({})).expect("settings");
            assert_eq!(first["espnPersonalUseAck"], false);
            // As the switch and the menu send them: two saves.
            for patch in [
                serde_json::json!({ "espnPersonalUseAck": true }),
                serde_json::json!({ "dataAdapter": "espn" }),
            ] {
                call(
                    &page,
                    "save_settings",
                    serde_json::json!({ "patch": patch }),
                )
                .expect("saved");
            }
        }
        let app = app(&dir, &ran);
        let again = call(&page(&app), "get_settings", serde_json::json!({})).expect("settings");
        assert_eq!(again["espnPersonalUseAck"], true);
        assert_eq!(again["dataAdapter"], "espn");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
