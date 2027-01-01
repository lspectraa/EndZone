//! Source entries: what the user sees in Settings › Sources. One entry per playlist, add-on,
//! stream link or antenna tuner, in the order the user ranked them. Each entry owns the
//! playable channels (`model::Source`) it produced. The order is the fallback order: when a
//! stream fails, the next stream for that game is taken from the highest-ranked enabled entry.
//!
//! Older saves had only channels and a separate list of add-on addresses;
//! [`SourceList::ensure_entries`] groups them into entries without losing any.

use super::lineup::Channel;
use super::matching;
use super::{clean_headers, clean_label, url, SourceList, MAX_LABEL};
use crate::model::{Game, GameId, Millis, Source, SourceKind};
use crate::open_times::Opened;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// How long a removed entry can be brought back.
pub const UNDO_WINDOW_MS: Millis = 10_000;
/// Most entries kept.
pub const MAX_ENTRIES: usize = 64;
/// Most channels saved from one playlist or tuner.
pub const MAX_PLAYLIST_CHANNELS: usize = 2000;
/// Longest "it carries" text kept.
pub const MAX_CARRIES: usize = 160;
/// Origin written on channels saved from a playlist.
pub const PLAYLIST_ORIGIN: &str = "Playlist";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Playlist,
    Addon,
    StreamLink,
    Tuner,
}

impl EntryKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Playlist => "Playlist",
            Self::Addon => "Add-on",
            Self::StreamLink => "Stream link",
            Self::Tuner => "Antenna tuner",
        }
    }
}

/// The result of the last manual check. "Paused" and "Needs set-up" are worked out when the
/// list is shown, so they never go stale.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryStatus {
    #[default]
    Unchecked,
    Working,
    Failing,
}

/// What the list shows for an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusView {
    Unchecked,
    Working,
    Failing,
    NeedsSetup,
    Paused,
}

fn yes() -> bool {
    true
}

/// One thing the user added.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceEntry {
    pub id: String,
    pub kind: EntryKind,
    pub name: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Playlist address (empty for pasted text or a dropped file), add-on manifest address,
    /// stream address, or the tuner's `host[:port]`.
    #[serde(default)]
    pub address: String,
    /// Channel (source) ids this entry produced, in its own order.
    #[serde(default)]
    pub channels: Vec<String>,
    /// Hidden channels stay in the playlist and are never used.
    #[serde(default)]
    pub hidden: BTreeSet<String>,
    /// Playlist group of each channel.
    #[serde(default)]
    pub groups: BTreeMap<String, String>,
    /// Playlist groups switched off.
    #[serde(default)]
    pub groups_off: BTreeSet<String>,
    /// Channels the user renamed. A refresh keeps those names and still updates the address.
    #[serde(default)]
    pub renamed: BTreeSet<String>,
    /// Add-on catalogs switched off, as `type/id`.
    #[serde(default)]
    pub catalogs_off: BTreeSet<String>,
    /// For a stream link: what it carries ("Example Sports 1"). Used to match a game.
    #[serde(default)]
    pub carries: String,
    #[serde(default)]
    pub status: EntryStatus,
    /// Why the last check failed, in plain words, with the next step.
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub last_checked: Option<Millis>,
    /// Playlist lines the last import could not read.
    #[serde(default)]
    pub skipped: u32,
    /// Add-on version seen at the last check.
    #[serde(default)]
    pub version: String,
    /// When it was added. For an older save, when it was first opened with this field.
    /// ADR-019, see docs/adrs/019-old-games.md.
    #[serde(default)]
    pub added_at: Option<Millis>,
}

impl SourceEntry {
    fn new(id: String, kind: EntryKind, name: String, address: String) -> Self {
        Self {
            id,
            kind,
            name,
            enabled: true,
            address,
            channels: vec![],
            hidden: BTreeSet::new(),
            groups: BTreeMap::new(),
            groups_off: BTreeSet::new(),
            renamed: BTreeSet::new(),
            catalogs_off: BTreeSet::new(),
            carries: String::new(),
            status: EntryStatus::Unchecked,
            reason: String::new(),
            last_checked: None,
            skipped: 0,
            version: String::new(),
            added_at: None,
        }
    }

    /// This channel is never used: hidden, or its group is off.
    pub fn channel_off(&self, source_id: &str) -> bool {
        self.hidden.contains(source_id)
            || self
                .groups
                .get(source_id)
                .is_some_and(|g| self.groups_off.contains(g))
    }

    pub fn status_view(&self) -> StatusView {
        if !self.enabled {
            return StatusView::Paused;
        }
        let needs_setup = match self.kind {
            EntryKind::Addon => self.address.is_empty(),
            EntryKind::Playlist => self.address.is_empty() && self.channels.is_empty(),
            EntryKind::StreamLink | EntryKind::Tuner => self.address.is_empty(),
        };
        if needs_setup {
            return StatusView::NeedsSetup;
        }
        match self.status {
            EntryStatus::Unchecked => StatusView::Unchecked,
            EntryStatus::Working => StatusView::Working,
            EntryStatus::Failing => StatusView::Failing,
        }
    }
}

/// A step of the fallback after a stream fails.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FallbackStep {
    /// The stream the user pinned for this game.
    Pinned(String),
    /// Other addresses of the failed stream's own channel (saved mirrors, then another saved
    /// stream of the same add-on channel). The shell owns that list.
    CurrentEntry,
    /// A saved channel that fits the game.
    Source(String),
}

/// An entry taken out of the list, kept so Undo can put it back exactly.
#[derive(Debug, Clone, PartialEq)]
pub struct RemovedEntry {
    pub entry: SourceEntry,
    pub rank: usize,
    /// Each channel with its index in the source list.
    pub sources: Vec<(usize, Source)>,
    pub mirrors: Vec<(String, Vec<SourceKind>)>,
    pub opened: Vec<(String, Opened)>,
    /// Pins (game, source) that pointed at its channels.
    pub pins: Vec<(GameId, String)>,
    pub removed_at: Millis,
}

impl RemovedEntry {
    pub fn expires_at(&self) -> Millis {
        self.removed_at.saturating_add(UNDO_WINDOW_MS)
    }

    pub fn expired(&self, now: Millis) -> bool {
        now >= self.expires_at()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum EntryError {
    #[error("That source is no longer in the list")]
    NoEntry,
    #[error("It's too late to undo; the source was removed")]
    UndoExpired,
    #[error("That change doesn't apply to this kind of source")]
    WrongKind,
    #[error("You have the most sources EndZone keeps ({MAX_ENTRIES}). Remove one first.")]
    Full,
    #[error("{0}")]
    Url(#[from] url::UrlError),
}

/// A channel row in a manage view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelView {
    pub id: String,
    pub name: String,
    pub group: String,
    pub hidden: bool,
    /// Off because its group is switched off.
    pub group_off: bool,
    pub host: String,
}

/// A group row in a playlist's manage view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    pub name: String,
    pub count: usize,
    pub on: bool,
}

/// An entry as the list shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryView {
    pub id: String,
    pub kind: EntryKind,
    pub kind_label: String,
    pub name: String,
    pub enabled: bool,
    /// 1 = tried first.
    pub rank: usize,
    pub address: String,
    pub host: String,
    pub carries: String,
    pub status: StatusView,
    pub reason: String,
    pub last_checked: Option<Millis>,
    pub channel_count: usize,
    pub hidden_count: usize,
    pub skipped: u32,
    pub groups: Vec<GroupView>,
    pub catalogs_off: Vec<String>,
    pub headers: Vec<(String, String)>,
    pub version: String,
}

/// A stream found by Find streams.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundStream {
    pub source_id: String,
    pub entry_id: String,
    pub entry_name: String,
    pub entry_kind: EntryKind,
    pub entry_enabled: bool,
    pub label: String,
    pub game_id: Option<GameId>,
    /// "Away at Home", empty when it matched by name only.
    pub game: String,
    /// How it matched, in plain words.
    pub reason: String,
    pub pinned: bool,
}

/// Most Find streams results.
pub const MAX_FOUND: usize = 60;

fn host_of(address: &str) -> String {
    url::parse_http_url(address)
        .map(|p| p.host)
        .unwrap_or_else(|_| address.to_string())
}

fn norm(s: &str) -> String {
    s.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Lowercase words of two or more characters.
fn query_words(q: &str) -> Vec<String> {
    q.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 2)
        .map(str::to_lowercase)
        .collect()
}

/// What a search can name a game by. For a fight card that is its own name and everyone on it, with
/// and without the marks on their letters.
fn game_text(g: &Game) -> String {
    if let Some(card) = g.card() {
        let fighters = card.bouts.iter().flat_map(|b| &b.fighters);
        let all = std::iter::once(card.name.as_str())
            .chain([card.short_name.as_str()])
            .chain(fighters.map(|f| f.name.as_str()))
            .collect::<Vec<_>>()
            .join(" ");
        return format!("{} {}", all.to_lowercase(), matching::plain(&all));
    }
    let mut parts: Vec<&str> = vec![
        &g.home.name,
        &g.home.abbr,
        &g.home.short_name,
        &g.home.location,
        &g.away.name,
        &g.away.abbr,
        &g.away.short_name,
        &g.away.location,
    ];
    for alias in g.home.aliases.iter().chain(g.away.aliases.iter()) {
        parts.push(alias);
    }
    parts
        .iter()
        .map(|s| s.to_lowercase())
        .collect::<Vec<_>>()
        .join(" ")
}

fn word_names_game(word: &str, text: &str, tokens: &[&str]) -> bool {
    tokens.contains(&word) || (word.len() >= 4 && text.contains(word))
}

