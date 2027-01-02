//! Desktop session state: user preferences, the user's sources and tile layout, and the live
//! polling loop expressed as pure "what to fetch" / "here is the body" steps.
//!
//! The Tauri shell owns persistence, secrets and HTTP; everything it decides with lives here so
//! it can be unit-tested without a webview or a network.

use crate::breaks::BreakConfig;
use crate::clips::ClipSourcePref;
use crate::data::budget::{BudgetConfig, PollPlanner};
use crate::data::{AdapterKind, DataAdapter, DataError, SlateQuery};
use crate::director::config::{
    AutoLayoutConfig, BigMomentConfig, FavoriteTeamRef, LatencyConfig, MultiplierConfig,
    SportMultiplier, TeamMultiplier, WatermarkConfig,
};
use crate::director::{DirectorConfig, FeaturedBreakPolicy, PinMode};
use crate::engine::{Engine, EngineConfig, TileSource};
use crate::fight::Promotion;
use crate::health::{DataHealth, FetchFailure};
use crate::http::HttpRequest;
use crate::model::{
    Board, DetectionMode, Game, GameId, GameStatus, Millis, Source, Sport, Tile,
    MAX_STREAM_DELAY_MS,
};
use crate::open_times::Removal;
use crate::playoffs::PlayoffRead;
use crate::ranking::{Phase, UserProfile};
use crate::sources::{self, SourceList, MAX_TILES};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// An add-on manifest the user asked to keep, so they can browse it again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedAddon {
    pub name: String,
    pub url: String,
}

/// A user-supplied scoreboard path for a sport other than the college board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EspnSportPath {
    pub sport: String,
    pub path: String,
}

/// A team the user marked. The director gives its games the user-team bonus (SPEC §3.5).
/// Names come from the user or the live feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FavoriteTeam {
    pub id: String,
    pub name: String,
    pub abbr: String,
    /// A [`FAVORITE_SPORTS`] id, or empty when the team was saved without one.
    pub sport: String,
}

/// Sports the user can prefer. Generic names only; the live scoreboard does not
/// cover every one of these yet.
pub const FAVORITE_SPORTS: &[&str] = &[
    "college_football",
    "pro_football",
    "college_basketball",
    "womens_college_basketball",
    "pro_basketball",
    "womens_pro_basketball",
    "hockey",
    "college_hockey",
    "baseball",
    "college_baseball",
    "softball",
    "soccer",
    "womens_soccer",
    "mma",
];

/// A team with its own director multiplier (ez-085). The name and abbreviation are for the
/// settings list; the director goes by sport and id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMultiplierPref {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub abbr: String,
    /// A [`FAVORITE_SPORTS`] id the director can score.
    pub sport: String,
    pub multiplier: f32,
}

const MAX_FAVORITE_TEAMS: usize = 40;
/// Teams with their own multiplier. The same number as `MAX_TEAM_MULTIPLIERS` in
/// src/lib/multipliers.ts.
const MAX_TEAM_MULTIPLIERS: usize = 40;

/// The engine sport for a [`FAVORITE_SPORTS`] id, when the app can score that sport.
pub fn sport_for_favorite(id: &str) -> Option<Sport> {
    Some(match id {
        "college_football" => Sport::CollegeFootball,
        "pro_football" => Sport::ProFootball,
        "hockey" => Sport::Hockey,
        "pro_basketball" => Sport::Basketball,
        "baseball" => Sport::Baseball,
        "college_basketball" => Sport::CollegeBasketball,
        "soccer" => Sport::Soccer,
        "mma" => Sport::Mma,
        _ => return None,
    })
}

/// Which data adapter the user picked. Demo needs nothing; ESPN needs the personal-use
/// acknowledgement.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DataAdapterId {
    /// `"cfbd"` is the retired CollegeFootballData adapter. A settings file that still names it
    /// loads as Demo until the user picks ESPN.
    #[default]
    #[serde(alias = "cfbd")]
    Demo,
    Espn,
}

fn default_true() -> bool {
    true
}

/// One feed in the user's order. A built-in row stores the id and whether it is on; the URL
/// comes from [`crate::news::BUILTIN_FEEDS`] on every load.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewsFeedPref {
    pub id: String,
    pub label: String,
    pub url: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, deserialize_with = "sport_opt")]
    pub sport: Option<Sport>,
    pub team: Option<String>,
    pub builtin: bool,
}

impl Default for NewsFeedPref {
    fn default() -> Self {
        Self {
            id: String::new(),
            label: String::new(),
            url: String::new(),
            enabled: true,
            sport: None,
            team: None,
            builtin: false,
        }
    }
}

/// A sport tag that isn't one of ours becomes "any" rather than rejecting the whole file.
fn sport_opt<'de, D>(d: D) -> Result<Option<Sport>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_json::Value::deserialize(d)?;
    Ok(match v {
        serde_json::Value::String(s) => serde_json::from_value(serde_json::Value::String(s)).ok(),
        _ => None,
    })
}

/// Non-secret preferences, persisted as JSON in the OS app-config dir. Field names match the
/// UI's `Settings` type. Secrets are stored next to these by the shell, never in this struct.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    pub data_adapter: DataAdapterId,
    pub espn_personal_use_ack: bool,
    // The 2026-11-14 director's `sensitivity` (1–7), `minDwellS` and `redZoneLock` are gone
    // with it: a stored value is an unknown key and is ignored on load (like the old
    // `breakPresentation`). The featured-game algorithm's own knobs follow.
    /// Points a challenger must beat the featured game by (hysteresis margin, SPEC §4.4).
    pub director_margin: f32,
    /// Stickiness bonus the featured game keeps (SPEC §4.4).
    pub director_stickiness: f32,
    /// ContentTypeMultiplier for a highlight or replay (SPEC §3 "the highlight discount").
    pub highlight_discount: f32,
    /// How sure the watermark reader must be before it calls a REPLAY / HIGHLIGHT / LIVE tag or
    /// the network mark (SPEC §6 "visual recognition confidence thresholds";
    /// `WatermarkConfig::enter`).
    #[serde(deserialize_with = "confidence_or")]
    pub watermark_confidence: f32,
    /// Look ahead of delayed streams (SPEC §3.6 AnticipationBonus).
    pub director_lookahead: bool,
    /// "Must feature my team if close and late" (SPEC §3.5 optional override).
    pub favorite_must_feature: bool,
    // Breaks are always a lower-third over the live picture. The old `breakPresentation`
    // setting ("dim" / "collapse") is gone; a stored value is an unknown key and is ignored.
    pub featured_break_policy: FeaturedBreakPolicy,
    pub pin_mode: PinMode,
    pub news_feeds: Vec<NewsFeedPref>,
    /// Headlines on the Live page.
    #[serde(default = "default_true")]
    pub news_on_live: bool,
    /// Fill spare multiview tiles with headlines.
    #[serde(default = "default_true")]
    pub news_fill_tiles: bool,
    /// Download feed pictures on a metered connection (phone). Off until the user asks.
    pub news_images_on_metered: bool,
    /// YouTube channels and playlists for the Clips section (ez-028). A new install starts with
    /// [`crate::clips::default_sources`]; a list the user emptied stays empty.
    pub clip_sources: Vec<ClipSourcePref>,
    /// Read only: bare ids from a settings file saved before ez-028. They become `clip_sources`.
    #[serde(rename = "clipPlaylists", skip_serializing)]
    pub old_clip_playlists: Vec<String>,
    pub use_mpv_for_tuners: bool,
    /// The Live page's background follows the games on it (ez-026). Off is the still one.
    pub dynamic_background: bool,
    /// The display stays on while a stream plays on the multiview (ez-055), on desktop and phone.
    pub keep_awake: bool,
    /// Manifests the user saved in Settings › Sources (kept in step with the add-on entries).
    /// Never shipped with the app.
    pub saved_addons: Vec<SavedAddon>,
    /// [`FAVORITE_SPORTS`] ids the user turned on, first pick first. The scoreboard polls the
    /// ones it can score; the director weights the first as the primary favorite (SPEC §3.3).
    pub favorite_sports: Vec<String>,
    /// Teams the user starred (SPEC §3.5 user-team bonus).
    pub favorite_teams: Vec<FavoriteTeam>,
    /// How much the director wants each sport's games, by [`FAVORITE_SPORTS`] id (ez-085). A
    /// sport that is not here is at 1x.
    #[serde(deserialize_with = "sport_multipliers_or_none")]
    pub sport_multipliers: BTreeMap<String, f32>,
    /// The same for teams. A team at 1x stays in the list, so the user can go on changing it.
    #[serde(deserialize_with = "team_multipliers_or_none")]
    pub team_multipliers: Vec<TeamMultiplierPref>,
    /// Extra scoreboard paths. Empty favorites poll every supported board; a typed path replaces
    /// that sport's built-in board.
    pub espn_sport_paths: Vec<EspnSportPath>,
    // Baseball has no settings (ez-089): the no-hit watch is always on, and a pitching change is
    // never a break. The old `baseballNoHitWatch` and `baseballPitchingChangeBreaks` are unknown
    // keys and are ignored on load.
    /// One volume for every stream, 0–100. A client gain applied after the audio rules; the
    /// engine never sees it.
    pub master_volume: u8,
    /// Mute all (M). A client mute that leaves the audio tile and audio-follow alone.
    pub master_muted: bool,
    // Timing (Settings → Timing). Each stored value is clamped into its config's `MsBounds`;
    // a missing or unreadable one falls back to the default (the value the app used before).
    /// "Commercial check": how often a decoded stream's picture is sampled for a commercial and
    /// the shell re-runs the detector (`BreakConfig::check_interval_ms`).
    #[serde(deserialize_with = "ms_or::<_, { BreakConfig::CHECK_INTERVAL.default }>")]
    pub break_check_ms: u64,
    /// "Scoreboard poll" (`BudgetConfig::scoreboard_interval_ms`).
    #[serde(deserialize_with = "ms_or::<_, { BudgetConfig::SCOREBOARD_INTERVAL.default }>")]
    pub scoreboard_poll_ms: u64,
    /// "Play-by-play poll" for the high-leverage games (`BudgetConfig::plays_interval_ms`).
    #[serde(deserialize_with = "ms_or::<_, { BudgetConfig::PLAYS_INTERVAL.default }>")]
    pub plays_poll_ms: u64,
    /// "Big-moment hold" (`BigMomentConfig::hold_ms`).
    #[serde(deserialize_with = "ms_or::<_, { BigMomentConfig::HOLD.default }>")]
    pub big_moment_hold_ms: u64,
    /// "Default stream delay" for a stream nobody measured or set
    /// (`LatencyConfig::default_stream_delay_ms`).
    #[serde(deserialize_with = "ms_or::<_, { LatencyConfig::DEFAULT_DELAY.default }>")]
    pub default_stream_delay_ms: u64,
    /// "Auto layout wait": how long a new Auto shape must be wanted before the grid changes
    /// (`AutoLayoutConfig::settle_ms`). A missing value is eight seconds, not zero.
    #[serde(
        default = "default_auto_layout_settle",
        deserialize_with = "ms_or::<_, { AutoLayoutConfig::SETTLE.default }>"
    )]
    pub auto_layout_settle_ms: u64,
    /// "Focus on one game": Auto shows a standout, or a game with a big moment coming up, alone
    /// (`AutoFocusConfig::enabled`, ez-080). A settings file from before it has no key and gets it.
    pub auto_layout_focus: bool,
    /// First-run setup was finished or skipped (Blitz ez-007). A fresh install has no settings
    /// file, so it starts false and setup opens by itself once. A settings file saved before
    /// setup existed has no key: that user is already set up, so a missing key reads as true.
    #[serde(default = "default_true")]
    pub setup_done: bool,
}

fn default_auto_layout_settle() -> u64 {
    AutoLayoutConfig::SETTLE.default
}

/// A stored confidence: any JSON number (`sanitize` clamps it); anything else falls back to the
/// default, so one bad value can't drop the rest of the prefs.
fn confidence_or<'de, D>(d: D) -> Result<f32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_json::Value::deserialize(d)?;
    Ok(match v.as_f64() {
        Some(x) if x.is_finite() => x as f32,
        _ => WatermarkConfig::CONFIDENCE_DEFAULT,
    })
}

/// Stored sport multipliers (ez-085). An entry that is not a number is skipped, and a value of
/// another shape is an empty map, so neither can drop the rest of the prefs.
fn sport_multipliers_or_none<'de, D>(d: D) -> Result<BTreeMap<String, f32>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let serde_json::Value::Object(rows) = serde_json::Value::deserialize(d)? else {
        return Ok(BTreeMap::new());
    };
    Ok(rows
        .into_iter()
        .filter_map(|(id, v)| Some((id, v.as_f64()? as f32)))
        .collect())
}

/// Stored team multipliers (ez-085), row by row: one that can't be read is skipped.
fn team_multipliers_or_none<'de, D>(d: D) -> Result<Vec<TeamMultiplierPref>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let serde_json::Value::Array(rows) = serde_json::Value::deserialize(d)? else {
        return Ok(vec![]);
    };
    Ok(rows
        .into_iter()
        .filter_map(|row| serde_json::from_value(row).ok())
        .collect())
}

/// A stored duration in ms: any JSON number (rounded, negative → 0; `sanitize` clamps it), and
/// anything else falls back to `DEFAULT`, so one bad value can't drop the rest of the prefs.
fn ms_or<'de, D, const DEFAULT: u64>(d: D) -> Result<u64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_json::Value::deserialize(d)?;
    Ok(match v.as_f64() {
        Some(x) if x.is_finite() => x.max(0.0).round().min(u64::MAX as f64) as u64,
        _ => DEFAULT,
    })
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            data_adapter: DataAdapterId::Demo,
            espn_personal_use_ack: false,
            director_margin: DirectorConfig::default().hysteresis.margin,
            director_stickiness: DirectorConfig::default().hysteresis.stickiness,
            highlight_discount: DirectorConfig::default().content.highlight_or_replay,
            watermark_confidence: WatermarkConfig::CONFIDENCE_DEFAULT,
            director_lookahead: true,
            favorite_must_feature: false,
            featured_break_policy: FeaturedBreakPolicy::SwapToNextBest,
            pin_mode: PinMode::PauseForTile,
            news_feeds: vec![],
            news_on_live: true,
            news_fill_tiles: true,
            news_images_on_metered: false,
            clip_sources: crate::clips::default_sources(),
            old_clip_playlists: vec![],
            use_mpv_for_tuners: false,
            dynamic_background: true,
            keep_awake: true,
            saved_addons: vec![],
            favorite_sports: vec![],
            favorite_teams: vec![],
            sport_multipliers: BTreeMap::new(),
            team_multipliers: vec![],
            espn_sport_paths: vec![],
            master_volume: 100,
            master_muted: false,
            break_check_ms: BreakConfig::CHECK_INTERVAL.default,
            scoreboard_poll_ms: BudgetConfig::SCOREBOARD_INTERVAL.default,
            plays_poll_ms: BudgetConfig::PLAYS_INTERVAL.default,
            big_moment_hold_ms: BigMomentConfig::HOLD.default,
            default_stream_delay_ms: LatencyConfig::DEFAULT_DELAY.default,
            auto_layout_settle_ms: AutoLayoutConfig::SETTLE.default,
            auto_layout_focus: DirectorConfig::default().auto_layout.focus.enabled,
            setup_done: false,
        }
    }
}

impl Prefs {
    /// Sport paths the ESPN adapter may request. Unknown sports and unsafe paths are dropped.
    pub fn espn_paths(&self) -> Vec<(Sport, String)> {
        self.espn_sport_paths
            .iter()
            .filter_map(|row| {
                // The college football board is built in, so it is not a row here.
                let sport = match sport_for_favorite(row.sport.as_str()) {
                    Some(Sport::CollegeFootball) | None => return None,
                    Some(s) => s,
                };
                let path = crate::data::espn::sanitize_sport_path(&row.path)?;
                Some((sport, path))
            })
            .collect()
    }
}

/// User-added feeds. The built-in table is extra.
const MAX_FEEDS: usize = 20;
/// The shell loop (polls due, engine tick, snapshot) runs at least this often. A slower
/// commercial check only spaces out the picture samples.
pub const MAX_LOOP_MS: u64 = 1_000;
const MAX_CLIP_SOURCES: usize = 20;
const MAX_ADDONS: usize = 20;
/// Keys the UI may send that are display-only (computed by the shell).
const READ_ONLY_KEYS: [&str; 2] = ["youtubeKeyHint", "clipPresets"];

