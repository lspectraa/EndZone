//! Add-on manifest client.
//!
//! An add-on is an HTTP service: `GET {base}/manifest.json`, then
//! `GET {base}/{resource}/{type}/{id}.json` for `catalog`, `meta` and `stream`. The `{type}`
//! segment is the one the manifest declares (`tv`, `channel`, `sport`, …). Movie and series
//! catalogs are video-on-demand and are not listed. EndZone reads add-ons the user pastes.
//! The player opens three kinds of result. A peer-to-peer, usenet, or archive field on the
//! same result does not refuse it; when a plain URL is present, that URL is what plays.
//!
//! | stream field  | EndZone                               |
//! |---------------|---------------------------------------|
//! | `url`         | built-in player (with `proxyHeaders`) |
//! | `ytId`        | embedded video player                 |
//! | `externalUrl` | provider window (remote-control mode) |
//!
//! A result with none of those is skipped: the player has nothing it can open.

use super::url::{parse_http_url, validate_manifest_url, StreamHint, UrlError};
use crate::http::{CallKind, HttpRequest};
use crate::model::SourceKind;
use serde::{Deserialize, Serialize};

/// A content type EndZone will list and request streams for.
///
/// Add-ons name live catalogs themselves (`tv`, `channel`, `sport`). `movie` and `series` are
/// video-on-demand. Anything else in the path (slashes, dots, spaces) is rejected so a catalog
/// type cannot change the request path.
pub fn is_listable_type(kind: &str) -> bool {
    !kind.is_empty()
        && kind.len() <= 32
        && kind
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && !matches!(kind.to_ascii_lowercase().as_str(), "movie" | "series")
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDecl {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    /// Catalog extras the add-on declared (`search`, `skip`). Not shown in Settings.
    #[serde(default, skip_serializing)]
    pub extra: Vec<CatalogExtra>,
    /// Older manifests list extras as plain names.
    #[serde(default, skip_serializing, rename = "extraSupported")]
    pub extra_supported: Vec<String>,
}

/// One catalog extra. Manifests send either `"search"` or `{ "name": "search" }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CatalogExtra {
    Name(String),
    Named { name: String },
}

impl CatalogDecl {
    /// True when this catalog answers `search=`.
    pub fn supports_search(&self) -> bool {
        self.extra.iter().any(|e| e.name() == "search")
            || self
                .extra_supported
                .iter()
                .any(|n| n.eq_ignore_ascii_case("search"))
    }
}