/// Every word of the query names one of the two teams. A state tag ("fl", "ohio")
/// counts when it fits that school, even if the feed never prints it.
fn query_names_game(words: &[String], g: &Game, games: &[Game]) -> bool {
    if words.is_empty() {
        return false;
    }
    let text = game_text(g);
    let tokens: Vec<&str> = text.split(|c: char| !c.is_alphanumeric()).collect();
    let mut named = false;
    for w in words {
        if word_names_game(w, &text, &tokens) {
            named = true;
            continue;
        }
        if matching::is_query_campus_tag(w)
            && [&g.away, &g.home]
                .into_iter()
                .any(|team| matching::campus_tag_fits(team, w, games))
        {
            continue;
        }
        return false;
    }
    named
}

/// How a source matched a game, in plain words.
pub fn match_reason(source: &Source, game: &Game) -> String {
    let mut names: Vec<&str> = vec![source.label.as_str()];
    if let Some(h) = &source.broadcast_hint {
        names.push(h);
    }
    if let SourceKind::Tuner { name, .. } = &source.kind {
        names.push(name);
    }
    for b in &game.broadcasts {
        let bn = norm(&b.name);
        if bn.is_empty() {
            continue;
        }
        if names.iter().any(|n| {
            let nn = norm(n);
            nn == bn || (nn.len() >= 3 && bn.len() >= 3 && (nn.contains(&bn) || bn.contains(&nn)))
        }) {
            return format!("Channel matches the game's broadcast ({})", b.name);
        }
    }
    if game.card().is_some() {
        return format!("Title names {}", game.title());
    }
    let text = format!("{} {}", source.label, source.match_text);
    if matching::text_matches_game(&text, game) {
        return format!("Title names {} and {}", game.away.name, game.home.name);
    }
    let lower = text.to_lowercase();
    for team in [&game.away, &game.home] {
        if !team.name.is_empty() && lower.contains(&team.name.to_lowercase()) {
            return format!("Title names {}", team.name);
        }
    }
    "Matched the game's teams or channel".into()
}

/// Sources and their entries by source id. A playlist has thousands of channels, and
/// [`SourceList::get`] and [`SourceList::entry_of`] walk them all for one.
struct ById<'a> {
    sources: HashMap<&'a str, &'a Source>,
    entries: HashMap<&'a str, &'a SourceEntry>,
}

impl<'a> ById<'a> {
    fn new(list: &'a SourceList) -> Self {
        let mut sources = HashMap::with_capacity(list.sources.len());
        for s in list.sources.iter() {
            sources.entry(s.id.as_str()).or_insert(s);
        }
        let mut entries = HashMap::with_capacity(list.sources.len());
        for e in &list.entries {
            for id in &e.channels {
                entries.entry(id.as_str()).or_insert(e);
            }
        }
        Self { sources, entries }
    }

    /// [`SourceList::usable`].
    fn usable(&self, source_id: &str) -> bool {
        let entry = self.entries.get(source_id);
        entry.is_none_or(|e| e.enabled && !e.channel_off(source_id))
    }
}

impl SourceList {
    pub fn entry(&self, id: &str) -> Option<&SourceEntry> {
        self.entries.iter().find(|e| e.id == id)
    }

    fn entry_mut(&mut self, id: &str) -> Option<&mut SourceEntry> {
        self.entries.iter_mut().find(|e| e.id == id)
    }

    pub fn entry_index(&self, id: &str) -> Option<usize> {
        self.entries.iter().position(|e| e.id == id)
    }

    /// The entry that owns this channel.
    pub fn entry_of(&self, source_id: &str) -> Option<&SourceEntry> {
        self.entries
            .iter()
            .find(|e| e.channels.iter().any(|c| c == source_id))
    }

    fn mint_entry_id(&mut self) -> String {
        self.next_entry += 1;
        format!("ent-{}", self.next_entry)
    }

    /// A new entry, ranked last.
    pub fn add_entry(&mut self, kind: EntryKind, name: &str, address: &str) -> String {
        let id = self.mint_entry_id();
        let mut name = clean_label(name, MAX_LABEL);
        if name.is_empty() {
            name = kind.label().to_string();
        }
        self.entries.push(SourceEntry::new(
            id.clone(),
            kind,
            name,
            address.trim().to_string(),
        ));
        id
    }

    /// Give a channel to an entry (taking it from any other entry).
    pub fn attach(&mut self, entry_id: &str, source_id: &str) -> bool {
        if self.get(source_id).is_none() || self.entry(entry_id).is_none() {
            return false;
        }
        for e in &mut self.entries {
            e.channels.retain(|c| c != source_id);
        }
        if let Some(e) = self.entry_mut(entry_id) {
            e.channels.push(source_id.to_string());
        }
        true
    }

    /// Whether a fallback or an automatic pick may use this channel: its entry is on and the
    /// channel is not hidden or in a group that is off. A channel with no entry is usable.
    pub fn usable(&self, source_id: &str) -> bool {
        match self.entry_of(source_id) {
            Some(e) => e.enabled && !e.channel_off(source_id),
            None => true,
        }
    }

    /// Channels a fallback may use, best-ranked entry first.
    pub fn ranked_usable(&self) -> Vec<&Source> {
        let by_id = ById::new(self);
        let mut out: Vec<&Source> = Vec::with_capacity(self.sources.len());
        for e in self.entries.iter().filter(|e| e.enabled) {
            let on = e.channels.iter().filter(|id| !e.channel_off(id));
            out.extend(on.filter_map(|id| by_id.sources.get(id.as_str())));
        }
        let own = |s: &&Source| !by_id.entries.contains_key(s.id.as_str());
        out.extend(self.sources.iter().filter(own));
        out
    }

    pub fn set_enabled(&mut self, id: &str, enabled: bool) -> bool {
        match self.entry_mut(id) {
            Some(e) => {
                e.enabled = enabled;
                true
            }
            None => false,
        }
    }

    pub fn rename_entry(&mut self, id: &str, name: &str) -> bool {
        let name = clean_label(name, MAX_LABEL);
        if name.is_empty() {
            return false;
        }
        match self.entry_mut(id) {
            Some(e) => {
                e.name = name;
                true
            }
            None => false,
        }
    }

    /// Move an entry to a new rank (0 = tried first). Out-of-range targets go to the end.
    pub fn move_entry(&mut self, id: &str, to: usize) -> bool {
        let Some(from) = self.entry_index(id) else {
            return false;
        };
        let to = to.min(self.entries.len() - 1);
        if from == to {
            return false;
        }
        let e = self.entries.remove(from);
        self.entries.insert(to, e);
        true
    }

    /// Hide or unhide channels of an entry. Returns how many changed.
    pub fn set_hidden(&mut self, entry_id: &str, ids: &[String], hidden: bool) -> usize {
        let Some(e) = self.entry_mut(entry_id) else {
            return 0;
        };
        let mut n = 0;
        for id in ids {
            if !e.channels.contains(id) {
                continue;
            }
            let changed = if hidden {
                e.hidden.insert(id.clone())
            } else {
                e.hidden.remove(id)
            };
            n += usize::from(changed);
        }
        n
    }

    /// Hide or unhide every channel in a playlist group.
    pub fn hide_group(&mut self, entry_id: &str, group: &str, hidden: bool) -> usize {
        let ids: Vec<String> = match self.entry(entry_id) {
            Some(e) => e
                .channels
                .iter()
                .filter(|c| e.groups.get(*c).map(String::as_str) == Some(group))
                .cloned()
                .collect(),
            None => return 0,
        };
        self.set_hidden(entry_id, &ids, hidden)
    }

    /// Switch a playlist group on or off.
    pub fn set_group_enabled(&mut self, entry_id: &str, group: &str, on: bool) -> bool {
        let Some(e) = self.entry_mut(entry_id) else {
            return false;
        };
        if on {
            e.groups_off.remove(group)
        } else {
            e.groups_off.insert(group.to_string())
        }
    }

    /// Switch an add-on catalog (`type/id`) on or off.
    pub fn set_catalog_enabled(&mut self, entry_id: &str, key: &str, on: bool) -> bool {
        let Some(e) = self.entry_mut(entry_id) else {
            return false;
        };
        if e.kind != EntryKind::Addon {
            return false;
        }
        if on {
            e.catalogs_off.remove(key)
        } else {
            e.catalogs_off.insert(key.to_string())
        }
    }

    /// Record the result of a manual check. `reason` is why it failed (with the next step), or
    /// a note on a working source.
    pub fn set_check(&mut self, entry_id: &str, ok: bool, reason: &str, now: Millis) -> bool {
        let Some(e) = self.entry_mut(entry_id) else {
            return false;
        };
        e.status = if ok {
            EntryStatus::Working
        } else {
            EntryStatus::Failing
        };
        // A working source can still carry a note ("Add-on updated: 1.0 → 1.1").
        e.reason = clean_label(reason, 240);
        e.last_checked = Some(now);
        true
    }

    pub fn set_version(&mut self, entry_id: &str, version: &str) {
        if let Some(e) = self.entry_mut(entry_id) {
            e.version = clean_label(version, 32);
        }
    }

    /// Rename one channel. Its address stays.
    pub fn rename_channel(&mut self, source_id: &str, name: &str) -> bool {
        let name = clean_label(name, MAX_LABEL);
        if name.is_empty() {
            return false;
        }
        let Some(s) = self.sources.iter_mut().find(|s| s.id == source_id) else {
            return false;
        };
        s.label = name.clone();
        s.broadcast_hint = Some(name);
        for e in &mut self.entries {
            if e.channels.iter().any(|c| c == source_id) {
                e.renamed.insert(source_id.to_string());
                break;
            }
        }
        true
    }

    // ---- pins ----

    /// Try this stream first for this game.
    pub fn pin(&mut self, game_id: &str, source_id: &str) -> bool {
        if self.get(source_id).is_none() || game_id.trim().is_empty() {
            return false;
        }
        self.pins
            .insert(clean_label(game_id, 128), source_id.to_string());
        true
    }