/// Strip control characters before trimming, so a leading control cannot leave a space.
fn clean_label(raw: &str, max: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// A team tag is a short id, not a display name.
fn team_id_ok(id: &str) -> bool {
    let mut chars = id.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-')) && id.len() <= 64
}

fn builtin_row(row: &crate::news::BuiltinFeed, enabled: bool) -> NewsFeedPref {
    NewsFeedPref {
        id: row.id.to_string(),
        label: row.label.to_string(),
        url: row.url.to_string(),
        enabled,
        sport: Some(row.sport),
        team: None,
        builtin: true,
    }
}

/// Steps 1–7 of the feed migration. Built-in URLs come from the table, never from the file.
fn normalize_feeds(raw: Vec<NewsFeedPref>) -> Vec<NewsFeedPref> {
    use crate::news::{by_id, feed_key, user_feed_id, BUILTIN_FEEDS};
    let mut out: Vec<NewsFeedPref> = Vec::new();
    for mut f in raw {
        if f.builtin || by_id(&f.id).is_some() {
            let Some(row) = by_id(&f.id) else { continue };
            if out.iter().any(|e| e.id == row.id) {
                continue;
            }
            out.push(builtin_row(row, f.enabled));
            continue;
        }
        f.builtin = false;
        f.url = f.url.trim().to_string();
        if sources::url::parse_http_url(&f.url).is_err() {
            continue;
        }
        if let Some(row) = feed_key(&f.url).as_ref().and_then(|k| {
            BUILTIN_FEEDS
                .iter()
                .find(|row| feed_key(row.url).as_ref() == Some(k))
        }) {
            // The user's copy of a built-in address keeps their switch and their place.
            if let Some(pos) = out.iter().position(|e| e.id == row.id) {
                let enabled = f.enabled;
                out.remove(pos);
                out.push(builtin_row(row, enabled));
            } else {
                out.push(builtin_row(row, f.enabled));
            }
            continue;
        }
        f.id = user_feed_id(&f.url);
        f.label = clean_label(&f.label, 40);
        if f.label.is_empty() {
            f.label = "My feed".into();
        }
        if let Some(team) = f.team.take() {
            let team = clean_label(&team, 64);
            if team_id_ok(&team) {
                f.team = Some(team);
            }
        }
        if out.iter().any(|e| e.id == f.id) {
            continue;
        }
        out.push(f);
    }
    for row in BUILTIN_FEEDS {
        if out.iter().any(|e| e.id == row.id) {
            continue;
        }
        out.push(builtin_row(row, row.default_enabled));
    }
    let mut users = 0;
    out.retain(|f| {
        if f.builtin {
            return true;
        }
        users += 1;
        users <= MAX_FEEDS
    });
    out
}

/// Usable ids only, once each, in the user's order.
fn normalize_clips(raw: Vec<ClipSourcePref>) -> Vec<ClipSourcePref> {
    let mut out: Vec<ClipSourcePref> = Vec::new();
    for c in raw {
        let id = crate::clips::source_id(c.id.trim());
        if !sources::addon::video_id_ok(&id) || out.iter().any(|e| e.id == id) {
            continue;
        }
        out.push(ClipSourcePref {
            id,
            label: clean_label(&c.label, 40),
            enabled: c.enabled,
        });
        if out.len() == MAX_CLIP_SOURCES {
            break;
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PrefsError {
    #[error("Acknowledge the personal-use notice before turning on the ESPN adapter")]
    EspnNotAcknowledged,
    #[error("Settings were not understood: {0}")]
    Invalid(String),
}

impl Prefs {
    /// Clamp ranges and drop feeds/clip sources that aren't usable.
    pub fn sanitize(&mut self) {
        let finite = |x: f32, d: f32| if x.is_finite() { x } else { d };
        let d = DirectorConfig::default();
        self.director_margin = finite(self.director_margin, d.hysteresis.margin).clamp(0.0, 40.0);
        self.director_stickiness =
            finite(self.director_stickiness, d.hysteresis.stickiness).clamp(0.0, 20.0);
        self.highlight_discount =
            finite(self.highlight_discount, d.content.highlight_or_replay).clamp(0.1, 1.0);
        self.watermark_confidence = finite(
            self.watermark_confidence,
            WatermarkConfig::CONFIDENCE_DEFAULT,
        )
        .clamp(
            WatermarkConfig::CONFIDENCE_MIN,
            WatermarkConfig::CONFIDENCE_MAX,
        );
        self.master_volume = self.master_volume.min(100);
        self.break_check_ms = BreakConfig::CHECK_INTERVAL.clamp(self.break_check_ms);
        self.scoreboard_poll_ms = BudgetConfig::SCOREBOARD_INTERVAL.clamp(self.scoreboard_poll_ms);
        self.plays_poll_ms = BudgetConfig::PLAYS_INTERVAL.clamp(self.plays_poll_ms);
        self.big_moment_hold_ms = BigMomentConfig::HOLD.clamp(self.big_moment_hold_ms);
        self.default_stream_delay_ms =
            LatencyConfig::DEFAULT_DELAY.clamp(self.default_stream_delay_ms);
        self.auto_layout_settle_ms = AutoLayoutConfig::SETTLE.clamp(self.auto_layout_settle_ms);
        self.news_feeds = normalize_feeds(std::mem::take(&mut self.news_feeds));
        self.saved_addons
            .retain(|a| sources::url::validate_manifest_url(a.url.trim()).is_ok());
        let mut seen_addons: Vec<String> = Vec::new();
        self.saved_addons.retain(|a| {
            let url = a.url.trim().to_string();
            if seen_addons.iter().any(|s| s == &url) {
                return false;
            }
            seen_addons.push(url);
            true
        });
        for a in &mut self.saved_addons {
            a.url = a.url.trim().to_string();
            a.name = a.name.trim().chars().take(60).collect();
            if a.name.is_empty() {
                a.name = "Add-on".into();
            }
        }
        self.saved_addons.truncate(MAX_ADDONS);
        // Known ids only, once each, in the order the user picked them (the first is primary).
        let mut sports: Vec<String> = Vec::new();
        for id in std::mem::take(&mut self.favorite_sports) {
            if FAVORITE_SPORTS.contains(&id.as_str()) && !sports.contains(&id) {
                sports.push(id);
            }
        }
        self.favorite_sports = sports;
        let mut teams = Vec::new();
        let mut seen_teams: Vec<(String, String)> = Vec::new();
        for mut t in std::mem::take(&mut self.favorite_teams) {
            t.id = clean_label(&t.id, 64);
            t.name = clean_label(&t.name, 48);
            t.abbr = clean_label(&t.abbr, 8);
            if !FAVORITE_SPORTS.contains(&t.sport.as_str()) {
                t.sport.clear();
            }
            if t.id.is_empty()
                || t.name.is_empty()
                || seen_teams
                    .iter()
                    .any(|(s, id)| s == &t.sport && id == &t.id)
            {
                continue;
            }
            seen_teams.push((t.sport.clone(), t.id.clone()));
            teams.push(t);
            if teams.len() == MAX_FAVORITE_TEAMS {
                break;
            }
        }
        self.favorite_teams = teams;
        // 1x is what a sport has without an entry.
        self.sport_multipliers.retain(|id, m| {
            *m = MultiplierConfig::clamp(*m);
            sport_for_favorite(id).is_some() && *m != MultiplierConfig::NEUTRAL
        });
        let mut rated: Vec<TeamMultiplierPref> = Vec::new();
        for mut t in std::mem::take(&mut self.team_multipliers) {
            t.id = clean_label(&t.id, 64);
            t.name = clean_label(&t.name, 48);
            t.abbr = clean_label(&t.abbr, 8);
            t.multiplier = MultiplierConfig::clamp(t.multiplier);
            if t.name.is_empty() {
                t.name = if t.abbr.is_empty() { &t.id } else { &t.abbr }.clone();
            }
            if t.id.is_empty()
                || sport_for_favorite(&t.sport).is_none()
                || rated.iter().any(|r| r.sport == t.sport && r.id == t.id)
            {
                continue;
            }
            rated.push(t);
            if rated.len() == MAX_TEAM_MULTIPLIERS {
                break;
            }
        }
        self.team_multipliers = rated;
        // Before ez-028 the list could only grow, so an old empty one was never set up: it gets the
        // default channels. One with ids in it is the user's and is carried over as it is.
        let old = std::mem::take(&mut self.old_clip_playlists);
        if !old.is_empty() {
            self.clip_sources = old
                .iter()
                .map(|id| ClipSourcePref::from_id(id.trim()))
                .collect();
        }
        self.clip_sources = normalize_clips(std::mem::take(&mut self.clip_sources));
        if !self.espn_personal_use_ack && self.data_adapter == DataAdapterId::Espn {
            self.data_adapter = DataAdapterId::Demo;
        }
    }

    /// Merge a partial update from the UI (a JSON object with `Settings` keys).
    pub fn patched(&self, patch: &serde_json::Value) -> Result<Prefs, PrefsError> {
        let serde_json::Value::Object(patch) = patch else {
            return Err(PrefsError::Invalid("expected an object".into()));
        };
        let mut base =
            serde_json::to_value(self).map_err(|e| PrefsError::Invalid(e.to_string()))?;
        let obj = base.as_object_mut().expect("Prefs serializes to an object");
        for (k, v) in patch {
            if READ_ONLY_KEYS.contains(&k.as_str()) {
                continue;
            }
            if obj.contains_key(k) {
                obj.insert(k.clone(), v.clone());
            }
        }
        let mut next: Prefs =
            serde_json::from_value(base).map_err(|e| PrefsError::Invalid(e.to_string()))?;
        if next.data_adapter == DataAdapterId::Espn && !next.espn_personal_use_ack {
            return Err(PrefsError::EspnNotAcknowledged);
        }
        next.sanitize();
        Ok(next)
    }

    pub fn engine_config(&self) -> EngineConfig {
        let mut cfg = EngineConfig::default();
        let d = &mut cfg.director;
        d.hysteresis.margin = self.director_margin.clamp(0.0, 40.0);
        d.hysteresis.stickiness = self.director_stickiness.clamp(0.0, 20.0);
        d.content.highlight_or_replay = self.highlight_discount.clamp(0.1, 1.0);
        d.content.watermark.enter = if self.watermark_confidence.is_finite() {
            self.watermark_confidence.clamp(
                WatermarkConfig::CONFIDENCE_MIN,
                WatermarkConfig::CONFIDENCE_MAX,
            )
        } else {
            WatermarkConfig::CONFIDENCE_DEFAULT
        };
        d.anticipation.enabled = self.director_lookahead;
        d.user.must_feature_close_late = self.favorite_must_feature;
        d.on_featured_break = self.featured_break_policy;
        d.pin_mode = self.pin_mode;
        d.favorite_sports = self
            .favorite_sports
            .iter()
            .filter_map(|id| sport_for_favorite(id))
            .fold(Vec::new(), |mut v, s| {
                if !v.contains(&s) {
                    v.push(s);
                }
                v
            });
        // A team saved without a sport can't be told apart from the same id in another sport,
        // so it gives no bonus until the user picks its sport.
        d.favorite_teams = self
            .favorite_teams
            .iter()
            .filter_map(|t| {
                let sport = sport_for_favorite(&t.sport)?;
                Some(FavoriteTeamRef {
                    key: format!("{}:{}", sport.favorite_id(), t.id),
                    weight: 1.0,
                })
            })
            .collect();
        d.multipliers = MultiplierConfig {
            sports: self
                .sport_multipliers
                .iter()
                .filter_map(|(id, m)| {
                    Some(SportMultiplier {
                        sport: sport_for_favorite(id)?,
                        multiplier: MultiplierConfig::clamp(*m),
                    })
                })
                .collect(),
            teams: self
                .team_multipliers
                .iter()
                .filter_map(|t| {
                    let sport = sport_for_favorite(&t.sport)?;
                    Some(TeamMultiplier {
                        key: format!("{}:{}", sport.favorite_id(), t.id),
                        multiplier: MultiplierConfig::clamp(t.multiplier),
                    })
                })
                .collect(),
        };
        cfg.breaks.check_interval_ms = BreakConfig::CHECK_INTERVAL.clamp(self.break_check_ms);
        d.big_moment.hold_ms = BigMomentConfig::HOLD.clamp(self.big_moment_hold_ms);
        d.latency.default_stream_delay_ms =
            LatencyConfig::DEFAULT_DELAY.clamp(self.default_stream_delay_ms);
        d.auto_layout.settle_ms = AutoLayoutConfig::SETTLE.clamp(self.auto_layout_settle_ms);
        d.auto_layout.focus.enabled = self.auto_layout_focus;
        // ADR-017: a followed league is one the user asked for, as a favorite sport or a typed
        // scoreboard. With neither, every league counts the same. What was watched lately and
        // which sports to ignore have no source yet. See docs/adrs/017-top-game-ranking.md.
        cfg.user = UserProfile {
            favorite_team_ids: d.favorite_teams.iter().map(|t| t.key.clone()).collect(),
            followed_league_ids: d
                .favorite_sports
                .iter()
                .copied()
                .chain(self.espn_paths().into_iter().map(|(sport, _)| sport))
                .map(|sport| sport.favorite_id().to_string())
                .collect(),
            ..UserProfile::default()
        };
        cfg
    }

    /// The polling budget with the user's scoreboard and play-by-play intervals.
    pub fn budget_config(&self) -> BudgetConfig {
        BudgetConfig {
            scoreboard_interval_ms: BudgetConfig::SCOREBOARD_INTERVAL
                .clamp(self.scoreboard_poll_ms),
            plays_interval_ms: BudgetConfig::PLAYS_INTERVAL.clamp(self.plays_poll_ms),
            ..BudgetConfig::default()
        }
    }

    /// How long the shell's loop sleeps between ticks: the commercial check, but never slower
    /// than [`MAX_LOOP_MS`], so polls, the director and the snapshot stay on time.
    pub fn loop_interval_ms(&self) -> u64 {
        BreakConfig::CHECK_INTERVAL
            .clamp(self.break_check_ms)
            .min(MAX_LOOP_MS)
    }

    /// The live adapter to run, if any. `None` means demo data.
    pub fn live_adapter(&self) -> Option<AdapterKind> {
        match self.data_adapter {
            DataAdapterId::Espn if self.espn_personal_use_ack => Some(AdapterKind::Espn),
            _ => None,
        }
    }
}

/// One tile with its game, stream and delay (Settings › Stream delay reads these).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileAssignment {
    pub index: u8,
    pub source_id: Option<String>,
    pub game_id: Option<GameId>,
    pub matched_by: Option<String>,
    pub delay_ms: u64,
    pub detection: DetectionMode,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcesState {
    pub sources: Vec<Source>,
    pub tiles: Vec<TileAssignment>,
    /// Settings › Sources: what the user added, in rank order (1 = tried first).
    #[serde(default)]
    pub entries: Vec<sources::entries::EntryView>,
    /// Game id → the stream to try first for it.
    #[serde(default)]
    pub pins: Vec<PinView>,
    /// Entries removed in the last ten seconds that Undo can still bring back.
    #[serde(default)]
    pub pending: Vec<PendingRemoval>,
}

/// A pinned stream for one game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinView {
    pub game_id: String,
    pub source_id: String,
    pub label: String,
}

/// A removed entry Undo can still restore.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRemoval {
    pub entry_id: String,
    pub name: String,
    pub channels: usize,
    pub expires_at: crate::model::Millis,
}

/// How many data-only tiles to show when live data runs without any user sources.
pub const DATA_ONLY_TILES: usize = 4;

/// The user's sources and the tile layout. Persisted by the shell (sources only; tile game
/// mapping is rebuilt from the slate).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub sources: SourceList,
    pub tiles: Vec<Tile>,
    /// Sources the user put on a tile. Restored so a kept final is not treated as unopened.
    pub watched: BTreeSet<String>,
    /// Tile indexes the user kept after the final (`KeepStream`).
    pub kept: BTreeSet<u8>,
    /// Old games that were taken out, oldest first. ADR-019, see docs/adrs/019-old-games.md.
    pub removals: Vec<Removal>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SessionError {
    #[error("No such source")]
    NoSource,
    #[error("All {MAX_TILES} tiles are in use")]
    Full,
    #[error("Tile {0} doesn't exist")]
    NoTile(u8),
}

impl Session {
    pub fn state(&self) -> SourcesState {
        SourcesState {
            entries: self.sources.entry_views(),
            pins: self
                .sources
                .pins
                .iter()
                .filter_map(|(g, sid)| {
                    Some(PinView {
                        game_id: g.clone(),
                        source_id: sid.clone(),
                        label: self.sources.get(sid)?.label.clone(),
                    })
                })
                .collect(),
            pending: vec![],
            sources: self.sources.sources.to_vec(),
            tiles: self
                .tiles
                .iter()
                .map(|t| TileAssignment {
                    index: t.index,
                    source_id: t.source_id.clone(),
                    game_id: t.game_id.clone(),
                    matched_by: t.matched_by.clone(),
                    delay_ms: t.delay_ms,
                    detection: t.detection,
                })
                .collect(),
        }
    }

    /// Whether any tile has a user source.
    pub fn has_streams(&self) -> bool {
        self.tiles.iter().any(|t| t.source_id.is_some())
    }

    fn bind(t: &mut Tile, src: &Source) {
        let same_stream = t.source_id.as_deref() == Some(src.id.as_str());
        t.source_id = Some(src.id.clone());
        t.detection = src.detection_mode();
        let manual = t.matched_by.as_deref() == Some("manual");
        // Same rule as `assign_games`, which decides it again once the slate is known: a
        // matchup or a manual map carries a game, so it is not a linear channel.
        t.linear = !manual && sources::matching::is_channel_source(src);
        t.breaks_off = src.breaks_off;
        // The scorebug sits in a different place on a different stream.
        if !same_stream {
            t.bug_box = None;
        }
        if t.linear {
            // No game, so the break detector stays off. A channel has no scorebug.
            t.game_id = None;
            t.matched_by = Some("channel".into());
        } else if !manual {
            t.game_id = None;
            t.matched_by = None;
        }
    }

    /// Put a source on the first free tile (adding a tile if there is room).
    pub fn assign_next(&mut self, source_id: &str) -> Result<u8, SessionError> {
        let src = self
            .sources
            .get(source_id)
            .ok_or(SessionError::NoSource)?
            .clone();
        let free = self.tiles.iter().any(|t| t.source_id.is_none());
        if !free && self.tiles.len() >= MAX_TILES {
            return Err(SessionError::Full);
        }
        self.sources.opened.remove(source_id);
        if let Some(t) = self.tiles.iter_mut().find(|t| t.source_id.is_none()) {
            Self::bind(t, &src);
            return Ok(t.index);
        }
        let mut t = Tile::new(self.tiles.len() as u8);
        Self::bind(&mut t, &src);
        let i = t.index;
        self.tiles.push(t);
        Ok(i)
    }

    /// Replace the stream on a tile and keep the game and the delay. Used when one mirror fails.
    pub fn swap_source(&mut self, tile: u8, source_id: &str) -> Result<(), SessionError> {
        let src = self
            .sources
            .get(source_id)
            .ok_or(SessionError::NoSource)?
            .clone();
        let t = self
            .tiles
            .iter_mut()
            .find(|t| t.index == tile)
            .ok_or(SessionError::NoTile(tile))?;
        let game_id = t.game_id.clone();
        let matched_by = t.matched_by.clone();
        let delay_ms = t.delay_ms;
        let delay_locked = t.delay_locked;
        // Still the same game, so it has been open since then.
        let opened = t
            .source_id
            .as_ref()
            .and_then(|id| self.sources.opened.get(id).cloned());
        Self::bind(t, &src);
        t.game_id = game_id;
        t.matched_by = matched_by;
        t.delay_ms = delay_ms;
        t.delay_locked = delay_locked;
        self.sources
            .opened
            .extend(opened.map(|o| (source_id.to_string(), o)));
        Ok(())
    }

    /// Assign (or clear, with `None`) a tile's source. `tile == len` appends a tile.
    pub fn assign(&mut self, tile: u8, source_id: Option<&str>) -> Result<(), SessionError> {
        let src = match source_id {
            Some(id) => Some(self.sources.get(id).ok_or(SessionError::NoSource)?.clone()),
            None => None,
        };
        let idx = usize::from(tile);
        if idx == self.tiles.len() && idx < MAX_TILES {
            self.tiles.push(Tile::new(tile));
        }
        let t = self.tiles.get_mut(idx).ok_or(SessionError::NoTile(tile))?;
        match src {
            Some(s) => {
                // Opened now, unless it is on this tile already.
                if t.source_id.as_deref() != Some(s.id.as_str()) {
                    self.sources.opened.remove(&s.id);
                }
                Self::bind(t, &s);
            }
            None => {
                t.source_id = None;
                t.detection = DetectionMode::DataOnly;
                t.bug_box = None;
            }
        }
        self.trim();
        Ok(())
    }

    /// Re-check a session loaded from disk: drop sources that no longer validate (and free their
    /// tiles), cap the tile list, and keep tile indices in order. Returns sources dropped.
    pub fn sanitize(&mut self) -> usize {
        let dropped = self.sources.sanitize();
        self.tiles.truncate(MAX_TILES);
        for t in &mut self.tiles {
            t.delay_ms = t.delay_ms.min(MAX_STREAM_DELAY_MS);
            if t.source_id
                .as_deref()
                .is_some_and(|id| self.sources.get(id).is_none())
            {
                t.source_id = None;
                t.detection = DetectionMode::DataOnly;
                // The stream is gone, so the old game mapping goes with the tile.
                t.game_id = None;
                t.matched_by = None;
            }
        }
        // A tile with no stream is a leftover from a slate that has ended. The next
        // scoreboard fills data-only slots from games that are still on.
        let mut kept = BTreeSet::new();
        let mut next = Vec::new();
        for t in self.tiles.drain(..) {
            if t.source_id.is_none() {
                continue;
            }
            if self.kept.contains(&t.index) {
                kept.insert(next.len() as u8);
            }
            next.push(t);
        }
        for (i, t) in next.iter_mut().enumerate() {
            t.index = i as u8;
            let manual = t.matched_by.as_deref() == Some("manual");
            t.linear = !manual
                && t.source_id
                    .as_deref()
                    .and_then(|id| self.sources.get(id))
                    .is_some_and(sources::matching::is_channel_source);
        }
        self.tiles = next;
        self.kept = kept;
        self.trim();
        dropped
    }

    /// Remove a source and free any tile showing it.
    pub fn remove_source(&mut self, id: &str) -> bool {
        if !self.sources.remove(id) {
            return false;
        }
        for t in &mut self.tiles {
            if t.source_id.as_deref() == Some(id) {
                t.source_id = None;
                t.detection = DetectionMode::DataOnly;
                t.bug_box = None;
            }
        }
        self.trim();
        true
    }

    /// Remove a source entry with its channels, freeing any tile that showed one of them.
    /// Keep the result for [`Self::restore_entry`] (Undo, within ten seconds).
    pub fn remove_entry(
        &mut self,
        id: &str,
        now: crate::model::Millis,
    ) -> Option<sources::entries::RemovedEntry> {
        let removed = self.sources.take_entry(id, now)?;
        for (_, src) in &removed.sources {
            self.watched.remove(&src.id);
            for t in &mut self.tiles {
                if t.source_id.as_deref() == Some(src.id.as_str()) {
                    t.source_id = None;
                    t.detection = DetectionMode::DataOnly;
                    t.bug_box = None;
                }
            }
        }
        self.trim();
        Some(removed)
    }

    /// Undo [`Self::remove_entry`]: the entry goes back at its rank with its channels.
    /// Nothing starts playing; tiles it freed stay free.
    pub fn restore_entry(
        &mut self,
        removed: sources::entries::RemovedEntry,
        now: crate::model::Millis,
    ) -> Result<(), sources::entries::EntryError> {
        self.sources.restore_entry(removed, now)
    }

    /// Read a playlist again; channels that left it are taken off tiles and dropped.
    pub fn refresh_playlist(
        &mut self,
        entry_id: &str,
        channels: &[sources::lineup::Channel],
        skipped: usize,
    ) -> Result<usize, sources::entries::EntryError> {
        let gone = self.sources.refresh_playlist(entry_id, channels, skipped)?;
        for id in &gone {
            self.remove_source(id);
            self.watched.remove(id);
        }
        Ok(gone.len())
    }

    /// Drop trailing tiles with neither a source nor a manual game.
    fn trim(&mut self) {
        while self
            .tiles
            .last()
            .is_some_and(|t| t.source_id.is_none() && t.matched_by.as_deref() != Some("manual"))
        {
            self.tiles.pop();
        }
    }

    /// Player/label info per tile for the engine snapshot.
    pub fn tile_sources(&self) -> BTreeMap<u8, TileSource> {
        self.tiles
            .iter()
            .filter_map(|t| {
                let s = self.sources.get(t.source_id.as_deref()?)?;
                let detail = s
                    .label
                    .split_once(" · ")
                    .map(|(_, b)| b.to_string())
                    .unwrap_or_default();
                Some((
                    t.index,
                    TileSource {
                        id: s.id.clone(),
                        label: s.label.clone(),
                        type_label: sources::type_label(&s.kind).into(),
                        detail,
                        kind: s.kind.clone(),
                    },
                ))
            })
            .collect()
    }

    /// Tiles to hand the engine in live mode. A tile with no source stays off the grid.
    /// With live data but no streams saved, show a few data-only tiles so scores still work.
    pub fn engine_tiles(&self, live_data: bool) -> Vec<Tile> {
        let playing: Vec<Tile> = self
            .tiles
            .iter()
            .filter(|t| t.source_id.is_some())
            .cloned()
            .collect();
        if !playing.is_empty() {
            return playing;
        }
        if live_data && self.sources.is_empty() {
            return (0..DATA_ONLY_TILES as u8).map(Tile::new).collect();
        }
        Vec::new()
    }

    /// Keep game mapping and delay edits the engine made (manual map, −/+ delay).
    pub fn sync_from_engine(&mut self, engine_tiles: &[Tile]) {
        for t in &mut self.tiles {
            if let Some(e) = engine_tiles.iter().find(|e| e.index == t.index) {
                t.game_id = e.game_id.clone();
                t.matched_by = e.matched_by.clone();
                t.delay_ms = e.delay_ms;
                t.delay_locked = e.delay_locked;
                t.bug_box = e.bug_box;
                t.breaks_off = e.breaks_off;
            }
        }
    }

    /// Turn commercial detection on or off for the stream on `tile`. The flag stays
    /// on the source, so it follows that stream onto another tile.
    pub fn set_breaks_off(&mut self, tile: u8, off: bool) {
        let id = self
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .and_then(|t| t.source_id.clone());
        let Some(id) = id else {
            return;
        };
        if let Some(src) = self.sources.sources.iter_mut().find(|s| s.id == id) {
            src.breaks_off = off;
        }
        for t in &mut self.tiles {
            if t.source_id.as_deref() == Some(id.as_str()) {
                t.breaks_off = off;
            }
        }
    }
}

/// Auto-map tiles to games: manual picks stay, sources match by broadcast hint, and tiles
/// without a match fill with the remaining games (live first, then upcoming).
pub fn auto_map(tiles: &mut [Tile], sources: &[Source], games: &[Game]) {
    let slate = sources::matching::Slate::new(games);
    auto_map_with(tiles, sources, slate.games(), &|s, keep| {
        slate.best(s, keep)
    });
}

/// [`auto_map`], asking `find` which game a stream names.
pub fn auto_map_with(
    tiles: &mut [Tile],
    sources: &[Source],
    games: &[&Game],
    find: sources::matching::FindGame,
) {
    for t in tiles.iter_mut() {
        if t.source_id.is_some() {
            continue;
        }
        let over = t.game_id.as_deref().is_some_and(|id| {
            games
                .iter()
                .find(|g| g.id == id)
                .is_some_and(|g| g.status.is_over())
        });
        if over {
            t.game_id = None;
            t.matched_by = None;
        }
    }
    let manual: BTreeMap<u8, GameId> = tiles
        .iter()
        .filter(|t| t.matched_by.as_deref() == Some("manual"))
        .filter_map(|t| Some((t.index, t.game_id.clone()?)))
        .collect();
    let mut held: BTreeMap<u8, GameId> = BTreeMap::new();
    for t in tiles.iter_mut() {
        if t.matched_by.as_deref() == Some("schedule") {
            held.extend(t.game_id.take().map(|id| (t.index, id)));
            t.matched_by = None;
        }
    }
    sources::matching::assign_games(tiles, sources, &manual, &held, find);
    let mut taken: Vec<GameId> = tiles.iter().filter_map(|t| t.game_id.clone()).collect();
    let mut pool: Vec<&Game> = games
        .iter()
        .copied()
        .filter(|g| !g.status.is_over())
        .collect();
    pool.sort_by_key(|g| (!g.status.is_live(), g.id.clone()));
    // A tile that is already playing a stream stays unmatched until the schedule
    // actually matches it. Leftover games only fill tiles that have no source.
    for t in tiles
        .iter_mut()
        .filter(|t| t.game_id.is_none() && t.source_id.is_none())
    {
        if let Some(g) = pool.iter().find(|g| !taken.contains(&g.id)) {
            t.game_id = Some(g.id.clone());
            t.matched_by = Some("schedule".into());
            taken.push(g.id.clone());
        }
    }
}

/// What a poll job is for, so the body goes to the right parser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PollTarget {
    Scoreboard(Board),
    /// The board for yesterday's date (ez-024). Today's board does not have a game that started
    /// before local midnight and is still going.
    PreviousDay(Board),
    Pregame,
    Plays(GameId),
    /// A hockey game's situation resource: is there a power play (ez-059).
    PowerPlay(GameId),
    /// A tournament game's own record: where it is in the bracket (ez-090).
    Bracket(GameId),
    /// What a league's playoff bracket is drawn from, once the user opened it (ez-091).
    Playoffs(Sport, PlayoffRead),
    WinProb(GameId),
    /// A page that names scoreboard paths. The string is the URL that was fetched.
    Discover(String),
    /// A league's team list. The day's scoreboard does not include a team that is off.
    Teams(Sport),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollJob {
    pub target: PollTarget,
    pub request: HttpRequest,
}

/// Yesterday, in the machine's local time ([`previous_day_at`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviousDay {
    pub query: SlateQuery,
    /// It is still before [`PREVIOUS_DAY_UNTIL_MS`].
    pub early: bool,
}

/// The local time until which yesterday's boards are always read: 06:00. After it, a board is
/// read only while it has a game on.
const PREVIOUS_DAY_UNTIL_MS: u64 = 6 * 60 * 60 * 1000;

/// What yesterday's board said when it was last read.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PreviousBoard {
    date: Option<String>,
    /// A game on it was still going.
    on: bool,
}

