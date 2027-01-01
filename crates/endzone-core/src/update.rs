//! Android in-app updates: the pure half of Texture Manager 2's APK updater.
//!
//! The release workflow (`.github/workflows/publish.yml`) uploads `android-latest.json` next to
//! the APK: `{ version, notes, pub_date, platforms: { "aarch64-linux-android": { url, sha256 } } }`.
//! The shell (`src-tauri/src/android_update.rs`) downloads that manifest, asks [`check_outcome`]
//! what to do, downloads the APK only from this repository's release path for the manifest's own
//! version ([`pinned_apk_url`]; every redirect hop must pass [`validate_download_url`]) and checks
//! its SHA-256 ([`normalize_sha256`]). The URL and digest come from the shell's own check
//! ([`PendingApk`]), never from the webview. Before Android's installer opens, the Kotlin plugin
//! checks the APK's package name, signing certificate and version against the installed app.
//!
//! Trust: the manifest is not signed; its fetch uses the bundled public roots only (no CA the user
//! added), and the APK must be signed with the installed app's key. See `docs/SECURITY.md`.
//!
//! The desktop app doesn't use this: it has the Tauri updater plugin (`latest.json`, minisign).
//! No I/O and no clock here.

use crate::sources::url::parse_http_url;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Where the newest published release's Android manifest lives. GitHub's "latest" ignores drafts
/// and pre-releases, so nothing is offered before a human publishes the release.
pub const ANDROID_MANIFEST_URL: &str =
    "https://github.com/lspectraa/EndZone/releases/latest/download/android-latest.json";

/// The manifest's platform key for the arm64 APK (the only Android build the workflow makes).
pub const ANDROID_PLATFORM_KEY: &str = "aarch64-linux-android";

/// Largest manifest accepted (the real one is well under 2 KiB, notes included).
pub const MAX_MANIFEST_BYTES: usize = 256 * 1024;

/// The GitHub repository whose releases carry the app (`owner/name`).
pub const RELEASE_REPO: &str = "lspectraa/EndZone";

/// Hosts a release asset download may be redirected to (besides this repository's
/// `github.com/<RELEASE_REPO>/releases/` paths).
pub const RELEASE_ASSET_HOSTS: [&str; 2] = [
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

/// `android-latest.json`, as the release workflow writes it with `jq`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    pub platforms: HashMap<String, PlatformArtifact>,
}

/// One downloadable build in the manifest.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct PlatformArtifact {
    pub url: String,
    pub sha256: String,
}

/// What a check found, in the shape the UI expects (`src/updater/updater.ts`; TM2's
/// `android_check_app_update` answer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum CheckOutcome {
    /// Not the Android app (desktop and tests): the desktop has its own updater.
    Unsupported,
    #[serde(rename_all = "camelCase")]
    UpToDate { current_version: String },
    /// The latest release has no `android-latest.json` (a release from before the first APK): there is no
    /// build for this device, which is not an error (Dec 7 audit, E2).
    #[serde(rename_all = "camelCase")]
    NoBuild { current_version: String },
    #[serde(rename_all = "camelCase")]
    Available {
        current_version: String,
        version: String,
        notes: String,
        date: Option<String>,
        /// Kept in the shell ([`PendingApk`]); not sent to the webview.
        #[serde(skip_serializing)]
        url: String,
        #[serde(skip_serializing)]
        sha256: String,
    },
}

/// Parse `android-latest.json`.
pub fn parse_manifest(text: &str) -> Result<UpdateManifest, String> {
    if text.len() > MAX_MANIFEST_BYTES {
        return Err("Update manifest is too large.".into());
    }
    serde_json::from_str(text).map_err(|e| format!("Invalid update manifest JSON: {e}"))
}