    pub fn unpin(&mut self, game_id: &str) -> bool {
        self.pins.remove(game_id).is_some()
    }

    /// The pinned stream for a game, if it is still saved.
    pub fn pin_for(&self, game_id: &str) -> Option<&str> {
        self.pins
            .get(game_id)
            .map(String::as_str)
            .filter(|id| self.get(id).is_some())
    }

    // ---- fallback ----

    /// The order to try after `current` failed on a tile showing `game_id`: the pin, then the
    /// enabled entries by rank. The failed stream's own entry is the `CurrentEntry` step at
    /// its rank; channels in `skip` (failed in the last minutes, or on other tiles), paused
    /// entries and hidden channels are left out.
    pub fn fallback_order(
        &self,
        games: &[Game],
        game_id: Option<&str>,
        current: &str,
        skip: &BTreeSet<String>,
    ) -> Vec<FallbackStep> {
        let mut out = Vec::new();
        let game = game_id.and_then(|id| games.iter().find(|g| g.id == id));
        let by_id = ById::new(self);
        let open = |id: &str| id != current && !skip.contains(id) && by_id.usable(id);
        if let Some(pin) = game_id.and_then(|g| self.pin_for(g)) {
            if open(pin) {
                out.push(FallbackStep::Pinned(pin.to_string()));
            }
        }
        let current_entry = self.entry_of(current).map(|e| e.id.clone());
        if current_entry.is_none() {
            out.push(FallbackStep::CurrentEntry);
        }
        let slate = matching::Slate::new(games);
        let mut seen: BTreeSet<&str> = BTreeSet::new();
        for e in self.entries.iter().filter(|e| e.enabled) {
            if current_entry.as_deref() == Some(e.id.as_str()) {
                out.push(FallbackStep::CurrentEntry);
            }
            let Some(g) = game else {
                continue;
            };
            for id in &e.channels {
                if !open(id) || !seen.insert(id.as_str()) {
                    continue;
                }
                if let Some(s) = by_id.sources.get(id.as_str()) {
                    if slate.fits(s, g) {
                        out.push(FallbackStep::Source(id.clone()));
                    }
                }
            }
        }
        if let Some(g) = game {
            for s in self.sources.iter() {
                if !by_id.entries.contains_key(s.id.as_str()) && open(&s.id) && slate.fits(s, g) {
                    out.push(FallbackStep::Source(s.id.clone()));
                }
            }
        }
        out
    }

    // ---- add ----

    /// Save a playlist channel. Copy-protected channels and bad addresses are refused.
    pub fn add_playlist_channel(&mut self, c: &Channel) -> Option<&Source> {
        if c.drm || url::parse_http_url(&c.url).is_err() {
            return None;
        }
        let name = clean_label(&c.name, MAX_LABEL);
        let name = if name.is_empty() {
            "Channel".to_string()
        } else {
            name
        };
        let kind = SourceKind::StreamUrl {
            url: c.url.trim().to_string(),
            headers: clean_headers(&c.headers),
        };
        Some(self.add(name.clone(), kind, Some(name), PLAYLIST_ORIGIN))
    }

    fn check_room(&self) -> Result<(), EntryError> {
        if self.entries.len() >= MAX_ENTRIES {
            return Err(EntryError::Full);
        }
        Ok(())
    }

    /// Save a playlist (pasted, dropped or read from `address`) as one entry.
    pub fn add_playlist(
        &mut self,
        name: &str,
        address: &str,
        channels: &[Channel],
        skipped: usize,
    ) -> Result<String, EntryError> {
        self.check_room()?;
        let eid = self.add_entry(EntryKind::Playlist, name, address);
        self.fill_channels(&eid, channels);
        if let Some(e) = self.entry_mut(&eid) {
            e.skipped = u32::try_from(skipped).unwrap_or(u32::MAX);
        }
        Ok(eid)
    }