/// In play, or in a halftime, an intermission or a delay.
fn is_on(g: &Game) -> bool {
    Phase::of(g.status) == Some(Phase::Live)
}

/// Live data loop: the shell calls [`LivePoller::due`] about once a second, executes the
/// requests, and passes bodies to [`LivePoller::ingest`]. Call volume follows the polling
/// budget (scoreboard every 15 s, play-by-play only for high-leverage games).
pub struct LivePoller {
    adapter: Box<dyn DataAdapter>,
    planner: PollPlanner,
    pub query: SlateQuery,
    /// Set by the shell with [`LivePoller::query`]. `None` reads today's boards only.
    pub previous_day: Option<PreviousDay>,
    /// Games that are on a tile and on no board. Yesterday's boards are read once to see how they
    /// ended. ADR-019, see docs/adrs/019-old-games.md.
    pub looking_for: BTreeSet<GameId>,
    previous_boards: BTreeMap<Board, PreviousBoard>,
    pregame_due: bool,
    last_scoreboard_games: usize,
    /// Latest game count from each scoreboard. An empty one doesn't hide the others.
    scoreboard_counts: BTreeMap<Board, usize>,
    /// When each board was last read for its league mark (ez-012 news thumbnails).
    league_mark_checked: BTreeMap<Board, Millis>,
    /// The first board of the last scoreboard round. Its server errors mark the whole feed;
    /// the other boards' don't (a learned path can go stale on its own).
    lead_board: Option<Board>,
    /// When the power-play flags were last asked for.
    power_plays_at: Option<Millis>,
    /// When each game's place in the bracket was last asked for.
    brackets_asked: BTreeMap<GameId, Millis>,
    /// What an open playoff bracket is waiting for, and since when.
    playoffs_asked: BTreeMap<(Sport, PlayoffRead), Millis>,
    /// Feed health: backoff and the status line (backlog item 6).
    pub health: DataHealth,
}

/// How often a scoreboard is read again for its league mark. The board's league can change when
/// the user types another path; the mark rarely does otherwise.
const LEAGUE_MARK_RECHECK_MS: Millis = 30 * 60_000;

/// How many bracket records are asked for at a time. The playoff has 11, one for each game.
const BRACKET_READS: usize = 4;

/// A bracket record that did not come is asked for again after this long. One that came is not.
const BRACKET_RETRY_MS: Millis = 5 * 60_000;

/// How many reads of playoff brackets are out at a time. A real bracket needs up to about twenty.
const PLAYOFF_READS: usize = 4;

/// A read without an answer after this long is lost, and is asked for again.
const PLAYOFF_LOST_MS: Millis = 60_000;

/// How often a fight board is read while none of its cards is on or about to start. One answer is
/// five weeks of cards, about 125 KB for UFC, and most days have no card. ADR-018, see
/// docs/adrs/018-fight-cards.md.
const FIGHT_BOARD_REST_MS: Millis = 10 * 60_000;

/// From this long before a card starts its board is read in every round, so an early first bout is
/// seen at once. The pre-start gate opens on it (ez-035).
const FIGHT_CARD_NEAR_MS: Millis = 30 * 60_000;

/// A card further away than this is left off the slate, unless it is its promotion's next one.
const FIGHT_CARD_AHEAD_MS: Millis = 7 * DAY_MS;

/// From this long before it starts a card is one of the day's games, and a network that has it
/// counts as showing it ([`crate::fight::FightCard::today`]).
const FIGHT_CARD_TODAY_MS: Millis = 12 * 60 * 60_000;

/// A card that is over stays off a new slate when it started this long ago: it was last night's.
const FIGHT_CARD_OVER_MS: Millis = 12 * 60 * 60_000;

impl LivePoller {
    pub fn new(adapter: Box<dyn DataAdapter>, query: SlateQuery) -> Self {
        let health = DataHealth::new(match adapter.kind() {
            AdapterKind::Espn => "ESPN site API",
        });
        Self {
            adapter,
            planner: PollPlanner::new(BudgetConfig::default()),
            query,
            previous_day: None,
            looking_for: BTreeSet::new(),
            previous_boards: BTreeMap::new(),
            pregame_due: true,
            last_scoreboard_games: 0,
            scoreboard_counts: BTreeMap::new(),
            league_mark_checked: BTreeMap::new(),
            lead_board: None,
            power_plays_at: None,
            brackets_asked: BTreeMap::new(),
            playoffs_asked: BTreeMap::new(),
            health,
        }
    }

    pub fn kind(&self) -> AdapterKind {
        self.adapter.kind()
    }

    /// Teams from the league lists, including ones with no game on this date.
    pub fn catalog(&self) -> Vec<crate::model::CatalogTeam> {
        self.adapter.catalog()
    }

    /// How many teams the league lists hold so far (no copy).
    pub fn catalog_len(&self) -> usize {
        self.adapter.catalog_len()
    }

    /// ESPN summary for a non-football board. Football and close hockey games
    /// already get this body with plays.
    pub fn detail_request(&self, game_id: &str, sport: Sport) -> Option<crate::http::HttpRequest> {
        self.adapter.detail_request_for(game_id, sport)
    }

    /// Change the scoreboard and play-by-play intervals now (Settings → Timing). The next
    /// [`LivePoller::due`] plans with them; nothing is rebuilt.
    pub fn set_poll_intervals(&mut self, budget: &BudgetConfig) {
        self.planner.cfg.scoreboard_interval_ms = budget.scoreboard_interval_ms;
        self.planner.cfg.plays_interval_ms = budget.plays_interval_ms;
    }

    /// The intervals the planner uses now: (scoreboard, play-by-play) in ms.
    pub fn poll_intervals(&self) -> (u64, u64) {
        (
            self.planner.cfg.scoreboard_interval_ms,
            self.planner.cfg.plays_interval_ms,
        )
    }

    /// Requests to make now.
    pub fn due(&mut self, now: Millis, engine: &Engine) -> Vec<PollJob> {
        if !self.adapter.is_configured() || !self.health.can_poll(now) {
            return vec![];
        }
        let prios = engine.poll_priorities(now);
        // ESPN summary calls for a game on a tile go out twice as often as the play-by-play
        // setting. Other games keep that setting.
        self.planner.set_watched_plays_rate(2);
        let plan = self.planner.plan(now, &prios);
        let mut jobs = Vec::new();
        if plan.scoreboard {
            let mut reqs = self.adapter.scoreboard_requests(&self.query);
            reqs.retain(|(board, _)| wants_board(*board, now, engine));
            // A round with every board resting sends nothing, and the last one still counts.
            if let Some((board, _)) = reqs.first() {
                self.lead_board = Some(*board);
            }
            for (board, request) in reqs {
                jobs.push(PollJob {
                    target: PollTarget::Scoreboard(board),
                    request,
                });
            }
            jobs.extend(self.previous_day_jobs(engine));
        }
        for request in self.adapter.take_discovery(now) {
            let url = request.url.clone();
            jobs.push(PollJob {
                target: PollTarget::Discover(url),
                request,
            });
        }
        for (sport, request) in self.adapter.take_roster(now) {
            jobs.push(PollJob {
                target: PollTarget::Teams(sport),
                request,
            });
        }
        if self.pregame_due && self.last_scoreboard_games > 0 {
            if let Some(r) = self.adapter.pregame_request(&self.query) {
                jobs.push(PollJob {
                    target: PollTarget::Pregame,
                    request: r,
                });
            }
            self.pregame_due = false;
        }
        for g in plan.plays {
            let sport = engine.slate.game(&g).map(|gm| gm.sport).unwrap_or_default();
            // Hockey's summary is read for who is on the ice, which only counts in a close game.
            if sport == Sport::Hockey && !engine.close_hockey().any(|id| *id == g) {
                continue;
            }
            if let Some(r) = self.adapter.plays_request_for(&g, sport) {
                jobs.push(PollJob {
                    target: PollTarget::Plays(g),
                    request: r,
                });
            }
        }
        for g in plan.win_prob {
            if let Some(r) = self.adapter.win_prob_request(&g) {
                jobs.push(PollJob {
                    target: PollTarget::WinProb(g),
                    request: r,
                });
            }
        }
        jobs.extend(self.power_play_jobs(now, engine));
        jobs.extend(self.bracket_jobs(now, engine));
        jobs.extend(self.playoff_jobs(now, engine));
        jobs
    }

    /// What the playoff brackets the user opened still need. Nothing before one is opened, and
    /// nothing again until the next time. ADR-021, see docs/adrs/021-playoffs-for-every-sport.md.
    fn playoff_jobs(&mut self, now: Millis, engine: &Engine) -> Vec<PollJob> {
        self.playoffs_asked
            .retain(|_, at| now.saturating_sub(*at) < PLAYOFF_LOST_MS);
        let free = PLAYOFF_READS.saturating_sub(self.playoffs_asked.len());
        let jobs: Vec<PollJob> = engine
            .playoff_book()
            .unread()
            .filter(|ask| !self.playoffs_asked.contains_key(ask))
            .filter_map(|(sport, read)| {
                Some(PollJob {
                    request: self.adapter.playoff_request(sport, &read)?,
                    target: PollTarget::Playoffs(sport, read),
                })
            })
            .take(free)
            .collect();
        for job in &jobs {
            if let PollTarget::Playoffs(sport, read) = &job.target {
                self.playoffs_asked.insert((*sport, read.clone()), now);
            }
        }
        jobs
    }

    /// Where the games of an open bracket are in it. That does not change, so each game is read
    /// once. ADR-020, see docs/adrs/020-playoff-bracket.md.
    fn bracket_jobs(&mut self, now: Millis, engine: &Engine) -> Vec<PollJob> {
        let asked = &self.brackets_asked;
        let jobs: Vec<PollJob> = engine
            .bracket_book()
            .unread()
            .filter(|g| {
                asked
                    .get(&g.id)
                    .is_none_or(|at| now.saturating_sub(*at) >= BRACKET_RETRY_MS)
            })
            .filter_map(|g| {
                Some(PollJob {
                    target: PollTarget::Bracket(g.id.clone()),
                    request: self.adapter.bracket_request(&g.id, g.sport)?,
                })
            })
            .take(BRACKET_READS)
            .collect();
        for job in &jobs {
            if let PollTarget::Bracket(g) = &job.target {
                self.brackets_asked.insert(g.clone(), now);
            }
        }
        jobs
    }

    /// Hockey's board has no power play, and only a few games have their summary read. The flag is
    /// a small body, so it is asked for every game where one would count, as often as play-by-play.
    fn power_play_jobs(&mut self, now: Millis, engine: &Engine) -> Vec<PollJob> {
        let cfg = &self.planner.cfg;
        let asked = self.power_plays_at;
        if !cfg.plays_enabled
            || asked.is_some_and(|at| now.saturating_sub(at) < cfg.plays_interval_ms)
        {
            return vec![];
        }
        let jobs: Vec<PollJob> = engine
            .close_hockey()
            .filter_map(|g| {
                Some(PollJob {
                    target: PollTarget::PowerPlay(g.clone()),
                    request: self.adapter.power_play_request(g, Sport::Hockey)?,
                })
            })
            .collect();
        if !jobs.is_empty() {
            self.power_plays_at = Some(now);
        }
        jobs
    }

    /// Yesterday's boards to read in this scoreboard round.
    fn previous_day_jobs(&self, engine: &Engine) -> Vec<PollJob> {
        let Some(day) = &self.previous_day else {
            return vec![];
        };
        self.adapter
            .scoreboard_requests(&day.query)
            .into_iter()
            .filter(|(board, _)| self.wants_previous_day(*board, day, engine))
            .map(|(board, request)| PollJob {
                target: PollTarget::PreviousDay(board),
                request,
            })
            .collect()
    }

    fn wants_previous_day(&self, board: Board, day: &PreviousDay, engine: &Engine) -> bool {
        // A football board is a week and a fight board starts the day before, so today's request
        // still has last night's games.
        if board.sport.is_football() || board.sport == Sport::Mma {
            return false;
        }
        if day.early {
            return true;
        }
        match self.previous_boards.get(&board) {
            Some(read) if read.date == day.query.date => read.on,
            // Not read since midnight: the app was asleep or offline until after 06:00. Ask when a
            // game it was following is not on today's board.
            _ => {
                !self.looking_for.is_empty()
                    || engine
                        .slate
                        .games()
                        .any(|g| g.board() == board && is_on(g) && engine.slate.left_out(&g.id))
            }
        }
    }

    /// Feed a finished request back in: a body is parsed and applied, a failure goes to the feed
    /// health (which backs off polling and sets the status line). Returns a short, non-secret
    /// error for anything that went wrong.
    pub fn ingest_response(
        &mut self,
        engine: &mut Engine,
        now: Millis,
        target: &PollTarget,
        host: &str,
        response: Result<&str, &FetchFailure>,
    ) -> Result<(), String> {
        if let PollTarget::Discover(url) = target {
            return match response {
                Ok(body) => {
                    if self.adapter.learn_discovery(url, body) {
                        self.planner.request_scoreboard_now();
                    }
                    Ok(())
                }
                Err(_) => {
                    self.adapter.discovery_failed(now);
                    Ok(())
                }
            };
        }
        // A team list is not the scoreboard. A failure here must not mark the feed unhealthy
        // or clear a status the scoreboard already set.
        if let PollTarget::Teams(sport) = target {
            return match response {
                Ok(body) => {
                    if !self.adapter.learn_roster(*sport, body) {
                        self.adapter.roster_failed(*sport, now);
                    }
                    Ok(())
                }
                Err(_) => {
                    self.adapter.roster_failed(*sport, now);
                    Ok(())
                }
            };
        }
        // An extra from another host. Without it the summary still tells for the games that matter
        // most, so a failure is quiet. Only a rate limit counts.
        if let PollTarget::PowerPlay(g) = target {
            match response {
                Ok(body) => {
                    if let Some(on) = self.adapter.parse_power_play(body) {
                        engine.ingest_power_play(now, g, on);
                    }
                }
                Err(f @ FetchFailure::RateLimited { .. }) => {
                    self.health.record_failure(now, f, false);
                }
                Err(_) => {}
            }
            return Ok(());
        }
        // An extra too. Without it the bracket is worked out from the seeds.
        if let PollTarget::Bracket(g) = target {
            match response {
                Ok(body) => {
                    if let Some(spot) = self.adapter.parse_bracket_spot(body) {
                        engine.learn_bracket_spot(g, spot);
                    }
                }
                Err(f @ FetchFailure::RateLimited { .. }) => {
                    self.health.record_failure(now, f, false);
                }
                Err(_) => {}
            }
            return Ok(());
        }
        // Extras as well. The bracket's own page says when one did not come.
        if let PollTarget::Playoffs(sport, read) = target {
            self.playoffs_asked.remove(&(*sport, read.clone()));
            if let Err(f @ FetchFailure::RateLimited { .. }) = response {
                self.health.record_failure(now, f, false);
            }
            let answer = response
                .ok()
                .and_then(|body| self.adapter.parse_playoffs(*sport, read, body).ok());
            engine.learn_playoffs(now, *sport, read.clone(), answer);
            return Ok(());
        }
        // Yesterday's board is an extra. A failure here must not mark the feed unhealthy, and an
        // answer must not clear a status today's boards set. Only a rate limit counts: the host
        // asked for fewer requests.
        if matches!(target, PollTarget::PreviousDay(_)) {
            return match response {
                Ok(body) => {
                    self.ingest(engine, now, target, body)
                        .map_err(|_| unreadable(host))?;
                    if still_playing(engine) {
                        self.health.set_empty_slate(false);
                    }
                    Ok(())
                }
                Err(f) => {
                    if matches!(f, FetchFailure::RateLimited { .. }) {
                        self.health.record_failure(now, f, false);
                    }
                    Err(f.to_string())
                }
            };
        }
        // Whichever board leads the round, not a fixed one: with favourites set, the college
        // board may not be polled at all.
        let primary = matches!(target, PollTarget::Scoreboard(b) if Some(*b) == self.lead_board);
        match response {
            Err(f) => {
                self.health.record_failure(now, f, primary);
                Err(f.to_string())
            }
            Ok(body) => match self.ingest(engine, now, target, body) {
                Ok(()) => {
                    self.health.record_ok(now);
                    if matches!(target, PollTarget::Scoreboard(_)) {
                        // The total over every board, so one sport's empty day doesn't say
                        // there are no games. A game from last night can still be on.
                        self.health.set_empty_slate(
                            self.last_scoreboard_games == 0 && !still_playing(engine),
                        );
                    }
                    Ok(())
                }
                Err(e) => {
                    if primary {
                        // A cut-off body is a dropped download, not a document the adapter rejected.
                        if e.incomplete_json() {
                            self.health.record_failure(
                                now,
                                &FetchFailure::Offline {
                                    host: host.to_string(),
                                },
                                true,
                            );
                        } else {
                            self.health.record_parse_failure(now, host);
                        }
                    }
                    // The parse error can quote the body; keep it out of messages.
                    let _ = e;
                    Err(unreadable(host))
                }
            },
        }
    }

    fn parse_board(&self, body: &str, board: Board) -> Result<Vec<Game>, DataError> {
        let mut games = self.adapter.parse_scoreboard_for(body, board.sport)?;
        for g in &mut games {
            g.sport = board.sport;
        }
        Ok(games)
    }