impl CatalogExtra {
    fn name(&self) -> &str {
        match self {
            Self::Name(n) => n,
            Self::Named { name } => name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ResourceDecl {
    Name(String),
    Full {
        name: String,
        #[serde(default)]
        types: Vec<String>,
        #[serde(default, rename = "idPrefixes")]
        id_prefixes: Vec<String>,
    },
}

impl ResourceDecl {
    pub fn name(&self) -> &str {
        match self {
            ResourceDecl::Name(n) => n,
            ResourceDecl::Full { name, .. } => name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub resources: Vec<ResourceDecl>,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub catalogs: Vec<CatalogDecl>,
    #[serde(default)]
    pub id_prefixes: Vec<String>,
}

/// What Settings › Sources shows after reading a manifest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestSummary {
    pub name: String,
    pub version: String,
    /// Live catalogs (everything except movie and series).
    pub catalogs: Vec<CatalogDecl>,
    pub supports_live: bool,
    pub has_streams: bool,
    /// Plain-language handling lines (shown as a checklist).
    pub handling: Vec<HandlingLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandlingLine {
    pub text: String,
    pub supported: bool,
}

pub fn handling_lines() -> Vec<HandlingLine> {
    [
        ("Direct URL → built-in player", true),
        ("Video embed → embedded player", true),
        ("External link → provider window (remote-control)", true),
    ]
    .into_iter()
    .map(|(t, s)| HandlingLine {
        text: t.into(),
        supported: s,
    })
    .collect()
}

impl Manifest {
    pub fn summary(&self) -> ManifestSummary {
        let catalogs: Vec<CatalogDecl> = self
            .catalogs
            .iter()
            .filter(|c| is_listable_type(&c.kind))
            .cloned()
            .collect();
        let has_streams = self.resources.iter().any(|r| r.name() == "stream");
        let declares_live = |types: &[String]| types.iter().any(|t| is_listable_type(t));
        let supports_live = !catalogs.is_empty()
            || declares_live(&self.types)
            || self.resources.iter().any(|r| match r {
                ResourceDecl::Full { types, .. } => declares_live(types),
                ResourceDecl::Name(_) => false,
            });
        ManifestSummary {
            name: self.name.clone(),
            version: self.version.clone(),
            catalogs,
            supports_live,
            has_streams,
            handling: handling_lines(),
        }
    }
}

/// A channel listed in a catalog.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaPreview {
    pub id: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// Network mark from the catalog card, when the add-on sent one.
    #[serde(default)]
    pub logo: Option<String>,
    /// Poster art. Used as the mark only when `logo` is missing or not https.
    #[serde(default)]
    pub poster: Option<String>,
}

impl MetaPreview {
    /// The network mark for a channel card. The logo wins. A poster is the fallback.
    /// Only an https URL is kept; anything else is dropped.
    pub fn network_logo(&self) -> Option<String> {
        crate::data::parse::https_logo(self.logo.as_deref())
            .or_else(|| crate::data::parse::https_logo(self.poster.as_deref()))
    }
}

#[derive(Debug, Deserialize)]
struct CatalogResp {
    #[serde(default)]
    metas: Vec<MetaPreview>,
}

#[derive(Debug, Deserialize)]
struct MetaResp {
    meta: MetaPreview,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStream {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    yt_id: Option<String>,
    #[serde(default)]
    external_url: Option<String>,
    #[serde(default)]
    behavior_hints: Option<BehaviorHints>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BehaviorHints {
    #[serde(default)]
    not_web_ready: bool,
    #[serde(default)]
    proxy_headers: Option<ProxyHeaders>,
}

#[derive(Debug, Default, Deserialize)]
struct ProxyHeaders {
    #[serde(default)]
    request: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct StreamsResp {
    #[serde(default)]
    streams: Vec<RawStream>,
}

/// Whether a catalog card is a game or a linear network.
///
/// Add-ons list both in the same catalog, with the same fields. A matchup title
/// ("Away at Home", "Away vs Home", "Away @ Home") is a game. Any other title is a
/// network the user can watch when no game is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogRole {
    Game,
    Channel,
}

/// Letters and digits only, lowercased. Used to compare channel titles.
fn channel_key(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Where a channel sits in the list. A smaller rank is higher.
///
/// The first ranks are the widely carried national feeds (matched on the title the
/// add-on sends). Every other channel shares the last rank and is ordered by name.
fn featured_rank(norm: &str) -> Option<u16> {
    // Longer stems first, so a numbered feed is not filed under the parent name.
    const FAMILIES: &[(&str, u16)] = &[
        ("espn2", 1),
        ("espnu", 2),
        ("espnews", 3),
        ("espnnews", 3),
        ("espn", 0),
        ("foxsports2", 6),
        ("foxsports1", 5),
        ("foxsports", 4),
        ("fs2", 6),
        ("fs1", 5),
        ("fox", 4),
    ];
    for (stem, rank) in FAMILIES {
        let Some(rest) = norm.strip_prefix(stem) else {
            continue;
        };
        if rest.is_empty() || rest == "hd" {
            return Some(*rank);
        }
    }
    None
}

/// Sort key for the channel list: national feeds first, in a fixed order, then
/// every other channel alphabetically by its title.
pub fn channel_list_key(name: &str) -> (u16, String) {
    let rank = featured_rank(&channel_key(name)).unwrap_or(u16::MAX);
    (rank, name.trim().to_ascii_lowercase())
}

/// Classify a catalog card by its title. The description is not used: a network can
/// mention a game it is showing without becoming that game.
pub fn catalog_role(title: &str) -> CatalogRole {
    if is_matchup_title(title) {
        CatalogRole::Game
    } else {
        CatalogRole::Channel
    }
}

/// `title` names two sides ("Coldwater Tech at Ironwood State", "CWT vs IWS",
/// "Ember Ridge - Granite Bluff").
fn is_matchup_title(title: &str) -> bool {
    let lower = title.to_ascii_lowercase();
    // These only ever join two sides.
    for sep in [" vs. ", " vs ", " v. ", " v ", " @ "] {
        if split_sep(&lower, sep).is_some_and(|(l, r)| side_names_a_side(l) && side_names_a_side(r))
        {
            return true;
        }
    }
    // These also appear in program and channel titles ("Highlights at Night", "Harbor
    // Network - Live"), so both sides have to look like a team (Nov 28 audit, E5).
    for sep in [" at ", " - ", " – ", " — ", " x "] {
        if split_sep(&lower, sep).is_some_and(|(l, r)| side_is_team_like(l) && side_is_team_like(r))
        {
            return true;
        }
    }
    false
}

/// Words that put a title side in a program or channel name, not a team's.
const NOT_TEAM_WORDS: &[&str] = &[
    "the",
    "night",
    "noon",
    "midnight",
    "morning",
    "tonight",
    "today",
    "home",
    "large",
    "live",
    "hd",
    "sd",
    "uhd",
    "4k",
    "tv",
    "channel",
    "network",
    "news",
    "feed",
    "east",
    "west",
    "replay",
    "replays",
    "highlights",
];

/// A side of a loosely joined title: one to four words, a named side, and none of the
/// program or channel words.
fn side_is_team_like(side: &str) -> bool {
    let words: Vec<&str> = side.split_whitespace().collect();
    (1..=4).contains(&words.len())
        && side_names_a_side(side)
        && !words.iter().any(|w| {
            let w = w.trim_matches(|c: char| !c.is_ascii_alphanumeric());
            NOT_TEAM_WORDS.contains(&w)
        })
}

fn split_sep<'a>(text: &'a str, sep: &str) -> Option<(&'a str, &'a str)> {
    let i = text.find(sep)?;
    let left = text[..i].trim();
    let right = text[i + sep.len()..].trim();
    if left.is_empty() || right.is_empty() {
        None
    } else {
        Some((left, right))
    }
}

/// A side of a matchup has a word of at least two letters, so "News at 6" is not one.
fn side_names_a_side(side: &str) -> bool {
    let mut run = 0u32;
    for c in side.chars() {
        if c.is_ascii_alphabetic() {
            run += 1;
            if run >= 2 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

/// Channel title plus its description, which is what a catalog card is matched on.
/// A mirror's own label is not part of this.
pub fn channel_blob(name: &str, description: &str) -> String {
    let name = name.trim();
    let description = description.trim();
    if description.is_empty() || description.eq_ignore_ascii_case(name) {
        return name.to_string();
    }
    let description: String = description.chars().take(240).collect();
    format!("{name} {description}")
}

fn mirror_rank(s: &AcceptedStream) -> u8 {
    match &s.kind {
        SourceKind::StreamUrl { .. } if !s.not_web_ready => 0,
        SourceKind::StreamUrl { .. } => 1,
        SourceKind::VideoEmbed { .. } => 2,
        SourceKind::ProviderWindow { .. } => 3,
        SourceKind::Tuner { .. } | SourceKind::Demo => 4,
    }
}

/// The mirror to open for a channel, then the others in try-next order.
/// A direct URL the built-in player can play comes before one that may need an
/// external player, and before an embed or a provider window.
pub fn choose_mirror(accepted: &[AcceptedStream]) -> Option<(AcceptedStream, Vec<AcceptedStream>)> {
    let (idx, _) = accepted
        .iter()
        .enumerate()
        .min_by_key(|(i, s)| (mirror_rank(s), *i))?;
    let chosen = accepted[idx].clone();
    let mut siblings = Vec::with_capacity(accepted.len().saturating_sub(1));
    siblings.extend(accepted.iter().skip(idx + 1).cloned());
    siblings.extend(accepted.iter().take(idx).cloned());
    Some((chosen, siblings))
}

/// The next mirror whose address is not in `played`, then the other unplayed ones.
/// `played` holds [`SourceKind::playback_key`] values.
pub fn choose_other_mirror(
    accepted: &[AcceptedStream],
    played: &[String],
) -> Option<(AcceptedStream, Vec<AcceptedStream>)> {
    let blocked = |kind: &SourceKind| {
        kind.playback_key()
            .is_some_and(|key| played.iter().any(|p| p == &key))
    };
    let mut order: Vec<usize> = (0..accepted.len()).collect();
    order.sort_by_key(|&i| (mirror_rank(&accepted[i]), i));
    let idx = order
        .iter()
        .copied()
        .find(|&i| !blocked(&accepted[i].kind))?;
    let chosen = accepted[idx].clone();
    let siblings = order
        .into_iter()
        .filter(|&i| i != idx && !blocked(&accepted[i].kind))
        .map(|i| accepted[i].clone())
        .collect();
    Some((chosen, siblings))
}

/// A stream EndZone can use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedStream {
    pub label: String,
    /// Title, name and description, kept so a game can be matched from the stream itself.
    pub match_text: String,
    pub kind: SourceKind,
    /// Not https/MP4 per the add-on; the built-in player may fail (mpv recommended).
    pub not_web_ready: bool,
    /// "Direct URL → built-in player" etc.
    pub handled_as: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IgnoredReason {
    BadUrl,
    NoSource,
}

impl IgnoredReason {
    pub fn words(self) -> &'static str {
        match self {
            IgnoredReason::BadUrl => "Unsupported URL ignored",
            IgnoredReason::NoSource => "No playable source",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamTriage {
    pub accepted: Vec<AcceptedStream>,
    pub ignored: Vec<(String, IgnoredReason)>,
}

/// Client for one add-on (the base URL the user pasted, minus `/manifest.json`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddonClient {
    pub base: String,
}

/// A video-embed id: 1–64 characters of `A-Z a-z 0-9 - _`.
pub fn video_id_ok(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Percent-encode a path segment (ids can contain ':' and spaces).
fn seg(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b':' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

impl AddonClient {
    pub fn from_manifest_url(url: &str) -> Result<Self, UrlError> {
        let (_, base) = validate_manifest_url(url)?;
        Ok(Self { base })
    }

    pub fn manifest_request(&self) -> HttpRequest {
        HttpRequest::get(CallKind::Addon, format!("{}/manifest.json", self.base))
    }

    pub fn catalog_request(&self, kind: &str, catalog_id: &str) -> HttpRequest {
        self.catalog_page(kind, catalog_id, 0)
    }

    /// One page of a catalog. `skip` 0 is the first page. Later pages use the extra
    /// add-ons append when a catalog is longer than one response.
    pub fn catalog_page(&self, kind: &str, catalog_id: &str, skip: usize) -> HttpRequest {
        let path = if skip == 0 {
            format!(
                "{}/catalog/{}/{}.json",
                self.base,
                seg(kind),
                seg(catalog_id)
            )
        } else {
            format!(
                "{}/catalog/{}/{}/skip={}.json",
                self.base,
                seg(kind),
                seg(catalog_id),
                skip
            )
        };
        HttpRequest::get(CallKind::Addon, path)
    }

    /// Catalog search. Add-ons that declare the `search` extra answer this path.
    pub fn catalog_search(&self, kind: &str, catalog_id: &str, query: &str) -> HttpRequest {
        HttpRequest::get(
            CallKind::Addon,
            format!(
                "{}/catalog/{}/{}/search={}.json",
                self.base,
                seg(kind),
                seg(catalog_id),
                seg(query)
            ),
        )
    }

    pub fn meta_request(&self, kind: &str, id: &str) -> HttpRequest {
        HttpRequest::get(
            CallKind::Addon,
            format!("{}/meta/{}/{}.json", self.base, seg(kind), seg(id)),
        )
    }

    pub fn stream_request(&self, kind: &str, channel_id: &str) -> HttpRequest {
        HttpRequest::get(
            CallKind::Addon,
            format!(
                "{}/stream/{}/{}.json",
                self.base,
                seg(kind),
                seg(channel_id)
            ),
        )
    }
}

#[derive(Debug, thiserror::Error)]
#[error("could not read add-on response: {0}")]
pub struct AddonError(#[from] serde_json::Error);

pub fn parse_manifest(body: &str) -> Result<Manifest, AddonError> {
    Ok(serde_json::from_str(body)?)
}

pub fn parse_catalog(body: &str) -> Result<Vec<MetaPreview>, AddonError> {
    Ok(serde_json::from_str::<CatalogResp>(body)?.metas)
}

pub fn parse_meta(body: &str) -> Result<MetaPreview, AddonError> {
    Ok(serde_json::from_str::<MetaResp>(body)?.meta)
}

/// Most network listings one channel read takes from all saved add-ons together. A catalog
/// can hold thousands of cards; the other add-on channel paths stop at 200 too.
pub const MAX_LINEAR_CHANNELS: usize = 200;
/// Most catalog page requests one channel read sends, across every catalog and add-on.
pub const MAX_CATALOG_REQUESTS: usize = 24;
/// How many cards one catalog page is assumed to hold. A shorter page is the last one.
pub const CATALOG_PAGE: usize = 100;
/// How many channels at the top of the list (the featured networks first) get their stream
/// list read ahead of a Watch. The rest are read when Watch is pressed.
pub const PREFETCH_CHANNELS: usize = 8;
/// How long a channel's stream list read this session is used before it is read again.
/// Add-on stream addresses are often short-lived tokenized links.
pub const STREAM_LIST_TTL_MS: crate::model::Millis = 3 * 60 * 1000;

/// A stream list read at `read_at` can still be used at `now`.
pub fn stream_list_fresh(read_at: crate::model::Millis, now: crate::model::Millis) -> bool {
    now.saturating_sub(read_at) <= STREAM_LIST_TTL_MS
}

/// What one channel read may still spend: listings it can take and page requests it can send.
/// Shared across every add-on, so the total is bounded however many are saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ListingBudget {
    pub listings: usize,
    pub requests: usize,
}

impl Default for ListingBudget {
    fn default() -> Self {
        Self {
            listings: MAX_LINEAR_CHANNELS,
            requests: MAX_CATALOG_REQUESTS,
        }
    }
}

/// The network listings (not matchups) in one add-on's catalogs, read page by page with
/// `page(kind, catalog_id, skip)` (`None` for a failed request or body). A catalog ends at its
/// first short, empty, failed or all-repeat page. The walk stops once `budget` runs out, so a
/// catalog that never ends cannot be requested forever. A listing's `kind` is the card's own
/// type when it is listable, otherwise the catalog's. Ids already in `seen` are skipped.
pub fn linear_listings(
    catalogs: &[CatalogDecl],
    budget: &mut ListingBudget,
    seen: &mut std::collections::BTreeSet<String>,
    mut page: impl FnMut(&str, &str, usize) -> Option<Vec<MetaPreview>>,
) -> Vec<MetaPreview> {
    let mut out = Vec::new();
    'catalogs: for catalog in catalogs {
        let mut cards = std::collections::BTreeSet::new();
        let mut skip = 0usize;
        loop {
            if budget.listings == 0 {
                break 'catalogs;
            }
            if budget.requests == 0 {
                break 'catalogs;
            }
            budget.requests -= 1;
            let Some(metas) = page(&catalog.kind, &catalog.id, skip) else {
                break;
            };
            let full = metas.len() >= CATALOG_PAGE;
            let mut added = 0usize;
            for mut meta in metas {
                if !cards.insert(meta.id.clone()) {
                    continue;
                }
                added += 1;
                if catalog_role(&meta.name) != CatalogRole::Channel {
                    continue;
                }
                if budget.listings == 0 || !seen.insert(meta.id.clone()) {
                    continue;
                }
                if !is_listable_type(&meta.kind) {
                    meta.kind = catalog.kind.clone();
                }
                budget.listings -= 1;
                out.push(meta);
            }
            if added == 0 || !full {
                break;
            }
            skip += CATALOG_PAGE;
        }
    }
    out
}

/// Sort streams into ones the player can open (`url`, `ytId`, `externalUrl`) and ones it
/// cannot. A peer-to-peer, usenet, or archive field does not refuse a result. A plain URL
/// is preferred when one is present. A result with nothing the player can open is skipped.
pub fn parse_streams(body: &str) -> Result<StreamTriage, AddonError> {
    let resp: StreamsResp = serde_json::from_str(body)?;
    let mut out = StreamTriage::default();
    for s in resp.streams {
        let label = [
            s.name.as_deref(),
            s.title.as_deref(),
            s.description.as_deref(),
        ]
        .into_iter()
        .flatten()
        .find(|x| !x.trim().is_empty())
        .unwrap_or("Stream")
        .lines()
        .next()
        .map(|l| super::clean_label(l, super::MAX_LABEL))
        .filter(|l| !l.is_empty())
        .unwrap_or_else(|| "Stream".into());
        let match_text = [
            s.name.as_deref(),
            s.title.as_deref(),
            s.description.as_deref(),
        ]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
        let match_text = super::clean_label(&match_text, 240);
        let hints = s.behavior_hints.unwrap_or_default();
        if let Some(url) = s.url {
            match parse_http_url(&url) {
                Ok(p) => {
                    let dup = out.accepted.iter().any(
                        |a| matches!(&a.kind, SourceKind::StreamUrl { url, .. } if url == &p.url),
                    );
                    if dup {
                        continue;
                    }
                    let headers: Vec<(String, String)> = hints
                        .proxy_headers
                        .map(|h| super::clean_headers(&h.request.into_iter().collect::<Vec<_>>()))
                        .unwrap_or_default();
                    let not_web_ready = hints.not_web_ready || p.hint == StreamHint::MpegTs;
                    out.accepted.push(AcceptedStream {
                        label,
                        match_text: match_text.clone(),
                        kind: SourceKind::StreamUrl {
                            url: p.url,
                            headers,
                        },
                        not_web_ready,
                        handled_as: "Direct URL → built-in player".into(),
                    });
                }
                Err(_) => out.ignored.push((label, IgnoredReason::BadUrl)),
            }
        } else if let Some(id) = s.yt_id.filter(|i| video_id_ok(i)) {
            out.accepted.push(AcceptedStream {
                label,
                match_text,
                kind: SourceKind::VideoEmbed { video_id: id },
                not_web_ready: false,
                handled_as: "Video embed → embedded player".into(),
            });
        } else if let Some(ext) = s.external_url {
            match parse_http_url(&ext) {
                Ok(p) => out.accepted.push(AcceptedStream {
                    label,
                    match_text,
                    kind: SourceKind::ProviderWindow {
                        external_url: p.url,
                    },
                    not_web_ready: false,
                    handled_as: "External link → provider window (remote-control)".into(),
                }),
                Err(_) => out.ignored.push((label, IgnoredReason::BadUrl)),
            }
        } else {
            out.ignored.push((label, IgnoredReason::NoSource));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn card(id: String, name: &str, kind: &str) -> MetaPreview {
        MetaPreview {
            id,
            kind: kind.into(),
            name: name.into(),
            description: None,
            logo: None,
            poster: None,
        }
    }

    fn decl(kind: &str, id: &str) -> CatalogDecl {
        CatalogDecl {
            kind: kind.into(),
            id: id.into(),
            name: None,
            extra: Vec::new(),
            extra_supported: Vec::new(),
        }
    }

    /// Nov 28 audit E2: a catalog that returns a full page of new cards forever stops at the
    /// listing cap, and one that never lists a channel stops at the request cap. The budget is
    /// shared, so a second add-on read in the same pass gets only what is left.
    #[test]
    fn the_channel_walk_is_capped_in_listings_and_requests() {
        let endless = |prefix: &'static str, name: &'static str| {
            move |kind: &str, catalog: &str, skip: usize| {
                Some(
                    (0..CATALOG_PAGE)
                        .map(|i| card(format!("{prefix}{catalog}-{}", skip + i), name, kind))
                        .collect::<Vec<_>>(),
                )
            }
        };
        let catalogs = [decl("tv", "a"), decl("tv", "b"), decl("tv", "c")];
        let mut budget = ListingBudget::default();
        let mut requests = 0;
        let fetch = endless("ch-", "Harbor Network");
        let found = linear_listings(&catalogs, &mut budget, &mut BTreeSet::new(), |k, c, s| {
            requests += 1;
            fetch(k, c, s)
        });
        assert_eq!(found.len(), MAX_LINEAR_CHANNELS);
        assert_eq!(requests, MAX_LINEAR_CHANNELS / CATALOG_PAGE);
        assert_eq!(budget.listings, 0);
        // Nothing left: the next add-on sends no request at all.
        let mut more = 0;
        let rest = linear_listings(&catalogs, &mut budget, &mut BTreeSet::new(), |_, _, _| {
            more += 1;
            None
        });
        assert!(rest.is_empty());
        assert_eq!(more, 0);

        let mut budget = ListingBudget::default();
        let mut requests = 0;
        let games = endless("g-", "Coldwater Tech at Ironwood State");
        let found = linear_listings(&catalogs, &mut budget, &mut BTreeSet::new(), |k, c, s| {
            requests += 1;
            games(k, c, s)
        });
        assert!(found.is_empty());
        assert_eq!(requests, MAX_CATALOG_REQUESTS);
    }

    /// A short page ends a catalog, a repeat page ends it too, matchups are left out, ids are
    /// read once, and a card without a listable type takes its catalog's.
    #[test]
    fn the_channel_walk_ends_a_catalog_at_a_short_or_repeated_page() {
        let mut asked = Vec::new();
        let found = linear_listings(
            &[decl("tv", "short"), decl("tv", "repeat")],
            &mut ListingBudget::default(),
            &mut BTreeSet::new(),
            |_, catalog, skip| {
                asked.push((catalog.to_string(), skip));
                match catalog {
                    "short" => Some(vec![
                        card("n1".into(), "Harbor Network", ""),
                        card("g1".into(), "Coldwater Tech vs Ironwood State", "tv"),
                    ]),
                    _ => Some(
                        (0..CATALOG_PAGE)
                            .map(|i| card(format!("r{i}"), "Lakeshore Sports", "channel"))
                            .chain(std::iter::once(card("n1".into(), "Harbor Network", "tv")))
                            .collect(),
                    ),
                }
            },
        );
        assert_eq!(
            asked,
            vec![
                ("short".to_string(), 0),
                ("repeat".to_string(), 0),
                ("repeat".to_string(), CATALOG_PAGE)
            ]
        );
        assert_eq!(found.len(), 1 + CATALOG_PAGE);
        assert_eq!(found[0].id, "n1");
        assert_eq!(found[0].kind, "tv");
        assert_eq!(found[1].kind, "channel");
    }

    const MANIFEST: &str = include_str!("../../fixtures/addon/manifest.json");
    const CATALOG: &str = include_str!("../../fixtures/addon/catalog_tv.json");
    const META: &str = include_str!("../../fixtures/addon/meta_tv.json");
    const STREAMS: &str = include_str!("../../fixtures/addon/streams_tv.json");

    #[test]
    fn builds_protocol_urls() {
        let c =
            AddonClient::from_manifest_url("https://addons.example.net/my-channels/manifest.json")
                .unwrap();
        assert_eq!(
            c.manifest_request().url,
            "https://addons.example.net/my-channels/manifest.json"
        );
        assert_eq!(
            c.catalog_request("tv", "example-live").url,
            "https://addons.example.net/my-channels/catalog/tv/example-live.json"
        );
        assert_eq!(
            c.catalog_page("tv", "example-live", 100).url,
            "https://addons.example.net/my-channels/catalog/tv/example-live/skip=100.json"
        );
        assert_eq!(
            c.catalog_search("sport", "sports_live", "Miami FL").url,
            "https://addons.example.net/my-channels/catalog/sport/sports_live/search=Miami%20FL.json"
        );
        assert_eq!(
            c.catalog_request("sport", "example-live").url,
            "https://addons.example.net/my-channels/catalog/sport/example-live.json"
        );
        assert_eq!(
            c.stream_request("sport", "exch:2").url,
            "https://addons.example.net/my-channels/stream/sport/exch:2.json"
        );
        assert_eq!(
            c.meta_request("tv", "exch 2").url,
            "https://addons.example.net/my-channels/meta/tv/exch%202.json"
        );
        assert!(AddonClient::from_manifest_url("http://127.0.0.1:11470/manifest.json").is_err());
    }

    #[test]
    fn reads_manifest_summary() {
        let m = parse_manifest(MANIFEST).unwrap();
        let s = m.summary();
        assert_eq!(s.name, "Example Channels");
        assert!(s.supports_live);
        assert!(s.has_streams);
        assert_eq!(s.catalogs.len(), 1);
        assert_eq!(s.catalogs[0].kind, "tv");
        assert_eq!(s.handling.len(), 3);
        assert!(s.handling.iter().all(|h| h.supported));
    }

    #[test]
    fn lists_custom_live_types_and_skips_video_on_demand() {
        let body = r#"{
            "id": "org.example.events",
            "name": "Example Events",
            "version": "1.0.0",
            "resources": [
                { "name": "catalog", "types": ["sport"] },
                { "name": "stream", "types": ["sport"] }
            ],
            "types": ["sport", "movie"],
            "catalogs": [
                { "type": "sport", "id": "example-live", "name": "Example live" },
                { "type": "movie", "id": "example-films", "name": "Example films" },
                { "type": "series", "id": "example-shows", "name": "Example shows" },
                { "type": "../secret", "id": "nope", "name": "Bad type" }
            ]
        }"#;
        let s = parse_manifest(body).unwrap().summary();
        assert!(s.supports_live);
        assert_eq!(s.catalogs.len(), 1);
        assert_eq!(s.catalogs[0].kind, "sport");
        assert_eq!(s.catalogs[0].id, "example-live");
        assert!(!s.catalogs[0].supports_search());
        assert!(!is_listable_type("movie"));
        assert!(!is_listable_type("series"));
        assert!(!is_listable_type("../secret"));
        assert!(is_listable_type("channel"));
        let searchable = parse_manifest(
            r#"{
            "id": "org.example.sport",
            "name": "Example Sport",
            "resources": ["catalog", "stream"],
            "types": ["sport"],
            "catalogs": [
                { "type": "sport", "id": "sports_live", "name": "Live Now",
                  "extra": [{ "name": "search" }, { "name": "skip" }] }
            ]
        }"#,
        )
        .unwrap();
        assert!(searchable.catalogs[0].supports_search());
    }

    #[test]
    fn a_matchup_title_is_a_game_and_a_network_title_is_a_channel() {
        assert_eq!(
            catalog_role("Coldwater Tech at Ironwood State"),
            CatalogRole::Game
        );
        assert_eq!(catalog_role("CWT vs IWS"), CatalogRole::Game);
        assert_eq!(catalog_role("Lakeshore @ Harbor Point"), CatalogRole::Game);
        assert_eq!(
            catalog_role("Ember Ridge v. Granite Bluff"),
            CatalogRole::Game
        );
        assert_eq!(catalog_role("Lakeshore Sports"), CatalogRole::Channel);
        assert_eq!(catalog_role("Harbor Network HD"), CatalogRole::Channel);
        assert_eq!(catalog_role("Example 1"), CatalogRole::Channel);
        assert_eq!(catalog_role("News at 6"), CatalogRole::Channel);
        // Nov 28 audit, E5: other common event formats, and network titles with " at ".
        for game in [
            "Coldwater Tech - Ironwood State",
            "Coldwater Tech – Ironwood State",
            "Coldwater Tech — Ironwood State",
            "Ember Ridge v Granite Bluff",
            "Lakeshore x Harbor Point",
        ] {
            assert_eq!(catalog_role(game), CatalogRole::Game, "{game}");
        }
        for channel in [
            "Sportscenter at Night",
            "Live at the Arena",
            "Harbor Network - Live",
            "Example 1 - East",
            "Lakeshore Sports - HD",
            "Marrow Feed x",
        ] {
            assert_eq!(catalog_role(channel), CatalogRole::Channel, "{channel}");
        }
        for meta in parse_catalog(CATALOG).unwrap() {
            assert_eq!(catalog_role(&meta.name), CatalogRole::Channel);
        }
    }

    #[test]
    fn national_feeds_sort_ahead_of_other_channels_and_those_are_alphabetical() {
        let ahead = |hi: &str, lo: &str| {
            assert!(
                channel_list_key(hi) < channel_list_key(lo),
                "{hi} should sort ahead of {lo}"
            );
        };
        ahead("espn", "Harbor Network");
        ahead("espn hd", "espn2");
        ahead("espn2", "fox");
        ahead("fox", "fs1");
        ahead("fs1", "fs2");
        ahead("fs2", "Granite Bluff TV");
        let mut rest = ["Marrow Feed", "Harbor Network", "Granite Bluff TV"];
        rest.sort_by_key(|n| channel_list_key(n));
        assert_eq!(rest, ["Granite Bluff TV", "Harbor Network", "Marrow Feed"]);
        // A title that merely starts with the same letters is not that feed.
        assert_eq!(channel_list_key("foxtrot local").0, u16::MAX);
        assert_eq!(channel_list_key("espn lakeshore").0, u16::MAX);
    }

    #[test]
    fn a_channel_card_keeps_an_https_logo_and_drops_anything_else() {
        let body = r#"{ "metas": [
            { "id": "a", "name": "Harbor Network", "logo": "https://cdn.example/marks/harbor.png" },
            { "id": "b", "name": "Lakeshore Sports", "poster": "https://cdn.example/posters/lake.jpg" },
            { "id": "c", "name": "Granite", "logo": "http://cdn.example/insecure.png", "poster": "https://cdn.example/posters/granite.jpg" },
            { "id": "d", "name": "Marrow", "logo": "http://127.0.0.1/logo.png" }
        ] }"#;
        let metas = parse_catalog(body).unwrap();
        assert_eq!(
            metas[0].network_logo(),
            crate::data::parse::https_logo(Some("https://cdn.example/marks/harbor.png"))
        );
        assert_eq!(
            metas[1].network_logo(),
            crate::data::parse::https_logo(Some("https://cdn.example/posters/lake.jpg"))
        );
        assert_eq!(
            metas[2].network_logo(),
            crate::data::parse::https_logo(Some("https://cdn.example/posters/granite.jpg"))
        );
        assert_eq!(metas[3].network_logo(), None);
    }

    #[test]
    fn reads_catalog_and_meta() {
        let metas = parse_catalog(CATALOG).unwrap();
        assert_eq!(metas.len(), 3);
        assert_eq!(metas[1].name, "Example 2");
        assert_eq!(parse_meta(META).unwrap().id, "exch:2");
    }

    #[test]
    fn triages_playable_streams_and_skips_what_the_player_cannot_open() {
        let t = parse_streams(STREAMS).unwrap();
        assert_eq!(t.accepted.len(), 5);
        let kinds: Vec<_> = t.accepted.iter().map(|a| a.handled_as.as_str()).collect();
        assert_eq!(
            kinds,
            vec![
                "Direct URL → built-in player",
                "Direct URL → built-in player",
                "Video embed → embedded player",
                "External link → provider window (remote-control)",
                "Direct URL → built-in player",
            ]
        );
        match &t.accepted[0].kind {
            SourceKind::StreamUrl { headers, .. } => {
                assert!(headers
                    .iter()
                    .any(|(k, v)| k == "Referer" && v == "https://example.org/"));
            }
            other => panic!("{other:?}"),
        }
        assert!(t.accepted[1].not_web_ready);
        match &t.accepted[4].kind {
            SourceKind::StreamUrl { url, .. } => {
                assert_eq!(url, "https://stream.example.org/x.m3u8");
            }
            other => panic!("{other:?}"),
        }
        let reasons: Vec<_> = t.ignored.iter().map(|(_, r)| *r).collect();
        assert_eq!(
            reasons,
            vec![
                IgnoredReason::NoSource,
                IgnoredReason::NoSource,
                IgnoredReason::BadUrl,
                IgnoredReason::NoSource
            ]
        );
        assert!(t.ignored.iter().all(|(_, r)| {
            let words = r.words().to_ascii_lowercase();
            !words.contains("peer") && !words.contains("usenet") && !words.contains("archive")
        }));
    }

    #[test]
    fn peer_usenet_and_archive_fields_do_not_refuse_a_playable_result() {
        let body = r#"{
            "streams": [
                {
                    "name": "peer and url",
                    "infoHash": "0123456789abcdef0123456789abcdef01234567",
                    "url": "https://stream.example.org/peer.m3u8"
                },
                {
                    "name": "usenet and url",
                    "nzbUrl": "https://indexer.example.org/x.nzb",
                    "servers": ["nntps://news.example.org"],
                    "url": "https://stream.example.org/usenet.m3u8"
                },
                {
                    "name": "archive and url",
                    "rarUrls": ["https://files.example.org/a.rar"],
                    "zipUrls": ["https://files.example.org/a.zip"],
                    "url": "https://stream.example.org/archive.m3u8"
                },
                {
                    "name": "peer and embed",
                    "infoHash": "abcdef0123456789abcdef0123456789abcdef01",
                    "ytId": "abcDEF12345"
                },
                { "name": "peer only", "infoHash": "0123456789abcdef0123456789abcdef01234567" },
                { "name": "usenet only", "nzbUrl": "https://indexer.example.org/y.nzb" },
                { "name": "archive only", "zipUrls": ["https://files.example.org/b.zip"] }
            ]
        }"#;
        let t = parse_streams(body).unwrap();
        let urls: Vec<_> = t
            .accepted
            .iter()
            .map(|a| match &a.kind {
                SourceKind::StreamUrl { url, .. } => url.as_str(),
                SourceKind::VideoEmbed { video_id } => video_id.as_str(),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(
            urls,
            vec![
                "https://stream.example.org/peer.m3u8",
                "https://stream.example.org/usenet.m3u8",
                "https://stream.example.org/archive.m3u8",
                "abcDEF12345",
            ]
        );
        assert_eq!(t.ignored.len(), 3);
        assert!(t.ignored.iter().all(|(_, r)| *r == IgnoredReason::NoSource));
    }

    fn url_stream(url: &str, ready: bool) -> AcceptedStream {
        AcceptedStream {
            label: "Mirror".into(),
            match_text: "Mirror".into(),
            kind: SourceKind::StreamUrl {
                url: url.into(),
                headers: vec![],
            },
            not_web_ready: !ready,
            handled_as: "Direct URL → built-in player".into(),
        }
    }

    #[test]
    fn picks_a_web_ready_mirror_and_keeps_the_others() {
        let accepted = vec![
            url_stream("https://stream.example.org/a.m3u8", false),
            url_stream("https://stream.example.org/b.m3u8", true),
            url_stream("https://stream.example.org/c.m3u8", true),
        ];
        let (chosen, siblings) = choose_mirror(&accepted).unwrap();
        match chosen.kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.ends_with("/b.m3u8")),
            other => panic!("{other:?}"),
        }
        assert_eq!(siblings.len(), 2);
        match &siblings[0].kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.ends_with("/c.m3u8")),
            other => panic!("{other:?}"),
        }
        match &siblings[1].kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.ends_with("/a.m3u8")),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn skips_a_mirror_that_was_already_played() {
        let accepted = vec![
            url_stream("https://stream.example.org/a.m3u8", true),
            url_stream("https://stream.example.org/b.m3u8/", true),
            url_stream("https://stream.example.org/c.m3u8", false),
        ];
        let played = vec!["https://stream.example.org/a.m3u8".into()];
        let (chosen, siblings) = choose_other_mirror(&accepted, &played).unwrap();
        match chosen.kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.ends_with("/b.m3u8/")),
            other => panic!("{other:?}"),
        }
        assert_eq!(siblings.len(), 1);
        let again = vec![
            "https://stream.example.org/a.m3u8".into(),
            "https://stream.example.org/b.m3u8".into(),
            "https://stream.example.org/c.m3u8".into(),
        ];
        assert!(choose_other_mirror(&accepted, &again).is_none());
    }

    #[test]
    fn a_fresh_access_token_is_the_same_stream() {
        let current = url_stream("https://stream.example.org/a.m3u8?token=old", true);
        let accepted = vec![
            url_stream("https://STREAM.example.org/a.m3u8?token=new", true),
            url_stream("https://stream.example.org/a.m3u8/?token=newer#frag", true),
            url_stream("https://stream.example.org/b.m3u8?token=other", true),
        ];
        let played = vec![current.kind.playback_key().unwrap()];
        let (chosen, siblings) = choose_other_mirror(&accepted, &played).unwrap();
        match chosen.kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.contains("/b.m3u8")),
            other => panic!("{other:?}"),
        }
        assert!(siblings.is_empty());
    }

    #[test]
    fn keeps_the_first_direct_url_when_none_are_web_ready() {
        let accepted = vec![
            url_stream("https://stream.example.org/a.m3u8", false),
            url_stream("https://stream.example.org/b.m3u8", false),
        ];
        let (chosen, siblings) = choose_mirror(&accepted).unwrap();
        match chosen.kind {
            SourceKind::StreamUrl { url, .. } => assert!(url.ends_with("/a.m3u8")),
            other => panic!("{other:?}"),
        }
        assert_eq!(siblings.len(), 1);
    }

    #[test]
    fn whitespace_and_the_streaming_server_port_do_not_become_streams() {
        let body = r#"{
            "streams": [
                { "url": " https://stream.example.org/a.m3u8 " },
                { "url": "https://stream.example.org/a.m3u8" },
                { "url": "http://[::ffff:7f00:1]:11470/s" }
            ]
        }"#;
        let t = parse_streams(body).unwrap();
        assert_eq!(t.accepted.len(), 1);
        match &t.accepted[0].kind {
            SourceKind::StreamUrl { url, .. } => {
                assert_eq!(url, "https://stream.example.org/a.m3u8");
            }
            other => panic!("{other:?}"),
        }
    }
}