    /// Save new channels on an entry. A tuner's channels are saved the way `add_tuner` saves
    /// them (tuner kind, channel number, "Local tuner"), so a refresh adds the same kind of
    /// channel the first save did (Dec 8 audit E3).
    fn fill_channels(&mut self, eid: &str, channels: &[Channel]) {
        let tuner = self.entry(eid).is_some_and(|e| e.kind == EntryKind::Tuner);
        for c in channels.iter().take(MAX_PLAYLIST_CHANNELS) {
            let added = if tuner {
                self.add_channel(c)
            } else {
                self.add_playlist_channel(c)
            };
            let Some(id) = added.map(|s| s.id.clone()) else {
                continue;
            };
            self.attach(eid, &id);
            if tuner {
                continue;
            }
            if let Some(g) = c.group.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
                if let Some(e) = self.entry_mut(eid) {
                    e.groups.insert(id, clean_label(g, MAX_LABEL));
                }
            }
        }
    }

    /// Read a playlist or tuner again. Channels whose address is still there (ignoring a new
    /// access token) keep their id, so a tile, a pin or a hidden mark stays. The saved url,
    /// headers and group are replaced with the fresh ones. The name is replaced too, unless
    /// the user renamed that channel. New channels are added; the rest are returned so the
    /// session can take them off tiles and drop them.
    pub fn refresh_playlist(
        &mut self,
        entry_id: &str,
        channels: &[Channel],
        skipped: usize,
    ) -> Result<Vec<String>, EntryError> {
        let e = self.entry(entry_id).ok_or(EntryError::NoEntry)?.clone();
        let mut keep: BTreeSet<String> = BTreeSet::new();
        let mut fresh: Vec<Channel> = Vec::new();
        let mut matched: Vec<(String, Channel)> = Vec::new();
        for c in channels.iter().take(MAX_PLAYLIST_CHANNELS) {
            // A channel the list now marks copy-protected, or whose address fails the check a new
            // channel gets, is gone: its saved id is dropped, not refreshed.
            if c.drm || url::parse_http_url(&c.url).is_err() {
                continue;
            }
            let key = SourceKind::StreamUrl {
                url: c.url.trim().to_string(),
                headers: vec![],
            }
            .playback_key();
            let found = e.channels.iter().find(|id| {
                !keep.contains(*id)
                    && self.get(id).and_then(|s| s.kind.playback_key()) == key
                    && key.is_some()
            });
            match found {
                Some(id) => {
                    keep.insert(id.clone());
                    matched.push((id.clone(), c.clone()));
                }
                None => fresh.push(c.clone()),
            }
        }
        let gone: Vec<String> = e
            .channels
            .iter()
            .filter(|id| !keep.contains(*id))
            .cloned()
            .collect();
        if let Some(entry) = self.entry_mut(entry_id) {
            entry.channels.retain(|id| keep.contains(id));
            entry.skipped = u32::try_from(skipped).unwrap_or(u32::MAX);
        }
        let playlist = self
            .entry(entry_id)
            .is_some_and(|entry| entry.kind == EntryKind::Playlist);
        for (id, channel) in &matched {
            self.refresh_matched(entry_id, id, channel, playlist);
        }
        self.fill_channels(entry_id, &fresh);
        Ok(gone)
    }

    /// Bring one channel that is still in the playlist up to date. The id stays.
    fn refresh_matched(&mut self, entry_id: &str, id: &str, c: &Channel, playlist: bool) {
        let renamed = self.entry(entry_id).is_some_and(|e| e.renamed.contains(id));
        let url = c.url.trim().to_string();
        let headers = clean_headers(&c.headers);
        let old_url = self.get(id).and_then(|s| match &s.kind {
            SourceKind::StreamUrl { url, .. } | SourceKind::Tuner { url, .. } => Some(url.clone()),
            _ => None,
        });
        if old_url.as_deref() != Some(url.as_str()) {
            self.clear_mirrors(id);
        }
        if let Some(s) = self.sources.iter_mut().find(|s| s.id == id) {
            // A tuner channel with no extra headers stays a tuner. A playlist channel is a
            // stream url even when it has no headers, same as when it was first saved.
            s.kind = match &s.kind {
                SourceKind::Tuner { channel, name, .. } if headers.is_empty() => {
                    SourceKind::Tuner {
                        url,
                        channel: channel.clone(),
                        name: name.clone(),
                    }
                }
                _ => SourceKind::StreamUrl { url, headers },
            };
            if playlist && !renamed {
                let name = clean_label(&c.name, MAX_LABEL);
                let name = if name.is_empty() {
                    "Channel".to_string()
                } else {
                    name
                };
                s.label = name.clone();
                s.broadcast_hint = Some(name);
            }
        }
        if let Some(e) = self.entry_mut(entry_id) {
            match c.group.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
                Some(g) => {
                    e.groups.insert(id.to_string(), clean_label(g, MAX_LABEL));
                }
                None => {
                    e.groups.remove(id);
                }
            }
        }
    }

    /// Save an antenna tuner and the channels its lineup listed.
    pub fn add_tuner(
        &mut self,
        name: &str,
        host: &str,
        channels: &[Channel],
    ) -> Result<String, EntryError> {
        self.check_room()?;
        let eid = self.add_entry(EntryKind::Tuner, name, host);
        self.fill_channels(&eid, channels);
        Ok(eid)
    }

    /// Save an add-on by its manifest address. Its channels join it when they are saved.
    pub fn add_addon(&mut self, name: &str, manifest_url: &str) -> Result<String, EntryError> {
        let (p, _) = url::validate_manifest_url(manifest_url)?;
        if let Some(e) = self
            .entries
            .iter()
            .find(|e| e.kind == EntryKind::Addon && e.address == p.url)
        {
            return Ok(e.id.clone());
        }
        self.check_room()?;
        Ok(self.add_entry(EntryKind::Addon, name, &p.url))
    }

    /// The add-on entry for a manifest address.
    pub fn addon_entry(&self, manifest_url: &str) -> Option<&SourceEntry> {
        let url = manifest_url.trim();
        self.entries
            .iter()
            .find(|e| e.kind == EntryKind::Addon && e.address == url)
    }

    /// Save one stream address as an entry. `carries` is what it shows; it is used to match a
    /// game. Referer / User-Agent go in `headers`.
    pub fn add_stream_link(
        &mut self,
        name: &str,
        address: &str,
        carries: &str,
        headers: &[(String, String)],
    ) -> Result<String, EntryError> {
        self.check_room()?;
        let carries = clean_label(carries, MAX_CARRIES);
        let hint = (!carries.is_empty()).then(|| carries.clone());
        let id = self.add_stream_url(address, hint)?.id.clone();
        let url = match &self.get(&id).map(|s| s.kind.clone()) {
            Some(SourceKind::StreamUrl { url, .. }) => url.clone(),
            _ => address.trim().to_string(),
        };
        let headers = clean_headers(headers);
        if let Some(s) = self.sources.iter_mut().find(|s| s.id == id) {
            s.kind = SourceKind::StreamUrl {
                url: url.clone(),
                headers,
            };
            s.match_text = carries.clone();
        }
        let label = if name.trim().is_empty() {
            self.get(&id).map(|s| s.label.clone()).unwrap_or_default()
        } else {
            name.to_string()
        };
        let eid = self.add_entry(EntryKind::StreamLink, &label, &url);
        self.attach(&eid, &id);
        if let Some(e) = self.entry_mut(&eid) {
            e.carries = carries;
        }
        Ok(eid)
    }

    /// Edit a stream link in place: name, address, what it carries and its headers.
    pub fn update_stream_link(
        &mut self,
        entry_id: &str,
        name: &str,
        address: &str,
        carries: &str,
        headers: &[(String, String)],
    ) -> Result<(), EntryError> {
        let p = url::validate_stream_url(address)?;
        let e = self.entry(entry_id).ok_or(EntryError::NoEntry)?;
        // Only a stream link has one address to edit; a playlist's first channel is not it
        // (Dec 8 audit E4).
        if e.kind != EntryKind::StreamLink {
            return Err(EntryError::WrongKind);
        }
        let sid = e.channels.first().cloned();
        let carries = clean_label(carries, MAX_CARRIES);
        let headers = clean_headers(headers);
        let kind = SourceKind::StreamUrl {
            url: p.url.clone(),
            headers,
        };
        let sid = match sid {
            Some(sid) => sid,
            None => {
                let id = self
                    .add(
                        format!("HLS stream URL · {}", p.host),
                        kind.clone(),
                        None,
                        "HLS stream URL",
                    )
                    .id
                    .clone();
                self.attach(entry_id, &id);
                id
            }
        };
        if let Some(s) = self.sources.iter_mut().find(|s| s.id == sid) {
            s.kind = kind;
            s.broadcast_hint = (!carries.is_empty()).then(|| carries.clone());
            s.match_text = carries.clone();
        }
        if let Some(e) = self.entry_mut(entry_id) {
            e.address = p.url;
            e.carries = carries;
            if e.status == EntryStatus::Failing {
                e.status = EntryStatus::Unchecked;
                e.reason.clear();
            }
        }
        if !name.trim().is_empty() {
            self.rename_entry(entry_id, name);
        }
        Ok(())
    }

    /// Point an add-on entry at a new manifest address (pasted back from its configure page).
    pub fn set_addon_address(
        &mut self,
        entry_id: &str,
        manifest_url: &str,
    ) -> Result<(), EntryError> {
        let (p, _) = url::validate_manifest_url(manifest_url)?;
        let e = self.entry_mut(entry_id).ok_or(EntryError::NoEntry)?;
        if e.kind != EntryKind::Addon {
            return Err(EntryError::WrongKind);
        }
        e.address = p.url;
        e.status = EntryStatus::Unchecked;
        e.reason.clear();
        Ok(())
    }

    // ---- remove / undo ----

    /// Take an entry and its channels out. Keep the result for [`Self::restore_entry`].
    pub fn take_entry(&mut self, id: &str, now: Millis) -> Option<RemovedEntry> {
        let rank = self.entry_index(id)?;
        let entry = self.entries.remove(rank);
        let mine: BTreeSet<&String> = entry.channels.iter().collect();
        let mut sources = Vec::new();
        let mut kept = Vec::new();
        for (i, s) in self.sources.drain(..).enumerate() {
            if mine.contains(&s.id) {
                sources.push((i, s));
            } else {
                kept.push(s);
            }
        }
        self.sources = kept.into();
        let mut mirrors = Vec::new();
        for (_, src) in &sources {
            if let Some(m) = self.mirrors.remove(&src.id) {
                mirrors.push((src.id.clone(), m));
            }
        }
        let opened = sources
            .iter()
            .filter_map(|(_, src)| self.opened.remove_entry(&src.id))
            .collect();
        let pins: Vec<(GameId, String)> = self
            .pins
            .iter()
            .filter(|(_, sid)| mine.contains(sid))
            .map(|(g, s)| (g.clone(), s.clone()))
            .collect();
        for (g, _) in &pins {
            self.pins.remove(g);
        }
        Some(RemovedEntry {
            entry,
            rank,
            sources,
            mirrors,
            opened,
            pins,
            removed_at: now,
        })
    }

    /// Put a removed entry back at its rank with its channels, mirrors and pins.
    pub fn restore_entry(&mut self, removed: RemovedEntry, now: Millis) -> Result<(), EntryError> {
        if removed.expired(now) {
            return Err(EntryError::UndoExpired);
        }
        let RemovedEntry {
            entry,
            rank,
            sources,
            mirrors,
            opened,
            pins,
            ..
        } = removed;
        for (i, s) in sources {
            if self.get(&s.id).is_some() {
                continue;
            }
            let at = i.min(self.sources.len());
            self.sources.insert(at, s);
        }
        for (sid, m) in mirrors {
            self.mirrors.insert(sid, m);
        }
        self.opened.extend(opened);
        for (g, sid) in pins {
            self.pins.entry(g).or_insert(sid);
        }
        let at = rank.min(self.entries.len());
        self.entries.insert(at, entry);
        Ok(())
    }

    // ---- migration ----

    /// Give every channel an entry and every saved add-on address an entry. Older saves
    /// only had channels and a separate add-on list; nothing is dropped. Also forgets channel
    /// ids that are gone and entries left with nothing. Returns how many entries were made.
    pub fn ensure_entries(&mut self, addons: &[(String, String)]) -> usize {
        let ids: BTreeSet<String> = self.sources.iter().map(|s| s.id.clone()).collect();
        let mut seen: BTreeSet<String> = BTreeSet::new();
        for e in &mut self.entries {
            e.channels
                .retain(|c| ids.contains(c) && seen.insert(c.clone()));
            let chans: BTreeSet<&String> = e.channels.iter().collect();
            e.hidden.retain(|c| chans.contains(c));
            e.groups.retain(|c, _| chans.contains(c));
            e.renamed.retain(|c| chans.contains(c));
            e.name = clean_label(&e.name, MAX_LABEL);
            if e.name.is_empty() {
                e.name = e.kind.label().to_string();
            }
        }
        self.pins.retain(|_, sid| ids.contains(sid));
        let before = self.entries.len();
        for (name, url) in addons {
            if self.addon_entry(url).is_none() {
                self.add_entry(EntryKind::Addon, name, url);
            }
        }
        let orphans: Vec<Source> = self
            .sources
            .iter()
            .filter(|s| !seen.contains(&s.id))
            .cloned()
            .collect();
        for s in orphans {
            let eid = self.home_for(&s);
            self.attach(&eid, &s.id);
        }
        self.entries.retain(|e| match e.kind {
            EntryKind::Addon | EntryKind::Tuner => true,
            EntryKind::Playlist => !e.channels.is_empty() || !e.address.is_empty(),
            EntryKind::StreamLink => !e.channels.is_empty(),
        });
        self.next_entry = self.next_entry.max(
            self.entries
                .iter()
                .filter_map(|e| e.id.strip_prefix("ent-")?.parse::<u32>().ok())
                .max()
                .unwrap_or(0),
        );
        self.entries.len().saturating_sub(before)
    }

    /// The entry an unowned channel belongs to, made if needed.
    ///
    /// An add-on channel is not adopted into a paused add-on while an enabled one exists.
    /// A paused add-on is used only when every add-on is paused.
    fn home_for(&mut self, s: &Source) -> String {
        let url = match &s.kind {
            SourceKind::StreamUrl { url, .. } | SourceKind::Tuner { url, .. } => url.clone(),
            SourceKind::ProviderWindow { external_url } => external_url.clone(),
            _ => String::new(),
        };
        match s.origin.as_str() {
            "Add-on manifest" => {
                let enabled_exists = self
                    .entries
                    .iter()
                    .any(|e| e.kind == EntryKind::Addon && e.enabled);
                let adoptable =
                    |e: &SourceEntry| e.kind == EntryKind::Addon && (e.enabled || !enabled_exists);
                let same_channel = self
                    .entries
                    .iter()
                    .filter(|e| adoptable(e))
                    .find(|e| {
                        e.channels.iter().any(|c| {
                            self.get(c).and_then(|o| o.broadcast_hint.as_deref())
                                == s.broadcast_hint.as_deref()
                                && s.broadcast_hint.is_some()
                        })
                    })
                    .map(|e| e.id.clone());
                if let Some(id) = same_channel {
                    return id;
                }
                if let Some(e) = self.entries.iter().find(|e| adoptable(e)) {
                    return e.id.clone();
                }
                self.add_entry(EntryKind::Addon, "Add-on channels", "")
            }
            "Local tuner" | PLAYLIST_ORIGIN => {
                let parsed = url::parse_http_url(&url).ok();
                let tuner_host = parsed.as_ref().filter(|p| {
                    p.is_local
                        && s.origin == "Local tuner"
                        && matches!(s.kind, SourceKind::Tuner { .. })
                        && s.label.starts_with("Antenna tuner")
                });
                if let Some(p) = tuner_host {
                    let host = match p.port {
                        Some(port) => format!("{}:{port}", p.host),
                        None => p.host.clone(),
                    };
                    if let Some(e) = self
                        .entries
                        .iter()
                        .find(|e| e.kind == EntryKind::Tuner && e.address == host)
                    {
                        return e.id.clone();
                    }
                    return self.add_entry(EntryKind::Tuner, "Antenna tuner", &host);
                }
                if let Some(e) = self
                    .entries
                    .iter()
                    .find(|e| e.kind == EntryKind::Playlist && e.name == "Imported playlist")
                {
                    return e.id.clone();
                }
                self.add_entry(EntryKind::Playlist, "Imported playlist", "")
            }
            _ => {
                let name = s
                    .broadcast_hint
                    .clone()
                    .filter(|h| !h.is_empty())
                    .unwrap_or_else(|| s.label.clone());
                let eid = self.add_entry(EntryKind::StreamLink, &name, &url);
                if let Some(e) = self.entry_mut(&eid) {
                    e.carries = s.broadcast_hint.clone().unwrap_or_default();
                }
                eid
            }
        }
    }

    // ---- views ----

    pub fn entry_views(&self) -> Vec<EntryView> {
        self.entries
            .iter()
            .enumerate()
            .map(|(i, e)| {
                let mut groups: Vec<GroupView> = Vec::new();
                for id in &e.channels {
                    if let Some(g) = e.groups.get(id) {
                        match groups.iter_mut().find(|v| &v.name == g) {
                            Some(v) => v.count += 1,
                            None => groups.push(GroupView {
                                name: g.clone(),
                                count: 1,
                                on: !e.groups_off.contains(g),
                            }),
                        }
                    }
                }
                let headers = match e.kind {
                    EntryKind::StreamLink => e
                        .channels
                        .first()
                        .and_then(|id| self.get(id))
                        .and_then(|s| match &s.kind {
                            SourceKind::StreamUrl { headers, .. } => Some(headers.clone()),
                            _ => None,
                        })
                        .unwrap_or_default(),
                    _ => vec![],
                };
                let host = match e.kind {
                    EntryKind::Tuner => e.address.clone(),
                    _ => host_of(&e.address),
                };
                EntryView {
                    id: e.id.clone(),
                    kind: e.kind,
                    kind_label: e.kind.label().into(),
                    name: e.name.clone(),
                    enabled: e.enabled,
                    rank: i + 1,
                    address: e.address.clone(),
                    host,
                    carries: e.carries.clone(),
                    status: e.status_view(),
                    reason: e.reason.clone(),
                    last_checked: e.last_checked,
                    channel_count: e.channels.len(),
                    hidden_count: e.channels.iter().filter(|c| e.channel_off(c)).count(),
                    skipped: e.skipped,
                    groups,
                    catalogs_off: e.catalogs_off.iter().cloned().collect(),
                    headers,
                    version: e.version.clone(),
                }
            })
            .collect()
    }

    pub fn channel_views(&self, entry_id: &str) -> Vec<ChannelView> {
        let Some(e) = self.entry(entry_id) else {
            return vec![];
        };
        let by_id = ById::new(self);
        e.channels
            .iter()
            .filter_map(|id| {
                let s = by_id.sources.get(id.as_str())?;
                let group = e.groups.get(id).cloned().unwrap_or_default();
                let address = match &s.kind {
                    SourceKind::StreamUrl { url, .. } | SourceKind::Tuner { url, .. } => url,
                    SourceKind::ProviderWindow { external_url } => external_url,
                    _ => "",
                };
                Some(ChannelView {
                    id: id.clone(),
                    name: s.label.clone(),
                    group_off: e.groups_off.contains(&group),
                    group,
                    hidden: e.hidden.contains(id),
                    host: host_of(address),
                })
            })
            .collect()
    }

    // ---- find streams ----

    /// Streams in your sources for a team or game typed in `query`. Every entry is searched;
    /// a paused entry's results say so (the UI offers "Turn on"). Hidden channels are left
    /// out. The pinned stream for a game comes first, then rank order.
    pub fn find_streams(&self, games: &[Game], query: &str) -> Vec<FoundStream> {
        let words = query_words(query);
        if words.is_empty() {
            return vec![];
        }
        let mut out: Vec<FoundStream> = Vec::new();
        let mut listed: BTreeSet<(String, Option<String>)> = BTreeSet::new();
        let by_id = &ById::new(self).sources;
        let ordered: Vec<(&SourceEntry, &Source)> = self
            .entries
            .iter()
            .flat_map(|e| {
                e.channels
                    .iter()
                    .filter(|id| !e.channel_off(id))
                    .filter_map(move |id| by_id.get(id.as_str()).map(|s| (e, *s)))
            })
            .collect();
        let slate = matching::Slate::new(games);
        for g in games.iter().filter(|g| query_names_game(&words, g, games)) {
            let pin = self.pin_for(&g.id);
            let mut found: Vec<FoundStream> = ordered
                .iter()
                .filter(|(_, s)| slate.fits(s, g))
                .map(|(e, s)| FoundStream {
                    source_id: s.id.clone(),
                    entry_id: e.id.clone(),
                    entry_name: e.name.clone(),
                    entry_kind: e.kind,
                    entry_enabled: e.enabled,
                    label: s.label.clone(),
                    game_id: Some(g.id.clone()),
                    game: g.title(),
                    reason: match_reason(s, g),
                    pinned: pin == Some(s.id.as_str()),
                })
                .collect();
            found.sort_by_key(|f| !f.pinned);
            for f in found {
                listed.insert((f.source_id.clone(), f.game_id.clone()));
                out.push(f);
            }
        }
        let named: BTreeSet<String> = out.iter().map(|f| f.source_id.clone()).collect();
        for (e, s) in &ordered {
            if named.contains(&s.id) {
                continue;
            }
            let text = format!(
                "{} {} {}",
                s.label,
                s.match_text,
                s.broadcast_hint.as_deref().unwrap_or("")
            )
            .to_lowercase();
            let flat: String = text
                .chars()
                .map(|c| if c.is_alphanumeric() { c } else { ' ' })
                .collect();
            if words.iter().all(|w| flat.contains(w.as_str()))
                && listed.insert((s.id.clone(), None))
            {
                out.push(FoundStream {
                    source_id: s.id.clone(),
                    entry_id: e.id.clone(),
                    entry_name: e.name.clone(),
                    entry_kind: e.kind,
                    entry_enabled: e.enabled,
                    label: s.label.clone(),
                    game_id: None,
                    game: String::new(),
                    reason: format!("Name contains \u{201c}{}\u{201d}", query.trim()),
                    pinned: false,
                });
            }
        }
        out.truncate(MAX_FOUND);
        out
    }
}

