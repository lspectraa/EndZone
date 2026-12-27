//! Settings › Sources: source entries (save, edit, rank, pause, remove with Undo, check,
//! find, pin). The decisions live in `endzone_core::sources::entries`; this wires them to the
//! settings store. Adding only saves: nothing here puts a stream on a tile.

use super::Runtime;
use endzone_core::model::{Millis, Source, SourceKind};
use endzone_core::session::{self, SavedAddon};
use endzone_core::sources::check::Verdict;
use endzone_core::sources::detect::{self, DetectedKind};
use endzone_core::sources::entries::{ChannelView, EntryKind, FoundStream};
use endzone_core::sources::lineup::Channel;
use serde::Deserialize;

/// A playlist or tuner lineup the shell read for the preview. Saving takes these channels.
#[derive(Debug, Clone, PartialEq)]
pub struct Held {
    pub kind: EntryKind,
    pub address: String,
    pub channels: Vec<Channel>,
    pub skipped: usize,
}

/// "Save" in the paste box's preview.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SaveRequest {
    pub kind: Option<DetectedKind>,
    pub address: String,
    /// Playlist text (pasted, or the dropped file's contents).
    pub text: String,
    pub name: String,
    pub carries: String,
    pub headers: Vec<(String, String)>,
    /// "Save anyway": the address did not answer or could not be read. Saved as failing.
    pub force: bool,
    /// Why the preview failed, kept as the entry's status reason.
    pub failed_reason: String,
    /// Playlist groups switched off in the preview.
    pub groups_off: Vec<String>,
}

/// One edit to an entry.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum EntryChange {
    Enable {
        on: bool,
    },
    Rename {
        name: String,
    },
    Move {
        to: usize,
    },
    StreamLink {
        name: String,
        address: String,
        carries: String,
        #[serde(default)]
        headers: Vec<(String, String)>,
    },
    AddonAddress {
        address: String,
    },
    HideChannels {
        ids: Vec<String>,
        hidden: bool,
    },
    HideGroup {
        group: String,
        hidden: bool,
    },
    Group {
        group: String,
        on: bool,
    },
    Catalog {
        key: String,
        on: bool,
    },
    RenameChannel {
        channel: String,
        name: String,
    },
}

/// What a Check on an entry has to request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckTarget {
    Stream {
        url: String,
        headers: Vec<(String, String)>,
    },
    Playlist {
        url: String,
    },
    Addon {
        url: String,
        version: String,
    },
    Tuner {
        host: String,
    },
    /// Pasted text or a dropped file: there is no address to ask.
    Local {
        channels: usize,
    },
}

const GONE: &str = "That source is no longer in the list";

fn stream_url_of(source: &Source) -> Option<String> {
    match &source.kind {
        SourceKind::StreamUrl { url, .. } | SourceKind::Tuner { url, .. } => Some(url.clone()),
        SourceKind::ProviderWindow { .. } | SourceKind::VideoEmbed { .. } | SourceKind::Demo => {
            None
        }
    }
}

impl Runtime {
    /// Every channel has an entry and every saved add-on address too; `savedAddons` mirrors
    /// the add-on entries (older builds and the Live channel list read it).
    pub(super) fn sync_entries(&mut self) {
        let addons: Vec<(String, String)> = self
            .stored
            .prefs
            .saved_addons
            .iter()
            .map(|a| (a.name.clone(), a.url.clone()))
            .collect();
        self.stored.session.sources.ensure_entries(&addons);
        self.stored.prefs.saved_addons = self
            .stored
            .session
            .sources
            .entries
            .iter()
            .filter(|e| e.kind == EntryKind::Addon && !e.address.is_empty())
            .map(|e| SavedAddon {
                name: e.name.clone(),
                url: e.address.clone(),
            })
            .collect();
    }

    /// Removals older than the undo window are final.
    pub(super) fn prune_removals(&mut self, now: Millis) {
        self.pending_removals.retain(|r| !r.expired(now));
    }

    /// Keep what the shell read for the preview.
    pub fn hold_preview(&mut self, held: Held) {
        self.held = Some(held);
    }

    fn take_held(&mut self, kind: EntryKind, address: &str) -> Option<Held> {
        let matches = self
            .held
            .as_ref()
            .is_some_and(|h| h.kind == kind && h.address == address.trim());
        if matches {
            self.held.take()
        } else {
            None
        }
    }

