//! Android in-app APK updates: Texture Manager 2's `android_apk_update.rs`, with the pure manifest
//! logic in [`endzone_core::update`].
//!
//! The release workflow publishes `android-latest.json` (version, notes, APK URL, SHA-256) next to
//! the APK. A check downloads that manifest; the core accepts only this repository's release asset
//! for the manifest's own version, and the shell keeps that URL and digest ([`PENDING`]). An
//! install downloads exactly that APK into `app_cache_dir()/updates`, checks its SHA-256 and hands
//! it to the Kotlin `ApkUpdatePlugin` (FileProvider, `REQUEST_INSTALL_PACKAGES`), which opens
//! Android's installer only if the APK's package name and signing certificate equal the installed
//! app's and its version code is higher. The user confirms the system prompt.
//!
//! The manifest itself is not signed. The update client trusts only the bundled public webpki
//! roots (`net::tls_roots_public_only`), never a CA the user or a device profile added, so the
//! manifest's integrity rests on public-CA HTTPS to GitHub and the APK's on the signer check.
//!
//! The desktop app has the Tauri updater plugin instead. Desktop builds keep these commands so the
//! handler list is the same everywhere, but they answer `unsupported` or an error, and only the
//! Android capability (`mobile.json`) grants them.
//!
//! Network: GET only, to this repository's github.com release paths and the GitHub release-asset
//! hosts (every redirect re-checked, `update::validate_download_url`), with the
//! `EndZone/<version>` user agent. Nothing about the user is sent. The shell logs nothing.

#[cfg(any(test, target_os = "android"))]
use std::io::{Read, Write};
use tauri::AppHandle;

/// App event with `{ downloaded, total }` while the APK downloads (`src/updater/updater.ts`).
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub const DOWNLOAD_PROGRESS_EVENT: &str = "android-update-download-progress";

/// Bytes read per step while downloading and hashing the APK.
#[cfg(any(test, target_os = "android"))]
const CHUNK: usize = 64 * 1024;

/// Longest wait for the next bytes of the APK. A slow download goes on; one that stands still ends
/// with an error, so the banner offers the button again.
#[cfg(any(test, target_os = "android"))]
const APK_STALL: std::time::Duration = std::time::Duration::from_secs(60);

/// Most redirects followed (github.com → the release asset host is one or two).
#[cfg(any(test, target_os = "android"))]
const MAX_REDIRECTS: usize = 5;

#[cfg(any(test, target_os = "android"))]
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
}

/// The update the shell's last successful check found; the only APK a download fetches.
#[cfg(target_os = "android")]
static PENDING: std::sync::Mutex<Option<endzone_core::update::PendingApk>> =
    std::sync::Mutex::new(None);

/// A redirect hop is followed only to this repository's GitHub releases or a release-asset host,
/// over https, and only a few times.
#[cfg(any(test, target_os = "android"))]
fn redirect_ok(previous_hops: usize, next: &str) -> bool {
    previous_hops < MAX_REDIRECTS && endzone_core::update::validate_download_url(next).is_ok()
}

/// Where a downloaded update lives: `<app cache>/updates/update.apk` (the FileProvider's only
/// root, `res/xml/apk_update_paths.xml`), and the partial file next to it.
#[cfg(any(test, target_os = "android"))]
fn update_paths(cache_dir: &std::path::Path) -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = cache_dir.join("updates");
    (dir.join("update.apk"), dir.join("update.apk.partial"))
}

/// Copy `src` to `dst`, hashing as it goes. Calls `progress` with the bytes copied so far after
/// every chunk. Returns the byte count and the lower-case hex SHA-256.
#[cfg(any(test, target_os = "android"))]
fn copy_and_hash(
    mut src: impl Read,
    mut dst: impl Write,
    mut progress: impl FnMut(u64),
) -> std::io::Result<(u64, String)> {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; CHUNK];
    let mut copied: u64 = 0;
    loop {
        let n = match src.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        let chunk = &buf[..n];
        hasher.update(chunk);
        dst.write_all(chunk)?;
        copied = copied.saturating_add(n as u64);
        progress(copied);
    }
    dst.flush()?;
    let hex = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((copied, hex))
}

/// What a failed copy says to the user. reqwest's own text for a stall is about decoding.
#[cfg(any(test, target_os = "android"))]
fn copy_error(e: &std::io::Error) -> String {
    let stalled = e
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<reqwest::Error>())
        .is_some_and(reqwest::Error::is_timeout);
    if stalled {
        format!(
            "The download stopped: no data came for {} seconds. Check your connection and try again.",
            APK_STALL.as_secs()
        )
    } else {
        format!("Failed to download APK: {e}")
    }
}