/// A Find streams query, ready to be asked about every title in an add-on's catalogs.
pub struct CatalogQuery<'a> {
    query: &'a str,
    words: Vec<String>,
    slate: matching::Slate<'a>,
    /// The games the query names.
    named: Vec<&'a Game>,
}

impl<'a> CatalogQuery<'a> {
    pub fn new(games: &'a [Game], query: &'a str) -> Self {
        let words = query_words(query);
        let named = games.iter().filter(|g| query_names_game(&words, g, games));
        Self {
            query,
            named: named.collect(),
            words,
            slate: matching::Slate::new(games),
        }
    }

    /// How a catalog title matches the query.
    pub fn hit(&self, title: &str, description: &str) -> Option<(Option<GameId>, String, String)> {
        if self.words.is_empty() {
            return None;
        }
        let blob = format!("{title} {description}");
        let source = Source {
            id: String::new(),
            label: title.to_string(),
            kind: SourceKind::Demo,
            broadcast_hint: Some(title.to_string()),
            match_text: blob.clone(),
            origin: String::new(),
            linear: false,
            breaks_off: false,
        };
        for g in &self.named {
            if self.slate.fits(&source, g) {
                return Some((Some(g.id.clone()), g.title(), match_reason(&source, g)));
            }
        }
        let flat: String = blob
            .to_lowercase()
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { ' ' })
            .collect();
        if self.words.iter().all(|w| flat.contains(w.as_str())) {
            return Some((
                None,
                String::new(),
                format!("Name contains \u{201c}{}\u{201d}", self.query.trim()),
            ));
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Broadcast, GameStatus};

    fn addon_channel(l: &mut SourceList, hint: &str, url: &str) -> String {
        l.add(
            format!("Add-on channel · {hint}"),
            SourceKind::StreamUrl {
                url: url.into(),
                headers: vec![],
            },
            Some(hint.into()),
            "Add-on manifest",
        )
        .id
        .clone()
    }

    fn chan(name: &str, url: &str, group: Option<&str>) -> Channel {
        Channel {
            number: None,
            name: name.into(),
            url: url.into(),
            hd: false,
            drm: false,
            group: group.map(String::from),
            headers: vec![],
        }
    }

    fn game(id: &str, away: &str, home: &str, net: &str) -> Game {
        let mut g = crate::model::test_support::game(id);
        g.away.name = away.into();
        g.away.abbr = away[..3].to_uppercase();
        g.away.short_name = String::new();
        g.home.name = home.into();
        g.home.abbr = home[..3].to_uppercase();
        g.home.short_name = String::new();
        g.status = GameStatus::InProgress;
        g.broadcasts = vec![Broadcast { name: net.into() }];
        g
    }