/// Compare the manifest with the running version. A newer version must name the arm64 APK with
/// an allowed URL and a well-formed digest; anything else is an error the UI shows.
pub fn check_outcome(manifest: &UpdateManifest, current: &str) -> Result<CheckOutcome, String> {
    if !is_newer_version(&manifest.version, current) {
        return Ok(CheckOutcome::UpToDate {
            current_version: current.to_string(),
        });
    }
    let artifact = manifest
        .platforms
        .get(ANDROID_PLATFORM_KEY)
        .ok_or_else(|| format!("Update manifest missing platform '{ANDROID_PLATFORM_KEY}'"))?;
    validate_apk_url(&artifact.url, &manifest.version)?;
    let sha256 = normalize_sha256(&artifact.sha256)?;
    Ok(CheckOutcome::Available {
        current_version: current.to_string(),
        version: manifest.version.clone(),
        notes: manifest.notes.clone(),
        date: manifest.pub_date.clone(),
        url: artifact.url.clone(),
        sha256,
    })
}

/// The only APK URL a manifest for `version` may name: this repository's release asset for that
/// tag, `https://github.com/<RELEASE_REPO>/releases/download/v{version}/EndZone-{version}-android-aarch64.apk`.
/// `None` when the version could not be a release tag (anything but ASCII letters, digits, `.`,
/// `-` and `+`, or a `..`), so a crafted version can't reshape the path.
pub fn pinned_apk_url(version: &str) -> Option<String> {
    let ok = !version.is_empty()
        && version.len() <= 64
        && !version.contains("..")
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    ok.then(|| {
        format!(
            "https://github.com/{RELEASE_REPO}/releases/download/v{version}/EndZone-{version}-android-aarch64.apk"
        )
    })
}

/// The manifest's APK URL must be exactly [`pinned_apk_url`] for the manifest's own version.
pub fn validate_apk_url(url: &str, version: &str) -> Result<(), String> {
    let pinned = pinned_apk_url(version)
        .ok_or_else(|| format!("Update version '{version}' is not valid."))?;
    if url != pinned {
        return Err(format!(
            "APK URL is not this release's asset (expected {pinned})."
        ));
    }
    Ok(())
}

/// Every URL on the update path (the manifest, the APK, each redirect hop, the final URL) must be
/// https on the default port with no credentials, and either under this repository's releases on
/// `github.com` (`/<RELEASE_REPO>/releases/…`) or on a GitHub release-asset host
/// ([`RELEASE_ASSET_HOSTS`]). Other GitHub hosts (raw, gist, other users' repos) are refused.
pub fn validate_download_url(url: &str) -> Result<(), String> {
    let parsed = parse_http_url(url).map_err(|e| format!("Invalid download URL: {e}"))?;
    if parsed.scheme != "https" {
        return Err("APK download URL must use HTTPS.".into());
    }
    if parsed.port.is_some_and(|p| p != 443) {
        return Err("APK download URL must use the default HTTPS port.".into());
    }
    let host = parsed.host.as_str();
    let releases = format!("/{RELEASE_REPO}/releases/");
    let host_ok = (host == "github.com"
        && parsed.path.starts_with(&releases)
        && !parsed.path.contains("/../")
        && !parsed.path.contains("/./")
        && !parsed.path.to_ascii_lowercase().contains("%2e"))
        || RELEASE_ASSET_HOSTS.contains(&host);
    if !host_ok {
        return Err(format!(
            "APK download host '{host}' is not allowed (this repository's GitHub releases only)."
        ));
    }
    Ok(())
}

/// The update the shell's own last check found: what `android_download_app_update` fetches. The
/// webview never supplies the URL or the digest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingApk {
    pub version: String,
    pub url: String,
    pub sha256: String,
}

impl CheckOutcome {
    /// The APK this answer offers, if any.
    pub fn pending_apk(&self) -> Option<PendingApk> {
        match self {
            CheckOutcome::Available {
                version,
                url,
                sha256,
                ..
            } => Some(PendingApk {
                version: version.clone(),
                url: url.clone(),
                sha256: sha256.clone(),
            }),
            _ => None,
        }
    }
}