/// The APK a previous download left in the cache is this exact update: hash it again before it
/// is reused (Dec 6 audit, E3: cancelling Android's installer must not force a new download).
#[cfg(any(test, target_os = "android"))]
fn cached_apk_matches(apk: &std::path::Path, expected: &str) -> Option<u64> {
    let file = std::fs::File::open(apk).ok()?;
    let (len, hex) = copy_and_hash(std::io::BufReader::new(file), std::io::sink(), |_| {}).ok()?;
    (hex == expected).then_some(len)
}

/// `android_check_app_update`: `{ status: "unsupported" | "upToDate" | "available", … }`.
pub async fn check_app_update(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        serde_json::to_value(endzone_core::update::CheckOutcome::Unsupported)
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "android")]
    {
        let current = app.package_info().version.to_string();
        let outcome = tauri::async_runtime::spawn_blocking(move || android::check(&current))
            .await
            .map_err(|e| format!("Android update check failed: {e}"))??;
        // A new answer replaces the stored one (an up-to-date answer clears it).
        *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = outcome.pending_apk();
        serde_json::to_value(outcome).map_err(|e| e.to_string())
    }
}

/// `android_download_app_update`: download the APK the shell's own last check found (no arguments:
/// the URL and digest never come from the webview), check its SHA-256, answer `{ path }`.
pub async fn download_app_update(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("APK download is only available on Android.".into())
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let endzone_core::update::PendingApk {
            url,
            sha256: expected,
            ..
        } = endzone_core::update::apk_to_download(pending.as_ref())?;
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let emitter = app.clone();
        let path = tauri::async_runtime::spawn_blocking(move || {
            android::download(&url, &expected, &cache, |p| {
                use tauri::Emitter;
                let _ = emitter.emit(DOWNLOAD_PROGRESS_EVENT, p);
            })
        })
        .await
        .map_err(|e| format!("APK download failed: {e}"))??;
        Ok(serde_json::json!({ "path": path }))
    }
}

/// `android_install_app_update`: open Android's installer for the downloaded APK. Only the file
/// a download just wrote is accepted.
pub async fn install_app_update(app: AppHandle, path: String) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, path);
        Err("APK install is only available on Android.".into())
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let (apk, _) = update_paths(&cache);
        if std::path::Path::new(&path) != apk || !apk.is_file() {
            return Err("No downloaded update to install.".into());
        }
        android::plugin(&app)?
            .run_mobile_plugin_async::<serde_json::Value>(
                "installApk",
                serde_json::json!({ "path": path }),
            )
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

/// `android_can_install_packages`: whether EndZone may open the package installer
/// ("Install unknown apps"). Always false off Android (TM2).
pub async fn can_install_packages(app: AppHandle) -> Result<bool, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(false)
    }
    #[cfg(target_os = "android")]
    {
        #[derive(serde::Deserialize)]
        struct Allowed {
            allowed: bool,
        }
        android::plugin(&app)?
            .run_mobile_plugin_async::<Allowed>("canInstallPackages", serde_json::json!({}))
            .await
            .map(|r| r.allowed)
            .map_err(|e| e.to_string())
    }
}