    /// Save what the paste box found. Adding only saves; nothing goes on a tile.
    pub fn save_source(
        &mut self,
        now: Millis,
        req: &SaveRequest,
    ) -> Result<session::SourcesState, String> {
        let kind = req.kind.ok_or("Pick the type first")?;
        let name = req.name.trim();
        let mut checked: Option<bool> = None;
        let eid = match kind {
            DetectedKind::M3uText => {
                let (preview, channels) = detect::preview_m3u(&req.text);
                if channels.is_empty() {
                    return Err("The playlist has no channels EndZone can play".into());
                }
                checked = Some(true);
                let name = if name.is_empty() {
                    "Pasted playlist"
                } else {
                    name
                };
                self.stored
                    .session
                    .sources
                    .add_playlist(name, "", &channels, preview.skipped)
                    .map_err(|e| e.to_string())?
            }
            DetectedKind::PlaylistUrl => {
                endzone_core::sources::url::parse_http_url(&req.address)
                    .map_err(|e| e.to_string())?;
                let held = self.take_held(EntryKind::Playlist, &req.address);
                if held.is_none() && !req.force {
                    return Err("Check the playlist first, or choose Save anyway".into());
                }
                let (channels, skipped) = held.map(|h| (h.channels, h.skipped)).unwrap_or_default();
                checked = Some(!channels.is_empty());
                let name = if name.is_empty() { "Playlist" } else { name };
                self.stored
                    .session
                    .sources
                    .add_playlist(name, req.address.trim(), &channels, skipped)
                    .map_err(|e| e.to_string())?
            }
            DetectedKind::Tuner => {
                let held = self.take_held(EntryKind::Tuner, &req.address);
                if held.is_none() && !req.force {
                    return Err("Check the tuner first, or choose Save anyway".into());
                }
                let channels = held.map(|h| h.channels).unwrap_or_default();
                checked = Some(!channels.is_empty());
                let name = if name.is_empty() {
                    "Antenna tuner"
                } else {
                    name
                };
                self.stored
                    .session
                    .sources
                    .add_tuner(name, req.address.trim(), &channels)
                    .map_err(|e| e.to_string())?
            }
            DetectedKind::Addon => {
                let name = if name.is_empty() { "Add-on" } else { name };
                if req.force {
                    checked = Some(false);
                } else if req.failed_reason.is_empty() {
                    checked = Some(true);
                }
                self.stored
                    .session
                    .sources
                    .add_addon(name, &req.address)
                    .map_err(|e| e.to_string())?
            }
            DetectedKind::StreamLink => self
                .stored
                .session
                .sources
                .add_stream_link(name, &req.address, &req.carries, &req.headers)
                .map_err(|e| e.to_string())?,
            DetectedKind::Unknown => return Err("Pick the type first".into()),
        };
        let list = &mut self.stored.session.sources;
        for g in &req.groups_off {
            list.set_group_enabled(&eid, g, false);
        }
        match checked {
            Some(true) => {
                list.set_check(&eid, true, "", now);
            }
            Some(false) => {
                let reason = if req.failed_reason.trim().is_empty() {
                    "Saved without reading it. Use Check now or Refresh now when it answers."
                } else {
                    req.failed_reason.trim()
                };
                list.set_check(&eid, false, reason, now);
            }
            None => {}
        }
        if kind == DetectedKind::Addon {
            self.channel_list = None;
        }
        self.after_sources_change(now)
    }

    /// Apply one edit to an entry.
    pub fn edit_entry(
        &mut self,
        now: Millis,
        id: &str,
        change: &EntryChange,
    ) -> Result<session::SourcesState, String> {
        let list = &mut self.stored.session.sources;
        if list.entry(id).is_none() {
            return Err(GONE.into());
        }
        match change {
            EntryChange::Enable { on } => {
                list.set_enabled(id, *on);
            }
            EntryChange::Rename { name } => {
                if !list.rename_entry(id, name) {
                    return Err("Give the source a name".into());
                }
            }
            EntryChange::Move { to } => {
                list.move_entry(id, *to);
            }
            EntryChange::StreamLink {
                name,
                address,
                carries,
                headers,
            } => list
                .update_stream_link(id, name, address, carries, headers)
                .map_err(|e| e.to_string())?,
            EntryChange::AddonAddress { address } => {
                list.set_addon_address(id, address)
                    .map_err(|e| e.to_string())?;
                self.channel_list = None;
            }
            EntryChange::HideChannels { ids, hidden } => {
                list.set_hidden(id, ids, *hidden);
            }
            EntryChange::HideGroup { group, hidden } => {
                list.hide_group(id, group, *hidden);
            }
            EntryChange::Group { group, on } => {
                list.set_group_enabled(id, group, *on);
            }
            EntryChange::Catalog { key, on } => {
                list.set_catalog_enabled(id, key, *on);
                self.channel_list = None;
            }
            EntryChange::RenameChannel { channel, name } => {
                let owns = list
                    .entry(id)
                    .is_some_and(|e| e.channels.iter().any(|c| c == channel));
                if !owns || !list.rename_channel(channel, name) {
                    return Err("Give the channel a name".into());
                }
            }
        }
        self.after_sources_change(now)
    }

