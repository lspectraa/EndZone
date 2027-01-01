//! Local settings store: one JSON file in the OS app-config dir.
//!
//! Holds preferences, the user's sources and the user's own
//! video API key. Keys are only ever returned to the UI as hints ("set (…7f2a)"), never logged, and
//! the file is created owner-read/write only on Unix. Nothing here is committed: the file lives
//! outside the repo.

use endzone_core::clips::CLIP_PRESETS;
use endzone_core::secret::Secret;
use endzone_core::session::{Prefs, Session};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "settings.json";

/// A `cfbdKey` left by the retired CollegeFootballData adapter is ignored on load and is gone
/// from the file after the next save.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Secrets {
    youtube_key: Option<String>,
}

/// Redacted on purpose: `Stored` derives `Debug`, and a stray `{:?}` must never print a key.
impl std::fmt::Debug for Secrets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let state = |v: &Option<String>| if v.is_some() { "<redacted>" } else { "None" };
        f.debug_struct("Secrets")
            .field("youtube_key", &state(&self.youtube_key))
            .finish()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Stored {
    pub prefs: Prefs,
    pub session: Session,
    secrets: Secrets,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretKind {
    Youtube,
}

/// One [`endzone_core::clips::CLIP_PRESETS`] row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipPresetView {
    pub id: &'static str,
    pub label: &'static str,
}

/// What `get_settings` returns: preferences plus key hints (never the keys).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    #[serde(flatten)]
    pub prefs: Prefs,
    pub youtube_key_hint: String,
    /// Clip channels Settings can add with one press, from the core's table.
    pub clip_presets: Vec<ClipPresetView>,
    /// This build has a system text engine that reads the picture's top and bottom bands
    /// (`ocr::SYSTEM_TEXT`). Where it does not, the webview does not capture them (ez-006).
    pub system_text: bool,
}

/// Each section is parsed on its own, so one bad section cannot drop the keys or the sources.
fn parse_lenient(value: &serde_json::Value) -> (Stored, bool) {
    let mut skipped = false;
    let take = |key: &str| -> Option<serde_json::Value> {
        let part = value.get(key)?;
        if part.is_null() {
            return None;
        }
        Some(part.clone())
    };
    let prefs = match take("prefs") {
        Some(v) => match serde_json::from_value(v) {
            Ok(p) => p,
            Err(_) => {
                skipped = true;
                Prefs::default()
            }
        },
        None => Prefs::default(),
    };
    let session = match take("session") {
        Some(v) => match serde_json::from_value(v) {
            Ok(p) => p,
            Err(_) => {
                skipped = true;
                Session::default()
            }
        },
        None => Session::default(),
    };
    let secrets = match take("secrets") {
        Some(v) => match serde_json::from_value(v) {
            Ok(p) => p,
            Err(_) => {
                skipped = true;
                Secrets::default()
            }
        },
        None => Secrets::default(),
    };
    (
        Stored {
            prefs,
            session,
            secrets,
        },
        skipped,
    )
}

fn hint(v: &Option<String>) -> String {
    match v {
        Some(k) if !k.is_empty() => Secret::new(k.clone()).hint(),
        _ => "not set".into(),
    }
}

impl Stored {
    pub fn view(&self) -> SettingsView {
        SettingsView {
            prefs: self.prefs.clone(),
            youtube_key_hint: hint(&self.secrets.youtube_key),
            clip_presets: CLIP_PRESETS
                .iter()
                .map(|p| ClipPresetView {
                    id: p.id,
                    label: p.label,
                })
                .collect(),
            system_text: crate::ocr::SYSTEM_TEXT,
        }
    }

    pub fn secret(&self, kind: SecretKind) -> Secret {
        let v = match kind {
            SecretKind::Youtube => &self.secrets.youtube_key,
        };
        Secret::new(v.clone().unwrap_or_default())
    }

    /// Store (or clear, when blank) a key. Whitespace is trimmed; nothing is logged.
    pub fn set_secret(&mut self, kind: SecretKind, value: &str) -> Result<(), String> {
        let v = value.trim();
        if v.len() > 256 || v.chars().any(char::is_control) {
            return Err("That doesn't look like an API key".into());
        }
        let slot = match kind {
            SecretKind::Youtube => &mut self.secrets.youtube_key,
        };
        *slot = (!v.is_empty()).then(|| v.to_string());
        Ok(())
    }
}