/// `android_open_install_permission_settings`: the system "Install unknown apps" page for EndZone.
pub async fn open_install_permission_settings(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Install permission settings are only available on Android.".into())
    }
    #[cfg(target_os = "android")]
    {
        android::plugin(&app)?
            .run_mobile_plugin_async::<serde_json::Value>(
                "openInstallPermissionSettings",
                serde_json::json!({}),
            )
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "android")]
pub mod android {
    use super::{
        cached_apk_matches, copy_and_hash, copy_error, redirect_ok, update_paths, DownloadProgress,
        APK_STALL,
    };
    use endzone_core::update::{
        check_outcome, manifest_status_outcome, parse_manifest, CheckOutcome, ANDROID_MANIFEST_URL,
        MAX_MANIFEST_BYTES,
    };
    use std::io::Read;
    use std::sync::Arc;
    use std::time::Duration;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, Runtime, Wry};

    /// The Kotlin side (`ApkUpdatePlugin`).
    pub struct ApkUpdate<R: Runtime>(pub Arc<PluginHandle<R>>);

    /// Registers `ApkUpdatePlugin`. No JS-callable plugin commands are granted: the UI goes
    /// through the five `android_*_app_update` / install-permission commands.
    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("android-apk-update")
            .setup(|app, api| {
                let handle =
                    api.register_android_plugin("app.endzone.desktop", "ApkUpdatePlugin")?;
                app.manage(ApkUpdate(Arc::new(handle)));
                Ok(())
            })
            .build()
    }

    pub fn plugin(app: &AppHandle) -> Result<Arc<PluginHandle<Wry>>, String> {
        app.try_state::<ApkUpdate<Wry>>()
            .map(|p| Arc::clone(&p.0))
            .ok_or_else(|| "The update plugin isn't loaded".to_string())
    }

    /// Blocking client with the bundled public roots only (`net::tls_roots_public_only`: no device
    /// or user-added CA), 10 s to connect, and release-only redirects. `wait` is reqwest's blocking
    /// timeout: the longest wait for the response, and then for each read of its body, not a limit on
    /// the whole transfer.
    fn client(wait: Duration) -> Result<reqwest::blocking::Client, String> {
        let policy = reqwest::redirect::Policy::custom(|attempt| {
            if redirect_ok(attempt.previous().len(), attempt.url().as_str()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        let builder = reqwest::blocking::Client::builder()
            .user_agent(concat!("EndZone/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(wait)
            .redirect(policy);
        crate::net::tls_roots_public_only(builder)
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {e}"))
    }

    fn send(
        client: &reqwest::blocking::Client,
        url: &str,
        what: &str,
    ) -> Result<reqwest::blocking::Response, String> {
        client
            .get(url)
            .send()
            .map_err(|e| format!("Failed to fetch {what}: {e}"))
    }

    /// GET with a status and final-URL check (a refused redirect comes back as a 3xx).
    fn get(
        client: &reqwest::blocking::Client,
        url: &str,
        what: &str,
    ) -> Result<reqwest::blocking::Response, String> {
        accept(send(client, url, what)?, what)
    }

    fn accept(
        resp: reqwest::blocking::Response,
        what: &str,
    ) -> Result<reqwest::blocking::Response, String> {
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("{what} request failed: HTTP {}", status.as_u16()));
        }
        endzone_core::update::validate_download_url(resp.url().as_str())?;
        Ok(resp)
    }

    pub fn check(current: &str) -> Result<CheckOutcome, String> {
        let client = client(Duration::from_secs(20))?;
        let resp = send(&client, ANDROID_MANIFEST_URL, "update manifest")?;
        // A release without android-latest.json (404) is "no build for this device", not an error.
        if let Some(outcome) = manifest_status_outcome(resp.status().as_u16(), current)? {
            return Ok(outcome);
        }
        let resp = accept(resp, "update manifest")?;
        let mut text = String::new();
        resp.take(MAX_MANIFEST_BYTES as u64 + 1)
            .read_to_string(&mut text)
            .map_err(|e| format!("Failed to read update manifest: {e}"))?;
        check_outcome(&parse_manifest(&text)?, current)
    }

    pub fn download(
        url: &str,
        expected: &str,
        cache: &std::path::Path,
        progress: impl Fn(DownloadProgress),
    ) -> Result<String, String> {
        let (dest, tmp) = update_paths(cache);
        let dest_str = || {
            dest.to_str()
                .map(str::to_string)
                .ok_or_else(|| "APK path is not valid UTF-8".to_string())
        };
        if let Some(len) = cached_apk_matches(&dest, expected) {
            progress(DownloadProgress {
                downloaded: len,
                total: Some(len),
            });
            return dest_str();
        }
        if let Some(dir) = dest.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("Failed to create updates directory: {e}"))?;
        }
        let client = client(APK_STALL)?;
        let resp = get(&client, url, "APK download")?;
        let total = resp.content_length();
        let file = std::fs::File::create(&tmp)
            .map_err(|e| format!("Failed to create APK temp file: {e}"))?;
        let copied = copy_and_hash(resp, std::io::BufWriter::new(file), |downloaded| {
            progress(DownloadProgress { downloaded, total })
        });
        let actual = match copied {
            Ok((_, hex)) => hex,
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                return Err(copy_error(&e));
            }
        };
        if actual != expected {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!(
                "APK checksum mismatch (expected {expected}, got {actual})"
            ));
        }
        if dest.exists() {
            std::fs::remove_file(&dest)
                .map_err(|e| format!("Failed to replace previous APK: {e}"))?;
        }
        std::fs::rename(&tmp, &dest)
            .map_err(|e| format!("Failed to finalize APK download: {e}"))?;
        dest_str()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_and_hash_reports_progress_and_the_digest() {
        // SHA-256 of "abc" (FIPS 180-2 test vector).
        let mut out = Vec::new();
        let mut seen = Vec::new();
        let (n, hex) = copy_and_hash(&b"abc"[..], &mut out, |p| seen.push(p)).unwrap();
        assert_eq!(n, 3);
        assert_eq!(out, b"abc");
        assert_eq!(seen, [3]);
        assert_eq!(
            hex,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // Bigger than one chunk: progress after every chunk, ending at the full size.
        let big = vec![7u8; CHUNK * 2 + 10];
        let mut seen = Vec::new();
        let (n, _) = copy_and_hash(&big[..], std::io::sink(), |p| seen.push(p)).unwrap();
        assert_eq!(n, big.len() as u64);
        assert_eq!(seen.last(), Some(&(big.len() as u64)));
        assert!(seen.len() >= 3);
        // Empty input: the digest of nothing, no progress calls.
        let (n, hex) = copy_and_hash(std::io::empty(), std::io::sink(), |_| panic!()).unwrap();
        assert_eq!(n, 0);
        assert_eq!(
            hex,
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    /// Serves one response that promises six bytes and sends `sent` with `gap` before each, then
    /// keeps the connection open until the client hangs up.
    fn drip(sent: &'static [u8], gap: std::time::Duration) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/a.apk", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = s.read(&mut [0u8; 2048]);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n");
            for b in sent {
                std::thread::sleep(gap);
                let _ = s.write_all(&[*b]);
            }
            let _ = s.read(&mut [0u8; 16]);
        });
        url
    }

    #[test]
    fn a_download_that_stands_still_ends_and_a_slow_one_does_not() {
        use std::time::Duration;
        // The same setting `android::client` uses, with a shorter wait.
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(1500))
            .build()
            .unwrap();
        // 6 × 400 ms is longer than the wait, but no single gap is.
        let resp = client
            .get(drip(b"abcdef", Duration::from_millis(400)))
            .send()
            .unwrap();
        let (n, _) = copy_and_hash(resp, std::io::sink(), |_| {}).unwrap();
        assert_eq!(n, 6);
        // Half the file, then nothing.
        let resp = client.get(drip(b"abc", Duration::ZERO)).send().unwrap();
        let mut got = 0;
        let err = copy_and_hash(resp, std::io::sink(), |n| got = n).unwrap_err();
        assert_eq!(got, 3);
        assert_eq!(
            copy_error(&err),
            "The download stopped: no data came for 60 seconds. Check your connection and try again."
        );
        // Any other failure keeps its own text.
        assert_eq!(
            copy_error(&std::io::Error::other("disk full")),
            "Failed to download APK: disk full"
        );
    }

    #[test]
    fn a_cached_apk_is_reused_only_when_its_hash_still_matches() {
        let dir = std::env::temp_dir().join(format!("ez-apk-cache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (apk, _) = update_paths(&dir);
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(
            cached_apk_matches(&apk, abc),
            None,
            "nothing downloaded yet"
        );
        std::fs::create_dir_all(apk.parent().unwrap()).unwrap();
        std::fs::write(&apk, b"abc").unwrap();
        assert_eq!(cached_apk_matches(&apk, abc), Some(3));
        std::fs::write(&apk, b"abd").unwrap();
        assert_eq!(cached_apk_matches(&apk, abc), None, "changed on disk");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn redirects_stay_on_this_repos_releases_over_https() {
        assert!(redirect_ok(
            0,
            "https://github.com/lspectraa/EndZone/releases/download/v1/android-latest.json"
        ));
        assert!(redirect_ok(
            1,
            "https://objects.githubusercontent.com/github-production-release-asset/x"
        ));
        assert!(redirect_ok(
            1,
            "https://release-assets.githubusercontent.com/github-production-release-asset/x"
        ));
        assert!(!redirect_ok(0, "http://objects.githubusercontent.com/x"));
        assert!(!redirect_ok(0, "https://evil.example/x"));
        assert!(!redirect_ok(0, "https://raw.githubusercontent.com/x"));
        assert!(!redirect_ok(0, "https://gist.githubusercontent.com/x"));
        assert!(!redirect_ok(
            0,
            "https://github.com/someone-else/x/releases/download/v1/a.apk"
        ));
        assert!(!redirect_ok(
            MAX_REDIRECTS,
            "https://github.com/lspectraa/EndZone/releases/download/v1/a.apk"
        ));
    }

    #[test]
    fn the_apk_lands_in_the_shared_updates_dir() {
        let (apk, partial) = update_paths(std::path::Path::new("/cache"));
        assert_eq!(apk, std::path::Path::new("/cache/updates/update.apk"));
        assert_eq!(
            partial,
            std::path::Path::new("/cache/updates/update.apk.partial")
        );
    }

    #[test]
    fn progress_has_the_shape_the_ui_reads() {
        let p = DownloadProgress {
            downloaded: 10,
            total: None,
        };
        assert_eq!(
            serde_json::to_value(p).unwrap(),
            serde_json::json!({ "downloaded": 10, "total": null })
        );
    }
}
