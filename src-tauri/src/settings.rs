//! Local settings store: one JSON file in the OS app-config dir.
//!
//! Holds preferences, the user's sources and the polling-budget counter, plus the user's own
//! API keys. Keys are only ever returned to the UI as hints ("set (…7f2a)"), never logged, and
//! the file is created owner-read/write only on Unix. Nothing here is committed: the file lives
//! outside the repo.

use endzone_core::secret::Secret;
use endzone_core::session::{Prefs, Session};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "settings.json";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Secrets {
    cfbd_key: Option<String>,
    youtube_key: Option<String>,
}

/// Redacted on purpose: `Stored` derives `Debug`, and a stray `{:?}` must never print a key.
impl std::fmt::Debug for Secrets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let state = |v: &Option<String>| if v.is_some() { "<redacted>" } else { "None" };
        f.debug_struct("Secrets")
            .field("cfbd_key", &state(&self.cfbd_key))
            .field("youtube_key", &state(&self.youtube_key))
            .finish()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Budget {
    /// `YYYY-MM` the counter belongs to.
    pub month: String,
    pub used: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Stored {
    pub prefs: Prefs,
    pub session: Session,
    pub budget: Budget,
    secrets: Secrets,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretKind {
    Cfbd,
    Youtube,
}

/// What `get_settings` returns: preferences plus key hints (never the keys).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    #[serde(flatten)]
    pub prefs: Prefs,
    pub cfbd_key_hint: String,
    pub youtube_key_hint: String,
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
            cfbd_key_hint: hint(&self.secrets.cfbd_key),
            youtube_key_hint: hint(&self.secrets.youtube_key),
        }
    }

    pub fn secret(&self, kind: SecretKind) -> Secret {
        let v = match kind {
            SecretKind::Cfbd => &self.secrets.cfbd_key,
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
            SecretKind::Cfbd => &mut self.secrets.cfbd_key,
            SecretKind::Youtube => &mut self.secrets.youtube_key,
        };
        *slot = (!v.is_empty()).then(|| v.to_string());
        Ok(())
    }

    /// Count calls against this month's budget (resets when the month changes).
    pub fn note_budget(&mut self, month: &str, used: u32) {
        if self.budget.month != month {
            self.budget = Budget {
                month: month.into(),
                used: 0,
            };
        }
        self.budget.used = used;
    }

    pub fn used_this_month(&self, month: &str) -> u32 {
        if self.budget.month == month {
            self.budget.used
        } else {
            0
        }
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

    /// Load, falling back to defaults (first run: empty sources, demo data).
    pub fn load(&self) -> Stored {
        let mut s: Stored = fs::read_to_string(&self.path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        s.prefs.sanitize();
        // Sources are re-checked against the current URL/header rules (the file may have been
        // written by an older build or edited by hand).
        s.session.sanitize();
        s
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
        assert_eq!(v["cfbdKeyHint"], "not set");
    }

    #[test]
    fn keys_round_trip_but_views_only_show_hints() {
        let dir = tmp_dir("keys");
        let store = Store::new(&dir);
        let mut s = store.load();
        s.set_secret(SecretKind::Cfbd, "  abcdefgh12345678  ")
            .unwrap();
        store.save(&s).unwrap();
        let back = store.load();
        assert_eq!(back.secret(SecretKind::Cfbd).expose(), "abcdefgh12345678");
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
        cleared.set_secret(SecretKind::Cfbd, " ").unwrap();
        assert!(cleared.secret(SecretKind::Cfbd).is_empty());
        assert!(cleared.set_secret(SecretKind::Cfbd, "a\nb").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn debug_output_never_contains_keys() {
        let mut s = Stored::default();
        s.set_secret(SecretKind::Cfbd, "cfbdsecret0123456789")
            .unwrap();
        s.set_secret(SecretKind::Youtube, "ytsecret0123456789")
            .unwrap();
        let dbg = format!("{s:?} {:?}", s.view());
        assert!(!dbg.contains("cfbdsecret"), "{dbg}");
        assert!(!dbg.contains("ytsecret"), "{dbg}");
        assert!(dbg.contains("<redacted>"));
    }

    #[test]
    fn hand_edited_settings_are_sanitized_on_load() {
        let dir = tmp_dir("edited");
        fs::create_dir_all(&dir).unwrap();
        let body = serde_json::json!({
            "prefs": { "sensitivity": 99, "minDwellS": 1, "dataAdapter": "espn" },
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
        assert_eq!(s.prefs.sensitivity, 7);
        assert_eq!(s.prefs.min_dwell_s, 5);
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
    fn budget_resets_each_month() {
        let mut s = Stored::default();
        s.note_budget("2026-11", 40);
        assert_eq!(s.used_this_month("2026-11"), 40);
        assert_eq!(s.used_this_month("2026-12"), 0);
        s.note_budget("2026-12", 3);
        assert_eq!(s.budget.used, 3);
    }
}