    /// Parse a response body and feed it to the engine.
    pub fn ingest(
        &mut self,
        engine: &mut Engine,
        now: Millis,
        target: &PollTarget,
        body: &str,
    ) -> Result<(), DataError> {
        match target {
            PollTarget::Scoreboard(board) => {
                let mut games = self.parse_board(body, *board)?;
                let mut n = games.len();
                if board.sport == Sport::Mma {
                    keep_cards(&mut games, now, engine);
                    // A card next week is not one of today's games.
                    n = games.iter().filter(|g| fight_card_near(g, now)).count();
                }
                engine.ingest_scoreboard(now, games);
                engine.note_board(*board, now);
                self.scoreboard_counts.insert(*board, n);
                let due = self
                    .league_mark_checked
                    .get(board)
                    .is_none_or(|at| now.saturating_sub(*at) >= LEAGUE_MARK_RECHECK_MS);
                // One mark a sport. UFC's stands for MMA.
                if due && board.promotion != Some(Promotion::Pfl) {
                    self.league_mark_checked.insert(*board, now);
                    if let Some(mark) = self.adapter.parse_league_mark(body, board.sport) {
                        engine.learn_league_mark(mark);
                    }
                }
                self.last_scoreboard_games = self.scoreboard_counts.values().sum();
            }
            PollTarget::PreviousDay(board) => {
                let mut games = self.parse_board(body, *board)?;
                self.previous_boards.insert(
                    *board,
                    PreviousBoard {
                        date: self
                            .previous_day
                            .as_ref()
                            .and_then(|d| d.query.date.clone()),
                        on: games.iter().any(is_on),
                    },
                );
                // Only what is still to finish, and how the games already here ended. An app opened
                // after midnight must not fill up with last night's finals.
                games.retain(|g| {
                    is_on(g)
                        || g.status == GameStatus::Scheduled
                        || engine.slate.game(&g.id).is_some()
                        || self.looking_for.contains(&g.id)
                });
                engine.ingest_scoreboard(now, games);
            }
            PollTarget::Pregame => {
                let rows = self.adapter.parse_pregame(body)?;
                engine.slate.apply_pregame(&rows);
            }
            // Read in `ingest_response`.
            PollTarget::PowerPlay(_) | PollTarget::Bracket(_) | PollTarget::Playoffs(..) => {}
            PollTarget::Plays(g) => {
                let sport = engine.slate.game(g).map(|gm| gm.sport).unwrap_or_default();
                let up = self.adapter.parse_plays_for(g, sport, body)?;
                engine.ingest_plays(now, g, up);
            }
            PollTarget::WinProb(g) => {
                let pts = self.adapter.parse_win_prob(g, body)?;
                engine.ingest_win_probs(g, &pts);
            }
            PollTarget::Discover(url) => {
                if self.adapter.learn_discovery(url, body) {
                    self.planner.request_scoreboard_now();
                }
            }
            PollTarget::Teams(sport) => {
                if !self.adapter.learn_roster(*sport, body) {
                    self.adapter.roster_failed(*sport, now);
                }
            }
        }
        Ok(())
    }
}

/// The message for a body the adapter rejected. It names the host and never quotes the body.
fn unreadable(host: &str) -> String {
    format!("{host} sent a response EndZone couldn't read")
}

/// The board is read in this round. All are, except a fight board that is resting
/// ([`FIGHT_BOARD_REST_MS`]).
fn wants_board(board: Board, now: Millis, engine: &Engine) -> bool {
    let Some(read) = engine.slate.board_read_at(board) else {
        return true;
    };
    board.sport != Sport::Mma
        || now.saturating_sub(read) >= FIGHT_BOARD_REST_MS
        || engine
            .slate
            .games()
            .any(|g| g.board() == board && fight_card_near(g, now) && !engine.slate.left_out(&g.id))
}

/// The card is on, or it starts within `ahead`, or it should have started by now.
fn fight_card_within(g: &Game, now: Millis, ahead: Millis) -> bool {
    match g.status {
        GameStatus::Final | GameStatus::Postponed => false,
        GameStatus::Scheduled => g
            .starts_at
            .is_some_and(|at| at <= now.saturating_add(ahead)),
        _ => true,
    }
}

fn fight_card_near(g: &Game, now: Millis) -> bool {
    fight_card_within(g, now, FIGHT_CARD_NEAR_MS)
}

/// The cards of a fight board that go on the slate. The board has five weeks of them, and it starts
/// yesterday: what is on, what is left of the week, each promotion's next card however far away,
/// and a card that ended today. One that is on the slate already stays until it is pruned. Marks the
/// ones that are on today.
fn keep_cards(games: &mut Vec<Game>, now: Millis, engine: &Engine) {
    let next = games
        .iter()
        .filter(|g| g.status == GameStatus::Scheduled)
        .map(|g| (g.starts_at.unwrap_or(Millis::MAX), &g.id))
        .filter(|(at, _)| *at > now)
        .min()
        .map(|(_, id)| id.clone());
    games.retain(|g| {
        if engine.slate.game(&g.id).is_some() || next.as_ref() == Some(&g.id) {
            return true;
        }
        let Some(at) = g.starts_at else {
            return is_on(g);
        };
        match g.status {
            GameStatus::Scheduled | GameStatus::Postponed => at <= now + FIGHT_CARD_AHEAD_MS,
            GameStatus::Final => now.saturating_sub(at) < FIGHT_CARD_OVER_MS,
            _ => true,
        }
    });
    for g in games {
        let today = fight_card_within(g, now, FIGHT_CARD_TODAY_MS);
        if let Some(card) = g.fight_card.as_deref_mut() {
            card.today = today;
        }
    }
}

/// A game is on, by a board that still has it.
fn still_playing(engine: &Engine) -> bool {
    engine
        .slate
        .games()
        .any(|g| is_on(g) && !engine.slate.off_board(&g.id))
}

const DAY_MS: u64 = 86_400_000;

/// Civil date (UTC) for a Unix time in ms: `(year, month, day)`. Pure arithmetic so the core
/// never reads the clock; the shell passes the time in.
pub fn civil_date(unix_ms: u64) -> (i32, u32, u32) {
    // Howard Hinnant's days-from-civil inverse.
    let z = (unix_ms / 86_400_000) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = (yoe + era * 400) as i32 + i32::from(m <= 2);
    (y, m, d)
}

/// Slate query for "today" (season year rolls over in February; week left to the API).
/// `offset_secs` is local time minus UTC (US Mountain in winter is −7 hours).
pub fn slate_query_at(unix_ms: u64, offset_secs: i64) -> SlateQuery {
    slate_query_for(local_ms(unix_ms, offset_secs))
}

/// The day before [`slate_query_at`]'s, for [`LivePoller::previous_day`].
pub fn previous_day_at(unix_ms: u64, offset_secs: i64) -> PreviousDay {
    let local = local_ms(unix_ms, offset_secs);
    PreviousDay {
        query: slate_query_for(local.saturating_sub(DAY_MS)),
        early: local % DAY_MS < PREVIOUS_DAY_UNTIL_MS,
    }
}

/// Unix time moved by the local offset, so UTC arithmetic gives the local date and time of day.
fn local_ms(unix_ms: u64, offset_secs: i64) -> u64 {
    let shifted = (unix_ms as i64).saturating_add(offset_secs.saturating_mul(1000));
    shifted.max(0) as u64
}