    fn two_lists() -> (SourceList, String, String) {
        let mut l = SourceList::default();
        let a = l
            .add_playlist(
                "A",
                "",
                &[
                    chan(
                        "Example Sports 1",
                        "https://a.example.com/1.m3u8",
                        Some("Sports"),
                    ),
                    chan("Example News", "https://a.example.com/n.m3u8", Some("News")),
                ],
                0,
            )
            .unwrap();
        let b = l
            .add_playlist(
                "B",
                "",
                &[chan(
                    "Example Sports 1",
                    "https://b.example.com/1.m3u8",
                    None,
                )],
                0,
            )
            .unwrap();
        (l, a, b)
    }

    fn sources_of(steps: &[FallbackStep]) -> Vec<String> {
        steps
            .iter()
            .filter_map(|s| match s {
                FallbackStep::Source(id) | FallbackStep::Pinned(id) => Some(id.clone()),
                FallbackStep::CurrentEntry => None,
            })
            .collect()
    }

    #[test]
    fn fallback_follows_the_visible_rank_and_reorder_changes_it() {
        let (mut l, a, b) = two_lists();
        let games = vec![game(
            "g1",
            "Coldwater Tech",
            "Ridge State",
            "Example Sports 1",
        )];
        // A third stream is on the tile and failed.
        let cur = l
            .add_stream_link(
                "Now",
                "https://c.example.com/x.m3u8",
                "Example Sports 1",
                &[],
            )
            .unwrap();
        let cur_src = l.entry(&cur).unwrap().channels[0].clone();
        let a1 = l.entry(&a).unwrap().channels[0].clone();
        let b1 = l.entry(&b).unwrap().channels[0].clone();
        let skip = BTreeSet::new();
        let order = l.fallback_order(&games, Some("g1"), &cur_src, &skip);
        assert_eq!(sources_of(&order), vec![a1.clone(), b1.clone()]);
        assert!(l.move_entry(&b, 0));
        let order = l.fallback_order(&games, Some("g1"), &cur_src, &skip);
        assert_eq!(sources_of(&order), vec![b1.clone(), a1.clone()]);
        // The failed stream's own entry sits at its rank.
        assert_eq!(order.last(), Some(&FallbackStep::CurrentEntry));
    }

    #[test]
    fn paused_entries_hidden_channels_and_failed_ones_are_skipped() {
        let (mut l, a, b) = two_lists();
        let games = vec![game(
            "g1",
            "Coldwater Tech",
            "Ridge State",
            "Example Sports 1",
        )];
        let a1 = l.entry(&a).unwrap().channels[0].clone();
        let b1 = l.entry(&b).unwrap().channels[0].clone();
        l.set_enabled(&a, false);
        let order = l.fallback_order(&games, Some("g1"), "none", &BTreeSet::new());
        assert_eq!(sources_of(&order), vec![b1.clone()]);
        assert!(!l.usable(&a1));
        l.set_enabled(&a, true);
        l.set_hidden(&b, std::slice::from_ref(&b1), true);
        let order = l.fallback_order(&games, Some("g1"), "none", &BTreeSet::new());
        assert_eq!(sources_of(&order), vec![a1.clone()]);
        let skip: BTreeSet<String> = [a1.clone()].into();
        let order = l.fallback_order(&games, Some("g1"), "none", &skip);
        assert!(sources_of(&order).is_empty());
        // A group switched off is the same as hiding its channels.
        l.set_hidden(&b, std::slice::from_ref(&b1), false);
        l.set_group_enabled(&a, "Sports", false);
        assert!(!l.usable(&a1));
    }

    #[test]
    fn a_pin_is_tried_first_for_its_game_only() {
        let (mut l, a, b) = two_lists();
        let games = vec![
            game("g1", "Coldwater Tech", "Ridge State", "Example Sports 1"),
            game("g2", "Harbor City", "Lakeview", "Example Sports 1"),
        ];
        let a1 = l.entry(&a).unwrap().channels[0].clone();
        let b1 = l.entry(&b).unwrap().channels[0].clone();
        assert!(l.pin("g1", &b1));
        let order = l.fallback_order(&games, Some("g1"), "none", &BTreeSet::new());
        assert_eq!(order[0], FallbackStep::Pinned(b1.clone()));
        let other = l.fallback_order(&games, Some("g2"), "none", &BTreeSet::new());
        assert!(!matches!(other[0], FallbackStep::Pinned(_)));
        // A pin in a paused entry is not used.
        l.set_enabled(&b, false);
        let order = l.fallback_order(&games, Some("g1"), "none", &BTreeSet::new());
        assert_eq!(sources_of(&order), vec![a1]);
        assert!(l.unpin("g1"));
        assert!(l.pin_for("g1").is_none());
    }

    #[test]
    fn remove_then_undo_within_ten_seconds_restores_everything() {
        let (mut l, a, b) = two_lists();
        let a1 = l.entry(&a).unwrap().channels[0].clone();
        l.pin("g1", &a1);
        l.set_mirrors(
            &a1,
            vec![SourceKind::StreamUrl {
                url: "https://m.example.com/1.m3u8".into(),
                headers: vec![],
            }],
        );
        l.set_hidden(&a, &[l.entry(&a).unwrap().channels[1].clone()], true);
        let before = l.clone();
        let removed = l.take_entry(&a, 1_000).expect("removed");
        assert!(l.entry(&a).is_none());
        assert!(l.get(&a1).is_none());
        assert!(l.pin_for("g1").is_none());
        assert_eq!(l.entries[0].id, b);
        l.restore_entry(removed, 1_000 + UNDO_WINDOW_MS - 1)
            .unwrap();
        assert_eq!(
            l, before,
            "entry, rank, channels, mirrors and pins are back"
        );
    }

    #[test]
    fn undo_after_ten_seconds_is_refused() {
        let (mut l, a, _) = two_lists();
        let removed = l.take_entry(&a, 5_000).unwrap();
        assert!(removed.expired(5_000 + UNDO_WINDOW_MS));
        assert_eq!(
            l.restore_entry(removed, 5_000 + UNDO_WINDOW_MS),
            Err(EntryError::UndoExpired)
        );
        assert!(l.entry(&a).is_none());
    }

    #[test]
    fn removing_an_addon_takes_its_channels() {
        let mut l = SourceList::default();
        let ad = l
            .add_addon("Example add-on", "https://addon.example.com/manifest.json")
            .unwrap();
        let s = l
            .add(
                "Add-on channel · Example Sports 1".into(),
                SourceKind::StreamUrl {
                    url: "https://cdn.example.com/a.m3u8".into(),
                    headers: vec![],
                },
                Some("Example Sports 1".into()),
                "Add-on manifest",
            )
            .id
            .clone();
        l.attach(&ad, &s);
        let removed = l.take_entry(&ad, 0).unwrap();
        assert!(l.is_empty());
        assert_eq!(removed.sources.len(), 1);
    }

