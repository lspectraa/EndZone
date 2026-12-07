//! Android in-app updates: the pure half of Texture Manager 2's APK updater.
//!
//! The release workflow (`.github/workflows/publish.yml`) uploads `android-latest.json` next to
//! the APK: `{ version, notes, pub_date, platforms: { "aarch64-linux-android": { url, sha256 } } }`.
//! The shell (`src-tauri/src/android_update.rs`) downloads that manifest, asks [`check_outcome`]
//! what to do, downloads the APK only from a GitHub host ([`validate_download_url`]) and checks its
//! SHA-256 ([`normalize_sha256`]) before Android's package installer sees it.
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
    #[serde(rename_all = "camelCase")]
    Available {
        current_version: String,
        version: String,
        notes: String,
        date: Option<String>,
        url: String,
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
    validate_download_url(&artifact.url)?;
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

/// An APK (or a redirect while fetching one) may only come over https from `github.com` or a
/// `*.githubusercontent.com` host (release assets redirect there), on the default port, with no
/// credentials in the URL.
pub fn validate_download_url(url: &str) -> Result<(), String> {
    let parsed = parse_http_url(url).map_err(|e| format!("Invalid download URL: {e}"))?;
    if parsed.scheme != "https" {
        return Err("APK download URL must use HTTPS.".into());
    }
    if parsed.port.is_some_and(|p| p != 443) {
        return Err("APK download URL must use the default HTTPS port.".into());
    }
    let host = parsed.host.as_str();
    let host_ok = host == "github.com"
        || host
            .strip_suffix(".githubusercontent.com")
            .is_some_and(|sub| !sub.is_empty() && !sub.ends_with('.'));
    if !host_ok {
        return Err(format!(
            "APK download host '{host}' is not allowed (github.com / *.githubusercontent.com only)."
        ));
    }
    Ok(())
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
            .contains("not allowed"));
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
        for key in [
            "currentVersion",
            "version",
            "notes",
            "date",
            "url",
            "sha256",
        ] {
            assert!(v.get(key).is_some(), "{key}");
        }
    }

    #[test]
    fn apks_come_only_from_github_over_https() {
        for ok in [
            APK,
            "https://objects.githubusercontent.com/github-production-release-asset/1/2?x=y",
            "https://release-assets.githubusercontent.com/a/b",
            "https://GitHub.com/lspectraa/EndZone/releases/download/v1/a.apk",
            "https://github.com:443/a.apk",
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
            "https://user@github.com/a.apk",
            "https://user:pw@github.com/a.apk",
            "https://github.com:8443/a.apk",
            "ftp://github.com/a.apk",
            "github.com/a.apk",
            "",
        ] {
            assert!(validate_download_url(bad).is_err(), "{bad}");
        }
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