    /// Remove an entry and its channels. Undo can bring it back for ten seconds.
    pub fn remove_entry(&mut self, now: Millis, id: &str) -> Result<session::SourcesState, String> {
        self.prune_removals(now);
        let removed = self.stored.session.remove_entry(id, now).ok_or(GONE)?;
        for (_, s) in &removed.sources {
            self.watched.remove(&s.id);
            self.failover.remove(&s.id);
        }
        if removed.entry.kind == EntryKind::Addon {
            let url = removed.entry.address.clone();
            self.stored.prefs.saved_addons.retain(|a| a.url != url);
            self.channel_list = None;
        }
        self.pending_removals.retain(|r| r.entry.id != id);
        self.pending_removals.push(removed);
        self.after_sources_change(now)
    }

    /// Undo a removal within ten seconds: the entry, its rank and its channels come back.
    pub fn undo_remove(&mut self, now: Millis, id: &str) -> Result<session::SourcesState, String> {
        self.prune_removals(now);
        let pos = self
            .pending_removals
            .iter()
            .position(|r| r.entry.id == id)
            .ok_or("It's too late to undo; the source was removed")?;
        let removed = self.pending_removals.remove(pos);
        let addon = (removed.entry.kind == EntryKind::Addon && !removed.entry.address.is_empty())
            .then(|| SavedAddon {
                name: removed.entry.name.clone(),
                url: removed.entry.address.clone(),
            });
        self.stored
            .session
            .restore_entry(removed, now)
            .map_err(|e| e.to_string())?;
        if let Some(a) = addon {
            if !self
                .stored
                .prefs
                .saved_addons
                .iter()
                .any(|s| s.url == a.url)
            {
                self.stored.prefs.saved_addons.push(a);
            }
            self.channel_list = None;
        }
        self.after_sources_change(now)
    }

    pub fn channels_of(&self, id: &str) -> Result<Vec<ChannelView>, String> {
        if self.stored.session.sources.entry(id).is_none() {
            return Err(GONE.into());
        }
        Ok(self.stored.session.sources.channel_views(id))
    }

    /// Add-on catalogs switched off, for the catalog search.
    pub fn catalogs_off(&self, manifest_url: &str) -> std::collections::BTreeSet<String> {
        self.stored
            .session
            .sources
            .addon_entry(manifest_url)
            .map(|e| e.catalogs_off.clone())
            .unwrap_or_default()
    }

    /// What Check has to request for this entry.
    pub fn check_target(&self, id: &str) -> Result<CheckTarget, String> {
        let list = &self.stored.session.sources;
        let e = list.entry(id).ok_or(GONE)?;
        Ok(match e.kind {
            EntryKind::StreamLink => {
                let headers = e
                    .channels
                    .first()
                    .and_then(|c| list.get(c))
                    .and_then(|s| match &s.kind {
                        SourceKind::StreamUrl { headers, .. } => Some(headers.clone()),
                        _ => None,
                    })
                    .unwrap_or_default();
                CheckTarget::Stream {
                    url: e.address.clone(),
                    headers,
                }
            }
            EntryKind::Playlist if e.address.is_empty() => CheckTarget::Local {
                channels: e.channels.len(),
            },
            EntryKind::Playlist => CheckTarget::Playlist {
                url: e.address.clone(),
            },
            EntryKind::Addon => {
                if e.address.is_empty() {
                    return Err("Paste the add-on's address first (Configure)".into());
                }
                CheckTarget::Addon {
                    url: e.address.clone(),
                    version: e.version.clone(),
                }
            }
            EntryKind::Tuner => CheckTarget::Tuner {
                host: e.address.clone(),
            },
        })
    }

    /// Store the result of a manual Check.
    pub fn record_check(
        &mut self,
        now: Millis,
        id: &str,
        verdict: &Verdict,
        version: Option<&str>,
    ) -> Result<session::SourcesState, String> {
        let reason = if verdict.ok || verdict.next_step.is_empty() {
            verdict.reason.clone()
        } else {
            format!("{} {}", verdict.reason, verdict.next_step)
        };
        let list = &mut self.stored.session.sources;
        if !list.set_check(id, verdict.ok, &reason, now) {
            return Err(GONE.into());
        }
        if let Some(v) = version {
            list.set_version(id, v);
        }
        if verdict.ok {
            self.clear_failed_mirrors_for_entry(id);
        }
        self.after_sources_change(now)
    }