    #[test]
    fn old_saves_are_grouped_into_entries_without_loss() {
        // A save from before entries: channels only, plus the separate add-on list.
        let json = r#"{"sources":[
            {"id":"src-1","label":"HLS stream URL · live.example.com","kind":{"kind":"stream_url","url":"https://live.example.com/a.m3u8","headers":[]},"broadcastHint":"Example Sports 1","origin":"HLS stream URL"},
            {"id":"src-2","label":"Add-on channel · Example Sports 2","kind":{"kind":"stream_url","url":"https://cdn.example.com/b.m3u8"},"broadcastHint":"Example Sports 2","origin":"Add-on manifest"},
            {"id":"src-3","label":"Antenna tuner · ch 4.1","kind":{"kind":"tuner","url":"http://192.168.1.20:5004/auto/v4.1","channel":"4.1","name":"EXMP"},"broadcastHint":"EXMP","origin":"Local tuner"},
            {"id":"src-4","label":"Local tuner · Example News","kind":{"kind":"tuner","url":"https://iptv.example.com/news.m3u8","channel":"","name":"Example News"},"broadcastHint":"Example News","origin":"Local tuner"},
            {"id":"src-5","label":"Add-on channel · Example Sports 2","kind":{"kind":"stream_url","url":"https://cdn2.example.com/b.m3u8"},"broadcastHint":"Example Sports 2","origin":"Add-on manifest"}
        ],"nextId":5}"#;
        let mut l: SourceList = serde_json::from_str(json).unwrap();
        assert!(l.entries.is_empty());
        let addons = vec![(
            "Example add-on".to_string(),
            "https://addon.example.com/manifest.json".to_string(),
        )];
        let made = l.ensure_entries(&addons);
        assert_eq!(made, 4, "add-on, stream link, tuner, imported playlist");
        assert_eq!(l.len(), 5, "no channel lost");
        let kinds: Vec<EntryKind> = l.entries.iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            vec![
                EntryKind::Addon,
                EntryKind::StreamLink,
                EntryKind::Tuner,
                EntryKind::Playlist
            ]
        );
        let addon = &l.entries[0];
        assert_eq!(addon.address, "https://addon.example.com/manifest.json");
        assert_eq!(addon.channels, vec!["src-2", "src-5"]);
        assert_eq!(l.entries[1].name, "Example Sports 1");
        assert_eq!(l.entries[2].address, "192.168.1.20:5004");
        assert_eq!(l.entries[3].channels, vec!["src-4"]);
        // Every channel has exactly one entry, and running it again changes nothing.
        let snapshot = l.clone();
        assert_eq!(l.ensure_entries(&addons), 0);
        assert_eq!(l, snapshot);
        // Round trip keeps it.
        let back: SourceList = serde_json::from_str(&serde_json::to_string(&l).unwrap()).unwrap();
        assert_eq!(back, l);
        // New ids never clash with migrated ones.
        let next = l.add_entry(EntryKind::StreamLink, "x", "https://x.example.com/x.m3u8");
        assert_eq!(next, "ent-5");
    }

    #[test]
    fn add_on_channels_with_no_saved_add_on_get_a_set_up_entry() {
        let mut l = SourceList::default();
        l.add(
            "Add-on channel · Example".into(),
            SourceKind::StreamUrl {
                url: "https://cdn.example.com/a.m3u8".into(),
                headers: vec![],
            },
            Some("Example".into()),
            "Add-on manifest",
        );
        l.ensure_entries(&[]);
        assert_eq!(l.entries.len(), 1);
        assert_eq!(l.entries[0].status_view(), StatusView::NeedsSetup);
    }

    #[test]
    fn ensure_entries_does_not_adopt_an_orphan_into_a_paused_addon() {
        let mut l = SourceList::default();
        let a = l
            .add_addon("A", "https://a.example.net/manifest.json")
            .unwrap();
        let c = l
            .add_addon("C", "https://c.example.net/manifest.json")
            .unwrap();
        let b = l
            .add_addon("B", "https://b.example.net/manifest.json")
            .unwrap();
        let on_a = addon_channel(&mut l, "Example Sports 1", "https://cdn.example.com/a.m3u8");
        l.attach(&a, &on_a);
        let on_b = addon_channel(&mut l, "Example Sports 1", "https://cdn.example.com/b.m3u8");
        l.attach(&b, &on_b);
        assert!(l.set_enabled(&a, false));
        let same = addon_channel(
            &mut l,
            "Example Sports 1",
            "https://cdn.example.com/new.m3u8",
        );
        let other = addon_channel(
            &mut l,
            "Other channel",
            "https://cdn.example.com/other.m3u8",
        );
        l.ensure_entries(&[]);
        assert_eq!(
            l.entry_of(&same).map(|e| e.id.as_str()),
            Some(b.as_str()),
            "an enabled add-on with the same channel wins over a paused one"
        );
        assert_eq!(
            l.entry_of(&other).map(|e| e.id.as_str()),
            Some(c.as_str()),
            "with no same channel, the first enabled add-on is used"
        );
        assert!(l.usable(&same));
        assert!(l.usable(&other));
    }

    #[test]
    fn refreshing_a_playlist_keeps_ids_and_reports_gone_channels() {
        let (mut l, a, _) = two_lists();
        let keep = l.entry(&a).unwrap().channels[0].clone();
        let gone = l.entry(&a).unwrap().channels[1].clone();
        let removed = l
            .refresh_playlist(
                &a,
                &[
                    chan(
                        "Example Sports 1",
                        "https://a.example.com/1.m3u8",
                        Some("Sports"),
                    ),
                    chan(
                        "Example Sports 2",
                        "https://a.example.com/2.m3u8",
                        Some("Sports"),
                    ),
                ],
                2,
            )
            .unwrap();
        assert_eq!(removed, vec![gone]);
        let e = l.entry(&a).unwrap();
        assert_eq!(e.channels[0], keep);
        assert_eq!(e.channels.len(), 2);
        assert_eq!(e.skipped, 2);
    }

    #[test]
    fn a_kept_channel_the_list_now_marks_drm_is_gone() {
        // Dec 9 audit E10: matching must not skip the checks a new channel gets.
        let (mut l, a, _) = two_lists();
        let first = l.entry(&a).unwrap().channels[0].clone();
        let url = match &l.get(&first).unwrap().kind {
            SourceKind::StreamUrl { url, .. } => url.clone(),
            other => panic!("{other:?}"),
        };
        let mut protected = chan("Example Sports 1", &url, Some("Sports"));
        protected.drm = true;
        let removed = l.refresh_playlist(&a, &[protected], 0).unwrap();
        assert!(removed.contains(&first), "{removed:?}");
        assert!(!l.entry(&a).unwrap().channels.contains(&first));
    }

    #[test]
    fn refreshing_a_tokenized_url_keeps_the_channel_and_stores_the_new_address() {
        let mut l = SourceList::default();
        let eid = l
            .add_playlist(
                "A",
                "https://lists.example.com/a.m3u",
                &[chan(
                    "Example Sports 1",
                    "https://a.example.com/1.m3u8?token=old",
                    Some("Sports"),
                )],
                0,
            )
            .unwrap();
        let sid = l.entry(&eid).unwrap().channels[0].clone();
        assert!(l.pin("g1", &sid));
        assert_eq!(l.set_hidden(&eid, std::slice::from_ref(&sid), true), 1);
        l.set_mirrors(
            &sid,
            vec![SourceKind::StreamUrl {
                url: "https://mirror.example.com/1.m3u8".into(),
                headers: vec![],
            }],
        );
        let removed = l
            .refresh_playlist(
                &eid,
                &[chan(
                    "Example Sports 1",
                    "https://a.example.com/1.m3u8?token=new",
                    Some("Sports"),
                )],
                0,
            )
            .unwrap();
        assert!(removed.is_empty());
        assert_eq!(l.entry(&eid).unwrap().channels, vec![sid.clone()]);
        match &l.get(&sid).unwrap().kind {
            SourceKind::StreamUrl { url, .. } => {
                assert_eq!(url, "https://a.example.com/1.m3u8?token=new");
            }
            other => panic!("expected the refreshed stream, got {other:?}"),
        }
        assert_eq!(l.pin_for("g1"), Some(sid.as_str()));
        assert!(l.entry(&eid).unwrap().hidden.contains(&sid));
        assert!(
            l.mirrors_of(&sid).is_empty(),
            "a new address drops the mirrors saved for the old one"
        );
    }

    fn tuner_chan(number: &str) -> Channel {
        Channel {
            number: Some(number.into()),
            name: format!("EX{number}"),
            url: format!("http://192.168.1.20:5004/auto/v{number}"),
            hd: false,
            drm: false,
            group: None,
            headers: vec![],
        }
    }

    #[test]
    fn a_tuner_refresh_adds_new_channels_as_tuner_channels() {
        // Dec 8 audit E3: new channels came in as playlist stream urls.
        let mut l = SourceList::default();
        let eid = l
            .add_tuner("Antenna", "192.168.1.20", &[tuner_chan("4.1")])
            .unwrap();
        l.refresh_playlist(&eid, &[tuner_chan("4.1"), tuner_chan("5.1")], 0)
            .unwrap();
        let channels = l.entry(&eid).unwrap().channels.clone();
        assert_eq!(channels.len(), 2);
        let added = l.get(&channels[1]).unwrap();
        assert!(
            matches!(&added.kind, SourceKind::Tuner { channel, .. } if channel == "5.1"),
            "{:?}",
            added.kind
        );
        assert_eq!(added.origin, "Local tuner");
        assert_eq!(added.label, "Antenna tuner · ch 5.1");
    }

    #[test]
    fn kind_specific_edits_leave_other_kinds_alone() {
        // Dec 8 audit E4: a stream-link or add-on edit sent for a playlist rewrote it.
        let mut l = SourceList::default();
        let eid = l
            .add_playlist(
                "A",
                "https://lists.example.com/a.m3u",
                &[chan("One", "https://a.example.com/1.m3u8", None)],
                0,
            )
            .unwrap();
        let before = l.clone();
        assert_eq!(
            l.update_stream_link(&eid, "X", "https://b.example.com/x.m3u8", "", &[]),
            Err(EntryError::WrongKind)
        );
        assert_eq!(
            l.set_addon_address(&eid, "https://addons.example.net/x/manifest.json"),
            Err(EntryError::WrongKind)
        );
        assert_eq!(l, before);
    }

    #[test]
    fn refreshing_applies_headers_group_and_a_new_name_unless_the_user_renamed_it() {
        let mut l = SourceList::default();
        let eid = l
            .add_playlist(
                "A",
                "https://lists.example.com/a.m3u",
                &[
                    Channel {
                        number: None,
                        name: "Example Sports 1".into(),
                        url: "https://a.example.com/1.m3u8".into(),
                        hd: false,
                        drm: false,
                        group: Some("Sports".into()),
                        headers: vec![("User-Agent".into(), "OldPlayer/1".into())],
                    },
                    chan("Example News", "https://a.example.com/n.m3u8", Some("News")),
                ],
                0,
            )
            .unwrap();
        let sports = l.entry(&eid).unwrap().channels[0].clone();
        let news = l.entry(&eid).unwrap().channels[1].clone();
        assert!(l.rename_channel(&sports, "My game"));
        l.refresh_playlist(
            &eid,
            &[
                Channel {
                    number: None,
                    name: "Sports One HD".into(),
                    url: "https://a.example.com/1.m3u8".into(),
                    hd: false,
                    drm: false,
                    group: Some("Football".into()),
                    headers: vec![("User-Agent".into(), "NewPlayer/2".into())],
                },
                Channel {
                    number: None,
                    name: "Example News HD".into(),
                    url: "https://a.example.com/n.m3u8".into(),
                    hd: false,
                    drm: false,
                    group: Some("Headlines".into()),
                    headers: vec![("Referer".into(), "https://news.example.com/".into())],
                },
            ],
            0,
        )
        .unwrap();
        match &l.get(&sports).unwrap().kind {
            SourceKind::StreamUrl { url, headers } => {
                assert_eq!(url, "https://a.example.com/1.m3u8");
                assert_eq!(headers, &vec![("User-Agent".into(), "NewPlayer/2".into())]);
            }
            other => panic!("expected a stream, got {other:?}"),
        }
        assert_eq!(l.get(&sports).unwrap().label, "My game");
        assert_eq!(
            l.entry(&eid)
                .unwrap()
                .groups
                .get(&sports)
                .map(String::as_str),
            Some("Football")
        );
        match &l.get(&news).unwrap().kind {
            SourceKind::StreamUrl { headers, .. } => {
                assert_eq!(
                    headers,
                    &vec![("Referer".into(), "https://news.example.com/".into())]
                );
            }
            other => panic!("expected a stream, got {other:?}"),
        }
        assert_eq!(l.get(&news).unwrap().label, "Example News HD");
        assert_eq!(
            l.entry(&eid).unwrap().groups.get(&news).map(String::as_str),
            Some("Headlines")
        );
    }

    #[test]
    fn stream_links_are_edited_in_place() {
        let mut l = SourceList::default();
        let e = l
            .add_stream_link(
                "",
                "https://live.example.com/a.m3u8",
                "Example Sports 1",
                &[("Referer".into(), "https://site.example.com/".into())],
            )
            .unwrap();
        let sid = l.entry(&e).unwrap().channels[0].clone();
        assert_eq!(l.entry_views()[0].headers.len(), 1);
        l.update_stream_link(
            &e,
            "Game feed",
            "https://live.example.com/b.m3u8",
            "Example Sports 2",
            &[("Cookie".into(), "x".into())],
        )
        .unwrap();
        let v = &l.entry_views()[0];
        assert_eq!(v.name, "Game feed");
        assert_eq!(v.address, "https://live.example.com/b.m3u8");
        assert!(v.headers.is_empty(), "forbidden header dropped");
        assert_eq!(l.entry(&e).unwrap().channels, vec![sid.clone()], "same id");
        assert_eq!(
            l.get(&sid).unwrap().broadcast_hint.as_deref(),
            Some("Example Sports 2")
        );
        assert!(l
            .update_stream_link(&e, "", "ftp://x.example.com", "", &[])
            .is_err());
    }

    #[test]
    fn status_is_shown_from_the_last_check_and_pause() {
        let mut l = SourceList::default();
        let e = l
            .add_stream_link("x", "https://live.example.com/a.m3u8", "", &[])
            .unwrap();
        assert_eq!(l.entry_views()[0].status, StatusView::Unchecked);
        l.set_check(&e, false, "The address didn't answer", 10);
        assert_eq!(l.entry_views()[0].status, StatusView::Failing);
        assert_eq!(l.entry_views()[0].last_checked, Some(10));
        l.set_check(&e, true, "", 20);
        assert_eq!(l.entry_views()[0].status, StatusView::Working);
        l.set_enabled(&e, false);
        assert_eq!(l.entry_views()[0].status, StatusView::Paused);
    }

    #[test]
    fn find_streams_lists_each_source_with_how_it_matched() {
        let (mut l, a, b) = two_lists();
        let games = vec![game(
            "g1",
            "Coldwater Tech",
            "Ridge State",
            "Example Sports 1",
        )];
        l.set_enabled(&b, false);
        let b1 = l.entry(&b).unwrap().channels[0].clone();
        l.pin("g1", &b1);
        let found = l.find_streams(&games, "coldwater ridge");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].source_id, b1, "pinned first");
        assert!(found[0].pinned);
        assert!(
            !found[0].entry_enabled,
            "paused source is listed so it can be turned on"
        );
        assert_eq!(found[1].entry_id, a);
        assert!(found[1].reason.contains("broadcast"));
        // By name, with no game on the board.
        let by_name = l.find_streams(&[], "news");
        assert_eq!(by_name.len(), 1);
        assert!(by_name[0].reason.contains("news"));
        assert!(l.find_streams(&games, " ").is_empty());
    }

    #[test]
    fn find_streams_accepts_a_campus_tag_the_feed_does_not_print() {
        let mut l = SourceList::default();
        l.add_playlist(
            "A",
            "",
            &[chan(
                "Miami (FL) vs Texas Tech",
                "https://a.example.com/mia.m3u8",
                Some("College Football"),
            )],
            0,
        )
        .unwrap();
        let mut g = crate::model::test_support::game("mia");
        g.away.name = "Texas Tech Red Raiders".into();
        g.away.abbr = "TTU".into();
        g.away.short_name = "Texas Tech".into();
        g.home.name = "Miami Hurricanes".into();
        g.home.abbr = "MIA".into();
        g.home.short_name = "Miami".into();
        g.home.location = "Miami".into();
        g.away.location = "Texas Tech".into();
        g.status = GameStatus::InProgress;
        let found = l.find_streams(&[g], "Miami (FL)");
        assert!(
            found.iter().any(|f| f.game_id.as_deref() == Some("mia")),
            "search Miami (FL) should find the Miami Hurricanes game, got {found:?}"
        );
    }

    #[test]
    fn find_streams_miami_fl_does_not_pick_the_dolphins() {
        let mut l = SourceList::default();
        l.add_playlist(
            "A",
            "",
            &[
                chan(
                    "Miami (FL) vs Texas Tech",
                    "https://a.example.com/mia.m3u8",
                    Some("College Football"),
                ),
                chan(
                    "Green Bay Packers vs Miami Dolphins",
                    "https://a.example.com/nfl.m3u8",
                    Some("NFL"),
                ),
            ],
            0,
        )
        .unwrap();
        let mut canes = crate::model::test_support::game("mia");
        canes.away.name = "Texas Tech Red Raiders".into();
        canes.away.abbr = "TTU".into();
        canes.away.short_name = "Texas Tech".into();
        canes.away.location = "Texas Tech".into();
        canes.home.name = "Miami Hurricanes".into();
        canes.home.abbr = "MIA".into();
        canes.home.short_name = "Miami".into();
        canes.home.location = "Miami".into();
        canes.status = GameStatus::InProgress;
        let mut nfl = crate::model::test_support::game("mia-gb");
        nfl.sport = crate::model::Sport::ProFootball;
        nfl.away.name = "Miami Dolphins".into();
        nfl.away.abbr = "MIA".into();
        nfl.away.short_name = "Dolphins".into();
        nfl.away.location = "Miami".into();
        nfl.home.name = "Green Bay Packers".into();
        nfl.home.abbr = "GB".into();
        nfl.home.short_name = "Packers".into();
        nfl.home.location = "Green Bay".into();
        nfl.status = GameStatus::Scheduled;
        let found = l.find_streams(&[canes, nfl], "Miami (FL)");
        assert!(
            found.iter().any(|f| f.game_id.as_deref() == Some("mia")
                && f.label.contains("Miami (FL) vs Texas Tech")),
            "search Miami (FL) should find the Hurricanes stream, got {found:?}"
        );
        assert!(
            found.iter().all(|f| f.game_id.as_deref() != Some("mia-gb")),
            "search Miami (FL) should not treat the Dolphins as Miami (FL), got {found:?}"
        );
        let games = [canes_game(), dolphins_game()];
        let hit = CatalogQuery::new(&games, "Miami (FL)").hit(
            "Miami (FL) vs Texas Tech",
            "Miami (FL) vs Texas Tech\nLIVE NOW",
        );
        assert_eq!(hit.as_ref().and_then(|h| h.0.as_deref()), Some("mia"));
    }

    fn canes_game() -> Game {
        let mut canes = crate::model::test_support::game("mia");
        canes.away.name = "Texas Tech Red Raiders".into();
        canes.away.abbr = "TTU".into();
        canes.away.short_name = "Texas Tech".into();
        canes.away.location = "Texas Tech".into();
        canes.home.name = "Miami Hurricanes".into();
        canes.home.abbr = "MIA".into();
        canes.home.short_name = "Miami".into();
        canes.home.location = "Miami".into();
        canes.status = GameStatus::InProgress;
        canes
    }

    fn dolphins_game() -> Game {
        let mut nfl = crate::model::test_support::game("mia-gb");
        nfl.sport = crate::model::Sport::ProFootball;
        nfl.away.name = "Miami Dolphins".into();
        nfl.away.abbr = "MIA".into();
        nfl.away.short_name = "Dolphins".into();
        nfl.away.location = "Miami".into();
        nfl.home.name = "Green Bay Packers".into();
        nfl.home.abbr = "GB".into();
        nfl.home.short_name = "Packers".into();
        nfl.home.location = "Green Bay".into();
        nfl.status = GameStatus::Scheduled;
        nfl
    }

    #[test]
    fn a_search_finds_a_card_by_its_name_or_by_anyone_on_it() {
        use crate::fight::test_support::{fighter, six_bouts};
        let mut bouts = six_bouts();
        bouts[0].fighters[1] = fighter("x", "Jiří Procházka");
        let card = crate::model::test_support::card_game("card", bouts);
        let games = [dolphins_game(), card];
        let found = |query: &str| {
            let words = query_words(query);
            games
                .iter()
                .filter(|g| query_names_game(&words, g, &games))
                .map(|g| g.id.as_str())
                .collect::<Vec<_>>()
        };
        for query in [
            "UFC 900",
            "am2 bm2",
            "Alan Ap1",
            "Procházka",
            "jiri prochazka",
        ] {
            assert_eq!(found(query), ["card"], "{query}");
        }
        assert_eq!(found("Dolphins"), ["mia-gb"]);
        for query in ["UFC 901", "Am2 Dolphins"] {
            assert!(found(query).is_empty(), "{query}");
        }
    }

    #[test]
    fn an_add_on_title_that_names_the_card_says_so() {
        let bouts = crate::fight::test_support::six_bouts();
        let card = crate::model::test_support::card_game("card", bouts);
        let games = [dolphins_game(), card];
        let hit = |title: &str| CatalogQuery::new(&games, "UFC 900").hit(title, "");
        let (id, label, reason) = hit("UFC 900 Main Card").expect("the card's own name");
        assert_eq!(id.as_deref(), Some("card"));
        assert_eq!(label, "UFC 900: Am2 vs. Bm2");
        assert_eq!(reason, "Title names UFC 900: Am2 vs. Bm2");
        assert!(hit("UFC 899 Main Card").is_none());
    }
}