/// Settings file location and persistence.
#[derive(Debug, Clone)]
pub struct Store {
    path: PathBuf,
}

impl Store {
    pub fn new(dir: &Path) -> Self {
        Self {
            path: dir.join(FILE_NAME),
        }
    }

    /// Directory that holds `settings.json`. The news store in tests sits beside it.
    pub fn dir(&self) -> &Path {
        self.path.parent().unwrap_or(Path::new("."))
    }

    /// Load, falling back to defaults (first run: empty sources, demo data).
    /// The runtime uses [`Self::load_report`] so it can surface a warning. Tests use this.
    #[allow(dead_code)]
    pub fn load(&self) -> Stored {
        self.load_report().0
    }

    /// Load, and say when part of the file was skipped or the whole file was set aside.
    /// A section that does not parse is skipped; the other sections stay. A file that is
    /// not JSON is renamed so the next save cannot erase it.
    pub fn load_report(&self) -> (Stored, Option<String>) {
        let Ok(text) = fs::read_to_string(&self.path) else {
            return (Stored::default(), None);
        };
        if text.trim().is_empty() {
            return (Stored::default(), None);
        }
        let value: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => {
                self.backup_unreadable();
                return (
                    Stored::default(),
                    Some("Settings could not be read. The file was kept aside.".into()),
                );
            }
        };
        let (mut stored, skipped) = parse_lenient(&value);
        stored.prefs.sanitize();
        stored.session.sanitize();
        let warning = skipped
            .then(|| "Some settings could not be read and were left as they were.".to_string());
        (stored, warning)
    }

    fn backup_unreadable(&self) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let dest = self.path.with_file_name(format!("settings.json.bad-{ts}"));
        let _ = fs::rename(&self.path, dest);
    }

    /// Write atomically (temp file + rename), owner-only permissions on Unix.
    pub fn save(&self, s: &Stored) -> Result<(), String> {
        let dir = self.path.parent().ok_or("bad settings path")?;
        fs::create_dir_all(dir).map_err(|e| format!("could not create settings dir: {e}"))?;
        let tmp = self.path.with_extension("json.tmp");
        let body = serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?;
        {
            let mut opts = fs::OpenOptions::new();
            opts.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut f = opts
                .open(&tmp)
                .map_err(|e| format!("could not write settings: {e}"))?;
            f.write_all(&body)
                .map_err(|e| format!("could not write settings: {e}"))?;
            f.sync_all()
                .map_err(|e| format!("could not write settings: {e}"))?;
        }
        fs::rename(&tmp, &self.path).map_err(|e| format!("could not save settings: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("endzone-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn first_run_is_empty_demo() {
        let s = Store::new(&tmp_dir("first")).load();
        assert!(s.session.sources.is_empty());
        let v = serde_json::to_value(s.view()).unwrap();
        assert_eq!(v["dataAdapter"], "demo");
        assert_eq!(v["youtubeKeyHint"], "not set");
        // ez-028: clips need no key, so a new install has channels to read, and more to add.
        assert_eq!(v["clipSources"].as_array().unwrap().len(), 7);
        assert_eq!(
            v["clipPresets"].as_array().unwrap().len(),
            CLIP_PRESETS.len()
        );
        assert_eq!(v["clipPresets"][0]["label"], "ESPN College Football");
        assert!(v.get("cfbdKeyHint").is_none());
        // ez-006 PERF-3: the webview reads this to skip the OCR bands where nothing reads them.
        assert_eq!(v["systemText"], crate::ocr::SYSTEM_TEXT);
    }

    #[test]
    fn keys_round_trip_but_views_only_show_hints() {
        let dir = tmp_dir("keys");
        let store = Store::new(&dir);
        let mut s = store.load();
        s.set_secret(SecretKind::Youtube, "  abcdefgh12345678  ")
            .unwrap();
        store.save(&s).unwrap();
        let back = store.load();
        assert_eq!(
            back.secret(SecretKind::Youtube).expose(),
            "abcdefgh12345678"
        );
        let view = serde_json::to_string(&back.view()).unwrap();
        assert!(!view.contains("abcdefgh12345678"));
        assert!(view.contains("5678"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(FILE_NAME))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o077, 0, "settings file must be owner-only");
        }
        let mut cleared = back;
        cleared.set_secret(SecretKind::Youtube, " ").unwrap();
        assert!(cleared.secret(SecretKind::Youtube).is_empty());
        assert!(cleared.set_secret(SecretKind::Youtube, "a\nb").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn debug_output_never_contains_keys() {
        let mut s = Stored::default();
        s.set_secret(SecretKind::Youtube, "ytsecret0123456789")
            .unwrap();
        let dbg = format!("{s:?} {:?}", s.view());
        assert!(!dbg.contains("ytsecret"), "{dbg}");
        assert!(dbg.contains("<redacted>"));
    }

    #[test]
    fn hand_edited_settings_are_sanitized_on_load() {
        let dir = tmp_dir("edited");
        fs::create_dir_all(&dir).unwrap();
        let body = serde_json::json!({
            "prefs": { "directorMargin": 99, "highlightDiscount": 0, "sensitivity": 99,
                       "minDwellS": 1, "dataAdapter": "espn" },
            "session": {
                "sources": {
                    "sources": [
                        { "id": "src-1", "label": "ok", "origin": "HLS stream URL",
                          "broadcastHint": null,
                          "kind": { "kind": "stream_url", "url": "https://stream.example.org/a.m3u8",
                                    "headers": [["Cookie", "a=b"], ["Referer", "https://example.org/"]] } },
                        { "id": "src-2", "label": "bad", "origin": "HLS stream URL",
                          "broadcastHint": null,
                          "kind": { "kind": "stream_url", "url": "http://127.0.0.1:11470/x", "headers": [] } }
                    ],
                    "nextId": 2
                },
                "tiles": []
            }
        });
        fs::write(dir.join(FILE_NAME), body.to_string()).unwrap();
        let s = Store::new(&dir).load();
        assert_eq!(s.prefs.director_margin, 40.0);
        assert_eq!(s.prefs.highlight_discount, 0.1);
        assert_eq!(
            serde_json::to_value(s.view()).unwrap()["dataAdapter"],
            "demo",
            "ESPN needs the acknowledgement"
        );
        let srcs = &s.session.sources.sources;
        assert_eq!(srcs.len(), 1, "the streaming-server URL is dropped");
        let json = serde_json::to_string(&srcs[0]).unwrap();
        assert!(!json.contains("Cookie"), "{json}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_retired_cfbd_key_and_adapter_load_and_are_dropped_on_save() {
        // CollegeFootballData was removed (ez-008). An old file still loads: the adapter falls
        // back to the demo, the other key and prefs stay, and the old key leaves the file.
        let dir = tmp_dir("retired-cfbd");
        let store = Store::new(&dir);
        let body = r#"{
            "prefs": { "dataAdapter": "cfbd", "masterVolume": 40 },
            "secrets": { "cfbdKey": "oldcfbdkey0123456789", "youtubeKey": "ytkey0123456789" }
        }"#;
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), body).unwrap();
        let (s, warning) = store.load_report();
        assert!(warning.is_none(), "an old file is not a damaged one");
        assert_eq!(s.prefs.master_volume, 40);
        assert_eq!(s.prefs.live_adapter(), None);
        assert_eq!(s.secret(SecretKind::Youtube).expose(), "ytkey0123456789");
        let view = serde_json::to_value(s.view()).unwrap();
        assert_eq!(view["dataAdapter"], "demo");
        assert!(view.get("cfbdKeyHint").is_none());
        assert!(!format!("{s:?}").contains("oldcfbdkey"));
        store.save(&s).unwrap();
        let file = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert!(
            !file.contains("oldcfbdkey") && !file.contains("cfbdKey"),
            "{file}"
        );
        assert!(
            file.contains("ytkey0123456789"),
            "the video key stays local"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn clip_playlists_from_an_older_file_are_kept_and_an_empty_list_gets_the_defaults() {
        let dir = tmp_dir("old-clips");
        let store = Store::new(&dir);
        fs::create_dir_all(&dir).unwrap();
        for (old, count, first) in [
            (r#"["PLfictional-one"]"#, 1, "PLfictional-one"),
            ("[]", 7, "UCzRWWsFjqHk1an4OnVPsl9g"),
        ] {
            let body = format!(
                r#"{{"prefs":{{"masterVolume":40,"clipPlaylists":{old}}},"secrets":{{"youtubeKey":"ytkey0123456789"}}}}"#
            );
            fs::write(dir.join(FILE_NAME), body).unwrap();
            let (mut s, warning) = store.load_report();
            assert!(warning.is_none());
            assert_eq!(s.prefs.clip_sources.len(), count, "{old}");
            assert_eq!(s.prefs.clip_sources[0].id, first);
            assert_eq!(s.secret(SecretKind::Youtube).expose(), "ytkey0123456789");
            // Emptied by the user after that: it stays empty.
            s.prefs.clip_sources.clear();
            store.save(&s).unwrap();
            let file = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
            assert!(!file.contains("clipPlaylists"), "{file}");
            assert!(store.load().prefs.clip_sources.is_empty());
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_old_monthly_budget_is_ignored_and_omitted_on_save() {
        let dir = tmp_dir("old-budget");
        let store = Store::new(&dir);
        let body = r#"{"prefs":{"masterVolume":40},"budget":{"month":"2026-11","used":40}}"#;
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), body).unwrap();
        let (s, warning) = store.load_report();
        assert!(warning.is_none(), "an old counter is not a damaged file");
        assert_eq!(s.prefs.master_volume, 40);
        store.save(&s).unwrap();
        let file = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert!(!file.contains("budget"), "{file}");
        assert!(!file.contains("\"used\""), "{file}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_team_missing_its_sport_does_not_drop_the_key_or_the_sources() {
        let dir = tmp_dir("lenient");
        let store = Store::new(&dir);
        let body = r#"{
            "prefs": { "favoriteTeams": [{ "id": "t1", "name": "Lakeshire", "abbr": "LKS" }] },
            "secrets": { "youtubeKey": "abcdefgh12345678" },
            "session": { "sources": { "sources": [{
                "id": "src-1",
                "label": "Ch 4",
                "kind": { "kind": "stream_url", "url": "https://stream.example.org/a.m3u8", "headers": [] },
                "origin": "HLS stream URL"
            }] } }
        }"#;
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), body).unwrap();
        let s = store.load();
        assert_eq!(s.secret(SecretKind::Youtube).expose(), "abcdefgh12345678");
        assert_eq!(s.session.sources.sources.len(), 1);
        assert_eq!(s.prefs.favorite_teams[0].sport, "");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn multipliers_survive_a_save_and_an_older_file_has_none() {
        let dir = tmp_dir("multipliers");
        let store = Store::new(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), r#"{"prefs":{"masterVolume":40}}"#).unwrap();
        let (mut s, warning) = store.load_report();
        assert!(warning.is_none());
        assert!(s.prefs.sport_multipliers.is_empty() && s.prefs.team_multipliers.is_empty());
        s.prefs = s
            .prefs
            .patched(&serde_json::json!({
                "sportMultipliers": { "hockey": 1.75 },
                "teamMultipliers": [{ "id": "t1", "name": "Lakeshire", "abbr": "LKS",
                    "sport": "hockey", "multiplier": 0 }]
            }))
            .unwrap();
        store.save(&s).unwrap();
        let back = store.load().prefs;
        assert_eq!(back.master_volume, 40);
        assert_eq!(back.sport_multipliers["hockey"], 1.75);
        assert_eq!(back.team_multipliers, s.prefs.team_multipliers);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_unreadable_file_is_kept_aside_and_survives_the_next_save() {
        let dir = tmp_dir("backup");
        let store = Store::new(&dir);
        let original = b"{ this is not json, and it holds a key";
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), original).unwrap();
        let (s, warning) = store.load_report();
        assert!(s.secret(SecretKind::Youtube).is_empty());
        assert!(warning.is_some());
        let bad = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .find(|e| e.file_name().to_string_lossy().contains(".bad-"))
            .expect("backup");
        let kept = fs::read(bad.path()).unwrap();
        assert_eq!(kept, original);
        store.save(&Stored::default()).unwrap();
        assert_eq!(fs::read(bad.path()).unwrap(), original);
        let _ = fs::remove_dir_all(dir);
    }
}