    /// "Check all" stores one result. An entry the user removed while it was being checked is
    /// skipped, so the rest of the run still goes through (Dec 8 audit E5).
    pub fn record_check_in_run(
        &mut self,
        now: Millis,
        id: &str,
        verdict: &Verdict,
        version: Option<&str>,
    ) -> Result<(), String> {
        if self.stored.session.sources.entry(id).is_none() {
            return Ok(());
        }
        self.record_check(now, id, verdict, version).map(|_| ())
    }

    /// Address of each channel in this entry, so a refresh can see which ones changed.
    fn entry_stream_urls(&self, entry_id: &str) -> Vec<(String, String)> {
        let Some(entry) = self.stored.session.sources.entry(entry_id) else {
            return Vec::new();
        };
        entry
            .channels
            .iter()
            .filter_map(|id| {
                let url = stream_url_of(self.stored.session.sources.get(id)?)?;
                Some((id.clone(), url))
            })
            .collect()
    }

    /// The playlist address or tuner host to read again for "Refresh now".
    pub fn refresh_target(&self, id: &str) -> Result<(EntryKind, String), String> {
        let e = self.stored.session.sources.entry(id).ok_or(GONE)?;
        match e.kind {
            EntryKind::Playlist | EntryKind::Tuner if !e.address.is_empty() => {
                Ok((e.kind, e.address.clone()))
            }
            EntryKind::Playlist => Err(
                "This playlist was pasted or dropped, so there is no address to refresh from. \
                 Paste it again to update it."
                    .into(),
            ),
            _ => Err("Only playlists and tuners can be refreshed".into()),
        }
    }

    /// Replace a playlist's or tuner's channels with a fresh read. Channels still there keep
    /// their id (and any tile, pin or hidden mark). A channel whose address changed drops the
    /// failover list cached for the old one.
    pub fn refresh_entry(
        &mut self,
        now: Millis,
        id: &str,
        channels: &[Channel],
        skipped: usize,
    ) -> Result<session::SourcesState, String> {
        let before = self.entry_stream_urls(id);
        self.stored
            .session
            .refresh_playlist(id, channels, skipped)
            .map_err(|e| e.to_string())?;
        for (sid, old) in before {
            let current = self
                .stored
                .session
                .sources
                .get(&sid)
                .and_then(stream_url_of);
            if current.as_deref() != Some(old.as_str()) {
                self.failover.remove(&sid);
            }
        }
        let n = self
            .stored
            .session
            .sources
            .entry(id)
            .map(|e| e.channels.len())
            .unwrap_or(0);
        let note = format!("Refreshed: {n} channel{}", if n == 1 { "" } else { "s" });
        self.stored.session.sources.set_check(id, n > 0, &note, now);
        self.after_sources_change(now)
    }

    /// Find streams for a team or game in every source. Never plays anything.
    pub fn find_streams(&self, query: &str) -> Vec<FoundStream> {
        self.stored
            .session
            .sources
            .find_streams(&self.slate_games(), query)
    }

    /// Address and headers a Test requests for one saved stream.
    pub fn test_target(&self, source_id: &str) -> Result<(String, Vec<(String, String)>), String> {
        let s = self
            .stored
            .session
            .sources
            .get(source_id)
            .ok_or("That stream is no longer saved")?;
        match &s.kind {
            SourceKind::StreamUrl { url, headers } => Ok((url.clone(), headers.clone())),
            SourceKind::Tuner { url, .. } => Ok((url.clone(), vec![])),
            SourceKind::ProviderWindow { .. } => {
                Err("This source opens in its own window, so EndZone can't test it here.".into())
            }
            SourceKind::VideoEmbed { .. } => Err("Video embeds can't be tested here.".into()),
            SourceKind::Demo => Err("Demo graphics need no test.".into()),
        }
    }

    /// Pin a stream for a game (it is tried first), or clear the pin with `None`.
    pub fn pin_stream(
        &mut self,
        now: Millis,
        game_id: &str,
        source_id: Option<&str>,
    ) -> Result<session::SourcesState, String> {
        let list = &mut self.stored.session.sources;
        match source_id {
            Some(id) => {
                if !list.pin(game_id, id) {
                    return Err("That stream is no longer saved".into());
                }
            }
            None => {
                list.unpin(game_id);
            }
        }
        self.after_sources_change(now)
    }
}