/// What the manifest request's HTTP status means (Dec 7 audit, E2). `Ok(None)`: a 2xx, go on and
/// read the manifest. A 404 is a release without `android-latest.json` ([`CheckOutcome::NoBuild`]).
/// Any other status is an error. Only the manifest request uses this: a failed APK download is
/// always an error.
pub fn manifest_status_outcome(status: u16, current: &str) -> Result<Option<CheckOutcome>, String> {
    match status {
        200..=299 => Ok(None),
        404 => Ok(Some(CheckOutcome::NoBuild {
            current_version: current.to_string(),
        })),
        other => Err(format!("update manifest request failed: HTTP {other}")),
    }
}

/// What to download: the stored check result, re-validated (pinned URL, digest shape). No check, or
/// a check that found nothing, is an error.
pub fn apk_to_download(pending: Option<&PendingApk>) -> Result<PendingApk, String> {
    let p = pending
        .ok_or_else(|| "No update is ready to download. Check for updates first.".to_string())?;
    validate_apk_url(&p.url, &p.version)?;
    Ok(PendingApk {
        sha256: normalize_sha256(&p.sha256)?,
        ..p.clone()
    })
}

/// A 64-character hex SHA-256 digest, lower case.
pub fn normalize_sha256(value: &str) -> Result<String, String> {
    let cleaned = value.trim().to_ascii_lowercase();
    if cleaned.len() != 64 || !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Expected a 64-character hex SHA-256 digest.".into());
    }
    Ok(cleaned)
}