pub fn slate_query_for(unix_ms: u64) -> SlateQuery {
    let (y, m, d) = civil_date(unix_ms);
    let season = if m <= 2 { y - 1 } else { y };
    SlateQuery {
        year: season.clamp(2000, 2100) as u16,
        week: None,
        date: Some(format!("{y:04}{m:02}{d:02}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::espn::EspnAdapter;
    use crate::engine::EngineMode;
    use crate::model::SourceKind;

    fn session_with(n: usize) -> Session {
        let mut s = Session::default();
        for i in 0..n {
            let id = s
                .sources
                .add_stream_url(&format!("https://stream.example.org/{i}.m3u8"), None)
                .unwrap()
                .id
                .clone();
            s.assign_next(&id).unwrap();
        }
        s
    }

    #[test]
    fn commercial_detection_follows_the_source() {
        let mut s = session_with(1);
        assert!(!s.sources.sources[0].breaks_off);
        assert!(!s.tiles[0].breaks_off);
        s.set_breaks_off(0, true);
        assert!(s.sources.sources[0].breaks_off);
        assert!(s.tiles[0].breaks_off);
        let raw = serde_json::to_string(&s).unwrap();
        let loaded: Session = serde_json::from_str(&raw).unwrap();
        assert!(loaded.sources.sources[0].breaks_off);
        assert!(loaded.tiles[0].breaks_off);
    }

    #[test]
    fn prefs_default_matches_the_ui_defaults() {
        let v = serde_json::to_value(Prefs::default()).unwrap();
        assert_eq!(v["dataAdapter"], "demo");
        assert!(v.get("breakPresentation").is_none());
        assert_eq!(v["masterVolume"], 100);
        assert_eq!(v["masterMuted"], false);
        assert_eq!(v["keepAwake"], true);
        assert_eq!(v["featuredBreakPolicy"], "swap_to_next_best");
        assert_eq!(v["pinMode"], "pause_for_tile");
        assert_eq!(v["directorMargin"], 12.0);
        assert_eq!(v["autoLayoutSettleMs"], 8_000);
        assert_eq!(v["autoLayoutFocus"], true);
        assert_eq!(v["directorStickiness"], 10.0);
        assert!((v["highlightDiscount"].as_f64().unwrap() - 0.55).abs() < 1e-6);
        assert_eq!(v["directorLookahead"], true);
        assert_eq!(v["favoriteMustFeature"], false);
        for gone in ["sensitivity", "minDwellS", "redZoneLock"] {
            assert!(v.get(gone).is_none(), "{gone}");
        }
        assert_eq!(v["espnPersonalUseAck"], false);
        assert!(v.get("cfbdKey").is_none());
    }

    #[test]
    fn keep_awake_is_on_until_it_is_turned_off() {
        // A settings file from before ez-055 has no key.
        let old: Prefs = serde_json::from_value(serde_json::json!({ "masterVolume": 40 })).unwrap();
        assert!(old.keep_awake);
        let off = old
            .patched(&serde_json::json!({ "keepAwake": false }))
            .unwrap();
        assert!(!off.keep_awake);
        let back: Prefs = serde_json::from_value(serde_json::to_value(&off).unwrap()).unwrap();
        assert!(!back.keep_awake && back.master_volume == 40);
    }

    #[test]
    fn auto_focus_is_on_until_it_is_turned_off_and_reaches_the_director() {
        // A settings file from before ez-080 has no key.
        let old: Prefs = serde_json::from_value(serde_json::json!({ "masterVolume": 40 })).unwrap();
        assert!(old.auto_layout_focus);
        assert!(old.engine_config().director.auto_layout.focus.enabled);
        let off = old
            .patched(&serde_json::json!({ "autoLayoutFocus": false }))
            .unwrap();
        let back: Prefs = serde_json::from_value(serde_json::to_value(&off).unwrap()).unwrap();
        assert!(!back.auto_layout_focus && back.master_volume == 40);
        let focus = back.engine_config().director.auto_layout.focus;
        assert!(!focus.enabled);
        assert_eq!(
            focus.enter_lead,
            EngineConfig::default()
                .director
                .auto_layout
                .focus
                .enter_lead,
            "the thresholds keep their defaults"
        );
    }

    #[test]
    fn settings_from_the_old_tv_mode_still_load() {
        // ez-002 stored a TV switch, a text size and a tile cap. They are gone; a settings file
        // that still has them loads, and the other prefs survive.
        let old: Prefs = serde_json::from_value(serde_json::json!({
            "tvMode": "on", "textSize": "larger", "tvTileCap": 4, "masterVolume": 40
        }))
        .unwrap();
        assert_eq!(old.master_volume, 40);
        let v = serde_json::to_value(&old).unwrap();
        for k in ["tvMode", "textSize", "tvTileCap"] {
            assert!(v.get(k).is_none(), "{k}");
        }
    }

    #[test]
    fn patch_merges_ignores_hints_and_clamps() {
        let p = Prefs::default()
            .patched(&serde_json::json!({
                "directorMargin": 99, "directorStickiness": -4, "highlightDiscount": 0.0,
                "sensitivity": 11, "minDwellS": 1, "breakPresentation": "collapse",
                "masterVolume": 250, "masterMuted": true,
                "youtubeKeyHint": "set (…zzzz)", "unknownKey": true,
                "newsFeeds": [{"label": "Mine", "url": "https://news.example.org/rss"},
                              {"label": "Bad", "url": "file:///etc/passwd"}],
                "clipSources": [{"id": "PLabc_123", "label": " Mine\n"}, {"id": "bad id!"},
                                {"id": "PLabc_123", "enabled": false}],
                "savedAddons": [
                    {"name": " Example Events ", "url": "https://addons.example.net/events/manifest.json"},
                    {"name": "Again", "url": "https://addons.example.net/events/manifest.json"},
                    {"name": "Bad", "url": "https://addons.example.net/not-a-manifest"}
                ]
            }))
            .unwrap();
        assert_eq!(p.director_margin, 40.0);
        assert_eq!(p.director_stickiness, 0.0);
        assert_eq!(p.highlight_discount, 0.1);
        let v = serde_json::to_value(&p).unwrap();
        for gone in ["breakPresentation", "sensitivity", "minDwellS"] {
            assert!(v.get(gone).is_none(), "{gone}");
        }
        assert_eq!(p.master_volume, 100, "volume clamps to 0-100");
        assert!(p.master_muted);
        assert_eq!(p.news_feeds.iter().filter(|f| !f.builtin).count(), 1);
        assert_eq!(p.clip_sources.len(), 1, "usable ids only, once each");
        assert_eq!(p.clip_sources[0].id, "PLabc_123");
        assert_eq!(p.clip_sources[0].label, "Mine");
        assert!(p.clip_sources[0].enabled, "on unless it says otherwise");
        assert_eq!(p.saved_addons.len(), 1);
        assert_eq!(p.saved_addons[0].name, "Example Events");
        assert_eq!(
            p.saved_addons[0].url,
            "https://addons.example.net/events/manifest.json"
        );
    }

    fn loaded(v: serde_json::Value) -> Prefs {
        let mut p: Prefs = serde_json::from_value(v).unwrap();
        p.sanitize();
        p
    }

    #[test]
    fn a_new_install_and_an_old_empty_list_start_with_the_default_clip_channels() {
        let defaults = crate::clips::default_sources();
        assert_eq!(Prefs::default().clip_sources, defaults);
        // What every settings file saved before ez-028 holds when no playlist was added.
        let p = loaded(serde_json::json!({"clipPlaylists": [], "masterVolume": 40}));
        assert_eq!(p.clip_sources, defaults);
        assert!(p.clip_sources.iter().all(|c| !c.label.is_empty()));
    }

    #[test]
    fn old_clip_playlists_are_carried_over_alone_and_an_emptied_list_stays_empty() {
        let p = loaded(serde_json::json!({
            "clipPlaylists": [" PLfictional-one ", "UUWJ2lWNubArHWmf3FIHbfcQ", "bad id!"]
        }));
        let rows: Vec<(&str, &str)> = p
            .clip_sources
            .iter()
            .map(|c| (c.id.as_str(), c.label.as_str()))
            .collect();
        assert_eq!(
            rows,
            [("PLfictional-one", ""), ("UCWJ2lWNubArHWmf3FIHbfcQ", "NBA")]
        );
        // The next save has the new key only, and reads back the same.
        let v = serde_json::to_value(&p).unwrap();
        assert!(v.get("clipPlaylists").is_none());
        assert_eq!(loaded(v), p);

        let none = p.patched(&serde_json::json!({"clipSources": []})).unwrap();
        assert!(none.clip_sources.is_empty());
        assert!(loaded(serde_json::to_value(&none).unwrap())
            .clip_sources
            .is_empty());
    }

    #[test]
    fn a_stored_collapse_presentation_loads_as_the_default() {
        for stored in ["collapse", "dim"] {
            let p: Prefs = serde_json::from_value(serde_json::json!({
                "directorMargin": 16, "breakPresentation": stored, "masterVolume": 35
            }))
            .expect("an old break presentation is not an error");
            assert_eq!(p.director_margin, 16.0, "the rest of the prefs survive");
            assert_eq!(p.master_volume, 35);
            assert!(!p.master_muted);
            let v = serde_json::to_value(&p).unwrap();
            assert!(v.get("breakPresentation").is_none());
        }
        let p: Prefs = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!((p.master_volume, p.master_muted), (100, false));
    }

    #[test]
    fn old_settings_with_spoiler_free_load_and_drop_the_flag() {
        let mut original = serde_json::to_value(Prefs::default()).unwrap();
        original["masterVolume"] = serde_json::json!(42);
        let mut stored = original.clone();
        stored["spoilerFree"] = serde_json::json!(true);
        let loaded: Prefs = serde_json::from_value(stored).unwrap();
        let out = serde_json::to_value(&loaded).unwrap();
        assert!(out.get("spoilerFree").is_none());
        assert_eq!(out, original);

        use crate::director::caption::{build, CaptionFacts};
        use crate::director::situations::SituationEval;
        use crate::director::{ContentType, Reason};
        use crate::model::test_support::game;
        let mut g = game("g");
        g.away_score = 17;
        g.home_score = 20;
        let eval = SituationEval::default();
        let cap = build(
            Reason::BestAvailable,
            &CaptionFacts {
                game: &g,
                eval: &eval,
                content: ContentType::LiveGameplay,
                coming_up: false,
                favorite: false,
                feed_wp: None,
                swing: None,
                biggest_swing: false,
                hitless: None,
            },
        );
        assert!(
            cap.headline.contains("17") && cap.headline.contains("20"),
            "{}",
            cap.headline
        );
    }

    #[test]
    fn news_prefs_defaults() {
        let mut p = Prefs::default();
        assert!(p.news_on_live && p.news_fill_tiles && !p.news_images_on_metered);
        p.sanitize();
        assert_eq!(p.news_feeds.len(), crate::news::BUILTIN_FEEDS.len());
        assert!(p.news_feeds.iter().all(|f| f.builtin));
        for row in crate::news::BUILTIN_FEEDS {
            let saved = p.news_feeds.iter().find(|f| f.id == row.id).unwrap();
            assert_eq!(saved.enabled, row.default_enabled, "{}", row.id);
        }
    }

    #[test]
    fn builtin_feeds_append_when_missing_and_unknown_ids_drop() {
        let mut p = Prefs {
            news_feeds: vec![NewsFeedPref {
                id: "not-a-feed".into(),
                builtin: true,
                enabled: true,
                ..NewsFeedPref::default()
            }],
            ..Prefs::default()
        };
        p.sanitize();
        assert!(p.news_feeds.iter().all(|f| f.id != "not-a-feed"));
        assert_eq!(p.news_feeds.len(), crate::news::BUILTIN_FEEDS.len());
    }

    #[test]
    fn old_label_url_feed_migrates_and_merges_into_builtin() {
        let mut p = Prefs {
            news_feeds: vec![NewsFeedPref {
                label: "Yahoo".into(),
                url: format!("https://sports.yahoo.com{}", "/college-football/rss.xml"),
                enabled: false,
                ..NewsFeedPref::default()
            }],
            ..Prefs::default()
        };
        p.sanitize();
        assert_eq!(p.news_feeds[0].id, "yahoo-cfb");
        assert!(p.news_feeds[0].builtin);
        assert!(!p.news_feeds[0].enabled);
        assert_eq!(
            p.news_feeds[0].url,
            crate::news::by_id("yahoo-cfb").unwrap().url
        );
        assert_eq!(
            p.news_feeds.iter().filter(|f| f.id == "yahoo-cfb").count(),
            1
        );
        assert_eq!(p.news_feeds.iter().filter(|f| !f.builtin).count(), 0);
    }

    #[test]
    fn builtin_url_is_never_taken_from_prefs() {
        let mut p = Prefs {
            news_feeds: vec![NewsFeedPref {
                id: "espn-ncf".into(),
                label: "Nope".into(),
                url: "https://evil.example.org/stolen".into(),
                builtin: true,
                enabled: false,
                ..NewsFeedPref::default()
            }],
            ..Prefs::default()
        };
        p.sanitize();
        let row = p.news_feeds.iter().find(|f| f.id == "espn-ncf").unwrap();
        assert_eq!(row.url, crate::news::by_id("espn-ncf").unwrap().url);
        assert_eq!(row.label, "ESPN College Football");
        assert!(!row.enabled);
        assert_ne!(row.url, "https://evil.example.org/stolen");
    }

    #[test]
    fn max_feeds_counts_user_feeds_only() {
        let mut p = Prefs {
            news_feeds: (0..25)
                .map(|i| NewsFeedPref {
                    label: format!("F{i}"),
                    url: format!("https://news.example.org/rss/{i}"),
                    ..NewsFeedPref::default()
                })
                .collect(),
            ..Prefs::default()
        };
        p.sanitize();
        assert_eq!(p.news_feeds.iter().filter(|f| !f.builtin).count(), 20);
        assert_eq!(
            p.news_feeds.iter().filter(|f| f.builtin).count(),
            crate::news::BUILTIN_FEEDS.len()
        );
    }

    #[test]
    fn master_volume_stays_out_of_the_engine() {
        let p = Prefs::default()
            .patched(&serde_json::json!({"masterVolume": 20, "masterMuted": true}))
            .unwrap();
        assert_eq!(p.engine_config(), Prefs::default().engine_config());
    }

    #[test]
    fn espn_needs_the_personal_use_ack() {
        let err = Prefs::default()
            .patched(&serde_json::json!({"dataAdapter": "espn"}))
            .unwrap_err();
        assert_eq!(err, PrefsError::EspnNotAcknowledged);
        let ok = Prefs::default()
            .patched(&serde_json::json!({"dataAdapter": "espn", "espnPersonalUseAck": true}))
            .unwrap();
        assert_eq!(ok.live_adapter(), Some(AdapterKind::Espn));
        // Withdrawing the ack turns it back off.
        let off = ok
            .patched(&serde_json::json!({"espnPersonalUseAck": false}))
            .unwrap_err();
        assert_eq!(off, PrefsError::EspnNotAcknowledged);
    }

    #[test]
    fn favorite_sport_ids_match_the_ui_list() {
        let ui = include_str!("../../../src/lib/favorites.ts");
        let ids: Vec<&str> = ui
            .lines()
            .filter_map(|line| {
                let line = line.trim();
                let rest = line.strip_prefix("{ id: '")?;
                rest.split('\'').next()
            })
            .collect();
        assert_eq!(ids, FAVORITE_SPORTS);
    }

    fn rated(id: &str, sport: &str, multiplier: f32) -> TeamMultiplierPref {
        TeamMultiplierPref {
            id: id.into(),
            name: format!("Team {id}"),
            abbr: id.to_uppercase(),
            sport: sport.into(),
            multiplier,
        }
    }

    #[test]
    fn settings_from_before_the_multipliers_load_at_1x() {
        // ez-085: no keys in the file, and the director's config is the one it was.
        let old: Prefs = serde_json::from_value(serde_json::json!({
            "masterVolume": 40, "favoriteSports": ["hockey"]
        }))
        .unwrap();
        assert!(old.sport_multipliers.is_empty() && old.team_multipliers.is_empty());
        let d = old.engine_config().director;
        assert_eq!(d.multipliers, MultiplierConfig::default());
        assert_eq!(d.multipliers.for_game(Sport::Hockey, ["a", "b"]), 1.0);
    }

    #[test]
    fn multipliers_are_clamped_and_what_cannot_be_used_is_dropped() {
        let mut p = Prefs {
            sport_multipliers: [
                ("hockey", 2.5),
                ("baseball", 9.0),
                ("soccer", -1.0),
                ("mma", f32::NAN),
                ("pro_football", 1.0),
                ("softball", 2.0),
                ("made_up", 2.0),
            ]
            .map(|(id, m)| (id.to_string(), m))
            .into(),
            team_multipliers: vec![
                rated(" t1 ", "hockey", 2.0),
                rated("t1", "hockey", 0.5),
                rated("t1", "baseball", 7.0),
                rated("t2", "hockey", 1.0),
                rated("t3", "softball", 2.0),
                rated("", "hockey", 2.0),
                TeamMultiplierPref {
                    name: String::new(),
                    ..rated("t4", "soccer", 0.0)
                },
            ],
            ..Prefs::default()
        };
        p.sanitize();
        // Out of range is clamped. 1x is no entry, and a sport the director can't score has none.
        let sports: Vec<(&str, f32)> = p
            .sport_multipliers
            .iter()
            .map(|(id, m)| (id.as_str(), *m))
            .collect();
        assert_eq!(
            sports,
            vec![("baseball", 3.0), ("hockey", 2.5), ("soccer", 0.0)]
        );
        // The first of two rows for a team stays, and a team at 1x stays in the list.
        let teams: Vec<(&str, &str, f32)> = p
            .team_multipliers
            .iter()
            .map(|t| (t.sport.as_str(), t.id.as_str(), t.multiplier))
            .collect();
        assert_eq!(
            teams,
            vec![
                ("hockey", "t1", 2.0),
                ("baseball", "t1", 3.0),
                ("hockey", "t2", 1.0),
                ("soccer", "t4", 0.0)
            ]
        );
        assert_eq!(p.team_multipliers[3].name, "T4");
        // They reach the director, keyed like the favorites.
        let m = p.engine_config().director.multipliers;
        assert_eq!(m.for_game(Sport::Hockey, ["t1", "x"]), 5.0);
        assert_eq!(m.for_game(Sport::Baseball, ["x", "t1"]), 9.0);
        assert_eq!(m.for_game(Sport::Hockey, ["t2", "x"]), 2.5);
        assert_eq!(m.for_game(Sport::ProFootball, ["t1", "x"]), 1.0);

        let mut many = Prefs {
            team_multipliers: (0..60)
                .map(|i| rated(&format!("n{i}"), "hockey", 2.0))
                .collect(),
            ..Prefs::default()
        };
        many.sanitize();
        assert_eq!(many.team_multipliers.len(), MAX_TEAM_MULTIPLIERS);
    }

    #[test]
    fn a_damaged_multiplier_drops_itself_and_nothing_else() {
        let p: Prefs = serde_json::from_value(serde_json::json!({
            "masterVolume": 40,
            "sportMultipliers": { "hockey": "lots", "baseball": 2, "soccer": null },
            "teamMultipliers": [
                { "id": "t1", "sport": "hockey", "multiplier": "x" },
                { "id": "t2", "sport": "hockey", "multiplier": 0.5 },
                7
            ]
        }))
        .unwrap();
        assert_eq!(p.master_volume, 40);
        assert_eq!(p.sport_multipliers.len(), 1);
        assert_eq!(p.sport_multipliers["baseball"], 2.0);
        assert_eq!(p.team_multipliers.len(), 1);
        for bad in [
            serde_json::json!(3),
            serde_json::json!("x"),
            serde_json::json!(null),
        ] {
            let p: Prefs = serde_json::from_value(serde_json::json!({
                "masterVolume": 40, "sportMultipliers": bad, "teamMultipliers": bad
            }))
            .unwrap();
            assert_eq!(p.master_volume, 40);
            assert!(p.sport_multipliers.is_empty() && p.team_multipliers.is_empty());
        }
    }

    #[test]
    fn the_multiplier_controls_reset_through_a_patch() {
        let set = Prefs::default()
            .patched(&serde_json::json!({
                "sportMultipliers": { "hockey": 2, "baseball": 0 },
                "teamMultipliers": [{ "id": "t1", "name": "Lakeshire", "abbr": "LKS",
                    "sport": "hockey", "multiplier": 1.25 }]
            }))
            .unwrap();
        assert_eq!(set.sport_multipliers.len(), 2);
        assert_eq!(set.team_multipliers[0].multiplier, 1.25);
        // The patch replaces the map, so a sport put back to 1x is gone from it.
        let one = set
            .patched(&serde_json::json!({ "sportMultipliers": { "baseball": 0 } }))
            .unwrap();
        assert_eq!(one.sport_multipliers.len(), 1);
        assert_eq!(one.team_multipliers, set.team_multipliers);
        let reset = set
            .patched(&serde_json::json!({ "sportMultipliers": {}, "teamMultipliers": [] }))
            .unwrap();
        let untouched = Prefs::default().patched(&serde_json::json!({}));
        assert_eq!(reset, untouched.unwrap());
    }

    #[test]
    fn the_slate_date_follows_the_local_offset() {
        // 2026-11-16 01:30 UTC is still the 15th in a zone seven hours behind.
        let q = slate_query_at(1_794_792_600_000, -7 * 3600);
        assert_eq!(q.date.as_deref(), Some("20261115"));
        let next = slate_query_at(1_794_792_600_000, 0);
        assert_eq!(next.date.as_deref(), Some("20261116"));
    }

    #[test]
    fn a_retired_cfbd_choice_loads_as_demo() {
        // CollegeFootballData was removed (ez-008). A settings file that still picks it loads,
        // runs the demo, and keeps the user's other prefs.
        let old: Prefs = serde_json::from_value(serde_json::json!({
            "dataAdapter": "cfbd", "cfbdKeyHint": "set (…zzzz)", "masterVolume": 40
        }))
        .unwrap();
        assert_eq!(old.data_adapter, DataAdapterId::Demo);
        assert_eq!(old.live_adapter(), None);
        assert_eq!(old.master_volume, 40);
        let v = serde_json::to_value(&old).unwrap();
        assert_eq!(v["dataAdapter"], "demo");
        assert!(v.get("cfbdKeyHint").is_none());
        assert_eq!(Prefs::default().live_adapter(), None);
    }

    #[test]
    fn favorites_keep_known_sports_and_drop_blank_teams() {
        let mut p = Prefs {
            favorite_sports: vec![
                "hockey".into(),
                "not-a-sport".into(),
                "hockey".into(),
                "baseball".into(),
            ],
            favorite_teams: vec![
                FavoriteTeam {
                    id: "  t1 ".into(),
                    name: "  Lakeshire ".into(),
                    abbr: "LKS".into(),
                    sport: "hockey".into(),
                },
                FavoriteTeam {
                    id: "t1".into(),
                    name: "Duplicate".into(),
                    abbr: "DUP".into(),
                    sport: "hockey".into(),
                },
                FavoriteTeam {
                    id: " ".into(),
                    name: "Blank".into(),
                    abbr: String::new(),
                    sport: "hockey".into(),
                },
                FavoriteTeam {
                    id: "t2".into(),
                    name: "Ember Ridge".into(),
                    abbr: "ER".into(),
                    sport: "made-up-league".into(),
                },
                FavoriteTeam {
                    id: "t1".into(),
                    name: "Same number, other sport".into(),
                    abbr: "PF".into(),
                    sport: "pro_football".into(),
                },
                FavoriteTeam {
                    id: "\u{7} t3".into(),
                    name: "Coldwater Tech".into(),
                    abbr: "CWT".into(),
                    sport: "hockey".into(),
                },
            ],
            ..Prefs::default()
        };
        p.sanitize();
        assert_eq!(
            p.favorite_sports,
            vec!["hockey".to_string(), "baseball".into()]
        );
        assert_eq!(p.favorite_teams.len(), 4);
        assert_eq!(p.favorite_teams[0].id, "t1");
        assert_eq!(p.favorite_teams[0].sport, "hockey");
        assert_eq!(p.favorite_teams[0].name, "Lakeshire");
        assert_eq!(p.favorite_teams[1].sport, "");
        assert_eq!(p.favorite_teams[2].sport, "pro_football");
        assert_eq!(p.favorite_teams[2].id, "t1");
        assert_eq!(p.favorite_teams[3].id, "t3");
        // Favorites reach the director, keyed by sport; a team with no sport gives no bonus.
        let d = p.engine_config().director;
        let keys: Vec<&str> = d.favorite_teams.iter().map(|f| f.key.as_str()).collect();
        assert_eq!(keys, vec!["hockey:t1", "pro_football:t1", "hockey:t3"]);
        assert_eq!(d.favorite_sports, vec![Sport::Hockey, Sport::Baseball]);
    }

    #[test]
    fn the_first_favorite_sport_is_primary_and_order_is_kept() {
        let mut p = Prefs {
            favorite_sports: vec![
                "baseball".into(),
                "womens_college_basketball".into(),
                "hockey".into(),
            ],
            ..Prefs::default()
        };
        p.sanitize();
        assert_eq!(
            p.favorite_sports,
            vec![
                "baseball".to_string(),
                "womens_college_basketball".into(),
                "hockey".into()
            ]
        );
        let d = p.engine_config().director;
        // A sport the engine does not score yet is skipped.
        assert_eq!(d.favorite_sports, vec![Sport::Baseball, Sport::Hockey]);
        assert_eq!(d.sport_weight(Sport::Baseball), 1.3);
        assert_eq!(d.sport_weight(Sport::Hockey), 1.15);
    }

    #[test]
    fn college_basketball_and_soccer_are_scored_sports_with_their_own_boards() {
        assert_eq!(
            sport_for_favorite("college_basketball"),
            Some(Sport::CollegeBasketball)
        );
        assert_eq!(sport_for_favorite("soccer"), Some(Sport::Soccer));
        assert_eq!(sport_for_favorite("womens_soccer"), None);
        for sport in [Sport::CollegeBasketball, Sport::Soccer] {
            assert_eq!(sport_for_favorite(sport.favorite_id()), Some(sport));
        }
        let mut p = Prefs {
            favorite_sports: vec!["soccer".into(), "college_basketball".into()],
            espn_sport_paths: vec![
                EspnSportPath {
                    sport: "soccer".into(),
                    path: "pitch/club".into(),
                },
                EspnSportPath {
                    sport: "college_basketball".into(),
                    path: "court/college".into(),
                },
                EspnSportPath {
                    sport: "college_football".into(),
                    path: "gridiron/college".into(),
                },
            ],
            ..Prefs::default()
        };
        p.sanitize();
        let d = p.engine_config().director;
        assert_eq!(
            d.favorite_sports,
            vec![Sport::Soccer, Sport::CollegeBasketball]
        );
        assert_eq!(d.sport_weight(Sport::Soccer), 1.3);
        assert_eq!(
            p.espn_paths(),
            vec![
                (Sport::Soccer, "pitch/club".to_string()),
                (Sport::CollegeBasketball, "court/college".to_string()),
            ],
            "the college football board is built in, not a typed row"
        );
    }

    #[test]
    fn retired_director_settings_are_ignored_on_load() {
        // A settings file written for the 2026-11-14 director.
        let old: Prefs = serde_json::from_str(
            r#"{"sensitivity": 7, "minDwellS": 5, "redZoneLock": false, "pinMode": "turn_director_off"}"#,
        )
        .unwrap();
        assert_eq!(
            old.pin_mode,
            PinMode::TurnDirectorOff,
            "a kept key still loads"
        );
        let c = old.engine_config().director;
        let fresh = Prefs {
            pin_mode: PinMode::TurnDirectorOff,
            ..Prefs::default()
        }
        .engine_config()
        .director;
        assert_eq!(c, fresh, "the retired keys drive nothing");
    }

    #[test]
    fn setup_runs_once_on_a_fresh_install_and_never_for_an_existing_file() {
        // No settings file: the shell starts from the defaults, so setup opens.
        assert!(!Prefs::default().setup_done);
        // A file saved before setup existed has no key: that user is already set up.
        let old: Prefs = serde_json::from_str(r#"{"masterVolume": 40}"#).unwrap();
        assert!(old.setup_done);
        // Finishing or skipping setup saves it, and a saved false stays false until then.
        let done = Prefs::default()
            .patched(&serde_json::json!({ "setupDone": true }))
            .unwrap();
        assert!(done.setup_done);
        let json = serde_json::to_value(&done).unwrap();
        assert_eq!(json["setupDone"], serde_json::json!(true));
        let fresh = serde_json::to_string(&Prefs::default()).unwrap();
        let reloaded: Prefs = serde_json::from_str(&fresh).unwrap();
        assert!(!reloaded.setup_done, "a fresh file keeps setup pending");
        // Running setup again from Settings changes nothing else.
        let again = done.patched(&serde_json::json!({})).unwrap();
        assert_eq!(again, done);
    }

    #[test]
    fn retired_baseball_settings_are_ignored_on_load_and_leave_the_file() {
        // Settings files from before ez-089, with the two switches in every position. The last
        // one is a value the old app never wrote.
        for (watch, pitching) in [
            ("false", "false"),
            ("false", "true"),
            ("true", "false"),
            ("true", "true"),
            ("null", "\"off\""),
        ] {
            let old: Prefs = serde_json::from_str(&format!(
                r#"{{"masterVolume": 5, "baseballNoHitWatch": {watch},
                    "baseballPitchingChangeBreaks": {pitching}}}"#
            ))
            .unwrap();
            assert_eq!(old.master_volume, 5, "a kept key still loads");
            let kept = Prefs {
                master_volume: 5,
                setup_done: true,
                ..Prefs::default()
            };
            assert_eq!(old, kept, "the retired keys change nothing else");
            assert_eq!(old.engine_config(), kept.engine_config());
            // The next save leaves them out, and a late patch can't put them back.
            let next = old
                .patched(&serde_json::json!({
                    "masterVolume": 6,
                    "baseballNoHitWatch": false,
                    "baseballPitchingChangeBreaks": true
                }))
                .unwrap();
            assert_eq!(next.master_volume, 6);
            assert_eq!(next.engine_config(), kept.engine_config());
            let saved = serde_json::to_value(&next).unwrap();
            assert!(saved
                .as_object()
                .unwrap()
                .keys()
                .all(|k| !k.starts_with("baseball")));
        }
    }

    #[test]
    fn a_user_who_had_the_no_hit_watch_off_gets_it_and_no_pitching_change_breaks() {
        use crate::breaks::BreakDetector;
        use crate::data::slate::{Cue, Slate, SlateEvent};
        use crate::director::situations::{evaluate, EvalCtx, Reason};
        let old: Prefs = serde_json::from_str(
            r#"{"baseballNoHitWatch": false, "baseballPitchingChangeBreaks": true}"#,
        )
        .unwrap();
        let cfg = old.engine_config();

        let mut g = crate::model::test_support::baseball_game("b");
        g.period = 7;
        let b = g.baseball.as_mut().unwrap();
        (b.away_hits, b.home_hits) = (0, 4);
        let ctx = EvalCtx {
            hitless: crate::director::inputs::hitless_side(&g, &Slate::new(), &cfg.director),
            ..Default::default()
        };
        assert!(evaluate(&g, &ctx, &cfg.director).has(Reason::NoHitter));

        let mut d = BreakDetector::new(cfg.breaks);
        d.bind(0, "b", 0);
        let change = SlateEvent::Cue {
            at: 0,
            game_id: "b".into(),
            cue: Cue::PitchingChange,
        };
        d.on_event_for(0, &change, 0, Sport::Baseball);
        let v = d.tick(
            0,
            150_000,
            Some(&g),
            0,
            crate::model::DetectionMode::DataOnly,
        );
        assert_eq!(v.state, crate::model::BreakState::Live);
    }

    #[test]
    fn the_dynamic_background_is_on_until_the_user_turns_it_off() {
        assert!(Prefs::default().dynamic_background);
        // Older settings files without the key keep the default.
        let old: Prefs = serde_json::from_str(r#"{"masterVolume": 5}"#).unwrap();
        assert!(old.dynamic_background);
        let off = old
            .patched(&serde_json::json!({ "dynamicBackground": false }))
            .unwrap();
        assert!(!off.dynamic_background);
        let saved = serde_json::to_value(&off).unwrap();
        assert_eq!(saved["dynamicBackground"], false);
    }

    #[test]
    fn the_ranking_knows_the_users_teams_and_leagues() {
        let team = |id: &str, sport: &str| FavoriteTeam {
            id: id.into(),
            name: "Lakeshire".into(),
            abbr: "LKS".into(),
            sport: sport.into(),
        };
        let p = Prefs {
            // A favorite with no board of its own is not a league the ranking can meet.
            favorite_sports: vec!["hockey".into(), "womens_soccer".into()],
            favorite_teams: vec![team("7", "pro_football"), team("9", "")],
            espn_sport_paths: vec![EspnSportPath {
                sport: "soccer".into(),
                path: "pitch/club".into(),
            }],
            ..Prefs::default()
        };
        let user = p.engine_config().user;
        assert_eq!(
            user,
            UserProfile {
                favorite_team_ids: BTreeSet::from(["pro_football:7".to_string()]),
                followed_league_ids: BTreeSet::from(["hockey".to_string(), "soccer".to_string()]),
                ..UserProfile::default()
            }
        );
        // The key is the one the board's teams get.
        assert!(user
            .favorite_team_ids
            .contains(&crate::ranking::feed::team_key(Sport::ProFootball, "7")));
        // Nothing picked: every league counts the same.
        assert_eq!(
            Prefs::default().engine_config().user,
            UserProfile::default()
        );
    }

    #[test]
    fn a_baseball_row_maps_to_the_baseball_board() {
        let p = Prefs {
            espn_sport_paths: vec![
                EspnSportPath {
                    sport: "baseball".into(),
                    path: " diamond/pro/ ".into(),
                },
                EspnSportPath {
                    sport: "college_baseball".into(),
                    path: "diamond/college".into(),
                },
                EspnSportPath {
                    sport: "baseball".into(),
                    path: "../up".into(),
                },
            ],
            ..Prefs::default()
        };
        assert_eq!(
            p.espn_paths(),
            vec![(Sport::Baseball, "diamond/pro".to_string())]
        );
    }

    #[test]
    fn engine_config_follows_prefs() {
        let p = Prefs {
            director_margin: 20.0,
            director_stickiness: 6.0,
            highlight_discount: 0.4,
            director_lookahead: false,
            favorite_must_feature: true,
            featured_break_policy: FeaturedBreakPolicy::HoldSlate,
            pin_mode: PinMode::TurnDirectorOff,
            ..Prefs::default()
        };
        let c = p.engine_config();
        assert_eq!(c.director.hysteresis.margin, 20.0);
        assert_eq!(c.director.hysteresis.stickiness, 6.0);
        assert_eq!(c.director.content.highlight_or_replay, 0.4);
        assert!(!c.director.anticipation.enabled);
        assert!(c.director.user.must_feature_close_late);
        assert_eq!(c.director.on_featured_break, FeaturedBreakPolicy::HoldSlate);
        assert_eq!(c.director.pin_mode, PinMode::TurnDirectorOff);
        // The defaults are the spec's.
        let d = Prefs::default().engine_config().director;
        assert_eq!(d, DirectorConfig::default());
    }

    #[test]
    fn a_scorebug_box_stays_with_the_stream_and_clears_when_it_changes() {
        use crate::model::BugBox;
        let mut s = Session::default();
        let a = s
            .sources
            .add_stream_url("https://stream.example.org/a.m3u8", None)
            .unwrap()
            .id
            .clone();
        let b = s
            .sources
            .add_stream_url("https://stream.example.org/b.m3u8", None)
            .unwrap()
            .id
            .clone();
        s.assign_next(&a).unwrap();
        let found = BugBox {
            x: 0.05,
            y: 0.02,
            w: 0.3,
            h: 0.16,
        };
        let mut from_engine = s.tiles.clone();
        from_engine[0].bug_box = Some(found);
        s.sync_from_engine(&from_engine);
        assert_eq!(s.tiles[0].bug_box, Some(found));
        s.swap_source(0, &b).unwrap();
        assert!(s.tiles[0].bug_box.is_none());
    }

    #[test]
    fn sources_fill_tiles_in_order_up_to_eight() {
        let mut s = session_with(8);
        assert_eq!(s.tiles.len(), 8);
        assert!(s.has_streams());
        let id = s
            .sources
            .add_stream_url("https://stream.example.org/9.m3u8", None)
            .unwrap()
            .id
            .clone();
        assert_eq!(s.assign_next(&id), Err(SessionError::Full));
        // Removing a source frees its tile; the next add reuses it.
        let first = s.sources.sources[0].id.clone();
        assert!(s.remove_source(&first));
        assert_eq!(s.assign_next(&id), Ok(0));
    }

    #[test]
    fn provider_windows_are_data_only() {
        let mut s = Session::default();
        let id = s
            .sources
            .add(
                "Provider window · Ch A".into(),
                SourceKind::ProviderWindow {
                    external_url: "https://watch.example.com/a".into(),
                },
                None,
                "Add-on manifest",
            )
            .id
            .clone();
        s.assign_next(&id).unwrap();
        assert_eq!(s.tiles[0].detection, DetectionMode::DataOnly);
        let ts = s.tile_sources();
        assert_eq!(ts[&0].type_label, "Provider window");
        assert_eq!(ts[&0].detail, "Ch A");
    }

    #[test]
    fn clearing_the_last_tile_trims_it() {
        let mut s = session_with(2);
        s.assign(1, None).unwrap();
        assert_eq!(s.tiles.len(), 1);
        assert_eq!(s.assign(5, None), Err(SessionError::NoTile(5)));
        assert_eq!(s.assign(0, Some("nope")), Err(SessionError::NoSource));
    }

    #[test]
    fn data_only_tiles_when_live_without_streams() {
        let s = Session::default();
        assert_eq!(s.engine_tiles(true).len(), DATA_ONLY_TILES);
        assert!(s.engine_tiles(false).is_empty());
    }

    #[test]
    fn a_tile_with_no_source_stays_off_the_grid() {
        let mut s = session_with(1);
        s.tiles.push(Tile::new(1));
        assert_eq!(s.engine_tiles(true).len(), 1);
        s.assign(0, None).unwrap();
        assert!(s.engine_tiles(true).is_empty());
    }

    #[test]
    fn a_loaded_session_drops_tiles_that_have_no_stream() {
        let mut s = Session::default();
        for i in 0..4u8 {
            let mut t = Tile::new(i);
            t.game_id = Some(format!("old-{i}"));
            t.matched_by = Some("manual".into());
            s.tiles.push(t);
        }
        s.sanitize();
        assert!(
            s.tiles.is_empty(),
            "games with no stream stayed on the board: {:?}",
            s.tiles
                .iter()
                .map(|t| t.game_id.clone())
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn auto_map_keeps_manual_and_fills_with_live_games() {
        use crate::model::test_support::game;
        let mut g1 = game("g1");
        g1.status = GameStatus::Final;
        let g2 = game("g2");
        let g3 = game("g3");
        let mut tiles = vec![Tile::new(0), Tile::new(1), Tile::new(2)];
        tiles[2].game_id = Some("g3".into());
        tiles[2].matched_by = Some("manual".into());
        auto_map(&mut tiles, &[], &[g1, g2, g3]);
        assert_eq!(tiles[0].game_id.as_deref(), Some("g2"));
        assert_eq!(tiles[1].game_id, None, "finals are not auto-filled");
        assert_eq!(tiles[2].game_id.as_deref(), Some("g3"));
        assert_eq!(tiles[2].matched_by.as_deref(), Some("manual"));
    }

    #[test]
    fn auto_map_matches_team_names_and_does_not_fill_unmatched_streams() {
        use crate::model::test_support::{game, team};
        use crate::model::Source;
        let mut coldwater = game("g-cwt");
        coldwater.away = team("CWT", "Coldwater Tech");
        coldwater.home = team("IWS", "Ironwood State");
        let mut other = game("g-other");
        other.away = team("GBU", "Granite Bluff");
        other.home = team("MVU", "Marrow Valley");
        let matched = Source {
            id: "s1".into(),
            label: "Add-on channel · Coldwater Tech at Ironwood State".into(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
            broadcast_hint: Some("Coldwater Tech at Ironwood State".into()),
            match_text: String::new(),
            origin: "Add-on manifest".into(),
            linear: false,
            breaks_off: false,
        };
        let unmatched = Source {
            id: "s2".into(),
            label: "Add-on channel · Example 3".into(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/b.m3u8".into(),
                headers: vec![],
            },
            broadcast_hint: Some("Example 3".into()),
            match_text: String::new(),
            origin: "Add-on manifest".into(),
            linear: false,
            breaks_off: false,
        };
        let mut tiles = vec![Tile::new(0), Tile::new(1), Tile::new(2)];
        tiles[0].source_id = Some("s1".into());
        tiles[1].source_id = Some("s2".into());
        auto_map(&mut tiles, &[matched, unmatched], &[coldwater, other]);
        assert_eq!(tiles[0].game_id.as_deref(), Some("g-cwt"));
        assert_eq!(tiles[1].game_id, None, "an unmatched stream is left alone");
        assert_eq!(
            tiles[2].game_id.as_deref(),
            Some("g-other"),
            "a tile with no source can still show a leftover game"
        );
    }

    #[test]
    fn live_poller_backs_off_on_failures_and_reports_health() {
        use crate::health::{DataStatusKind, FetchFailure};
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        let host = "site.example.org";
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let sb = PollTarget::Scoreboard(Board::of(Sport::CollegeFootball));
        let first = p.due(1_000, &engine);
        assert_eq!(
            first.len(),
            16,
            "every supported board, and the one-time team list of each but the two fight boards"
        );
        assert!(first.iter().any(|j| j.target == sb));
        assert!(first
            .iter()
            .any(|j| j.target == PollTarget::Teams(Sport::CollegeFootball)));
        // Offline: no requests until the backoff passes, then the next scoreboard goes out.
        let off = FetchFailure::Offline { host: host.into() };
        let err = p
            .ingest_response(&mut engine, 1_000, &sb, host, Err(&off))
            .unwrap_err();
        assert!(err.contains(host));
        assert!(p.due(2_000, &engine).is_empty());
        let st = p.health.status(2_000).unwrap();
        assert_eq!(st.kind, DataStatusKind::Offline);
        assert!(p.due(16_000, &engine).iter().any(|j| j.target == sb));
        // A good scoreboard clears it.
        p.ingest_response(&mut engine, 16_000, &sb, host, Ok(fx))
            .unwrap();
        assert_eq!(p.health.status(16_000), None);
        // A body the adapter can't read: data error, and the message doesn't quote the body.
        let err = p
            .ingest_response(
                &mut engine,
                31_000,
                &sb,
                host,
                Ok("{\"events\": \"body-text\"}"),
            )
            .unwrap_err();
        assert!(!err.contains("body-text"), "{err}");
        let st = p.health.status(31_000).unwrap();
        assert_eq!(st.kind, DataStatusKind::AdapterError);
        assert!(!st.message.contains("body-text"));
        assert_eq!(st.data_age_ms, Some(15_000));
        // A refused request backs off and then tries again on its own; there is no key.
        p.health.retry_now();
        let bad = FetchFailure::Unauthorized {
            host: host.into(),
            status: 403,
        };
        let _ = p.ingest_response(&mut engine, 40_000, &sb, host, Err(&bad));
        assert!(p.due(41_000, &engine).is_empty());
        let st = p.health.status(40_000).unwrap();
        assert_eq!(st.kind, DataStatusKind::AdapterError);
        assert_eq!(st.actions, vec![crate::health::Recovery::RetryNow]);
        assert!(!p.due(10_000_000, &engine).is_empty());
        // An empty slate is an info line.
        p.ingest_response(&mut engine, 10_000_000, &sb, host, Ok("{\"events\":[]}"))
            .unwrap();
        assert_eq!(
            p.health.status(10_000_000).map(|s| s.kind),
            Some(DataStatusKind::NoGames)
        );
    }

    #[test]
    fn favourite_boards_report_health_without_the_college_board() {
        // Favourites that leave out college football: that board isn't polled, so the first
        // favourite board leads. Its errors and its empty day reach the status line.
        use crate::health::{DataStatusKind, FetchFailure};
        let host = "site.example.org";
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let adapter = EspnAdapter::new(true)
            .with_favorites(["hockey", "baseball"])
            .with_sport_paths([
                (Sport::Hockey, "ice/club".into()),
                (Sport::Baseball, "diamond/pro".into()),
            ]);
        let mut p = LivePoller::new(Box::new(adapter), slate_query_for(0));
        let boards: Vec<Board> = p
            .due(1_000, &engine)
            .into_iter()
            .filter_map(|j| match j.target {
                PollTarget::Scoreboard(b) => Some(b),
                _ => None,
            })
            .collect();
        assert!(
            !boards.contains(&Sport::CollegeFootball.into()),
            "{boards:?}"
        );
        assert_eq!(boards.len(), 2);
        let (lead, other) = (
            PollTarget::Scoreboard(boards[0]),
            PollTarget::Scoreboard(boards[1]),
        );
        let five = FetchFailure::Server {
            host: host.into(),
            status: 503,
        };
        let _ = p.ingest_response(&mut engine, 1_000, &other, host, Err(&five));
        assert_eq!(
            p.health.status(1_000),
            None,
            "a second board alone isn't an outage"
        );
        let _ = p.ingest_response(&mut engine, 1_000, &lead, host, Err(&five));
        assert_eq!(
            p.health.status(1_000).map(|s| s.kind),
            Some(DataStatusKind::AdapterError)
        );
        // Both boards answer with no games: the empty-slate note shows.
        p.health.retry_now();
        for t in [&lead, &other] {
            p.ingest_response(&mut engine, 20_000, t, host, Ok("{\"events\":[]}"))
                .unwrap();
        }
        assert_eq!(
            p.health.status(20_000).map(|s| s.kind),
            Some(DataStatusKind::NoGames)
        );
        // One board with games: not an empty day.
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        p.ingest_response(&mut engine, 21_000, &other, host, Ok(fx))
            .unwrap();
        assert_eq!(p.health.status(21_000), None);
    }

    #[test]
    fn a_team_list_does_not_change_feed_health_and_keeps_off_day_teams() {
        use crate::health::FetchFailure;
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let jobs = p.due(1_000, &engine);
        let teams = jobs
            .iter()
            .find(|j| matches!(j.target, PollTarget::Teams(Sport::CollegeFootball)))
            .expect("college team list");
        assert!(teams.request.url.contains("/teams?limit=1000"));
        let host = "site.example.org";
        let off = FetchFailure::Offline { host: host.into() };
        p.ingest_response(&mut engine, 1_000, &teams.target, host, Err(&off))
            .unwrap();
        assert_eq!(p.health.status(1_000), None);
        assert!(p.catalog().is_empty());

        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let jobs = p.due(1_000, &engine);
        let target = jobs
            .iter()
            .find(|j| matches!(j.target, PollTarget::Teams(_)))
            .unwrap()
            .target
            .clone();
        let body = r#"{"sports":[{"leagues":[{"teams":[{"team":{"id":"3","abbreviation":"RMC","displayName":"Red Mesa","color":"112233","isActive":true}}]}]}]}"#;
        p.ingest_response(&mut engine, 1_000, &target, host, Ok(body))
            .unwrap();
        assert_eq!(p.health.status(1_000), None);
        let team = p
            .catalog()
            .into_iter()
            .find(|t| t.name == "Red Mesa")
            .unwrap();
        assert_eq!(team.id, "3");
        assert_eq!(team.sport, Sport::CollegeFootball);
    }

    #[test]
    fn other_sport_boards_do_not_wipe_each_other() {
        use crate::health::DataStatusKind;
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(
            Box::new(EspnAdapter::new(true).with_sport_paths([
                (Sport::ProFootball, "gridiron/pro".into()),
                (Sport::Hockey, "ice/club".into()),
                (Sport::Basketball, "court/pro".into()),
            ])),
            slate_query_for(1_794_679_200_000),
        );
        let jobs = p.due(1_000, &engine);
        assert_eq!(
            jobs.iter()
                .filter(|j| matches!(j.target, PollTarget::Scoreboard(_)))
                .count(),
            9,
            "typed paths replace those boards; the rest stay on their built-in paths"
        );
        p.ingest(
            &mut engine,
            1_000,
            &PollTarget::Scoreboard(Board::of(Sport::ProFootball)),
            fx,
        )
        .unwrap();
        let n = engine.slate.games().count();
        assert!(n > 0);
        assert!(engine.slate.games().all(|g| g.sport == Sport::ProFootball));
        p.ingest_response(
            &mut engine,
            1_000,
            &PollTarget::Scoreboard(Board::of(Sport::Hockey)),
            "site.example.org",
            Ok("{\"events\":[]}"),
        )
        .unwrap();
        assert_eq!(engine.slate.games().count(), n);
        assert_ne!(
            p.health.status(1_000).map(|s| s.kind),
            Some(DataStatusKind::NoGames)
        );
        assert!(p.adapter.plays_request_for("h1", Sport::Hockey).is_some());
        assert!(p
            .adapter
            .plays_request_for("p1", Sport::Basketball)
            .is_none());
        assert!(p
            .adapter
            .plays_request_for("p1", Sport::ProFootball)
            .is_some());
    }

    /// Live hockey in the 3rd, the home side ahead by each of `leads`: `h0`, `h1` and on.
    fn hockey_night(leads: &[u16]) -> (LivePoller, Engine) {
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let games = leads
            .iter()
            .enumerate()
            .map(|(i, lead)| {
                let mut g = crate::model::test_support::game(&format!("h{i}"));
                g.sport = Sport::Hockey;
                (g.period, g.clock_secs) = (3, 200);
                (g.home_score, g.away_score) = (lead + 1, 1);
                g
            })
            .collect();
        engine.ingest_scoreboard(0, games);
        let poller = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        (poller, engine)
    }

    fn ice_asks(jobs: &[PollJob]) -> (Vec<&str>, Vec<&str>) {
        let ids = |f: fn(&PollTarget) -> Option<&GameId>| {
            let mut v: Vec<&str> = jobs
                .iter()
                .filter_map(|j| Some(f(&j.target)?.as_str()))
                .collect();
            v.sort_unstable();
            v
        };
        (
            ids(|t| match t {
                PollTarget::Plays(g) => Some(g),
                _ => None,
            }),
            ids(|t| match t {
                PollTarget::PowerPlay(g) => Some(g),
                _ => None,
            }),
        )
    }

    #[test]
    fn who_is_on_the_ice_is_asked_for_only_in_close_hockey_games() {
        // Five close games: three summaries, and the small flag for all five.
        let (mut p, engine) = hockey_night(&[0, 1, 2, 5, 1, 0, 1]);
        let jobs = p.due(0, &engine);
        let (summaries, flags) = ice_asks(&jobs);
        assert_eq!(summaries.len(), 3, "{summaries:?}");
        assert_eq!(flags, ["h0", "h1", "h4", "h5", "h6"]);
        assert!(summaries.iter().all(|g| flags.contains(g)));
        // Then at the play-by-play setting.
        let every = p.poll_intervals().1;
        assert!(ice_asks(&p.due(every - 1, &engine)).1.is_empty());
        assert_eq!(ice_asks(&p.due(every, &engine)).1.len(), 5);
        // Two goals apart, or in the intermission: nothing to learn.
        let (mut p, engine) = hockey_night(&[2, 3]);
        assert_eq!(ice_asks(&p.due(0, &engine)), (vec![], vec![]));
        let (mut p, mut engine) = hockey_night(&[0]);
        let mut g = engine.slate.game("h0").unwrap().clone();
        g.status = GameStatus::Intermission;
        engine.ingest_scoreboard(1_000, vec![g]);
        assert_eq!(ice_asks(&p.due(1_000, &engine)), (vec![], vec![]));
    }

    #[test]
    fn a_power_play_in_a_game_nobody_watches_is_found_and_then_its_summary_is_read() {
        // Early in the game, so nothing but the power play makes it worth a summary.
        let (mut p, mut engine) = hockey_night(&[0]);
        let mut g = engine.slate.game("h0").unwrap().clone();
        (g.period, g.clock_secs) = (1, 700);
        engine.ingest_scoreboard(100, vec![g]);
        let jobs = p.due(1_000, &engine);
        assert_eq!(ice_asks(&jobs), (vec![], vec!["h0"]));
        let mut answer = |engine: &mut Engine, now, target: &PollTarget, body: &str| {
            p.ingest_response(engine, now, target, "example.org", Ok(body))
                .unwrap();
            p.due(now + 15_000, engine)
        };
        let flag = PollTarget::PowerPlay("h0".into());
        let jobs = answer(&mut engine, 1_000, &flag, r#"{"powerPlay":true}"#);
        let (summaries, _) = ice_asks(&jobs);
        assert_eq!(summaries, ["h0"]);
        let body = crate::data::espn::hockey::test_support::summary((3, true), (5, true));
        let list = PollTarget::Plays("h0".into());
        answer(&mut engine, 16_000, &list, &body);
        let g = engine.slate.game("h0").unwrap();
        let ahead = g.situation.skaters.unwrap().advantage();
        assert_eq!(ahead, Some((crate::model::Side::Home, 2)));
    }

    #[test]
    fn a_power_play_flag_that_does_not_come_is_quiet() {
        let (mut p, mut engine) = hockey_night(&[0]);
        let flag = PollTarget::PowerPlay("h0".into());
        let mut answer = |engine: &mut Engine, r: Result<&str, &FetchFailure>| {
            let said = p.ingest_response(engine, 0, &flag, "example.org", r);
            (said, p.health.can_poll(1), p.health.status(1).is_none())
        };
        let host = || "example.org".to_string();
        let gone = FetchFailure::Http {
            host: host(),
            status: 404,
        };
        let off = FetchFailure::Offline { host: host() };
        for r in [Ok("{}"), Ok("<html>"), Err(&gone), Err(&off)] {
            assert_eq!(answer(&mut engine, r), (Ok(()), true, true), "{r:?}");
        }
        assert_eq!(engine.slate.game("h0").unwrap().situation.power_play, None);
    }

    /// A live engine with the recorded playoff on its board, drawn once.
    fn playoff_day() -> (LivePoller, Engine) {
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let adapter = EspnAdapter::new(true);
        let board = include_str!("../fixtures/espn/recorded/college-football-playoff-2026.json");
        engine.ingest_scoreboard(0, adapter.parse_scoreboard(board).unwrap());
        engine.tick(0);
        let poller = LivePoller::new(Box::new(adapter), slate_query_for(0));
        (poller, engine)
    }

    fn bracket_asks(p: &mut LivePoller, now: Millis, engine: &Engine) -> Vec<(GameId, String)> {
        p.due(now, engine)
            .into_iter()
            .filter_map(|j| match j.target {
                PollTarget::Bracket(g) => Some((g, j.request.url)),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn an_open_bracket_is_read_once_a_few_games_at_a_time() {
        let (mut p, mut engine) = playoff_day();
        assert!(bracket_asks(&mut p, 0, &engine).is_empty(), "not opened");
        engine.command(0, crate::engine::Command::OpenBracket { sport: None });
        let record = r#"{"tournamentMatchup":{"id":"96","roundNumber":1,"bracketLocation":2}}"#;
        let mut asked = Vec::new();
        for (second, want) in [(1, 4), (2, 4), (3, 3), (4, 0), (600, 0)] {
            let now = second * 1_000;
            let jobs = bracket_asks(&mut p, now, &engine);
            assert_eq!(jobs.len(), want, "at {second} s");
            for (game, url) in jobs {
                assert_eq!(
                    url,
                    format!("https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/{game}/competitions/{game}")
                );
                let target = PollTarget::Bracket(game.clone());
                p.ingest_response(&mut engine, now, &target, "example.org", Ok(record))
                    .unwrap();
                asked.push(game);
            }
        }
        asked.sort();
        asked.dedup();
        assert_eq!(asked.len(), 11);
    }

    #[test]
    fn a_bracket_record_that_does_not_come_is_quiet_and_asked_for_later() {
        let (mut p, mut engine) = playoff_day();
        engine.command(0, crate::engine::Command::OpenBracket { sport: None });
        let drawn = engine.tick(0).brackets;
        let first = bracket_asks(&mut p, 0, &engine);
        let host = || "example.org".to_string();
        let gone = FetchFailure::Http {
            host: host(),
            status: 404,
        };
        let off = FetchFailure::Offline { host: host() };
        for (r, (game, _)) in [Ok("{}"), Ok("<html>"), Err(&gone), Err(&off)]
            .into_iter()
            .zip(&first)
        {
            let target = PollTarget::Bracket(game.clone());
            let said = p.ingest_response(&mut engine, 0, &target, "example.org", r);
            assert_eq!(said, Ok(()), "{r:?}");
            assert!(
                p.health.can_poll(1) && p.health.status(1).is_none(),
                "{r:?}"
            );
        }
        assert_eq!(engine.tick(0).brackets, drawn, "still drawn from the seeds");
        // The other games are asked for, and then these again.
        assert_eq!(bracket_asks(&mut p, 1_000, &engine).len(), 4);
        assert_eq!(bracket_asks(&mut p, 2_000, &engine).len(), 3);
        assert!(bracket_asks(&mut p, BRACKET_RETRY_MS - 1, &engine).is_empty());
        assert_eq!(bracket_asks(&mut p, BRACKET_RETRY_MS, &engine), first);
        // A host that asks for fewer requests gets fewer.
        let slow = FetchFailure::RateLimited {
            host: host(),
            retry_after_s: Some(60),
        };
        let target = PollTarget::Bracket(first[0].0.clone());
        let now = BRACKET_RETRY_MS;
        p.ingest_response(&mut engine, now, &target, "example.org", Err(&slow))
            .unwrap();
        assert!(!p.health.can_poll(now + 1_000));
    }

    fn playoff_asks(p: &mut LivePoller, now: Millis, engine: &Engine) -> Vec<PollJob> {
        let mut jobs = p.due(now, engine);
        jobs.retain(|j| matches!(j.target, PollTarget::Playoffs(..)));
        jobs
    }

    #[test]
    fn an_opened_playoff_bracket_is_read_four_boards_at_a_time_and_then_not_again() {
        // Baseball's off-season: the standings, two days, and two months.
        let now = crate::data::parse::parse_iso8601_ms("2027-01-01T20:00Z").unwrap();
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(now));
        assert!(playoff_asks(&mut p, now, &engine).is_empty(), "not opened");
        let sport = Some(Sport::Baseball);
        engine.command(now, crate::engine::Command::OpenBracket { sport });
        let standings = include_str!("../fixtures/espn/recorded/playoffs/mlb-standings-2026.json");
        let games = include_str!("../fixtures/espn/recorded/playoffs/mlb-games-2026.json");

        let jobs = playoff_asks(&mut p, now, &engine);
        let urls = |jobs: &[PollJob]| -> Vec<String> {
            jobs.iter()
                .map(|j| {
                    j.request
                        .url
                        .replace("https://site.web.api.espn.com/apis/", "")
                })
                .collect()
        };
        assert_eq!(urls(&jobs), ["v2/sports/baseball/mlb/standings?level=3"]);
        assert!(
            playoff_asks(&mut p, now + 1_000, &engine).is_empty(),
            "on its way"
        );
        let host = "example.org";
        p.ingest_response(&mut engine, now, &jobs[0].target, host, Ok(standings))
            .unwrap();
        let jobs = playoff_asks(&mut p, now + 2_000, &engine);
        let board = "site/v2/sports/baseball/mlb/scoreboard?limit=300&dates=";
        assert_eq!(
            urls(&jobs),
            ["20260929", "20260930", "202610", "202611"].map(|d| format!("{board}{d}"))
        );
        // Three answers, and one that never comes: that one is asked for again.
        for job in &jobs[..3] {
            p.ingest_response(&mut engine, now + 3_000, &job.target, host, Ok(games))
                .unwrap();
        }
        assert!(playoff_asks(&mut p, now + 4_000, &engine).is_empty());
        let again = playoff_asks(&mut p, now + 2_000 + PLAYOFF_LOST_MS, &engine);
        assert_eq!(urls(&again), [format!("{board}202611")]);
        let done = now + 3_000 + PLAYOFF_LOST_MS;
        p.ingest_response(&mut engine, done, &again[0].target, host, Ok(games))
            .unwrap();
        let view = engine.tick(done).playoffs[0].clone();
        assert_eq!(view.bracket.as_ref().unwrap().title, "MLB Postseason");
        for hours in 1..48 {
            let later = now + hours * 3_600_000;
            assert!(playoff_asks(&mut p, later, &engine).is_empty());
        }
    }

    #[test]
    fn a_playoff_bracket_that_does_not_come_is_quiet_and_waits_for_the_user() {
        use crate::playoffs::PlayoffState;
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let host = || "example.org".to_string();
        let gone = FetchFailure::Http {
            host: host(),
            status: 404,
        };
        let off = FetchFailure::Offline { host: host() };
        let sport = Some(Sport::ProFootball);
        let answers = [Ok("{}"), Ok("<html>"), Err(&gone), Err(&off)];
        for (i, answer) in answers.into_iter().enumerate() {
            let now = i as Millis * 1_000;
            engine.command(now, crate::engine::Command::OpenBracket { sport });
            let jobs = playoff_asks(&mut p, now, &engine);
            assert_eq!(jobs.len(), 1, "{answer:?}: asked at once, and only then");
            let said = p.ingest_response(&mut engine, now, &jobs[0].target, "example.org", answer);
            assert_eq!(said, Ok(()), "{answer:?}");
            assert!(p.health.can_poll(now) && p.health.status(now).is_none());
            assert_eq!(engine.tick(now).playoffs[0].state, PlayoffState::Failed);
            assert!(playoff_asks(&mut p, now + 500, &engine).is_empty());
        }
        let slow = FetchFailure::RateLimited {
            host: host(),
            retry_after_s: Some(60),
        };
        engine.command(9_000, crate::engine::Command::OpenBracket { sport });
        let jobs = playoff_asks(&mut p, 9_000, &engine);
        p.ingest_response(
            &mut engine,
            9_000,
            &jobs[0].target,
            "example.org",
            Err(&slow),
        )
        .unwrap();
        assert!(!p.health.can_poll(10_000));
    }

    #[test]
    fn a_scoreboards_league_mark_reaches_the_snapshot() {
        use crate::data::espn::EspnAdapter;
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(
            Box::new(EspnAdapter::new(true).with_sport_paths([(Sport::Hockey, "ice/club".into())])),
            slate_query_for(0),
        );
        let board = |file: &str| {
            format!(
                r#"{{"leagues":[{{"abbreviation":"ICL","name":"Ice Club League","logos":[{{"href":"https://cdn.example.org/{file}.png","rel":["default"]}}]}}],"events":[]}}"#
            )
        };
        let hockey = PollTarget::Scoreboard(Board::of(Sport::Hockey));
        p.ingest(&mut engine, 1_000, &hockey, &board("one"))
            .unwrap();
        let snap = engine.tick(1_000);
        assert_eq!(snap.league_marks.len(), 1);
        assert_eq!(snap.league_marks[0].sport, Sport::Hockey);
        assert_eq!(snap.league_marks[0].label, "ICL");
        assert_eq!(
            snap.league_marks[0].logo.as_deref(),
            Some("https://cdn.example.org/one.png")
        );

        // The next boards are not read again for the mark until the recheck time.
        p.ingest(&mut engine, 16_000, &hockey, &board("two"))
            .unwrap();
        assert_eq!(
            engine.tick(16_000).league_marks[0].logo.as_deref(),
            Some("https://cdn.example.org/one.png")
        );
        let later = 1_000 + LEAGUE_MARK_RECHECK_MS;
        p.ingest(&mut engine, later, &hockey, &board("two"))
            .unwrap();
        assert_eq!(
            engine.tick(later).league_marks[0].logo.as_deref(),
            Some("https://cdn.example.org/two.png")
        );
        // A board with no mark keeps the one already learned.
        p.ingest(
            &mut engine,
            later * 2,
            &hockey,
            r#"{"leagues":[{"abbreviation":"ICL"}],"events":[]}"#,
        )
        .unwrap();
        assert_eq!(engine.tick(later * 2).league_marks.len(), 1);
    }

    #[test]
    fn espn_play_by_play_for_a_watched_game_is_twice_as_often() {
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let first = p.due(0, &engine);
        let sb = first
            .iter()
            .find(|j| matches!(j.target, PollTarget::Scoreboard(_)))
            .expect("scoreboard")
            .target
            .clone();
        p.ingest(&mut engine, 0, &sb, fx).unwrap();
        let mut tile = Tile::new(0);
        tile.game_id = Some("801".into());
        engine.set_tiles(vec![tile], BTreeMap::new());

        let plays_at = |p: &mut LivePoller, engine: &Engine, now: Millis| -> Vec<String> {
            p.due(now, engine)
                .into_iter()
                .filter_map(|j| match j.target {
                    PollTarget::Plays(id) => Some(id),
                    _ => None,
                })
                .collect()
        };
        assert_eq!(plays_at(&mut p, &engine, 1_000), vec!["801".to_string()]);
        assert!(plays_at(&mut p, &engine, 8_499).is_empty());
        assert_eq!(plays_at(&mut p, &engine, 8_500), vec!["801".to_string()]);
    }

    #[test]
    fn live_poller_follows_the_budget_and_feeds_the_engine() {
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let jobs = p.due(1_000, &engine);
        assert_eq!(
            jobs.len(),
            16,
            "every supported board, and the one-time team list of each but the two fight boards"
        );
        assert_eq!(
            jobs[0].target,
            PollTarget::Scoreboard(Board::of(Sport::CollegeFootball))
        );
        assert!(jobs
            .iter()
            .any(|j| j.target == PollTarget::Teams(Sport::CollegeFootball)));
        p.ingest(
            &mut engine,
            1_000,
            &PollTarget::Scoreboard(Board::of(Sport::CollegeFootball)),
            fx,
        )
        .unwrap();
        assert!(engine.slate.games().count() > 0);
        // Next second: scoreboard not due yet. ESPN has no separate pregame call.
        let jobs = p.due(2_000, &engine);
        assert!(jobs
            .iter()
            .all(|j| j.target != PollTarget::Scoreboard(Board::of(Sport::CollegeFootball))));
        assert!(jobs.iter().all(|j| j.target != PollTarget::Pregame));
        assert!(p
            .due(16_500, &engine)
            .iter()
            .any(|j| j.target == PollTarget::Scoreboard(Board::of(Sport::CollegeFootball))));
        assert!(p
            .ingest(
                &mut engine,
                4_000,
                &PollTarget::Scoreboard(Board::of(Sport::CollegeFootball)),
                "not json"
            )
            .is_err());
    }

    #[test]
    fn live_poller_takes_new_intervals_without_a_rebuild() {
        let fx = include_str!("../fixtures/espn/scoreboard.json");
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let adapter = EspnAdapter::new(true);
        let mut p = LivePoller::new(Box::new(adapter), slate_query_for(0));
        assert_eq!(p.poll_intervals(), (15_000, 15_000), "the old fixed values");
        let sb = |jobs: &[PollJob]| {
            jobs.iter()
                .any(|j| j.target == PollTarget::Scoreboard(Board::of(Sport::CollegeFootball)))
        };
        assert!(sb(&p.due(1_000, &engine)));
        p.ingest(
            &mut engine,
            1_000,
            &PollTarget::Scoreboard(Board::of(Sport::CollegeFootball)),
            fx,
        )
        .unwrap();
        assert!(!sb(&p.due(7_000, &engine)), "15 s not up");
        // Settings → Scoreboard poll 5 s: the next plan uses it.
        let prefs = Prefs::default()
            .patched(&serde_json::json!({"scoreboardPollMs": 5_000, "playsPollMs": 30_000}))
            .unwrap();
        p.set_poll_intervals(&prefs.budget_config());
        assert_eq!(p.poll_intervals(), (5_000, 30_000));
        assert!(sb(&p.due(7_000, &engine)));
        assert!(!sb(&p.due(9_000, &engine)));
        assert!(sb(&p.due(12_000, &engine)));
    }

    #[test]
    fn timing_prefs_default_to_the_old_values_clamp_and_reach_the_runtime() {
        let d = Prefs::default();
        // Defaults are the values the app hard-coded before: the 1 s frame sampler and shell
        // tick, the 15 s scoreboard and play-by-play polls, and a stream level with the feed.
        assert_eq!(
            (
                d.break_check_ms,
                d.scoreboard_poll_ms,
                d.plays_poll_ms,
                d.default_stream_delay_ms
            ),
            (1_000, 15_000, 15_000, 0)
        );
        assert_eq!(d.big_moment_hold_ms, 15_000);
        assert_eq!(d.auto_layout_settle_ms, 8_000);
        let v = serde_json::to_value(&d).unwrap();
        for k in [
            "breakCheckMs",
            "scoreboardPollMs",
            "playsPollMs",
            "bigMomentHoldMs",
            "defaultStreamDelayMs",
            "autoLayoutSettleMs",
        ] {
            assert!(v.get(k).is_some(), "{k}");
        }
        assert_eq!(d.budget_config(), BudgetConfig::default());
        assert_eq!(d.engine_config(), EngineConfig::default());
        assert_eq!(d.loop_interval_ms(), 1_000);
        // Out of range clamps to the bounds.
        let p = d
            .patched(&serde_json::json!({
                "breakCheckMs": 10, "scoreboardPollMs": 999_999, "playsPollMs": 1,
                "bigMomentHoldMs": 500_000, "defaultStreamDelayMs": -40
            }))
            .unwrap();
        assert_eq!(
            (
                p.break_check_ms,
                p.scoreboard_poll_ms,
                p.plays_poll_ms,
                p.big_moment_hold_ms,
                p.default_stream_delay_ms
            ),
            (250, 120_000, 5_000, 120_000, 0)
        );
        // In range: reaches the engine, the budget and the loop.
        let p = d
            .patched(&serde_json::json!({
                "breakCheckMs": 2_500, "scoreboardPollMs": 20_000, "playsPollMs": 10_000,
                "bigMomentHoldMs": 30_000, "defaultStreamDelayMs": 45_000
            }))
            .unwrap();
        let cfg = p.engine_config();
        assert_eq!(cfg.breaks.check_interval_ms, 2_500);
        assert_eq!(cfg.director.big_moment.hold_ms, 30_000);
        assert_eq!(cfg.director.latency.default_stream_delay_ms, 45_000);
        let waited = d
            .patched(&serde_json::json!({"autoLayoutSettleMs": 90_000}))
            .unwrap();
        assert_eq!(waited.auto_layout_settle_ms, 60_000);
        assert_eq!(
            waited.engine_config().director.auto_layout.settle_ms,
            60_000
        );
        let missing: Prefs = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(missing.auto_layout_settle_ms, 8_000);
        let b = p.budget_config();
        assert_eq!(
            (b.scoreboard_interval_ms, b.plays_interval_ms),
            (20_000, 10_000)
        );
        assert_eq!(p.loop_interval_ms(), 1_000, "never slower than 1 s");
        let fast = d
            .patched(&serde_json::json!({"breakCheckMs": 400}))
            .unwrap();
        assert_eq!(fast.loop_interval_ms(), 400);
    }

    #[test]
    fn watermark_confidence_is_stored_clamped_and_reaches_the_reader() {
        let d = Prefs::default();
        assert_eq!(d.watermark_confidence, 0.7);
        assert!(serde_json::to_value(&d)
            .unwrap()
            .get("watermarkConfidence")
            .is_some());
        assert_eq!(
            d.engine_config().director.content.watermark,
            WatermarkConfig::default()
        );
        let p = d
            .patched(&serde_json::json!({"watermarkConfidence": 0.9}))
            .unwrap();
        assert_eq!(p.engine_config().director.content.watermark.enter, 0.9);
        let low = d
            .patched(&serde_json::json!({"watermarkConfidence": 0.1}))
            .unwrap();
        assert_eq!(low.watermark_confidence, 0.5);
        let high = d
            .patched(&serde_json::json!({"watermarkConfidence": 3}))
            .unwrap();
        assert_eq!(high.watermark_confidence, 0.95);
        // A bad type falls back for that key only.
        let mut odd: Prefs = serde_json::from_value(serde_json::json!({
            "directorMargin": 18, "watermarkConfidence": "very"
        }))
        .unwrap();
        odd.sanitize();
        assert_eq!((odd.director_margin, odd.watermark_confidence), (18.0, 0.7));
    }

    #[test]
    fn stored_timing_values_that_are_missing_or_unreadable_fall_back() {
        // An older settings file has no timing keys: the defaults.
        let mut old: Prefs =
            serde_json::from_value(serde_json::json!({"directorMargin": 16})).unwrap();
        old.sanitize();
        assert_eq!(old.director_margin, 16.0);
        assert_eq!(old.scoreboard_poll_ms, 15_000);
        // A bad type falls back for that key only; the rest of the prefs survive.
        let mut odd: Prefs = serde_json::from_value(serde_json::json!({
            "directorMargin": 18, "scoreboardPollMs": "fast", "playsPollMs": null,
            "breakCheckMs": 1234.6, "bigMomentHoldMs": true, "defaultStreamDelayMs": 9e99
        }))
        .unwrap();
        odd.sanitize();
        assert_eq!(odd.director_margin, 18.0);
        assert_eq!(odd.scoreboard_poll_ms, 15_000);
        assert_eq!(odd.plays_poll_ms, 15_000);
        assert_eq!(odd.break_check_ms, 1_235);
        assert_eq!(odd.big_moment_hold_ms, 15_000);
        assert_eq!(
            odd.default_stream_delay_ms, 180_000,
            "huge clamps to the max"
        );
    }

    // ---- A game that passes local midnight (Dec 22 audit E2) ----

    const HOUR: Millis = 3_600_000;
    /// 2026-12-23 00:00 in UTC-5.
    const MIDNIGHT: Millis = 1_798_002_000_000;
    const EASTERN: i64 = -5 * 3600;
    const HOST: &str = "site.example.org";
    const NBA: PollTarget = PollTarget::Scoreboard(Board::of(Sport::Basketball));
    const LAST_NIGHT: PollTarget = PollTarget::PreviousDay(Board::of(Sport::Basketball));

    /// A pro basketball board of `(id, status name, state)` games, tied 100-100 in the 4th.
    fn nba(rows: &[(&str, &str, &str)]) -> String {
        let events: Vec<serde_json::Value> = rows
            .iter()
            .map(|(id, name, state)| {
                let side = |n: u8, home_away: &str| {
                    serde_json::json!({
                        "homeAway": home_away, "score": "100",
                        "team": {"id": format!("{id}{n}"), "abbreviation": format!("T{n}"),
                                 "displayName": format!("Team {n}")}
                    })
                };
                serde_json::json!({
                    "id": id, "date": "2026-12-23T03:30Z",
                    "competitions": [{
                        "status": {"period": 4, "displayClock": "2:00",
                                   "type": {"name": name, "state": state}},
                        "competitors": [side(1, "home"), side(2, "away")]
                    }]
                })
            })
            .collect();
        serde_json::json!({ "events": events }).to_string()
    }

    const ON: (&str, &str) = ("STATUS_IN_PROGRESS", "in");
    const OVER: (&str, &str) = ("STATUS_FINAL", "post");

    fn late(status: (&'static str, &'static str)) -> String {
        nba(&[("late", status.0, status.1)])
    }

    /// The poller the way the shell runs it: both dates set from the clock before every round.
    fn due_at(p: &mut LivePoller, engine: &Engine, now: Millis) -> Vec<PollJob> {
        p.query = slate_query_at(now, EASTERN);
        p.previous_day = Some(previous_day_at(now, EASTERN));
        p.due(now, engine)
    }

    /// The dates asked for, per kind of board for this sport.
    fn asked(jobs: &[PollJob], sport: Sport) -> (Vec<&str>, Vec<&str>) {
        let of = |want: PollTarget| -> Vec<&str> {
            jobs.iter()
                .filter(|j| j.target == want)
                .map(|j| {
                    let (_, date) = j.request.url.split_once("dates=").unwrap_or(("", "week"));
                    date.split('&').next().unwrap_or(date)
                })
                .collect()
        };
        (
            of(PollTarget::Scoreboard(Board::of(sport))),
            of(PollTarget::PreviousDay(Board::of(sport))),
        )
    }

    fn feed(p: &mut LivePoller, e: &mut Engine, now: Millis, target: &PollTarget, body: &str) {
        p.ingest_response(e, now, target, HOST, Ok(body)).unwrap();
    }

    /// An app that has followed a live game up to a minute before midnight.
    fn late_game() -> (LivePoller, Engine) {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let now = MIDNIGHT - 60_000;
        let jobs = due_at(&mut p, &e, now);
        assert_eq!(
            asked(&jobs, Sport::Basketball),
            (vec!["20261222"], vec![]),
            "the evening asks for one date"
        );
        feed(&mut p, &mut e, now, &NBA, &late(ON));
        (p, e)
    }

    fn status(e: &Engine, id: &str) -> Option<GameStatus> {
        e.slate.game(id).map(|g| g.status)
    }

    fn leader(e: &mut Engine, now: Millis) -> Option<String> {
        let snap = e.tick(now);
        let first = snap.games.into_iter().find(|g| g.top_rank == Some(1))?;
        Some(first.id.clone())
    }

    #[test]
    fn the_previous_day_is_the_local_one_and_early_ends_at_six() {
        let at = |ms: Millis| previous_day_at(ms, EASTERN);
        assert_eq!(at(MIDNIGHT).query.date.as_deref(), Some("20261222"));
        assert_eq!(at(MIDNIGHT - 1).query.date.as_deref(), Some("20261221"));
        assert!(at(MIDNIGHT).early && at(MIDNIGHT + 6 * HOUR - 1).early);
        assert!(!at(MIDNIGHT + 6 * HOUR).early && !at(MIDNIGHT - 1).early);
        // The same moment is 06:00 in UTC+1, on the same date.
        assert_eq!(
            previous_day_at(MIDNIGHT, 3600).query.date.as_deref(),
            Some("20261222")
        );
        assert!(!previous_day_at(MIDNIGHT, 3600).early);
        // 2027-01-01 00:30 UTC: yesterday is in the old year, and the season stays.
        let new_year = previous_day_at(1_798_763_400_000, 0);
        assert_eq!(new_year.query.date.as_deref(), Some("20261231"));
        assert_eq!(new_year.query.year, 2026);
    }

    #[test]
    fn after_midnight_both_dates_are_asked_for_and_football_once() {
        let (mut p, e) = late_game();
        let jobs = due_at(&mut p, &e, MIDNIGHT + 1_000);
        for sport in [
            Sport::Basketball,
            Sport::CollegeBasketball,
            Sport::Hockey,
            Sport::Baseball,
            Sport::Soccer,
        ] {
            assert_eq!(
                asked(&jobs, sport),
                (vec!["20261223"], vec!["20261222"]),
                "{sport:?}"
            );
        }
        for sport in [Sport::CollegeFootball, Sport::ProFootball] {
            assert_eq!(asked(&jobs, sport), (vec!["week"], vec![]), "{sport:?}");
        }
        // They follow the scoreboard interval. They do not add rounds of their own.
        let between = due_at(&mut p, &e, MIDNIGHT + 2_000);
        assert_eq!(asked(&between, Sport::Basketball), (vec![], vec![]));
        // A poller that was never told yesterday's date asks for today only.
        let mut plain = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        assert!(plain
            .due(MIDNIGHT, &e)
            .iter()
            .all(|j| !matches!(j.target, PollTarget::PreviousDay(_))));
    }

    #[test]
    fn a_game_that_passes_midnight_plays_on_and_ends() {
        let (mut p, mut e) = late_game();
        let today = nba(&[("next", "STATUS_SCHEDULED", "pre")]);
        // It goes on well past midnight. Both dates come in, and it keeps its place.
        for min in [1, 30, 59] {
            let now = MIDNIGHT + min * 60_000;
            due_at(&mut p, &e, now);
            feed(&mut p, &mut e, now, &NBA, &today);
            feed(&mut p, &mut e, now, &LAST_NIGHT, &late(ON));
            assert_eq!(leader(&mut e, now).as_deref(), Some("late"), "{min} min");
        }
        let end = MIDNIGHT + HOUR;
        due_at(&mut p, &e, end);
        feed(&mut p, &mut e, end, &NBA, &today);
        feed(&mut p, &mut e, end, &LAST_NIGHT, &late(OVER));
        assert_eq!(status(&e, "late"), Some(GameStatus::Final));
        assert_eq!(e.slate.ended_at("late"), Some(end));
        assert_eq!(leader(&mut e, end).as_deref(), Some("next"));
        // Before 06:00 the old date is still read. After it, not with everything over.
        let jobs = due_at(&mut p, &e, MIDNIGHT + 6 * HOUR - 1);
        assert_eq!(asked(&jobs, Sport::Basketball).1, ["20261222"]);
        let jobs = due_at(&mut p, &e, MIDNIGHT + 6 * HOUR + 15_000);
        assert_eq!(
            asked(&jobs, Sport::Basketball),
            (vec!["20261223"], vec![]),
            "nothing left on the old board"
        );
    }

    #[test]
    fn after_six_the_old_date_is_read_only_while_a_game_is_on() {
        let (mut p, mut e) = late_game();
        let mut now = MIDNIGHT + 6 * HOUR - 60_000;
        due_at(&mut p, &e, now);
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(ON));
        now = MIDNIGHT + 6 * HOUR;
        let jobs = due_at(&mut p, &e, now);
        assert_eq!(asked(&jobs, Sport::Basketball).1, ["20261222"]);
        assert!(
            asked(&jobs, Sport::Hockey).1.is_empty(),
            "a sport with nothing on is done"
        );
        // A halftime, an intermission or a delay is still on.
        feed(
            &mut p,
            &mut e,
            now,
            &LAST_NIGHT,
            &late(("STATUS_END_PERIOD", "in")),
        );
        assert_eq!(status(&e, "late"), Some(GameStatus::Intermission));
        now += 15_000;
        let jobs = due_at(&mut p, &e, now);
        assert_eq!(asked(&jobs, Sport::Basketball).1, ["20261222"]);
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(OVER));
        now += 15_000;
        let jobs = due_at(&mut p, &e, now);
        assert!(asked(&jobs, Sport::Basketball).1.is_empty());
    }

    #[test]
    fn an_app_asleep_past_six_still_asks_how_its_game_ended() {
        let (mut p, mut e) = late_game();
        // The laptop slept from 23:59 to 08:00. Today's board shows the game was left behind.
        let mut now = MIDNIGHT + 8 * HOUR;
        assert!(asked(&due_at(&mut p, &e, now), Sport::Basketball)
            .1
            .is_empty());
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        now += 15_000;
        let jobs = due_at(&mut p, &e, now);
        assert_eq!(asked(&jobs, Sport::Basketball).1, ["20261222"]);
        assert!(asked(&jobs, Sport::Hockey).1.is_empty());
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(OVER));
        assert_eq!(status(&e, "late"), Some(GameStatus::Final));
        now += 15_000;
        assert!(asked(&due_at(&mut p, &e, now), Sport::Basketball)
            .1
            .is_empty());

        // Asleep for two nights: that board does not have the game either. Asked once, not forever.
        let (mut p, mut e) = late_game();
        let mut now = MIDNIGHT + 32 * HOUR;
        due_at(&mut p, &e, now);
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        now += 15_000;
        let jobs = due_at(&mut p, &e, now);
        assert_eq!(asked(&jobs, Sport::Basketball).1, ["20261223"]);
        feed(&mut p, &mut e, now, &LAST_NIGHT, &nba(&[]));
        now += 15_000;
        assert!(asked(&due_at(&mut p, &e, now), Sport::Basketball)
            .1
            .is_empty());
        assert_eq!(leader(&mut e, now), None, "and it does not lead meanwhile");
    }

    #[test]
    fn an_app_opened_after_midnight_gets_only_what_is_still_to_finish() {
        let last_night = nba(&[
            ("over", OVER.0, OVER.1),
            ("late", ON.0, ON.1),
            ("tonight", "STATUS_SCHEDULED", "pre"),
        ]);
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let now = MIDNIGHT + HOUR / 2;
        due_at(&mut p, &e, now);
        feed(&mut p, &mut e, now, &LAST_NIGHT, &last_night);
        assert_eq!(status(&e, "over"), None, "last night's finals stay away");
        assert_eq!(status(&e, "late"), Some(GameStatus::InProgress));
        assert_eq!(status(&e, "tonight"), Some(GameStatus::Scheduled));
        assert!(e.slate.games().all(|g| g.sport == Sport::Basketball));
        // A game that was called off last night is not news either.
        let soccer = PollTarget::PreviousDay(Board::of(Sport::Soccer));
        let off = nba(&[("off", "STATUS_POSTPONED", "post")]);
        feed(&mut p, &mut e, now, &soccer, &off);
        assert_eq!(status(&e, "off"), None);
        // Opened in the afternoon, yesterday is not asked for at all.
        let e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        let jobs = due_at(&mut p, &e, MIDNIGHT + 15 * HOUR);
        assert!(jobs
            .iter()
            .all(|j| !matches!(j.target, PollTarget::PreviousDay(_))));
    }

    #[test]
    fn a_saved_tiles_game_is_looked_for_on_yesterdays_boards_once() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0));
        p.looking_for = ["over".to_string()].into();
        let noon = MIDNIGHT + 12 * HOUR;
        let (_, yesterday) = {
            let jobs = due_at(&mut p, &e, noon);
            let (today, yesterday) = asked(&jobs, Sport::Basketball);
            (today.len(), yesterday.len())
        };
        assert_eq!(yesterday, 1, "the app was closed when it ended");
        let board = nba(&[("over", OVER.0, OVER.1), ("other", OVER.0, OVER.1)]);
        feed(&mut p, &mut e, noon, &LAST_NIGHT, &board);
        assert_eq!(status(&e, "over"), Some(GameStatus::Final));
        assert_eq!(status(&e, "other"), None, "nobody asked for that one");
        // Still looking for a game of another sport, this board is not read again.
        p.looking_for = ["elsewhere".to_string()].into();
        let jobs = due_at(&mut p, &e, noon + HOUR);
        assert!(asked(&jobs, Sport::Basketball).1.is_empty());
        assert_eq!(asked(&jobs, Sport::Hockey).1.len(), 1);
    }

    #[test]
    fn the_previous_days_board_does_not_decide_the_feeds_health() {
        use crate::health::DataStatusKind;
        let (mut p, mut e) = late_game();
        let now = MIDNIGHT + 1_000;
        due_at(&mut p, &e, now);
        let kind = |p: &LivePoller| p.health.status(now).map(|s| s.kind);
        let h = || HOST.to_string();
        for failure in [
            FetchFailure::Server {
                host: h(),
                status: 503,
            },
            FetchFailure::Timeout { host: h() },
            FetchFailure::Offline { host: h() },
        ] {
            assert!(p
                .ingest_response(&mut e, now, &LAST_NIGHT, HOST, Err(&failure))
                .is_err());
            assert_eq!(kind(&p), None, "{failure:?}");
            assert!(p.health.can_poll(now));
        }
        let err = p
            .ingest_response(&mut e, now, &LAST_NIGHT, HOST, Ok("{\"secret"))
            .unwrap_err();
        assert!(err.contains(HOST) && !err.contains("secret"), "{err}");
        assert_eq!(kind(&p), None);
        assert_eq!(status(&e, "late"), Some(GameStatus::InProgress));
        // Nor does an answer clear what today's boards said.
        let lead = PollTarget::Scoreboard(Board::of(Sport::CollegeFootball));
        let down = FetchFailure::Server {
            host: h(),
            status: 503,
        };
        let _ = p.ingest_response(&mut e, now, &lead, HOST, Err(&down));
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(ON));
        assert_eq!(kind(&p), Some(DataStatusKind::AdapterError));
        // A rate limit is the host asking for fewer requests, whichever board it answers.
        p.health.record_ok(now);
        let limit = FetchFailure::RateLimited {
            host: h(),
            retry_after_s: Some(60),
        };
        let _ = p.ingest_response(&mut e, now, &LAST_NIGHT, HOST, Err(&limit));
        assert_eq!(kind(&p), Some(DataStatusKind::RateLimited));
        assert!(!p.health.can_poll(now + 59_000));
    }

    #[test]
    fn an_empty_new_day_is_not_empty_while_last_nights_game_is_on() {
        use crate::health::DataStatusKind;
        let (mut p, mut e) = late_game();
        let kind = |p: &LivePoller, now| p.health.status(now).map(|s| s.kind);
        let mut now = MIDNIGHT + 1_000;
        due_at(&mut p, &e, now);
        // Today's empty board can come in before last night's.
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        assert_eq!(kind(&p, now), None);
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(ON));
        assert_eq!(kind(&p, now), None);
        // Once it ends, the new day has no games yet.
        now += 15_000;
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(OVER));
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        assert_eq!(kind(&p, now), Some(DataStatusKind::NoGames));
        // A game found on last night's board takes the note back.
        feed(&mut p, &mut e, now, &LAST_NIGHT, &late(ON));
        assert_eq!(kind(&p, now), None);
    }

    #[test]
    fn a_game_no_board_has_any_more_does_not_lead() {
        // Last night's board cannot be read, so the game stays as it was at 23:59.
        let (mut p, mut e) = late_game();
        let today = nba(&[("next", "STATUS_SCHEDULED", "pre")]);
        let mut now = MIDNIGHT + 9 * 60_000;
        feed(&mut p, &mut e, now, &NBA, &today);
        assert_eq!(leader(&mut e, now).as_deref(), Some("late"));
        now = MIDNIGHT + 10 * 60_000;
        feed(&mut p, &mut e, now, &NBA, &today);
        assert_eq!(leader(&mut e, now).as_deref(), Some("next"));
        // An empty board counts too: the poller knows its sport.
        let (mut p, mut e) = late_game();
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        assert_eq!(leader(&mut e, now), None);
    }

    // ---- Fight boards (ez-038) ----

    const UFC: PollTarget = PollTarget::Scoreboard(Board::fights(Promotion::Ufc));
    const PFL: PollTarget = PollTarget::Scoreboard(Board::fights(Promotion::Pfl));
    const SOON: (&str, &str) = ("STATUS_SCHEDULED", "pre");
    const DAY: Millis = 24 * HOUR;

    /// A fight board of `(id, start, the card's status)`. Each card has two bouts, and one that is
    /// on has only the first of them going.
    fn cards(league: &str, rows: &[(&str, Millis, (&str, &str))]) -> String {
        let events: Vec<serde_json::Value> = rows
            .iter()
            .map(|(id, start, status)| {
                let (y, m, d) = civil_date(*start);
                let min = start % DAY / 60_000;
                let date = format!("{y}-{m:02}-{d:02}T{:02}:{:02}Z", min / 60, min % 60);
                let bout = |n: u8, status: (&str, &str)| {
                    let side = |order: u8| {
                        serde_json::json!({
                            "id": format!("{id}{n}{order}"), "order": order,
                            "athlete": {"displayName": format!("Fighter {id}{n}{order}")}
                        })
                    };
                    serde_json::json!({
                        "id": format!("{id}{n}"), "date": date,
                        "status": {"period": 1, "clock": 60,
                                   "type": {"name": status.0, "state": status.1}},
                        "competitors": [side(1), side(2)]
                    })
                };
                let last = if *status == ON { SOON } else { *status };
                serde_json::json!({
                    "id": id, "date": date, "name": format!("Card {id}"),
                    "competitions": [bout(1, *status), bout(2, last)]
                })
            })
            .collect();
        serde_json::json!({
            "leagues": [{
                "slug": league, "abbreviation": league.to_uppercase(),
                "logos": [{"href": format!("https://cdn.example.org/{league}.png"),
                           "rel": ["default"]}]
            }],
            "events": events
        })
        .to_string()
    }

    fn fight_night() -> (LivePoller, Engine) {
        (
            LivePoller::new(Box::new(EspnAdapter::new(true)), slate_query_for(0)),
            Engine::new(EngineMode::Live, EngineConfig::default()),
        )
    }

    /// Whether this round reads the UFC board and the PFL board.
    fn reads(p: &mut LivePoller, e: &Engine, now: Millis) -> (bool, bool) {
        let jobs = due_at(p, e, now);
        assert_eq!(asked(&jobs, Sport::Hockey).0.len(), 1, "the others as ever");
        let has = |t: &PollTarget| jobs.iter().any(|j| j.target == *t);
        (has(&UFC), has(&PFL))
    }

    #[test]
    fn a_fight_board_rests_until_a_card_is_near_and_then_is_read_every_round() {
        let (mut p, mut e) = fight_night();
        let start = MIDNIGHT + 20 * HOUR;
        let none = cards("pfl", &[]);
        let ufc = |status| cards("ufc", &[("card", start, status)]);
        let mut now = start - 5 * HOUR;
        // Until an answer is in, every round asks.
        assert_eq!(reads(&mut p, &e, now), (true, true));
        now += 15_000;
        assert_eq!(reads(&mut p, &e, now), (true, true));
        feed(&mut p, &mut e, now, &UFC, &ufc(SOON));
        feed(&mut p, &mut e, now, &PFL, &none);
        let read = now;
        now += 15_000;
        assert_eq!(reads(&mut p, &e, now), (false, false));
        assert_eq!(
            reads(&mut p, &e, read + FIGHT_BOARD_REST_MS),
            (true, true),
            "a change to the card still gets in"
        );
        // Half an hour before it starts, while it is on, and once more to see it end.
        now = start - FIGHT_CARD_NEAR_MS - 15_000;
        for (status, next) in [(SOON, true), (SOON, true), (ON, true), (OVER, false)] {
            feed(&mut p, &mut e, now, &UFC, &ufc(status));
            feed(&mut p, &mut e, now, &PFL, &none);
            now += 15_000;
            assert_eq!(reads(&mut p, &e, now), (next, false), "{status:?}");
        }
    }

    #[test]
    fn one_promotions_board_never_costs_the_other_its_card() {
        use crate::health::DataStatusKind;
        let (mut p, mut e) = fight_night();
        let start = MIDNIGHT + 20 * HOUR;
        let mut now = start + HOUR;
        due_at(&mut p, &e, now);
        feed(
            &mut p,
            &mut e,
            now,
            &UFC,
            &cards("ufc", &[("card", start, ON)]),
        );
        // PFL has no card, for longer than a game may be missing from its own board.
        for _ in 0..3 {
            now += 10 * 60_000;
            feed(&mut p, &mut e, now, &PFL, &cards("pfl", &[]));
        }
        assert!(!e.slate.left_out("card"));
        assert_eq!(status(&e, "card"), Some(GameStatus::InProgress));
        // Or it cannot be read at all. It is not the board that speaks for the feed.
        let down = FetchFailure::Server {
            host: HOST.into(),
            status: 503,
        };
        assert!(p
            .ingest_response(&mut e, now, &PFL, HOST, Err(&down))
            .is_err());
        assert!(p.health.status(now).map(|s| s.kind) != Some(DataStatusKind::AdapterError));
        assert!(p
            .ingest_response(&mut e, now, &PFL, HOST, Ok("<html>"))
            .is_err());
        assert_eq!(status(&e, "card"), Some(GameStatus::InProgress));
        // Its own board without it does take the card away.
        for _ in 0..3 {
            now += 10 * 60_000;
            feed(&mut p, &mut e, now, &UFC, &cards("ufc", &[]));
        }
        assert!(e.slate.left_out("card"));
    }

    #[test]
    fn a_board_of_five_weeks_gives_the_week_and_each_promotions_next_card() {
        let (mut p, mut e) = fight_night();
        let now = MIDNIGHT + 12 * HOUR;
        let ufc = cards(
            "ufc",
            &[
                ("yesterday", now - 13 * HOUR, OVER),
                ("ended", now - 11 * HOUR, OVER),
                ("on", now - 2 * HOUR, ON),
                ("tonight", now + 11 * HOUR, SOON),
                ("this-week", now + 7 * DAY, SOON),
                ("off", now + 2 * DAY, ("STATUS_CANCELED", "post")),
                ("next-month", now + 8 * DAY, SOON),
            ],
        );
        feed(&mut p, &mut e, now, &UFC, &ufc);
        // The only one of its promotion, three weeks away.
        let pfl = cards("pfl", &[("pfl-next", now + 21 * DAY, SOON)]);
        feed(&mut p, &mut e, now, &PFL, &pfl);
        let mut on_slate: Vec<(&str, bool)> = e
            .slate
            .games()
            .map(|g| (g.id.as_str(), g.card().unwrap().today))
            .collect();
        on_slate.sort_unstable();
        assert_eq!(
            on_slate,
            [
                ("ended", false),
                ("off", false),
                ("on", true),
                ("pfl-next", false),
                ("this-week", false),
                ("tonight", true),
            ]
        );
        // A card that was followed keeps its final, however long it ran.
        let late = now + 12 * HOUR;
        let over = cards("ufc", &[("on", now - 2 * HOUR, OVER)]);
        feed(&mut p, &mut e, late, &UFC, &over);
        assert_eq!(status(&e, "on"), Some(GameStatus::Final));
    }

    #[test]
    fn a_card_later_this_week_is_not_one_of_todays_games() {
        use crate::health::DataStatusKind;
        let (mut p, mut e) = fight_night();
        let start = MIDNIGHT + 3 * DAY;
        let board = cards("ufc", &[("card", start, SOON)]);
        let kind = |p: &LivePoller, now| p.health.status(now).map(|s| s.kind);
        let mut now = MIDNIGHT + 12 * HOUR;
        feed(&mut p, &mut e, now, &NBA, &nba(&[]));
        feed(&mut p, &mut e, now, &UFC, &board);
        assert_eq!(kind(&p, now), Some(DataStatusKind::NoGames));
        now = start - 60_000;
        feed(&mut p, &mut e, now, &UFC, &board);
        assert_eq!(kind(&p, now), None);
    }

    #[test]
    fn a_fight_board_is_never_asked_for_the_day_before_on_its_own() {
        let (mut p, e) = fight_night();
        let jobs = due_at(&mut p, &e, MIDNIGHT + 1_000);
        assert!(jobs.iter().any(|j| j.target == LAST_NIGHT));
        assert!(!jobs
            .iter()
            .any(|j| matches!(j.target, PollTarget::PreviousDay(b) if b.sport == Sport::Mma)));
        // The one request for each has it.
        let ufc = jobs.iter().find(|j| j.target == UFC).unwrap();
        assert!(ufc.request.url.ends_with("?dates=20261222-20270127"));
    }

    /// From the board to the gate (ez-035): the shell opens a stream once `before_start` is false.
    #[test]
    fn the_gate_opens_for_a_card_whose_first_bout_is_early() {
        let (mut p, mut e) = fight_night();
        let start = MIDNIGHT + 20 * HOUR;
        let ufc = |status| cards("ufc", &[("card", start, status)]);
        let waiting = |e: &Engine, now| e.slate.game("card").unwrap().before_start(now);
        let now = start - 10 * 60_000;
        feed(&mut p, &mut e, now, &UFC, &ufc(SOON));
        assert!(waiting(&e, now) && waiting(&e, start - 1));
        assert!(!waiting(&e, start), "card start");
        feed(&mut p, &mut e, now + 15_000, &UFC, &ufc(ON));
        assert!(!waiting(&e, now + 15_000), "a bout is on");
    }

    #[test]
    fn ufcs_mark_stands_for_mma() {
        let (mut p, mut e) = fight_night();
        let marks = |e: &mut Engine, now| {
            let snap = e.tick(now);
            let rows = snap.league_marks.into_iter();
            rows.map(|m| (m.sport, m.label)).collect::<Vec<_>>()
        };
        feed(&mut p, &mut e, 1_000, &PFL, &cards("pfl", &[]));
        assert!(marks(&mut e, 1_000).is_empty());
        feed(&mut p, &mut e, 2_000, &UFC, &cards("ufc", &[]));
        feed(&mut p, &mut e, 3_000, &PFL, &cards("pfl", &[]));
        assert_eq!(marks(&mut e, 3_000), [(Sport::Mma, "UFC".to_string())]);
    }

    #[test]
    fn unconfigured_adapter_makes_no_calls() {
        let engine = Engine::new(EngineMode::Live, EngineConfig::default());
        // ESPN before the personal-use notice is acknowledged.
        let mut p = LivePoller::new(Box::new(EspnAdapter::new(false)), slate_query_for(0));
        assert!(p.due(0, &engine).is_empty());
    }

    #[test]
    fn civil_dates() {
        assert_eq!(civil_date(0), (1970, 1, 1));
        // 2026-11-14T18:00:00Z
        assert_eq!(civil_date(1_794_679_200_000), (2026, 11, 14));
        assert_eq!(civil_date(951_782_400_000), (2000, 2, 29));
        let q = slate_query_for(1_794_679_200_000);
        assert_eq!(q.year, 2026);
        assert_eq!(q.date.as_deref(), Some("20261114"));
        // 2026-11-15 01:20 UTC is still the 14th in UTC−7, so the scoreboard date stays local.
        let late = 1_794_705_600_000;
        assert_eq!(slate_query_for(late).date.as_deref(), Some("20261115"));
        assert_eq!(
            slate_query_at(late, -7 * 3600).date.as_deref(),
            Some("20261114")
        );
        // January bowl games belong to the previous season.
        assert_eq!(slate_query_for(1_767_225_600_000).year, 2025);
    }

    #[test]
    fn removing_an_entry_frees_its_tiles_and_undo_brings_the_entry_back() {
        let mut s = Session::default();
        let e = s
            .sources
            .add_stream_link("Feed", "https://stream.example.org/a.m3u8", "", &[])
            .unwrap();
        let sid = s.sources.entry(&e).unwrap().channels[0].clone();
        s.assign_next(&sid).unwrap();
        s.watched.insert(sid.clone());
        let removed = s.remove_entry(&e, 100).expect("removed");
        assert!(!s.has_streams());
        assert!(s.sources.is_empty());
        s.restore_entry(removed, 100 + sources::entries::UNDO_WINDOW_MS - 1)
            .unwrap();
        assert_eq!(s.sources.entry(&e).unwrap().channels, vec![sid.clone()]);
        assert!(s.sources.get(&sid).is_some());
        // Undo saves it again; it does not start playing.
        assert!(!s.has_streams());
    }
}