/// `major.minor.patch` from a version string; a leading `v` and any pre-release or build suffix
/// are ignored, missing parts count as 0 (TM2's parser).
pub fn parse_semver_triple(version: &str) -> Option<(u64, u64, u64)> {
    let trimmed = version.trim().trim_start_matches('v');
    let numeric = trimmed.split(['-', '+']).next().unwrap_or(trimmed);
    let mut parts = numeric.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// Whether `remote` is newer than `current`. Versions that don't parse fall back to "different"
/// (TM2's rule), so a manifest can never be silently ignored.
pub fn is_newer_version(remote: &str, current: &str) -> bool {
    match (parse_semver_triple(remote), parse_semver_triple(current)) {
        (Some(remote_v), Some(current_v)) => remote_v > current_v,
        _ => remote.trim() != current.trim(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_android_manifest_is_no_build_not_an_error() {
        // Dec 7 audit, E2: the releases from before the first APK have no android-latest.json.
        let outcome = manifest_status_outcome(404, "0.1.0").unwrap().unwrap();
        assert_eq!(
            outcome,
            CheckOutcome::NoBuild {
                current_version: "0.1.0".into()
            }
        );
        assert_eq!(outcome.pending_apk(), None, "nothing to download");
        assert_eq!(
            serde_json::to_value(&outcome).unwrap(),
            serde_json::json!({ "status": "noBuild", "currentVersion": "0.1.0" })
        );
        assert_eq!(manifest_status_outcome(200, "0.1.0"), Ok(None));
        for status in [403, 410, 500, 503] {
            assert_eq!(
                manifest_status_outcome(status, "0.1.0"),
                Err(format!("update manifest request failed: HTTP {status}"))
            );
        }
    }

    const APK: &str =
        "https://github.com/lspectraa/EndZone/releases/download/v0.2.0/EndZone-0.2.0-android-aarch64.apk";

    fn manifest_json(version: &str, url: &str, sha: &str) -> String {
        serde_json::json!({
            "version": version,
            "notes": "EndZone builds — Windows MSI, macOS DMG and Android APK.",
            "pub_date": "2026-12-06T21:00:00Z",
            "platforms": { "aarch64-linux-android": { "url": url, "sha256": sha } }
        })
        .to_string()
    }

    #[test]
    fn parses_semver_triples() {
        assert_eq!(parse_semver_triple("0.4.1"), Some((0, 4, 1)));
        assert_eq!(parse_semver_triple("v1.2"), Some((1, 2, 0)));
        assert_eq!(parse_semver_triple("2.0.0-beta"), Some((2, 0, 0)));
        assert_eq!(parse_semver_triple("3.1.4+build.9"), Some((3, 1, 4)));
        assert_eq!(parse_semver_triple("garbage"), None);
        assert_eq!(parse_semver_triple(""), None);
    }

    #[test]
    fn compares_versions() {
        assert!(is_newer_version("0.4.1", "0.4.0"));
        assert!(!is_newer_version("0.4.0", "0.4.0"));
        assert!(!is_newer_version("0.3.9", "0.4.0"));
        assert!(is_newer_version("0.10.0", "0.9.9"));
        assert!(is_newer_version("1.0.0", "0.99.99"));
        // Unparseable versions compare as "different".
        assert!(is_newer_version("nightly", "0.1.0"));
        assert!(!is_newer_version("nightly", "nightly"));
    }

    #[test]
    fn reads_the_manifest_the_workflow_writes() {
        let m = parse_manifest(&manifest_json("0.2.0", APK, &"e".repeat(64))).unwrap();
        assert_eq!(m.version, "0.2.0");
        assert_eq!(m.pub_date.as_deref(), Some("2026-12-06T21:00:00Z"));
        assert_eq!(m.platforms[ANDROID_PLATFORM_KEY].url, APK);
        // notes and pub_date are optional.
        let bare = parse_manifest(
            r#"{"version":"0.2.0","platforms":{"aarch64-linux-android":{"url":"https://github.com/a","sha256":"x"}}}"#,
        )
        .unwrap();
        assert_eq!(bare.notes, "");
        assert_eq!(bare.pub_date, None);
        assert!(parse_manifest("not json")
            .unwrap_err()
            .starts_with("Invalid update manifest JSON"));
        assert!(
            parse_manifest(r#"{"version":"1"}"#).is_err(),
            "platforms required"
        );
        assert!(parse_manifest(&" ".repeat(MAX_MANIFEST_BYTES + 1)).is_err());
    }

    #[test]
    fn a_newer_release_is_offered_with_a_clean_digest() {
        let m = parse_manifest(&manifest_json("0.2.0", APK, &"AB".repeat(32))).unwrap();
        assert_eq!(
            check_outcome(&m, "0.1.0").unwrap(),
            CheckOutcome::Available {
                current_version: "0.1.0".into(),
                version: "0.2.0".into(),
                notes: "EndZone builds — Windows MSI, macOS DMG and Android APK.".into(),
                date: Some("2026-12-06T21:00:00Z".into()),
                url: APK.into(),
                sha256: "ab".repeat(32),
            }
        );
        assert_eq!(
            check_outcome(&m, "0.2.0").unwrap(),
            CheckOutcome::UpToDate {
                current_version: "0.2.0".into()
            }
        );
        assert_eq!(
            check_outcome(&m, "0.3.0").unwrap(),
            CheckOutcome::UpToDate {
                current_version: "0.3.0".into()
            }
        );
    }

    #[test]
    fn a_broken_manifest_is_an_error_not_an_offer() {
        let mut m = parse_manifest(&manifest_json("0.2.0", APK, &"e".repeat(64))).unwrap();
        m.platforms.clear();
        assert_eq!(
            check_outcome(&m, "0.1.0").unwrap_err(),
            "Update manifest missing platform 'aarch64-linux-android'"
        );
        let m = parse_manifest(&manifest_json(
            "0.2.0",
            "https://evil.example/a.apk",
            &"e".repeat(64),
        ))
        .unwrap();
        assert!(check_outcome(&m, "0.1.0")
            .unwrap_err()
            .contains("not this release's asset"));
        let m = parse_manifest(&manifest_json("0.2.0", APK, "short")).unwrap();
        assert!(check_outcome(&m, "0.1.0").unwrap_err().contains("SHA-256"));
        // An older or equal manifest is fine even if its artifact is odd: nothing is offered.
        let m = parse_manifest(&manifest_json("0.1.0", "http://x", "y")).unwrap();
        assert!(check_outcome(&m, "0.1.0").is_ok());
    }

    #[test]
    fn the_answer_has_the_shape_the_ui_reads() {
        let up = serde_json::to_value(CheckOutcome::UpToDate {
            current_version: "0.1.0".into(),
        })
        .unwrap();
        assert_eq!(
            up,
            serde_json::json!({ "status": "upToDate", "currentVersion": "0.1.0" })
        );
        assert_eq!(
            serde_json::to_value(CheckOutcome::Unsupported).unwrap(),
            serde_json::json!({ "status": "unsupported" })
        );
        let m = parse_manifest(&manifest_json("0.2.0", APK, &"e".repeat(64))).unwrap();
        let v = serde_json::to_value(check_outcome(&m, "0.1.0").unwrap()).unwrap();
        assert_eq!(v["status"], "available");
        for key in ["currentVersion", "version", "notes", "date"] {
            assert!(v.get(key).is_some(), "{key}");
        }
        // The URL and digest stay in the shell (Dec6-E2): the webview never sees or sends them.
        for key in ["url", "sha256"] {
            assert!(v.get(key).is_none(), "{key}");
        }
    }

    #[test]
    fn apks_come_only_from_this_repos_releases_over_https() {
        for ok in [
            APK,
            "https://objects.githubusercontent.com/github-production-release-asset/1/2?x=y",
            "https://release-assets.githubusercontent.com/a/b",
            "https://GitHub.com/lspectraa/EndZone/releases/download/v1/a.apk",
            "https://github.com:443/lspectraa/EndZone/releases/download/v1/a.apk",
        ] {
            assert_eq!(validate_download_url(ok), Ok(()), "{ok}");
        }
        for bad in [
            "http://github.com/lspectraa/EndZone/releases/download/v1/a.apk",
            "https://evil.example/a.apk",
            "https://github.com.evil.example/a.apk",
            "https://evilgithub.com/a.apk",
            "https://githubusercontent.com/a.apk",
            "https://.githubusercontent.com/a.apk",
            "https://x.githubusercontent.com.evil.example/a.apk",
            "https://user@github.com/lspectraa/EndZone/releases/download/v1/a.apk",
            "https://user:pw@github.com/lspectraa/EndZone/releases/download/v1/a.apk",
            "https://github.com:8443/lspectraa/EndZone/releases/download/v1/a.apk",
            "ftp://github.com/a.apk",
            "github.com/a.apk",
            "",
            // Other GitHub content: other repositories, raw files, gists, user content hosts.
            "https://github.com:443/a.apk",
            "https://github.com/someone-else/x/releases/download/v0.2.0/EndZone-0.2.0-android-aarch64.apk",
            "https://github.com/lspectraa/EndZone/raw/main/a.apk",
            "https://github.com/lspectraa/EndZone/releases/../../other/x.apk",
            "https://github.com/lspectraa/EndZone/releases/%2e%2e/%2E%2E/other/x.apk",
            "https://raw.githubusercontent.com/lspectraa/EndZone/main/a.apk",
            "https://gist.githubusercontent.com/x/y/raw/a.apk",
            "https://user-images.githubusercontent.com/a.apk",
        ] {
            assert!(validate_download_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_the_pinned_release_asset_for_the_manifests_version_is_offered() {
        assert_eq!(pinned_apk_url("0.2.0").as_deref(), Some(APK));
        let sha = "e".repeat(64);
        // The exact pinned URL is accepted.
        let m = parse_manifest(&manifest_json("0.2.0", APK, &sha)).unwrap();
        assert!(matches!(
            check_outcome(&m, "0.1.0"),
            Ok(CheckOutcome::Available { .. })
        ));
        for bad in [
            "https://github.com/someone-else/x/releases/download/v0.2.0/EndZone-0.2.0-android-aarch64.apk",
            "https://raw.githubusercontent.com/lspectraa/EndZone/main/EndZone-0.2.0-android-aarch64.apk",
            // The version segment differs from the manifest's version.
            "https://github.com/lspectraa/EndZone/releases/download/v0.1.9/EndZone-0.1.9-android-aarch64.apk",
            "https://github.com/lspectraa/EndZone/releases/download/v0.2.0/EndZone-0.1.9-android-aarch64.apk",
            // Another asset of the right release.
            "https://github.com/lspectraa/EndZone/releases/download/v0.2.0/other.apk",
            "https://objects.githubusercontent.com/github-production-release-asset/1/2",
            "http://github.com/lspectraa/EndZone/releases/download/v0.2.0/EndZone-0.2.0-android-aarch64.apk",
        ] {
            let m = parse_manifest(&manifest_json("0.2.0", bad, &sha)).unwrap();
            assert!(
                check_outcome(&m, "0.1.0")
                    .unwrap_err()
                    .contains("not this release's asset"),
                "{bad}"
            );
        }
        // A version that could reshape the path is refused before any URL is compared.
        for version in [
            "0.2.0/../../x",
            "1.0.0-a..b",
            "0.2.0?x",
            "0.2.0#x",
            "",
            "1 .0",
        ] {
            assert_eq!(pinned_apk_url(version), None, "{version}");
        }
        let m = parse_manifest(&manifest_json("9.9.9/../../x", APK, &sha)).unwrap();
        assert!(check_outcome(&m, "0.1.0")
            .unwrap_err()
            .contains("not valid"));
    }

    #[test]
    fn the_download_uses_the_shells_own_check() {
        // No check yet, or a check that found nothing: nothing to download.
        assert!(apk_to_download(None)
            .unwrap_err()
            .contains("Check for updates"));
        let up = CheckOutcome::UpToDate {
            current_version: "0.2.0".into(),
        };
        assert_eq!(up.pending_apk(), None);
        assert_eq!(CheckOutcome::Unsupported.pending_apk(), None);
        // A check that found an update: its pinned URL and digest, nothing from the caller.
        let m = parse_manifest(&manifest_json("0.2.0", APK, &"AB".repeat(32))).unwrap();
        let first = check_outcome(&m, "0.1.0").unwrap().pending_apk().unwrap();
        assert_eq!(
            apk_to_download(Some(&first)).unwrap(),
            PendingApk {
                version: "0.2.0".into(),
                url: APK.into(),
                sha256: "ab".repeat(32),
            }
        );
        // A newer check replaces it.
        let apk3 = pinned_apk_url("0.3.0").unwrap();
        let m = parse_manifest(&manifest_json("0.3.0", &apk3, &"cd".repeat(32))).unwrap();
        let second = check_outcome(&m, "0.1.0").unwrap().pending_apk().unwrap();
        let mut slot = Some(first);
        slot = Some(second).or(slot);
        let got = apk_to_download(slot.as_ref()).unwrap();
        assert_eq!(
            (got.version.as_str(), got.url.as_str()),
            ("0.3.0", apk3.as_str())
        );
        // A stored entry is re-checked anyway.
        let forged = PendingApk {
            version: "0.2.0".into(),
            url: "https://raw.githubusercontent.com/x/y/z.apk".into(),
            sha256: "ab".repeat(32),
        };
        assert!(apk_to_download(Some(&forged)).is_err());
    }

    #[test]
    fn sha256_is_normalized() {
        assert_eq!(normalize_sha256(&"AB".repeat(32)), Ok("ab".repeat(32)));
        assert_eq!(
            normalize_sha256(&format!("  {}\n", "0f".repeat(32))),
            Ok("0f".repeat(32))
        );
        assert!(normalize_sha256(&"a".repeat(63)).is_err());
        assert!(normalize_sha256(&"a".repeat(65)).is_err());
        assert!(normalize_sha256(&"g".repeat(64)).is_err());
        assert!(normalize_sha256("").is_err());
    }

    #[test]
    fn the_manifest_url_is_the_published_release() {
        assert!(validate_download_url(ANDROID_MANIFEST_URL).is_ok());
        assert!(ANDROID_MANIFEST_URL.ends_with("/releases/latest/download/android-latest.json"));
    }
}
