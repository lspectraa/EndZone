//! The engine: one tick = data → break detector → director → [`UiSnapshot`] (ADR-009).
//!
//! Live mode, demo mode and the replay harness all drive this same type, so the demo and the
//! eval exercise exactly the code that runs on a real Saturday.

use crate::bracket::{BracketBook, BracketSpot, BracketView};
use crate::breaks::picture::{self, PictureWatch};
use crate::breaks::watermark::{MarkRead, Tag, Watermark, WatermarkSignal, WatermarkTracker};
use crate::breaks::{
    BreakConfig, BreakDetector, HighlightCue, Hint, LabelledExample, TileBreakView,
};
use crate::championship;
use crate::data::slate::{Slate, SlateEvent};
use crate::data::PlaysUpdate;
use crate::director::auto_layout::{AutoLayout, AutoStyle};
use crate::director::caption::{clock, Caption};
use crate::director::sampling::SampleRates;
use crate::director::slots::{SlotAction, SlotLayer, SlotsView};
pub use crate::director::ToastKind;
use crate::director::{
    Candidate, Director, DirectorConfig, DirectorOutput, PinError, TileScore, Toast,
};
use crate::fight::{Bout, BoutPhase, FightCard};
use crate::media::{Clip, ClipLinks};
use crate::model::{
    BaseballState, Board, BreakState, DetectionMode, Game, GameId, GameStatus, LeagueMark, Millis,
    SeasonType, Side, SourceKind, Sport, Team, Tile, WinProbPoint, MAX_STREAM_DELAY_MS,
};
use crate::news::NewsCard;
use crate::open_times::Removal;
use crate::playoffs::{PlayoffAnswer, PlayoffBook, PlayoffRead, PlayoffView};
use crate::ranking::feed::{game_input, Shown};
use crate::ranking::{RankingConfig, SlateKey, TopGames, UserProfile};
use crate::timeline::{DayLog, DaySummary, Moment};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineMode {
    Demo,
    Live,
    Replay,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub director: DirectorConfig,
    pub breaks: BreakConfig,
    /// The top-game ranking's numbers (`ranking.json`).
    #[serde(default)]
    pub ranking: RankingConfig,
    /// Whose order the ranking is: the user's teams and leagues.
    #[serde(default)]
    pub user: UserProfile,
}

/// How a tile is shown in the sources table and which player it needs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileSource {
    /// Source id, so a tile can remove the stream it is playing. Empty on older snapshots.
    #[serde(default)]
    pub id: String,
    pub label: String,
    pub type_label: String,
    pub detail: String,
    pub kind: SourceKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameView {
    pub id: GameId,
    pub home: Team,
    pub away: Team,
    pub home_score: u16,
    pub away_score: u16,
    pub status: GameStatus,
    pub period: u8,
    pub clock_secs: u32,
    /// "Q4 1:58" / "HALF" / "FINAL" / "PRE". A fight card's is the bout it is at: "R2 3:14",
    /// "End R1", "Walkouts", "Up next".
    pub clock_label: String,
    /// "1st & Goal · IWS 4" (empty when not applicable). For a fight card, the bout that is on or
    /// comes next: "Oliveira vs. Lopes".
    pub situation_label: String,
    pub possession: Option<Side>,
    pub home_wp: Option<f32>,
    pub red_zone: bool,
    pub break_state: BreakState,
    /// Which sport this game is. Older snapshots default to college football.
    #[serde(default)]
    pub sport: Sport,
    /// Baseball: runners on second and/or third while play is on (the red-zone analog).
    #[serde(default)]
    pub scoring_position: bool,
    /// Baseball: inning half, outs, count, runners and line. Absent for other sports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseball: Option<BaseballState>,
    /// MMA: every bout of the card. While the score is pending it is the card as it was announced
    /// ([`FightCard::unplayed`]). Absent for other sports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fight_card: Option<FightCard>,
    /// Kickoff or first pitch, unix milliseconds. Absent when the feed didn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starts_at: Option<u64>,
    /// The stream delay is known, and the feed's score and down have not reached the
    /// picture yet. Scores and `situation_label` on this view are not for display.
    #[serde(default)]
    pub score_pending: bool,
    /// False after a decoded tile leaves a commercial, until the next commercial check
    /// still shows the game. Older snapshots default to ready.
    #[serde(default = "default_true")]
    pub return_confirmed: bool,
    /// Feed broadcast names (channel labels). Not a spoiler, so a pending score still lists them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub broadcasts: Vec<String>,
    /// Extra situation numbers the feed sent (soccer stoppage time and cards). Absent when it
    /// sent none or the score is pending.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<SportDetail>,
    /// Team stat rows as `[label, away, home]`, from the feed. Empty when it has none or the
    /// score is pending (the numbers give the game away).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub team_stats: Vec<(String, String, String)>,
    /// The league's short name from the feed, for Home's league chips. Absent when it sent none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub league: Option<String>,
    /// The championship tag on the game's thumbnail: "FINALS - GM 7", "TITLE BOUT". Not a spoiler: it
    /// is the round, not how it went. Absent for an ordinary game ([`championship::label`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub champ_label: Option<String>,
    /// The board's event headline ("Rose Bowl"), when it sent one. Live search reads it (ez-062).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Place in the top-game order, 1 first. Absent for a game with no place: postponed, over
    /// for an hour, or not a candidate. ADR-017: a place, not a score, because the UI only needs
    /// the order. See docs/adrs/017-top-game-ranking.md.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_rank: Option<u16>,
    /// The game is not over, but its sport's boards dropped it a while ago ([`Slate::off_board`]).
    /// Its score is stuck, so Home does not offer it. Absent when false and on older snapshots.
    #[serde(default, skip_serializing_if = "is_false")]
    pub off_board: bool,
    /// A playoff or bowl game. Its page leads to the bracket, when its sport has one on the boards
    /// ([`UiSnapshot::brackets`]). Absent when false and on older snapshots.
    #[serde(default, skip_serializing_if = "is_false")]
    pub postseason: bool,
}

fn is_false(v: &bool) -> bool {
    !*v
}

/// Optional situation numbers on a [`GameView`]. Each field is present only when the feed sent
/// it; the UI hides what is absent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SportDetail {
    /// Soccer: minute of stoppage time being played ("45+2'" is 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added: Option<u8>,
    /// Soccer: yellow cards, `[away, home]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub yellow: Option<[u8; 2]>,
    /// Soccer: red cards, `[away, home]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub red: Option<[u8; 2]>,
}

impl SportDetail {
    /// The detail for `g`, or `None` when the feed sent nothing for it.
    pub fn of(g: &Game) -> Option<SportDetail> {
        let s = g.pitch()?;
        let d = SportDetail {
            added: (s.added_secs > 0 && g.status == GameStatus::InProgress)
                .then(|| u8::try_from(s.added_secs.div_ceil(60).max(1)).unwrap_or(u8::MAX)),
            // Cards only once there is one; a clean game sends nothing.
            yellow: (s.yellow != [0, 0]).then_some(s.yellow),
            red: (s.red != [0, 0]).then_some(s.red),
        };
        (d.added.is_some() || d.yellow.is_some() || d.red.is_some()).then_some(d)
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileView {
    pub index: u8,
    pub game_id: Option<GameId>,
    pub featured: bool,
    pub audible: bool,
    pub pinned: bool,
    pub red_zone: bool,
    /// Baseball: the tile's game has runners in scoring position.
    #[serde(default)]
    pub scoring_position: bool,
    pub brk: TileBreakView,
    pub source: Option<TileSource>,
    pub detection: DetectionMode,
    /// The user turned commercial detection off for this stream. Halftime, a delay
    /// and the final still apply. Older snapshots default to detection on.
    #[serde(default)]
    pub breaks_off: bool,
    /// A linear network. Commercial detection stays off. Older snapshots default to false.
    #[serde(default)]
    pub linear: bool,
    pub delay_ms: u64,
    /// The user edited this delay. Picture matching leaves it alone until they follow again.
    #[serde(default)]
    pub delay_locked: bool,
    /// What the decoded picture is doing for this tile. `off` for provider windows.
    #[serde(default)]
    pub picture: PictureStatus,
    pub matched_by: Option<String>,
    /// The game is final and the user chose Keep watching. A kept final is not auto-muted
    /// while it holds the audio (R11). Old snapshots default to false.
    #[serde(default)]
    pub kept: bool,
    /// The game is final and this tile held the audio on the tick it went final, so Keep
    /// watching hands the sound straight back. Old snapshots default to false.
    #[serde(default)]
    pub had_audio: bool,
    /// Clock read off the scorebug, such as "Q3 12:04". Absent until a frame shows one.
    /// After that, a frame that cannot read the clock keeps this last stream value.
    /// The score on the player uses this instead of the feed clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen_clock: Option<String>,
    /// When this final leaves the grid unless the user keeps it (ADR-016). Engine time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closes_at: Option<Millis>,
    /// The full countdown, so the bar is `remaining / close_total_ms`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub close_total_ms: Option<u64>,
    /// How often the UI should sample this tile's picture: the commercial check, or twice that
    /// for a decoded tile in the lower-scoring half (`director::sampling`, ez-006). 0 when the
    /// engine does not read this tile's frames (not decoded, linear). Old snapshots: 0, and the
    /// UI uses the Settings interval.
    #[serde(default)]
    pub sample_ms: u64,
    /// When this stream was opened. The shell fills it in. None on a tile with no stream.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<Millis>,
}

impl TileView {
    /// The break state the layouts go by: Auto's games in play
    /// ([`crate::director::auto_layout::in_play`]) and the phone's screens
    /// ([`crate::director::slots::input_from_snapshot`]). With commercial detection off for the
    /// stream (`breaks_off`) or on a linear channel, a likely break or a commercial counts as
    /// live. Halftime, intermission, a delay and the final stay what they are. The engine never
    /// sends a commercial for such a tile; this holds older or hand-built snapshots to the same
    /// rule.
    pub fn layout_state(&self) -> BreakState {
        if (self.breaks_off || self.linear)
            && matches!(self.brk.state, BreakState::Break | BreakState::LikelyBreak)
        {
            BreakState::Live
        } else {
            self.brk.state
        }
    }
}

/// How the decoded picture is contributing to a tile. Old snapshots default to `off`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PictureStatus {
    #[default]
    Off,
    /// Frames are arriving and the clock font is not learned yet.
    Learning,
    /// Delay is following the on-screen game clock.
    Reading,
    /// The user is holding a delay. Compact marks still confirm breaks.
    Held,
}

/// How firmly the director holds the featured tile (the caption card's meter).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DwellView {
    /// How long the tile has been featured.
    pub on_air_ms: u64,
    /// Points a challenger needs over the featured FeatureScore (stickiness + margin, or 0 when
    /// the featured game's situation ended, it entered garbage time or its picture degraded).
    pub barrier: f32,
    pub free: bool,
    /// Best challenger's score over what it would need, in thousandths (the meter fill).
    pub pressure_permille: u16,
    pub label: String,
    /// A big moment holds the featured tile this much longer (normal cuts wait).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastView {
    pub id: u64,
    pub kind: ToastKind,
    pub text: String,
    pub at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiSnapshot {
    pub now: Millis,
    pub mode: EngineMode,
    /// Shared from tick to tick: a game nothing changed about keeps its `Arc`, so a reader can
    /// tell "the same as last time" by the pointer (ez-039).
    pub games: Vec<Arc<GameView>>,
    pub tiles: Vec<TileView>,
    pub featured: Option<u8>,
    pub pinned: Option<u8>,
    pub director_on: bool,
    /// True while the director is on: the audio tile is the featured tile. There is
    /// no separate follow switch. False while the director is off, when a manual pick
    /// can hold the audio on one tile.
    pub audio_follow: bool,
    pub audio_tile: Option<u8>,
    pub caption: Option<Caption>,
    pub dwell: Option<DwellView>,
    /// The director rail: every tile's FeatureScore, best first, excluded tiles last.
    pub scores: Vec<TileScore>,
    pub toasts: Vec<ToastView>,
    pub news: Vec<NewsCard>,
    /// Bumped when the headline list changes. The UI refetches a summary from this.
    #[serde(default)]
    pub news_rev: u64,
    /// Bumped when a game's summary stats change. The stats themselves stay off this snapshot.
    #[serde(default)]
    pub detail_rev: u64,
    pub clips: Vec<Clip>,
    /// Data-feed problem or empty-state line (live mode; set by the shell from the poller's
    /// health). Absent when everything is fine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_status: Option<crate::health::DataStatus>,
    /// The phone's screens (`director::slots`): which tiles the phone decodes. Absent unless the
    /// phone turned the layer on with `set_slots` (the desktop never does).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slots: Option<SlotsView>,
    /// The desktop's Auto layout shape (`director::auto_layout`): an equal grid when no game in
    /// play leads the others by more than the switch margin, else a main tile plus the rest.
    /// Old snapshots default to the main-plus shape, which is what Auto always used.
    #[serde(default)]
    pub auto_style: AutoStyle,
    /// Tiles that size Auto's grid, after the layout wait. The UI keeps this set until a new one
    /// has been wanted for `settle_ms`. A stream added or removed is already reflected here.
    /// Old snapshots default to empty, and the UI then sizes from the live tiles.
    #[serde(default)]
    pub auto_on: Vec<u8>,
    /// The league mark each scoreboard sent (ez-012): sport-level news thumbnails show it when a
    /// story names no confident team. Empty until a board with a mark arrives.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub league_marks: Vec<LeagueMark>,
    /// Starred teams from the league lists (set by the shell): a news thumbnail about a team
    /// with no game on the board takes its colour and logo from here. Empty in demo mode.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub news_teams: Vec<crate::model::CatalogTeam>,
    /// The big moments of today's games, in the order they came to light (ez-056). An unchanged
    /// one keeps its `Arc`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub moments: Vec<Arc<Moment>>,
    /// The day in short, once its last game is over (ez-065).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day_summary: Option<Arc<DaySummary>>,
    /// The brackets of the tournaments on the boards (ez-090). An unchanged one keeps its `Arc`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub brackets: Vec<Arc<BracketView>>,
    /// The playoffs the user opened from the Sports section (ez-091). An unchanged one keeps its
    /// `Arc`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub playoffs: Vec<Arc<PlayoffView>>,
    /// Old games that were taken out, oldest first. The shell fills it in, for Settings ›
    /// Diagnostics. ADR-019, see docs/adrs/019-old-games.md.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removals: Vec<Removal>,
}

impl UiSnapshot {
    /// Whether `next` changes something the viewer acts on (ez-006 PERF-4): a tile's break state,
    /// mute, halftime band or back flash, who is featured, pinned or heard, a kept or closing
    /// final, the director switch, the caption, a toast, the phone's screens, the Auto layout,
    /// the tile set or a source. The shell emits a snapshot after a picture sample only when this
    /// is true; the polling loop still emits every pass (at most 1 s), so clock text, countdowns,
    /// scores on the rail and the dwell meter follow at that cadence instead of per sample.
    pub fn decisions_differ(&self, next: &UiSnapshot) -> bool {
        fn tile_same(a: &TileView, b: &TileView) -> bool {
            a.index == b.index
                && a.game_id == b.game_id
                && (a.featured, a.audible, a.pinned, a.kept, a.had_audio)
                    == (b.featured, b.audible, b.pinned, b.kept, b.had_audio)
                && (a.brk.state, a.brk.muted, a.brk.halftime, a.brk.mode)
                    == (b.brk.state, b.brk.muted, b.brk.halftime, b.brk.mode)
                && a.brk.back_flash == b.brk.back_flash
                && (a.detection, a.breaks_off, a.linear, a.delay_locked)
                    == (b.detection, b.breaks_off, b.linear, b.delay_locked)
                && (a.closes_at, a.red_zone, a.scoring_position, a.sample_ms)
                    == (b.closes_at, b.red_zone, b.scoring_position, b.sample_ms)
                && a.source == b.source
        }
        fn game_same(a: &GameView, b: &GameView) -> bool {
            a.id == b.id
                && a.break_state == b.break_state
                && a.return_confirmed == b.return_confirmed
        }
        fn slots_same(a: Option<&SlotsView>, b: Option<&SlotsView>) -> bool {
            match (a, b) {
                (None, None) => true,
                (Some(a), Some(b)) => {
                    a.capacity == b.capacity
                        && a.order == b.order
                        && a.pins == b.pins
                        && a.last == b.last
                }
                _ => false,
            }
        }
        let tiles_same = self.tiles.len() == next.tiles.len()
            && self
                .tiles
                .iter()
                .zip(&next.tiles)
                .all(|(a, b)| tile_same(a, b));
        let games_same = self.games.len() == next.games.len()
            && self
                .games
                .iter()
                .zip(&next.games)
                .all(|(a, b)| game_same(a, b));
        let toasts_same = self.toasts.len() == next.toasts.len()
            && self
                .toasts
                .iter()
                .zip(&next.toasts)
                .all(|(a, b)| a.id == b.id);
        !(tiles_same
            && games_same
            && toasts_same
            && self.mode == next.mode
            && self.featured == next.featured
            && self.pinned == next.pinned
            && self.director_on == next.director_on
            && self.audio_follow == next.audio_follow
            && self.audio_tile == next.audio_tile
            && self.caption == next.caption
            && self.news_rev == next.news_rev
            && self.detail_rev == next.detail_rev
            && self.data_status == next.data_status
            && slots_same(self.slots.as_ref(), next.slots.as_ref())
            && self.auto_style == next.auto_style
            && self.auto_on == next.auto_on)
    }
}

/// Top and bottom bands of a decoded frame, for the system text engine.
/// The shell reads `gray` and does not leave it with the engine.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OcrSample {
    pub width: u16,
    pub height: u16,
    /// Rows of `gray` that are the top band. The rest is the bottom band.
    pub top: u16,
    /// Share of the full picture covered by the top band.
    pub top_frac: f32,
    /// Share of the full picture covered by the bottom band.
    pub bottom_frac: f32,
    pub gray: String,
}

/// User commands from the UI (keyboard map in the NOTES).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    /// Enter/Space on a tile.
    TogglePin { tile: u8 },
    /// Click a tile: feature it without pinning, so the director can move on.
    Feature { tile: u8 },
    /// Esc.
    Unpin,
    /// B.
    ItsBack { tile: u8 },
    /// N.
    NotABreak { tile: u8 },
    /// Forget the learned scorebug on this tile and search the picture again.
    ResetScorebug { tile: u8 },
    /// Turn commercial detection on or off for the stream on this tile.
    /// `on` is false to stop muting for a commercial. Halftime, a delay and the final stay.
    SetCommercials { tile: u8, on: bool },
    /// D.
    SetDirector { on: bool },
    /// Hear this tile. Ignored while the director is on: the audio stays on the
    /// featured game.
    SetAudioTile { tile: u8 },
    /// Silence the current audio tile. Ignored while the director is on.
    ClearAudio,
    /// Keep watching a final (K). Stops the 1-minute auto-close. The tile stays until the
    /// user closes it, and it is no longer auto-muted while it holds the audio (R11).
    KeepStream { tile: u8 },
    /// Delay −/+ in the sources table. Locks the delay so the picture stops overwriting it.
    NudgeDelay { tile: u8, delta_ms: i64 },
    /// `on` follows the on-screen clock again. `off` holds the current delay.
    SetDelayFollow { tile: u8, on: bool },
    /// One downscaled grayscale frame from a decoded player. Ignored for data-only tiles.
    /// `read` is filled by the shell from the system text engine. `ocr` is the larger
    /// band sample the shell reads, and the shell clears it before the engine stores
    /// the command.
    ObserveFrame {
        tile: u8,
        width: u16,
        height: u16,
        gray: String,
        #[serde(default)]
        read: Option<Vec<crate::breaks::picture::ScreenWord>>,
        #[serde(default)]
        ocr: Option<OcrSample>,
    },
    /// Manual game mapping for a tile (None = back to auto).
    MapTile { tile: u8, game_id: Option<GameId> },
    /// The phone's screens: turn the layer on with this many screens (1–4, capped at 4); 0
    /// turns it off. `unplayable`: tiles whose stream this device can't play.
    SetSlots {
        capacity: u8,
        #[serde(default)]
        unplayable: Vec<u8>,
    },
    /// Keep on the phone's promotion toast: undo promotion `id`.
    KeepSlot { id: u64 },
    /// Pin or unpin a tile on the phone's screens.
    PinSlot { tile: u8 },
    /// Put `incoming` on the phone screen where `outgoing` is.
    SwapSlot { outgoing: u8, incoming: u8 },
    /// Two tiles on the phone's screens trade places.
    TradeSlots { a: u8, b: u8 },
    /// Put a tile on the phone's screens (a free screen, else the weakest unpinned one).
    AddSlot { tile: u8 },
    /// Take a tile off the phone's screens for a while.
    RemoveSlot { tile: u8 },
    /// A bracket is on screen, so its structure is worth reading ([`BracketBook::unread`]). With a
    /// sport, it was opened from the Sports section: that league's seeds and games are read too
    /// ([`PlayoffBook::unread`]), and a second time tries again what failed.
    OpenBracket {
        #[serde(default)]
        sport: Option<Sport>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    pub ok: bool,
    pub message: Option<String>,
    pub label: Option<LabelledExample>,
}

const MAX_TOASTS: usize = 6;
const MAX_NEWS: usize = crate::news::SNAPSHOT_HEADLINES;
/// Highlight clips on the snapshot.
pub const MAX_CLIPS: usize = 12;
/// A commercial longer than this, outside a period break, resets the scorebug (ez-046).
const COMMERCIAL_SCOREBUG_RESET_MS: Millis = 300_000;
/// A live picture is watched for this long before a sparse clock read can reset the scorebug (ez-046).
const CLOCK_READ_WINDOW_MS: Millis = 300_000;
/// Fewer than this many successful clock reads in a full [`CLOCK_READ_WINDOW_MS`] resets the scorebug.
const CLOCK_READ_MIN_SUCCESS: usize = 5;
/// No text sample for this long means capture stalled, so the sparse-read reset waits.
const CLOCK_READ_STALE_MS: Millis = 15_000;

/// Snapshot of a tile while scanning for a stuck commercial (ez-046).
struct StuckCommercialTile {
    index: u8,
    game_id: Option<GameId>,
    source_id: Option<String>,
    linear: bool,
    breaks_off: bool,
}

/// One tile's continuous commercial stretch, used to auto-reset a stuck scorebug.
#[derive(Debug, Clone)]
struct StuckCommercial {
    game_id: Option<GameId>,
    source_id: Option<String>,
    since: Millis,
    last_reset: Option<Millis>,
}

/// Successful game-clock reads on one tile during the current live span (ez-046).
#[derive(Debug, Clone)]
struct ClockReadWindow {
    game_id: Option<GameId>,
    source_id: Option<String>,
    since: Millis,
    successes: usize,
    /// Picture samples that included a system text read.
    samples: usize,
    last_sample: Millis,
}

#[derive(Debug, Clone)]
pub struct Engine {
    pub mode: EngineMode,
    pub slate: Slate,
    pub detector: BreakDetector,
    pub director: Director,
    pub tiles: Vec<Tile>,
    sources: BTreeMap<u8, TileSource>,
    audio_tile: Option<u8>,
    has_pbp: HashSet<GameId>,
    news: VecDeque<NewsCard>,
    news_rev: u64,
    details: BTreeMap<GameId, crate::detail::GameDetail>,
    detail_rev: u64,
    clips: VecDeque<Clip>,
    clip_links: ClipLinks,
    /// Each game's last view and what it was drawn from, in board order.
    views: Vec<(ViewOf, Arc<GameView>)>,
    toasts: VecDeque<ToastView>,
    next_toast: u64,
    last: Option<DirectorOutput>,
    pictures: BTreeMap<u8, PictureWatch>,
    /// Per-tile watermark state (REPLAY / HIGHLIGHT / LIVE tag, network mark) from the frames.
    marks: BTreeMap<u8, WatermarkTracker>,
    /// Tiles the user asked to keep watching after the game went final (R11).
    close_hold: BTreeSet<u8>,
    /// Tiles whose game is final, and whether each held the audio when it went final.
    went_final: BTreeMap<u8, bool>,
    /// When an unkept final leaves the grid (ADR-016). The shell removes the tile.
    final_deadline: BTreeMap<u8, Millis>,
    /// When each tile's last picture sample was taken (the commercial-check gate).
    last_frame: BTreeMap<u8, Millis>,
    /// The phone's screens (off unless the phone turns them on).
    slots: SlotLayer,
    /// The desktop's Auto layout shape, with its settle time.
    auto_layout: AutoLayout,
    /// Which decoded tiles sample at the reduced rate, by director score (ez-006).
    sample_rates: SampleRates,
    /// The league mark each sport's scoreboard sent, for sport-level news thumbnails (ez-012).
    league_marks: BTreeMap<Sport, LeagueMark>,
    /// The top-game order, with its cached global scores (ez-019).
    top_games: TopGames,
    /// Continuous commercial stretches, for the >5 min scorebug reset (ez-046).
    stuck_commercial: BTreeMap<u8, StuckCommercial>,
    /// Successful clock reads in the current 5-minute live span, for the second scorebug reset (ez-046).
    clock_reads: BTreeMap<u8, ClockReadWindow>,
    /// The time each picture's game clock shows, and since when (ez-058).
    clock_stands: BTreeMap<u8, ClockStand>,
    /// Today's moments across the slate (ez-056).
    day_log: DayLog,
    /// The playoff brackets of the games on the boards (ez-090).
    brackets: BracketBook,
    /// The playoffs that were opened from the Sports section (ez-091).
    playoffs: PlayoffBook,
    /// Live with streams only: no data feed is switched on.
    no_feed: bool,
}

/// A game clock on the picture that has read `secs` from `since` to `seen`.
#[derive(Debug, Clone, Copy)]
struct ClockStand {
    secs: u32,
    since: Millis,
    seen: Millis,
}

/// What a game's view is drawn from. The same again draws the same view.
#[derive(Debug, Clone)]
struct ViewOf {
    /// The board on screen ([`Engine::shown`]).
    game: Arc<Game>,
    status: GameStatus,
    score_pending: bool,
    return_confirmed: bool,
    break_state: BreakState,
    top_rank: Option<u16>,
    off_board: bool,
}

impl ViewOf {
    fn same(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.game, &other.game)
            && self.status == other.status
            && self.score_pending == other.score_pending
            && self.return_confirmed == other.return_confirmed
            && self.break_state == other.break_state
            && self.top_rank == other.top_rank
            && self.off_board == other.off_board
    }

    fn view(&self) -> GameView {
        let (g, score_pending) = (self.game.as_ref(), self.score_pending);
        let fight_card = g.card().map(|card| {
            if score_pending {
                card.unplayed()
            } else {
                card.clone()
            }
        });
        GameView {
            id: g.id.clone(),
            home: g.home.clone(),
            away: g.away.clone(),
            home_score: if score_pending { 0 } else { g.home_score },
            away_score: if score_pending { 0 } else { g.away_score },
            status: self.status,
            period: g.period,
            clock_secs: if score_pending { 0 } else { g.clock_secs },
            clock_label: if score_pending {
                String::new()
            } else {
                clock_label(g)
            },
            situation_label: if score_pending {
                String::new()
            } else {
                situation_label(g)
            },
            possession: if score_pending {
                None
            } else {
                g.situation.possession
            },
            home_wp: if score_pending {
                None
            } else {
                g.win_prob.map(|w| (w.home * 1000.0).round() / 1000.0)
            },
            red_zone: !score_pending
                && g.status == GameStatus::InProgress
                && g.situation.in_red_zone()
                && g.situation.possession.is_some(),
            sport: g.sport,
            scoring_position: !score_pending && scoring_position_now(g),
            baseball: if score_pending {
                None
            } else {
                g.diamond().cloned()
            },
            champ_label: championship::label(g, self.status, fight_card.as_ref()),
            fight_card,
            starts_at: g.starts_at,
            score_pending,
            return_confirmed: self.return_confirmed,
            break_state: self.break_state,
            broadcasts: g.broadcasts.iter().map(|b| b.name.clone()).collect(),
            detail: if score_pending {
                None
            } else {
                SportDetail::of(g)
            },
            team_stats: if score_pending {
                Vec::new()
            } else {
                g.team_stats
                    .iter()
                    .map(|s| (s.label.clone(), s.away.clone(), s.home.clone()))
                    .collect()
            },
            league: g.league.clone(),
            note: g.note.clone(),
            top_rank: self.top_rank,
            off_board: self.off_board,
            postseason: g.season() == Some(SeasonType::Postseason),
        }
    }
}

impl GameView {
    /// A game that is on none of the app's boards, as it was read (ez-091). No stream of it is
    /// matched, so there is nothing to hold its score back for.
    pub(crate) fn as_read(game: Arc<Game>) -> Self {
        ViewOf {
            status: game.status,
            game,
            score_pending: false,
            return_confirmed: false,
            break_state: BreakState::default(),
            top_rank: None,
            off_board: false,
        }
        .view()
    }
}

/// Field position label from the scoreboard's view ("IWS 4", "GBU 38", "50").
pub fn spot_label(g: &Game) -> Option<String> {
    let y = g.situation.yards_to_goal?;
    let off = g.situation.possession?;
    Some(match y {
        50 => "50".into(),
        y if y < 50 => format!("{} {y}", g.team(off.other()).abbr),
        y => format!("{} {}", g.team(off).abbr, 100 - u16::from(y)),
    })
}

pub fn situation_label(g: &Game) -> String {
    if let Some(card) = g.card() {
        return match g.status {
            GameStatus::InProgress | GameStatus::Intermission => {
                card.current().map(Bout::matchup).unwrap_or_default()
            }
            _ => String::new(),
        };
    }
    if g.status != GameStatus::InProgress {
        return String::new();
    }
    if let Some(b) = g.diamond() {
        return baseball_situation_label(b);
    }
    let s = &g.situation;
    let spot = spot_label(g).unwrap_or_default();
    if s.is_try {
        return format!("Try (PAT) · {spot}")
            .trim_end_matches(" · ")
            .to_string();
    }
    match s.down {
        Some(d) => {
            let ord = ["", "1st", "2nd", "3rd", "4th"][usize::from(d.min(4))];
            let dist = if s.goal_to_go {
                "Goal".to_string()
            } else {
                s.distance.map(|x| x.to_string()).unwrap_or_default()
            };
            if spot.is_empty() {
                format!("{ord} & {dist}")
            } else {
                format!("{ord} & {dist} · {spot}")
            }
        }
        None => spot,
    }
}

/// "1 out · 2-1 · runners on 2nd & 3rd". Empty between halves (the clock label says "Mid 5th").
pub fn baseball_situation_label(b: &BaseballState) -> String {
    if !b.half.in_play() {
        return String::new();
    }
    let outs = match b.outs {
        1 => "1 out".to_string(),
        n => format!("{n} outs"),
    };
    format!("{outs} · {}-{} · {}", b.balls, b.strikes, b.bases_words())
}

/// Baseball: runners in scoring position while someone is batting.
fn scoring_position_now(g: &Game) -> bool {
    g.status == GameStatus::InProgress
        && g.diamond()
            .is_some_and(|b| b.half.in_play() && b.outs < 3 && b.risp())
}

/// Label for the clock read off the picture. Period uses the game's sport, so a
/// "3rd" on a football broadcast is "Q3" and on a hockey broadcast is "P3".
fn screen_clock_label(sport: Sport, watch: &PictureWatch) -> Option<String> {
    // A fight broadcast puts up other times on a plate ("TKO · R1 · 4:12"). The feed's label also
    // has the walkouts and the end of a round, which a clock does not.
    if sport == Sport::Mma {
        return None;
    }
    if watch.display_halftime() {
        return Some("HALF".into());
    }
    let prefix = if let Some(n) = watch.display_overtime() {
        if n <= 1 {
            "OT".into()
        } else {
            format!("OT{n}")
        }
    } else if let Some(p) = watch.screen_period() {
        sport.period_label(p)
    } else {
        String::new()
    };
    // Football overtime has no clock. The mark on its own is the label.
    // A missed read keeps the last stream clock instead of dropping back to the feed.
    let Some(secs) = watch.display_clock_secs() else {
        return watch.display_overtime().map(|_| prefix);
    };
    // A count-up scorebug ("67:12") reads as the minute being played.
    if sport.clock_counts_up() {
        return Some(format!("{}'", secs.div_ceil(60).max(1)));
    }
    let time = clock(secs);
    Some(if prefix.is_empty() {
        time
    } else {
        format!("{prefix} {time}")
    })
}

/// Where a fight card is: "R2 3:14", "End R2", "Walkouts", "Up next". The same moments as the
/// caption's headline, in the ticker's length.
fn bout_label(g: &Game, card: &FightCard) -> String {
    let Some(bout) = card.current() else {
        return "Live".into();
    };
    let round = g.sport.period_label(bout.round);
    match bout.phase {
        BoutPhase::InRound => format!("{round} {}", clock(bout.clock_secs)),
        BoutPhase::BetweenRounds => format!("End {round}"),
        BoutPhase::Walkouts => "Walkouts".into(),
        BoutPhase::Over => "Fight over".into(),
        BoutPhase::Scheduled | BoutPhase::CalledOff => "Up next".into(),
    }
}

pub fn clock_label(g: &Game) -> String {
    if let (GameStatus::InProgress, Some(b)) = (g.status, g.diamond()) {
        return crate::director::caption::inning_words(g, b);
    }
    if let (GameStatus::InProgress | GameStatus::Intermission, Some(card)) = (g.status, g.card()) {
        return bout_label(g, card);
    }
    match g.status {
        GameStatus::Scheduled => "PRE".into(),
        GameStatus::Final => "FINAL".into(),
        GameStatus::Halftime => "HALF".into(),
        GameStatus::Intermission => "BRK".into(),
        GameStatus::Delayed => "DELAY".into(),
        GameStatus::Postponed => "PPD".into(),
        GameStatus::InProgress if g.shootout() => "PENS".into(),
        GameStatus::InProgress if g.sport.clock_counts_up() => g.minute_label(),
        GameStatus::InProgress => {
            format!("{} {}", g.sport.period_label(g.period), clock(g.clock_secs))
        }
    }
}

fn picture_status(
    detection: DetectionMode,
    locked: bool,
    watch: Option<&PictureWatch>,
) -> PictureStatus {
    if detection != DetectionMode::DataAndScorebug {
        PictureStatus::Off
    } else if locked {
        PictureStatus::Held
    } else {
        match watch {
            Some(w) if w.confident() => PictureStatus::Reading,
            Some(w) if w.seen() => PictureStatus::Learning,
            _ => PictureStatus::Off,
        }
    }
}

/// When the phone's audio tile is not on a screen, hear the best shown tile that can be heard
/// (not in a break, or a kept final), else the first one. A broken stream can leave while the
/// director still features it; the picture on screen should be the one heard. With the director
/// off (`follow` false) only the snapshot changes, so the user's own pick comes back once its
/// tile is on screen again.
pub(crate) fn hear_shown_tile(snap: &mut UiSnapshot, audio: &mut Option<u8>, follow: bool) {
    let Some(slots) = snap.slots.as_ref() else {
        return;
    };
    let Some(current) = *audio else {
        return;
    };
    if slots.order.is_empty() || slots.order.contains(&current) {
        return;
    }
    let score = |t: u8| {
        slots
            .candidates
            .iter()
            .find(|c| c.tile == t)
            .map_or(0.0, |c| c.score)
    };
    let heard = |t: u8| {
        snap.tiles
            .iter()
            .any(|v| v.index == t && (!v.brk.muted || v.kept))
    };
    let best = slots
        .order
        .iter()
        .copied()
        .filter(|t| heard(*t))
        .max_by(|a, b| {
            score(*a)
                .partial_cmp(&score(*b))
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(b.cmp(a))
        });
    let Some(next) = best.or_else(|| slots.order.first().copied()) else {
        return;
    };
    if follow {
        *audio = Some(next);
    }
    snap.audio_tile = Some(next);
    for t in &mut snap.tiles {
        t.audible = t.index == next && (!t.brk.muted || t.kept);
    }
}

impl Engine {
    pub fn new(mode: EngineMode, cfg: EngineConfig) -> Self {
        Self {
            mode,
            slate: Slate::new(),
            detector: BreakDetector::new(cfg.breaks),
            director: Director::new(cfg.director),
            tiles: vec![],
            sources: BTreeMap::new(),
            audio_tile: None,
            has_pbp: HashSet::new(),
            news: VecDeque::new(),
            news_rev: 0,
            details: BTreeMap::new(),
            detail_rev: 0,
            clips: VecDeque::new(),
            clip_links: ClipLinks::default(),
            views: Vec::new(),
            toasts: VecDeque::new(),
            next_toast: 1,
            last: None,
            pictures: BTreeMap::new(),
            marks: BTreeMap::new(),
            close_hold: BTreeSet::new(),
            went_final: BTreeMap::new(),
            final_deadline: BTreeMap::new(),
            last_frame: BTreeMap::new(),
            slots: SlotLayer::default(),
            auto_layout: AutoLayout::default(),
            sample_rates: SampleRates::default(),
            league_marks: BTreeMap::new(),
            top_games: TopGames::new(cfg.ranking, cfg.user),
            stuck_commercial: BTreeMap::new(),
            clock_reads: BTreeMap::new(),
            clock_stands: BTreeMap::new(),
            day_log: DayLog::default(),
            brackets: BracketBook::default(),
            playoffs: PlayoffBook::default(),
            no_feed: false,
        }
    }

    /// The phone's screen layer, to carry over when the engine is rebuilt (Demo ↔ Live, the
    /// demo loop). The layer resets its times when the new engine's clock is behind.
    pub fn slot_layer(&self) -> &SlotLayer {
        &self.slots
    }

    pub fn set_slot_layer(&mut self, layer: SlotLayer) {
        self.slots = layer;
    }

    /// Today's moments, to carry over when a live engine is rebuilt for new settings.
    pub fn day_log(&self) -> &DayLog {
        &self.day_log
    }

    pub fn set_day_log(&mut self, log: DayLog) {
        self.day_log = log;
    }

    /// The brackets, to carry over when a live engine is rebuilt for new settings. What was read of
    /// their structure is not asked for again.
    pub fn bracket_book(&self) -> &BracketBook {
        &self.brackets
    }

    pub fn set_bracket_book(&mut self, book: BracketBook) {
        self.brackets = book;
    }

    /// The playoffs that were read, to carry over the same way (ez-091).
    pub fn playoff_book(&self) -> &PlayoffBook {
        &self.playoffs
    }

    pub fn set_playoff_book(&mut self, book: PlayoffBook) {
        self.playoffs = book;
    }

    /// Whether the app has a data feed to read brackets from.
    pub fn set_feed(&mut self, on: bool) {
        self.no_feed = !on;
    }

    /// An answer for a bracket, or `None` when it could not be read.
    pub fn learn_playoffs(
        &mut self,
        now: Millis,
        sport: Sport,
        read: PlayoffRead,
        answer: Option<PlayoffAnswer>,
    ) {
        match answer {
            Some(answer) => self.playoffs.learn(now, sport, read, answer),
            None => self.playoffs.failed(sport, read),
        }
    }

    /// Where the feed says a tournament game is in its bracket (ez-090).
    pub fn learn_bracket_spot(&mut self, game_id: &str, spot: BracketSpot) {
        self.brackets.learn(game_id, spot);
    }

    /// Local time minus UTC. The day log tells one day from the next with it.
    pub fn set_local_offset(&mut self, secs: i64) {
        self.day_log.set_offset(secs);
    }

    /// A tile's next picture sample is due (Settings → "Commercial check",
    /// `BreakConfig::check_interval_ms`). The UI samples on that interval; a sample that comes
    /// sooner (with a quarter of slack for timer jitter) is dropped, so the shell can skip the
    /// text read for it too. A linear channel is never due: it has no scorebug, and nothing it
    /// shows is used, so the shell does not grab or read its frames.
    pub fn frame_due(&self, tile: u8, now: Millis) -> bool {
        if self.tiles.iter().any(|t| t.index == tile && t.linear) {
            return false;
        }
        let every = self.sample_interval_ms(tile);
        self.last_frame
            .get(&tile)
            .is_none_or(|at| now.saturating_sub(*at) >= every - every / 4)
    }

    /// This tile's picture sampling interval: the commercial check, or `slow_factor` times it
    /// in the lower-scoring half of the decoded tiles ([`crate::director::sampling`]).
    pub fn sample_interval_ms(&self, tile: u8) -> u64 {
        self.sample_rates.interval_ms(
            tile,
            self.detector.cfg.check_interval_ms,
            &self.director.cfg.sampling,
        )
    }

    /// How long a tile's samples can stop before the next one counts as coming back after a
    /// gap ([`crate::breaks::PICTURE_GAP_INTERVALS`]).
    fn picture_gap_ms(&self, tile: u8) -> Millis {
        crate::breaks::PICTURE_GAP_INTERVALS
            .saturating_mul(self.sample_interval_ms(tile))
            .max(crate::breaks::PICTURE_GAP_MIN_MS)
    }

    /// The first picture sample after a gap (the window was hidden or minimized, the machine
    /// slept, the stream stalled): the detector's scorebug counts, the picture watch's counts of
    /// frames in a row and the watermark smoothing start over, so the next decision is made on fresh
    /// frames. The break state and what was learned about the stream stay (ez-006).
    fn restart_picture(&mut self, tile: u8) {
        self.detector.restart_picture(tile);
        if let Some(w) = self.pictures.get_mut(&tile) {
            w.restart_after_gap();
        }
        if let Some(m) = self.marks.get_mut(&tile) {
            m.restart();
        }
    }

    /// Note which tiles just went final and whether each held the audio at that moment.
    /// Runs before the director, so `audio_tile` is still the one from before this tick.
    /// An unkept final gets a deadline of now + [`FinalsConfig::auto_close_ms`]. Keeping,
    /// releasing, or the game leaving Final clears it. A tick where the break view flickers
    /// off Final while the game is still Final keeps the same deadline. The engine does not
    /// remove the tile; [`Engine::finals_due`] tells the shell to.
    fn note_finals(&mut self, now: Millis, views: &BTreeMap<u8, TileBreakView>) {
        let auto_close = self.director.cfg.finals.auto_close_ms;
        for (index, v) in views {
            let game_final = self
                .tiles
                .iter()
                .find(|t| t.index == *index)
                .and_then(|t| t.game_id.as_deref())
                .and_then(|id| self.slate.game(id))
                .is_some_and(|g| g.status.is_over());
            if !game_final {
                if v.state != BreakState::Final {
                    self.went_final.remove(index);
                }
                self.final_deadline.remove(index);
            } else if v.state == BreakState::Final {
                let held = self.audio_tile == Some(*index);
                self.went_final.entry(*index).or_insert(held);
                if self.close_hold.contains(index) {
                    self.final_deadline.remove(index);
                } else {
                    self.final_deadline
                        .entry(*index)
                        .or_insert(now.saturating_add(auto_close));
                }
            }
        }
    }

    /// Tiles whose auto-close time has arrived. Order follows the tile index.
    pub fn finals_due(&self, now: Millis) -> Vec<u8> {
        self.final_deadline
            .iter()
            .filter(|(_, at)| **at <= now)
            .map(|(index, _)| *index)
            .collect()
    }

    /// Replace the tile layout (a source or tile change). A tile keeps its picture watch
    /// while it stays on the same game.
    pub fn set_tiles(&mut self, tiles: Vec<Tile>, sources: BTreeMap<u8, TileSource>) {
        let released: Vec<u8> = self
            .tiles
            .iter()
            .filter(|old| {
                tiles
                    .iter()
                    .find(|t| t.index == old.index)
                    .is_none_or(|t| t.game_id != old.game_id || t.source_id != old.source_id)
            })
            .map(|t| t.index)
            .collect();
        for index in released {
            self.detector.unbind(index);
            self.last_frame.remove(&index);
            self.pictures.remove(&index);
            self.marks.remove(&index);
            self.close_hold.remove(&index);
            self.went_final.remove(&index);
            self.final_deadline.remove(&index);
            self.stuck_commercial.remove(&index);
            self.clock_reads.remove(&index);
            self.clock_stands.remove(&index);
        }
        self.pictures
            .retain(|idx, _| tiles.iter().any(|t| t.index == *idx));
        self.marks
            .retain(|idx, _| tiles.iter().any(|t| t.index == *idx));
        // A number is used again for the next game, also right after an old one was closed.
        for old in &self.tiles {
            let same = |t: &Tile| {
                let game = t.game_id.is_some() && t.game_id == old.game_id;
                t.index == old.index
                    && (game || t.source_id.is_some() && t.source_id == old.source_id)
            };
            if !tiles.iter().any(same) {
                self.slots.forget(old.index);
            }
        }
        self.tiles = tiles;
        self.sources = sources;
    }

    /// Keep the league mark a sport's scoreboard sent (ez-012). A newer one replaces it.
    pub fn learn_league_mark(&mut self, mark: LeagueMark) {
        self.league_marks.insert(mark.sport, mark);
    }

    pub fn ingest_scoreboard(&mut self, now: Millis, games: Vec<Game>) {
        let ev = self.slate.apply_scoreboard(now, games);
        self.slate.prune(now);
        self.route(&ev);
    }

    /// This current scoreboard was read, even with no games on it ([`Slate::note_board`]). Games it
    /// keeps leaving out lose their place in the top-game order.
    pub fn note_board(&mut self, board: impl Into<Board>, now: Millis) {
        self.slate.note_board(board, now);
    }

    pub fn ingest_plays(&mut self, now: Millis, game_id: &str, up: PlaysUpdate) {
        if let Some(detail) = up.detail.clone() {
            self.set_detail(detail, now);
        }
        if !up.plays.is_empty() {
            self.has_pbp.insert(game_id.to_string());
        }
        let ev = self.slate.apply_plays(now, game_id, up);
        self.route(&ev);
    }

    /// Hockey: the power-play flag of a game's situation resource (ez-059).
    pub fn ingest_power_play(&mut self, now: Millis, game_id: &str, on: bool) {
        self.slate.apply_power_play(now, game_id, on);
    }

    /// The hockey games in play where a power play or an empty net would count now: tied, or as
    /// close as `HockeyRules::close_margin`. Who is on the ice is not asked for any other.
    pub fn close_hockey(&self) -> impl Iterator<Item = &GameId> {
        let close = self.director.cfg.rules.hockey.close_margin;
        self.slate
            .games()
            .filter(move |g| {
                g.sport == Sport::Hockey
                    && g.status == GameStatus::InProgress
                    && g.margin(Side::Home).abs() <= close
            })
            .map(|g| &g.id)
    }

    /// Store one game's summary stats. An unchanged body does not bump [`UiSnapshot::detail_rev`].
    /// What only the pregame summary had (recent results, season stats) stays after the start.
    pub fn set_detail(&mut self, mut detail: crate::detail::GameDetail, now: Millis) {
        detail.fetched_at = now;
        let id = detail.game_id.clone();
        if let Some(old) = self.details.get(&id) {
            detail.keep_pregame(old);
            let mut prev = old.clone();
            prev.fetched_at = detail.fetched_at;
            if prev == detail {
                return;
            }
        }
        self.details.insert(id, detail);
        self.detail_rev = self.detail_rev.wrapping_add(1);
    }

    pub fn detail(&self, game_id: &str) -> Option<&crate::detail::GameDetail> {
        self.details.get(game_id)
    }

    /// The game page's facts: the summary, with its matchup's gaps filled from the scoreboard.
    /// Before a summary arrives, only what the board has. `None` when neither has anything.
    pub fn game_page(&self, game_id: &str, now: Millis) -> Option<crate::detail::GameDetail> {
        let game = self.slate.game(game_id);
        match (self.details.get(game_id), game) {
            (Some(detail), Some(game)) => Some(detail.clone().with_board(game)),
            (Some(detail), None) => Some(detail.clone()),
            (None, Some(game)) => crate::detail::GameDetail::from_board(game, now),
            (None, None) => None,
        }
    }

    pub fn detail_rev(&self) -> u64 {
        self.detail_rev
    }

    pub fn ingest_win_probs(&mut self, game_id: &str, points: &[WinProbPoint]) {
        self.slate.apply_win_probs(game_id, points);
        self.slate.sync_history(game_id);
    }

    pub fn push_win_prob(&mut self, game_id: &str, home: f32) {
        self.slate.push_win_prob(game_id, home);
    }

    fn route(&mut self, events: &[SlateEvent]) {
        for ev in events {
            // With play-by-play, scoreboard-implied snaps would wrongly clear a stoppage that
            // the play feed just reported (e.g. a kickoff changes possession on the scoreboard).
            if matches!(ev, SlateEvent::ScoreboardSnap { .. })
                && self.has_pbp.contains(ev.game_id())
            {
                continue;
            }
            // A basket or a goal is not a football stoppage. Period ends still are.
            if matches!(ev, SlateEvent::Score { .. })
                && self
                    .slate
                    .game(ev.game_id())
                    .is_some_and(|g| !g.sport.is_football())
            {
                continue;
            }
            let sport = self
                .slate
                .game(ev.game_id())
                .map(|g| g.sport)
                .unwrap_or_default();
            for t in &self.tiles {
                let delay = self.stream_delay(t);
                if t.game_id.as_deref() == Some(ev.game_id()) {
                    // A final on the feed waits for the stream delay, and a decoded
                    // broadcast also waits until the picture has left the game.
                    // A decoded broadcast that is still in the game waits for the picture.
                    // The delay and the 30s buffer are applied when the event is scheduled.
                    let hold_final = matches!(
                        ev,
                        SlateEvent::Status {
                            status: GameStatus::Final,
                            ..
                        }
                    ) && decoded_broadcast(self.mode, &self.sources, t)
                        && !picture_left_game(&self.slate, &self.pictures, t);
                    if hold_final {
                        continue;
                    }
                    // The tile flag is the source of truth, and a saved session has it set
                    // before the first tick. Apply it before this event so a kickoff or
                    // timeout in that poll cannot call a commercial. Halftime and the
                    // other period states still apply inside the detector.
                    let index = t.index;
                    let commercials_off = t.breaks_off || t.linear;
                    self.detector
                        .set_commercials_off(index, commercials_off, ev.at());
                    self.detector.bind(index, ev.game_id(), ev.at());
                    self.detector.set_sport(index, sport);
                    self.detector.on_event_for(index, ev, delay, sport);
                }
            }
        }
    }

    pub fn bug_sample(&mut self, tile: u8, at: Millis, present: bool) {
        if self
            .tiles
            .iter()
            .any(|t| t.index == tile && t.detection == DetectionMode::DataAndScorebug)
        {
            self.scorebug_sample(tile, at, present, None);
        }
    }

    /// One scorebug read for the break detector. A frame without the scorebug that shows a
    /// REPLAY or HIGHLIGHT tag or the network mark is a highlight, not a commercial
    /// ([`BreakDetector::on_highlight_sample`], ADR-011 update): it never counts as a missing
    /// scorebug while the game is live. A LIVE tag is the broadcast too; that sample is
    /// dropped, as before. `raw` is this frame's own watermark read (none from the replay
    /// harness, which has only the smoothed state).
    ///
    /// With commercial detection off for the tile (`breaks_off` or a linear channel) the sample
    /// is dropped before anything reads it: no miss run, no highlight, no return and nothing
    /// learned about the network mark leaving for a commercial.
    fn scorebug_sample(&mut self, tile: u8, at: Millis, present: bool, raw: Option<&MarkRead>) {
        if self.sync_commercials(tile, at) {
            return;
        }
        if present {
            self.detector.on_bug_sample(tile, at, true);
            return;
        }
        if self.detector.state(tile) == BreakState::Break {
            let up = self.mark_up(tile, at, raw);
            if let Some(m) = self.marks.get_mut(&tile) {
                m.note_break_sample(up);
            }
        }
        let cue = self.highlight_cue(tile, at, raw);
        if cue.any() {
            self.detector.on_highlight_sample(tile, at, cue);
        } else if self.watermark(tile, at).state != Watermark::Live {
            self.detector.on_bug_sample(tile, at, false);
        }
    }

    /// Whether the learned network mark is on this sample: the frame's own read, else the
    /// smoothed state. `None` when nothing says.
    fn mark_up(&self, tile: u8, at: Millis, raw: Option<&MarkRead>) -> Option<bool> {
        let (enter, _) = self.director.cfg.content.watermark.thresholds();
        match raw.and_then(|r| r.network) {
            Some(p) => Some(p >= enter),
            None => match self.watermark(tile, at).state {
                Watermark::Network => Some(true),
                Watermark::Clear => Some(false),
                _ => None,
            },
        }
    }

    /// The highlight cues on this sample. The frame's own read decides when there is one, so
    /// the first frames of a replay count before the smoothed watermark state (which waits
    /// `hold_ms`) has caught up; the smoothed state fills in where the frame has no reading.
    /// The network mark is a cue only on a stream where it has been seen to leave for a
    /// commercial ([`WatermarkTracker::mark_leaves_for_breaks`]).
    fn highlight_cue(&self, tile: u8, at: Millis, raw: Option<&MarkRead>) -> HighlightCue {
        let (enter, _) = self.director.cfg.content.watermark.thresholds();
        let smoothed = self.watermark(tile, at).state;
        let raw_tag = raw
            .and_then(|r| r.tag)
            .is_some_and(|(t, s)| matches!(t, Tag::Replay | Tag::Highlight) && s >= enter);
        let tag = raw_tag || matches!(smoothed, Watermark::Replay | Watermark::Highlight);
        let trusted = self
            .marks
            .get(&tile)
            .is_some_and(|m| m.mark_leaves_for_breaks());
        let raw_mark = raw.and_then(|r| r.network).map(|p| p >= enter);
        let mark = trusted && raw_mark.unwrap_or(smoothed == Watermark::Network);
        HighlightCue {
            tag,
            mark,
            on_frame: raw_tag && trusted && raw_mark == Some(true),
        }
    }

    /// One frame's watermark evidence for a decoded tile. `observe_frame` calls this with what
    /// the picture watch read; the replay harness and tests feed it directly, like
    /// [`Engine::bug_sample`].
    pub fn watermark_sample(&mut self, tile: u8, at: Millis, read: MarkRead) {
        if self
            .tiles
            .iter()
            .any(|t| t.index == tile && t.detection == DetectionMode::DataAndScorebug)
        {
            let cfg = &self.director.cfg.content.watermark;
            self.marks.entry(tile).or_default().update(&read, at, cfg);
        }
    }

    /// The tile's watermark state at `now`. It goes back to Unknown when no frame arrived for
    /// `WatermarkConfig::stale_ms`, or three of the tile's sample intervals if that is longer
    /// (a tile sampled at half rate gets three of its own intervals, ez-006).
    pub fn watermark(&self, tile: u8, now: Millis) -> WatermarkSignal {
        let stale = self
            .director
            .cfg
            .content
            .watermark
            .stale_ms
            .max(self.sample_interval_ms(tile).saturating_mul(3));
        self.marks
            .get(&tile)
            .map(|m| m.signal(now, stale))
            .unwrap_or_default()
    }

    pub fn hint(&mut self, tile: u8, at: Millis, hint: Hint) {
        if self.sync_commercials(tile, at) {
            return;
        }
        if self
            .tiles
            .iter()
            .any(|t| t.index == tile && t.detection == DetectionMode::DataAndScorebug)
        {
            self.detector.on_hint(tile, at, hint);
        }
    }

    /// Tell the break detector whether commercial detection is off for this tile: the user
    /// turned it off for the stream (`breaks_off`) or it is a linear channel. Returns that.
    /// Called before the detector reads anything for the tile and at every tick, so a flag
    /// changed on [`Engine::tiles`] directly is seen too.
    fn sync_commercials(&mut self, tile: u8, now: Millis) -> bool {
        let off = self
            .tiles
            .iter()
            .any(|t| t.index == tile && (t.breaks_off || t.linear));
        self.detector.set_commercials_off(tile, off, now);
        off
    }

    pub fn news_rev(&self) -> u64 {
        self.news_rev
    }

    /// Replace the snapshot headlines. Unchanged lists do not bump [`UiSnapshot::news_rev`].
    pub fn set_news(&mut self, items: Vec<NewsCard>) {
        let mut items: VecDeque<NewsCard> = items.into_iter().take(MAX_NEWS).collect();
        if self.news == items {
            return;
        }
        items.truncate(MAX_NEWS);
        self.news = items;
        self.news_rev = self.news_rev.wrapping_add(1);
    }

    /// One fictional demo headline, newest first. The shell replaces these once a feed has items.
    pub fn push_news(&mut self, item: NewsCard) {
        if self.news.iter().any(|n| n.id == item.id) {
            return;
        }
        self.news.push_front(item);
        self.news.truncate(MAX_NEWS);
        self.news_rev = self.news_rev.wrapping_add(1);
    }

    /// Add one highlight clip. The list stays newest first, so one busy playlist can't push out
    /// newer clips from another. Of two clips with the same time, the later one added leads.
    pub fn add_clip(&mut self, clip: Clip) {
        if self.clips.iter().any(|c| c.id == clip.id) {
            return;
        }
        let pos = self.clips.iter().take_while(|c| c.at > clip.at).count();
        self.clips.insert(pos, clip);
        self.clips.truncate(MAX_CLIPS);
    }

    /// Replace the highlight clips with the ones [`crate::clips::ClipBook`] picked, newest first.
    /// Headlines live in the news store, not here.
    pub fn set_clips(&mut self, clips: Vec<Clip>) {
        self.clips = clips.into();
        self.clips.truncate(MAX_CLIPS);
    }

    /// Informational toast from the shell (mode changes).
    pub fn info(&mut self, now: Millis, text: impl Into<String>) {
        self.toast(now, ToastKind::Info, text.into());
    }

    /// Something failed in the shell (data errors).
    pub fn error(&mut self, now: Millis, text: impl Into<String>) {
        self.toast(now, ToastKind::Error, text.into());
    }

    /// A message of the shell's own, numbered like the others. Both apps announce a number once.
    /// Returns the list as the next snapshot has it.
    pub fn announce(&mut self, now: Millis, text: String) -> Vec<ToastView> {
        self.toast(now, ToastKind::Info, text);
        self.toasts.iter().cloned().collect()
    }

    fn toast(&mut self, now: Millis, kind: ToastKind, text: String) {
        self.toasts.push_front(ToastView {
            id: self.next_toast,
            kind,
            text,
            at: now,
        });
        self.next_toast += 1;
        self.toasts.truncate(MAX_TOASTS);
    }

    fn candidates(&self, now: Millis) -> Vec<Candidate> {
        self.tiles
            .iter()
            .filter_map(|t| {
                let mut watermark = self.watermark(t.index, now);
                // With commercial detection off, the learned mark going away is not "off air"
                // (a commercial) for the director either. Tags and the mark itself still
                // say highlight; the scorebug still says live.
                if (t.breaks_off || t.linear) && watermark.state == Watermark::Clear {
                    watermark = WatermarkSignal::default();
                }
                let game_id = t.game_id.clone()?;
                // A fight stream is the fight with or without its clock, and the replays in the
                // corner and after a finish belong to it. The feed alone says what is on.
                let clock_goes = !t.linear
                    && self
                        .slate
                        .game(&game_id)
                        .is_some_and(|g| !g.sport.scorebug_stays_up());
                if clock_goes {
                    watermark = WatermarkSignal::default();
                }
                Some(Candidate {
                    tile: t.index,
                    game_id,
                    break_state: self.detector.state(t.index),
                    break_since: self.detector.since(t.index),
                    delay_ms: self.stream_delay(t),
                    cause: self.detector.cause(t.index),
                    bug_on_screen: clock_goes || self.detector.bug_on_screen(t.index),
                    clock_ready: self.clock_ready(t),
                    detection: t.detection,
                    watermark,
                    return_confirmed: self.detector.return_confirmed(t.index),
                    clock_stopped_ms: self.clock_stopped_ms(t.index, now),
                })
            })
            .collect()
    }

    /// The tile's delay was measured (the picture clock) or set by the user (−/+ in Sources).
    fn delay_known(&self, t: &Tile) -> bool {
        t.delay_locked
            || t.delay_ms > 0
            || self.pictures.get(&t.index).is_some_and(|w| w.confident())
    }

    /// How far this tile's picture runs behind the feed: its own delay when it is known, else
    /// the default stream delay from Settings (`LatencyConfig`). The learned / locked
    /// `Tile::delay_ms` itself is never overwritten, so the picture estimator stays the only one.
    pub fn stream_delay(&self, t: &Tile) -> u64 {
        if self.delay_known(t) {
            t.delay_ms
        } else {
            self.director.cfg.latency.default_stream_delay_ms
        }
    }

    /// A decoded stream can change the feature only after its picture clock matches the feed.
    fn clock_ready(&self, t: &Tile) -> bool {
        if self.mode == EngineMode::Demo {
            return true;
        }
        let decoded = t.detection == DetectionMode::DataAndScorebug
            && self.sources.get(&t.index).is_some_and(|s| {
                matches!(
                    s.kind,
                    SourceKind::StreamUrl { .. } | SourceKind::Tuner { .. }
                )
            });
        if !decoded {
            return true;
        }
        // Baseball has no game clock to line the picture up with, and a fight's is not used
        // ([`Sport::has_game_clock`]). The stream counts as caught up; its delay is whatever the
        // user set (Settings › Stream delay or the tile's −/+).
        let no_clock = t
            .game_id
            .as_deref()
            .and_then(|g| self.slate.game(g))
            .is_some_and(|g| !g.sport.has_game_clock());
        if no_clock {
            return true;
        }
        self.delay_known(t)
    }

    /// Tiles the user chose to keep after the final.
    pub fn kept_tiles(&self) -> BTreeSet<u8> {
        self.close_hold.clone()
    }

    /// Put a saved keep back onto tiles that are still on the grid.
    pub fn restore_kept(&mut self, kept: &BTreeSet<u8>) {
        for index in kept {
            if self.tiles.iter().any(|t| t.index == *index) {
                self.close_hold.insert(*index);
                self.final_deadline.remove(index);
            }
        }
    }

    /// The featured caption is shown only when its board is the one on the stream.
    fn caption_on_stream(&self, featured: Option<u8>, now: Millis) -> bool {
        let Some(tile) = featured.and_then(|i| self.tiles.iter().find(|t| t.index == i)) else {
            return false;
        };
        if !self.clock_ready(tile) {
            return false;
        }
        let Some(id) = tile.game_id.as_deref() else {
            return false;
        };
        // Same delay the snapshot uses for this tile's board: the learned delay, or the
        // default stream delay when the picture has not synced yet.
        board_for_stream(&self.slate, id, self.stream_delay(tile), now).is_some()
    }

    pub fn command(&mut self, now: Millis, cmd: Command) -> CommandResult {
        let mut res = CommandResult {
            ok: true,
            ..Default::default()
        };
        // Asking for a tile takes back an earlier Remove of it.
        if let Command::TogglePin { tile }
        | Command::Feature { tile }
        | Command::SetAudioTile { tile } = &cmd
        {
            self.slots.allow(*tile);
        }
        match cmd {
            Command::TogglePin { tile } => {
                let cands = self.candidates(now);
                let matched = cands.iter().any(|c| c.tile == tile);
                let sourced = self.sources.contains_key(&tile);
                let known = self.tiles.iter().any(|t| t.index == tile);
                if known && !matched && sourced {
                    if self.director.feature_manual(tile, now) && self.director.cfg.enabled {
                        self.audio_tile = Some(tile);
                    }
                } else {
                    match self.director.toggle_pin(tile, now, &self.slate, &cands) {
                        Ok(()) => {
                            if self.director.cfg.enabled && self.director.pinned() == Some(tile) {
                                self.audio_tile = Some(tile);
                            }
                        }
                        Err(e) => {
                            res.ok = false;
                            let msg = match e {
                                PinError::InBreak(_) => format!(
                                    "{} is in break · press B if it's back",
                                    matchup(self, tile)
                                ),
                                other => other.to_string(),
                            };
                            self.toast(now, ToastKind::Info, msg.clone());
                            res.message = Some(msg);
                        }
                    }
                }
            }
            Command::Feature { tile } => {
                let known = self.tiles.iter().any(|t| t.index == tile);
                if !known {
                    res.ok = false;
                    res.message = Some("No such tile".into());
                } else {
                    self.director.feature(tile, now, &matchup(self, tile));
                    if self.director.cfg.enabled {
                        self.audio_tile = Some(tile);
                    }
                }
            }
            Command::Unpin => self.director.unpin(now),
            Command::ItsBack { tile } => match self.detector.manual_back(tile, now) {
                Some(ex) => {
                    let m = format!(
                        "{} marked back by you · logged for detector tuning",
                        matchup(self, tile)
                    );
                    self.toast(now, ToastKind::Info, m.clone());
                    res.message = Some(m);
                    res.label = Some(ex);
                }
                None => {
                    res.ok = false;
                    res.message = Some("That tile isn't in a break".into());
                }
            },
            Command::SetCommercials { tile, on } => {
                let slot = self.tiles.iter().find(|t| t.index == tile);
                if slot.is_none() {
                    res.ok = false;
                    res.message = Some("No such tile".into());
                } else if slot.is_some_and(|t| t.linear) {
                    res.ok = false;
                    res.message = Some("A channel has no commercial detection".into());
                } else {
                    if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                        t.breaks_off = !on;
                    }
                    if !on {
                        self.detector.release_commercial(tile, now);
                    }
                    // The detector learns the change now, not at the next tick, and starts
                    // the picture evidence over (a highlight or a miss run from before).
                    self.sync_commercials(tile, now);
                    let who = matchup(self, tile);
                    let text = if on {
                        format!("Commercial detection on · {who}")
                    } else {
                        format!("Commercial detection off · {who}")
                    };
                    self.toast(now, ToastKind::Info, text);
                }
            }
            Command::ResetScorebug { tile } => {
                if !self.reset_scorebug(tile, now) {
                    res.ok = false;
                    res.message = Some("No such tile".into());
                } else {
                    self.stuck_commercial.remove(&tile);
                    self.clock_reads.remove(&tile);
                }
            }
            Command::NotABreak { tile } => match self.detector.not_a_break(tile, now) {
                Some(ex) => {
                    let m = format!("Not a break · {} stays live", matchup(self, tile));
                    self.toast(now, ToastKind::Info, m.clone());
                    res.message = Some(m);
                    res.label = Some(ex);
                }
                None => {
                    res.ok = false;
                    res.message = Some("No likely break on that tile".into());
                }
            },
            Command::SetDirector { on } => {
                self.director.set_enabled(on);
                if on {
                    self.audio_tile = self.director.featured();
                }
            }
            Command::SetAudioTile { tile } => {
                if self.director.cfg.enabled {
                    res.ok = false;
                    res.message = Some("Director is on · audio follows the featured game".into());
                } else if self.tiles.iter().any(|t| t.index == tile) {
                    self.audio_tile = Some(tile);
                } else {
                    res.ok = false;
                    res.message = Some("No such tile".into());
                }
            }
            Command::ClearAudio => {
                if self.director.cfg.enabled {
                    res.ok = false;
                    res.message = Some("Director is on · audio follows the featured game".into());
                } else {
                    self.audio_tile = None;
                }
            }
            Command::KeepStream { tile } => {
                if self.detector.state(tile) == BreakState::Final {
                    self.close_hold.insert(tile);
                    self.final_deadline.remove(&tile);
                } else {
                    res.ok = false;
                    res.message = Some("That tile isn't final".into());
                }
            }
            Command::NudgeDelay { tile, delta_ms } => {
                if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                    t.nudge_delay(delta_ms);
                } else {
                    res.ok = false;
                }
            }
            Command::SetDelayFollow { tile, on } => {
                if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                    t.delay_locked = !on;
                } else {
                    res.ok = false;
                }
                if on {
                    if let Some(w) = self.pictures.get_mut(&tile) {
                        w.follow_again();
                    }
                }
            }
            Command::ObserveFrame {
                tile,
                width,
                height,
                gray,
                read,
                ocr: _,
            } => {
                if self.frame_due(tile, now) {
                    if self
                        .last_frame
                        .get(&tile)
                        .is_some_and(|at| now.saturating_sub(*at) >= self.picture_gap_ms(tile))
                    {
                        self.restart_picture(tile);
                    }
                    self.last_frame.insert(tile, now);
                    if !self.observe_frame(now, tile, width, height, &gray, read.as_deref()) {
                        res.ok = false;
                    }
                }
            }
            Command::MapTile { tile, game_id } => {
                let changed = self
                    .tiles
                    .iter()
                    .find(|t| t.index == tile)
                    .is_some_and(|t| t.game_id != game_id);
                if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                    t.matched_by = game_id.as_ref().map(|_| "manual".to_string());
                    // A tile mapped to a game carries it, even a network listing, so scores and
                    // commercial detection apply. Clearing the map leaves the next remap to decide.
                    if game_id.is_some() {
                        t.linear = false;
                    }
                    t.game_id = game_id;
                    self.detector.unbind(tile);
                    self.pictures.remove(&tile);
                    self.marks.remove(&tile);
                } else {
                    res.ok = false;
                }
                if changed {
                    self.close_hold.remove(&tile);
                    self.went_final.remove(&tile);
                    self.final_deadline.remove(&tile);
                }
            }
            Command::SetSlots {
                capacity,
                unplayable,
            } => {
                let unplayable = unplayable.into_iter().take(crate::sources::MAX_TILES);
                self.slots.configure(capacity, unplayable);
            }
            Command::KeepSlot { id } => self.slot_action(now, SlotAction::Keep { id }, &mut res),
            Command::PinSlot { tile } => self.slot_action(now, SlotAction::Pin { tile }, &mut res),
            Command::SwapSlot { outgoing, incoming } => {
                self.slot_action(now, SlotAction::Swap { outgoing, incoming }, &mut res);
                if res.ok {
                    self.hand_over(now, outgoing, Some(incoming));
                }
            }
            Command::TradeSlots { a, b } => {
                self.slot_action(now, SlotAction::Trade { a, b }, &mut res)
            }
            Command::AddSlot { tile } => self.slot_action(now, SlotAction::Add { tile }, &mut res),
            Command::RemoveSlot { tile } => {
                self.slot_action(now, SlotAction::Remove { tile }, &mut res);
                if res.ok {
                    let over = |t| self.detector.state(t) == BreakState::Final;
                    let next = self.slots.next_best(now, over);
                    self.hand_over(now, tile, next);
                }
            }
            Command::OpenBracket { sport } => {
                self.brackets.open();
                // While a tournament is on the boards, its bracket is drawn from there.
                let on_boards = self.brackets.views().iter().any(|b| Some(b.sport) == sport);
                if let Some(sport) = sport.filter(|_| !on_boards) {
                    let live = self.mode == EngineMode::Live && !self.no_feed;
                    self.playoffs.open(now, sport, live);
                }
            }
        }
        res
    }

    /// The user took `from` off the phone's screens: what it had (the program, the pin, the audio)
    /// goes to `to`. In the same command, so there is no time in which the tile is on its way out.
    /// ADR-012, see docs/adr/ADR-012-android.md.
    fn hand_over(&mut self, now: Millis, from: u8, to: Option<u8>) {
        if self.director.pinned() == Some(from) {
            self.director.unpin(now);
        }
        if self.director.featured() == Some(from) {
            match to {
                Some(to) => {
                    let name = matchup(self, to);
                    self.director.feature(to, now, &name);
                }
                None => self.director.feature_nothing(),
            }
        }
        if self.audio_tile == Some(from) {
            self.audio_tile = to;
        }
    }

    fn slot_action(&mut self, now: Millis, action: SlotAction, res: &mut CommandResult) {
        if let Err(why) = self.slots.act(now, &self.director.cfg, action) {
            res.ok = false;
            res.message = Some(why.message().into());
        }
    }

    /// Learn the on-screen clock and the compact marks from one downscaled frame.
    /// Returns false when the tile can't be read or the bytes aren't a grayscale sample.
    fn observe_frame(
        &mut self,
        now: Millis,
        tile: u8,
        width: u16,
        height: u16,
        gray: &str,
        read: Option<&[crate::breaks::picture::ScreenWord]>,
    ) -> bool {
        let Some(slot) = self.tiles.iter().find(|t| t.index == tile) else {
            return false;
        };
        if slot.detection != DetectionMode::DataAndScorebug {
            return false;
        }
        // A linear channel has no scorebug. The network mark is learned only while a scorebug
        // is up, so that reader cannot call a commercial here, and a box learned now would
        // point the reader at the wrong place once the stream carries a game. Leave it live.
        if slot.linear {
            return true;
        }
        let Some(frame) = picture::decode_gray(gray, usize::from(width), usize::from(height))
        else {
            return false;
        };
        let game_id = slot.game_id.clone();
        let locked = slot.delay_locked;
        let saved_box = slot.bug_box;
        let delay_ms = slot.delay_ms;
        // The feed clock at this stream's delay, from a sample that is still in effect
        // there. The live board is not a stand-in: it would pull a ticker toward a
        // score the stream has not reached. A sample older than one scoreboard cap
        // is too stale to break a tie.
        let feed_clock = game_id.as_deref().and_then(|id| {
            let at = now.saturating_sub(delay_ms);
            let (sample_at, g) = self.slate.board_at(id, at)?;
            if at.saturating_sub(sample_at) > FEED_CLOCK_MAX_AGE_MS {
                return None;
            }
            // As the scorebug shows it: soccer's clock counts up.
            g.sport.has_game_clock().then_some(g.match_secs())
        });
        // Baseball and MMA line nothing up with a clock, so their scorebugs keep the
        // number-on-a-still-plate rule.
        let has_game_clock = game_id
            .as_deref()
            .and_then(|id| self.slate.game(id))
            .is_none_or(|g| g.sport.has_game_clock());
        let update = {
            let watch = self.pictures.entry(tile).or_default();
            if let Some(b) = saved_box {
                watch.recall(b);
            }
            watch.set_game_clock(has_game_clock);
            watch.push_read(&frame, read, feed_clock)
        };
        if let Some(b) = update.bug_box {
            if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                t.bug_box = Some(b);
            }
        }
        self.watermark_sample(tile, now, update.mark);
        self.note_clock(tile, now, update.clock_secs);
        // A running on-screen clock is the game, checked on every sample (about twice a
        // second, so a return is seen well inside five seconds). The feed can be ahead
        // of the stream, so it does not decide that a commercial is over.
        // A fight's clock is not used for the delay: a plate with the time of a finish would match
        // the round it was in, minutes ago.
        if let Some(secs) = update.clock_secs {
            if !locked && has_game_clock {
                if let Some(gid) = game_id.as_deref() {
                    let samples = self.slate.clock_history(gid);
                    let period = update.period.or_else(|| {
                        update.overtime.and_then(|n| {
                            self.slate
                                .game(gid)
                                .map(|g| g.sport.periods().saturating_add(n))
                        })
                    });
                    let period =
                        period.or_else(|| self.pictures.get(&tile).and_then(|w| w.screen_period()));
                    // The feed history holds the seconds left in each period. A count-up
                    // scorebug (soccer) is turned into that before lining the two up.
                    let read = match self.slate.game(gid).map(|g| g.sport) {
                        Some(sport) if sport.clock_counts_up() => {
                            let feed_period = self
                                .slate
                                .game_as_of(gid, now.saturating_sub(delay_ms))
                                .map(|g| g.period);
                            sport
                                .count_down(secs, period.or(feed_period))
                                .map(|(p, left)| (left, Some(p)))
                        }
                        _ => Some((secs, period)),
                    };
                    if let Some(delay) = read.and_then(|(secs, period)| {
                        picture::delay_for_picture_clock(&samples, secs, now, period)
                    }) {
                        self.apply_delay(tile, delay);
                    }
                }
            }
        }
        let delay = self
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .map(|t| t.delay_ms)
            .unwrap_or(0);
        let decoded = self
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .is_some_and(|t| decoded_broadcast(self.mode, &self.sources, t));
        let picture_over = self
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .is_some_and(|t| picture_left_game(&self.slate, &self.pictures, t));
        let status = game_id.as_deref().and_then(|id| {
            let shown = if delay > 0 {
                self.slate.game_as_of(id, now.saturating_sub(delay))
            } else {
                self.slate.game(id)
            };
            let status = shown.map(|g| g.status)?;
            // An unsynced broadcast can still be in the game after the feed says final.
            if decoded && status == GameStatus::Final && delay == 0 && !picture_over {
                Some(GameStatus::InProgress)
            } else {
                Some(status)
            }
        });
        if let Some(gid) = &game_id {
            self.detector.bind(tile, gid, now);
            if let Some(g) = self.slate.game(gid) {
                self.detector.set_sport(tile, g.sport);
            }
        } else {
            self.detector.ensure(tile, now);
        }
        if !locked && update.clock_secs.is_none() {
            if let (Some(gid), Some((away, home))) = (game_id.as_deref(), update.score) {
                let samples = self.slate.score_history(gid);
                if let Some(delay) = picture::delay_for_picture_score(&samples, away, home, now) {
                    self.apply_delay(tile, delay);
                }
            }
        }
        // Commercial detection is off for this stream. The clock and score above
        // still set the delay. Halftime and the final still come from the feed.
        if self.tiles.iter().any(|t| t.index == tile && t.breaks_off) {
            return true;
        }
        if update.clock_in_box {
            if let Some(secs) = update.clock_secs.filter(|s| *s > 0) {
                let delay = self
                    .tiles
                    .iter()
                    .find(|t| t.index == tile)
                    .map(|t| t.delay_ms)
                    .unwrap_or(0);
                if let Some(id) = game_id.as_deref() {
                    let at = now.saturating_sub(delay);
                    if let Some(g) = self.slate.game_as_of(id, at) {
                        if g.status == GameStatus::InProgress && secs.abs_diff(g.match_secs()) <= 15
                        {
                            self.detector.confirm_picture_live(tile, now);
                        }
                    }
                }
            }
        }
        // The clock, a score that matches this game, and overtime with no clock
        // all mean the scorebug is up. A score that is not this game, with neither
        // of those, means it is not.
        let history: Vec<(u16, u16)> = game_id
            .as_deref()
            .map(|id| {
                self.slate
                    .score_history(id)
                    .into_iter()
                    .map(|(_, away, home)| (away, home))
                    .collect()
            })
            .unwrap_or_default();
        let showing = game_id.as_deref().and_then(|id| {
            self.slate
                .game_as_of(id, now.saturating_sub(delay))
                .or_else(|| self.slate.game(id))
                .map(|g| (g.away_score, g.home_score))
        });
        let scores = showing.map(|showing| picture::ShownScores {
            history: &history,
            showing,
        });
        match picture::game_graphic_on(&update, scores) {
            Some(present) => self.scorebug_sample(tile, now, present, Some(&update.mark)),
            None => {
                // A highlight on screen is the broadcast, not "the game is not on".
                let highlight = self.highlight_cue(tile, now, Some(&update.mark)).any();
                if !highlight && self.pictures.get(&tile).and_then(|w| w.game_on()) == Some(false) {
                    self.detector.mark_picture_off(tile, now, status);
                }
            }
        }
        self.note_clock_read(tile, now, update.clock_secs.is_some(), read.is_some());
        true
    }

    /// Whether clock reads on this tile count: live play, a sport with a game clock,
    /// and not a commercial, intermission, delay or final (ez-046).
    fn clock_reads_count(&self, tile: u8) -> bool {
        let Some(t) = self.tiles.iter().find(|t| t.index == tile) else {
            return false;
        };
        if t.linear || t.detection != DetectionMode::DataAndScorebug {
            return false;
        }
        let Some(gid) = t.game_id.as_deref() else {
            return false;
        };
        let Some(g) = self.slate.game(gid) else {
            return false;
        };
        if !g.sport.has_game_clock() || g.status != GameStatus::InProgress {
            return false;
        }
        self.detector.state(tile) == BreakState::Live
    }

    /// Record one picture sample. The 5-minute span starts on the first live sample after
    /// stream start, a scorebug reset, or leaving a break. A successful clock read adds to
    /// that span. Fewer than 5 successes once the span is full resets the scorebug.
    fn note_clock_read(&mut self, tile: u8, now: Millis, clock_ok: bool, text_read: bool) {
        if !self.clock_reads_count(tile) {
            self.clock_reads.remove(&tile);
            return;
        }
        // No system text engine (Linux, Steam Deck): frames still arrive, but a clock
        // cannot be read, so a sparse span must not reset the scorebug.
        if !text_read {
            self.clock_reads.remove(&tile);
            return;
        }
        self.open_clock_window(tile, now);
        if let Some(window) = self.clock_reads.get_mut(&tile) {
            window.samples = window.samples.saturating_add(1);
            window.last_sample = now;
            if clock_ok {
                window.successes = window.successes.saturating_add(1);
            }
        }
        self.close_clock_window_if_due(tile, now);
    }

    fn open_clock_window(&mut self, tile: u8, now: Millis) {
        let (game_id, source_id) = self
            .tiles
            .iter()
            .find(|t| t.index == tile)
            .map(|t| (t.game_id.clone(), t.source_id.clone()))
            .unwrap_or((None, None));
        let restart = self
            .clock_reads
            .get(&tile)
            .is_none_or(|window| window.game_id != game_id || window.source_id != source_id);
        if restart {
            self.clock_reads.insert(
                tile,
                ClockReadWindow {
                    game_id,
                    source_id,
                    since: now,
                    successes: 0,
                    samples: 0,
                    last_sample: now,
                },
            );
        }
    }

    /// Close a full 5-minute span. A sparse span resets the scorebug. Either way the next
    /// span starts now, so a reset cannot fire again until another full 5 minutes.
    fn close_clock_window_if_due(&mut self, tile: u8, now: Millis) {
        let Some(window) = self.clock_reads.get(&tile) else {
            return;
        };
        if now.saturating_sub(window.since) < CLOCK_READ_WINDOW_MS {
            return;
        }
        // Capture stalled, or no text sample arrived: this is not a watched span.
        if window.samples == 0 || now.saturating_sub(window.last_sample) > CLOCK_READ_STALE_MS {
            self.clock_reads.remove(&tile);
            return;
        }
        let sparse = window.successes < CLOCK_READ_MIN_SUCCESS;
        if let Some(window) = self.clock_reads.get_mut(&tile) {
            window.since = now;
            window.successes = 0;
            window.samples = 0;
        }
        if sparse {
            self.reset_scorebug(tile, now);
        }
    }

    /// Follow the game clock on the picture, to know when it stops. Only one that has been seen
    /// running counts: another number on the screen stands still too.
    fn note_clock(&mut self, tile: u8, now: Millis, read: Option<u32>) {
        let clocked = |w: &PictureWatch| w.clocked();
        let Some(secs) = read.filter(|_| self.pictures.get(&tile).is_some_and(clocked)) else {
            return;
        };
        let gap = self.picture_gap_ms(tile);
        let stand = self.clock_stands.entry(tile).or_insert(ClockStand {
            secs,
            since: now,
            seen: now,
        });
        if stand.secs != secs || now.saturating_sub(stand.seen) >= gap {
            (stand.secs, stand.since) = (secs, now);
        }
        stand.seen = now;
    }

    /// How long the game clock on the picture has stood still. None when it has not been read for
    /// a while: a replay or a close-up covers it.
    fn clock_stopped_ms(&self, tile: u8, now: Millis) -> Option<u64> {
        let stand = self.clock_stands.get(&tile)?;
        let lately = now.saturating_sub(stand.seen) < self.picture_gap_ms(tile);
        lately.then(|| stand.seen.saturating_sub(stand.since))
    }

    /// Keep the tile's stream delay on the rolling average of picture readings.
    fn apply_delay(&mut self, tile: u8, sample: u64) {
        let Some(avg) = self
            .pictures
            .get_mut(&tile)
            .and_then(|w| w.note_delay(sample))
        else {
            return;
        };
        if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
            if !t.delay_locked {
                t.delay_ms = avg;
            }
        }
    }

    /// Same scorebug reset as the tile menu: forget the learned box and search the picture again.
    fn reset_scorebug(&mut self, tile: u8, now: Millis) -> bool {
        if !self.tiles.iter().any(|t| t.index == tile) {
            return false;
        }
        self.pictures.remove(&tile);
        self.marks.remove(&tile);
        if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
            t.bug_box = None;
        }
        self.detector.clear_picture_break(tile, now);
        self.toast(
            now,
            ToastKind::Info,
            "Scorebug search reset · delay sync restarts".into(),
        );
        true
    }

    /// After more than 5 minutes of commercial that is not a period break, run the menu reset.
    /// The timer clears when the game leaves commercial, enters a break, or changes source.
    /// A reset re-arms only after another full stretch, so a stuck tile is not reset every tick.
    fn maybe_reset_stuck_commercials(&mut self, now: Millis, views: &BTreeMap<u8, TileBreakView>) {
        let rows: Vec<StuckCommercialTile> = self
            .tiles
            .iter()
            .map(|t| StuckCommercialTile {
                index: t.index,
                game_id: t.game_id.clone(),
                source_id: t.source_id.clone(),
                linear: t.linear,
                breaks_off: t.breaks_off,
            })
            .collect();
        let mut due = Vec::new();
        for row in rows {
            let StuckCommercialTile {
                index,
                game_id,
                source_id,
                linear,
                breaks_off,
            } = row;
            let view = views.get(&index);
            let period_break = view.is_some_and(|v| {
                v.halftime
                    || matches!(
                        v.state,
                        BreakState::Halftime
                            | BreakState::Intermission
                            | BreakState::Delay
                            | BreakState::Final
                    )
            }) || game_id.as_deref().is_some_and(|id| {
                self.slate.game(id).is_some_and(|g| {
                    matches!(
                        g.status,
                        GameStatus::Halftime
                            | GameStatus::Intermission
                            | GameStatus::Delayed
                            | GameStatus::Final
                    )
                })
            });
            let commercial = !linear
                && !breaks_off
                && view.is_some_and(|v| v.state == BreakState::Break && !v.halftime);
            if !commercial || period_break {
                self.stuck_commercial.remove(&index);
                continue;
            }
            let restart = self
                .stuck_commercial
                .get(&index)
                .is_none_or(|hold| hold.game_id != game_id || hold.source_id != source_id);
            if restart {
                self.stuck_commercial.insert(
                    index,
                    StuckCommercial {
                        game_id: game_id.clone(),
                        source_id: source_id.clone(),
                        since: now,
                        last_reset: None,
                    },
                );
            }
            if let Some(hold) = self.stuck_commercial.get(&index) {
                let armed = hold.last_reset.unwrap_or(hold.since);
                if now.saturating_sub(armed) > COMMERCIAL_SCOREBUG_RESET_MS {
                    due.push(index);
                }
            }
        }
        for tile in due {
            if self.reset_scorebug(tile, now) {
                self.clock_reads.remove(&tile);
                if let Some(hold) = self.stuck_commercial.get_mut(&tile) {
                    hold.last_reset = Some(now);
                }
            }
        }
    }

    /// Drop the clock-read span off live play, and close it once 5 minutes have passed (ez-046).
    /// The span itself starts only when the live picture is observed.
    fn watch_clock_reads(&mut self, now: Millis, views: &BTreeMap<u8, TileBreakView>) {
        let tiles: Vec<u8> = self.clock_reads.keys().copied().collect();
        for tile in tiles {
            let view = views.get(&tile);
            let off = view.is_some_and(|v| v.halftime || v.state != BreakState::Live)
                || !self.clock_reads_count(tile);
            if off {
                self.clock_reads.remove(&tile);
                continue;
            }
            self.close_clock_window_if_due(tile, now);
        }
    }

    /// Advance to `now` and produce the UI snapshot.
    pub fn tick(&mut self, now: Millis) -> UiSnapshot {
        // Commercial detection off (the toggle or a linear channel) reaches the detector first.
        let indices: Vec<u8> = self.tiles.iter().map(|t| t.index).collect();
        for tile in indices {
            self.sync_commercials(tile, now);
        }
        // Break detector per tile.
        let mut views: BTreeMap<u8, TileBreakView> = BTreeMap::new();
        for t in &self.tiles {
            if t.linear {
                // Same reason as observe_frame: no scorebug, so the watermark cannot
                // learn a mark, and the data-prior break detector does not apply.
                self.detector.unbind(t.index);
                views.insert(t.index, TileBreakView::on_air(t.detection));
                continue;
            }
            if let Some(gid) = &t.game_id {
                self.detector.bind(t.index, gid, now);
                if let Some(g) = self.slate.game(gid) {
                    self.detector.set_sport(t.index, g.sport);
                }
            }
            if self
                .pictures
                .get(&t.index)
                .is_some_and(|w| w.stream_still_playing())
                && !past_any_delay(&self.slate, t, now)
            {
                self.detector
                    .defer_period_break(t.index, now.saturating_add(1_000));
            }
            let decoded = decoded_broadcast(self.mode, &self.sources, t);
            let delay = self.stream_delay(t);
            let index = t.index;
            let detection = t.detection;
            let breaks_off = t.breaks_off;
            let game = game_for_breaks(&self.slate, &self.pictures, decoded, t, delay, now);
            let mut v = self.detector.tick(index, now, game, delay, detection);
            // A commercial call is dropped. Halftime, intermission, a delay and the
            // final still come from the feed, and the director sees the tile as live
            // so it can stay featured.
            if breaks_off && matches!(v.state, BreakState::Break | BreakState::LikelyBreak) {
                self.detector.release_commercial(index, now);
                v = TileBreakView::on_air(detection);
            }
            views.insert(index, v);
        }
        self.maybe_reset_stuck_commercials(now, &views);
        self.watch_clock_reads(now, &views);
        self.note_finals(now, &views);
        // Director. With no matched games, keep the first stream large and audible
        // so the grid is usable before a scoreboard arrives.
        let cands = self.candidates(now);
        let removed = self.slots.removed(now);
        if self.director.featured().is_none()
            && self.director.pinned().is_none()
            && cands.iter().all(|c| removed.contains(&c.tile))
        {
            if let Some(tile) = self
                .tiles
                .iter()
                .map(|t| t.index)
                .find(|t| self.sources.contains_key(t) && !removed.contains(t))
            {
                self.director.hold_unmatched(tile, now);
            }
        }
        self.director.leave_out(removed);
        let out = self.director.tick(now, &self.slate, &cands);
        for Toast { kind, text } in out.toasts.clone() {
            self.toast(now, kind, text);
        }
        if self.director.cfg.enabled {
            if let Some(f) = out.featured {
                self.audio_tile = Some(f);
            }
        }

        let places = self.place_games(now);
        let tile_of_game: BTreeMap<&str, u8> = self
            .tiles
            .iter()
            .filter_map(|t| Some((t.game_id.as_deref()?, t.index)))
            .collect();
        let drawn: Vec<(ViewOf, Arc<GameView>)> = self
            .slate
            .shared_games()
            .enumerate()
            .map(|(at, live)| {
                let shown = self.shown(live, now);
                let tile = tile_of_game.get(live.id.as_str());
                let of = ViewOf {
                    game: shown.game.clone(),
                    status: shown.status,
                    score_pending: shown.score_pending,
                    return_confirmed: tile.is_none_or(|t| self.detector.return_confirmed(*t)),
                    break_state: tile.map(|t| self.detector.state(*t)).unwrap_or_default(),
                    top_rank: places.get(live.id.as_str()).copied(),
                    off_board: self.slate.off_board(&live.id),
                };
                match self.views.get(at).filter(|(was, _)| was.same(&of)) {
                    Some((_, view)) => (of, view.clone()),
                    None => {
                        let view = Arc::new(of.view());
                        (of, view)
                    }
                }
            })
            .collect();
        let games: Vec<Arc<GameView>> = drawn.iter().map(|(_, view)| view.clone()).collect();
        self.brackets
            .update(now, drawn.iter().map(|(of, view)| (&of.game, view)));
        self.playoffs.update(now, games.iter());
        self.views = drawn;
        self.log_moments(now);

        let tiles: Vec<TileView> = self
            .tiles
            .iter()
            .map(|t| {
                let brk = views.get(&t.index).cloned().expect("view per tile");
                // R1: one tile is heard, and it is the audio tile. The main game (featured
                // while the director is on, or held by a pin) stays heard through a delay or
                // a final only when that tile holds the audio. A pin does not grant sound of
                // its own, so with the director off Mute can silence the one tile that is
                // heard. A commercial, a halftime or an intermission still mutes it. Any
                // other tile stays quiet while its game is off. R11: a kept final is heard
                // when it holds the audio. The detector still reports a break as muted. Mute
                // all is applied by the player, not here.
                let kept = brk.state == BreakState::Final && self.close_hold.contains(&t.index);
                let closes_at = if kept {
                    None
                } else {
                    self.final_deadline.get(&t.index).copied()
                };
                let quiet = matches!(
                    brk.state,
                    BreakState::Break | BreakState::Halftime | BreakState::Intermission
                );
                let main = out.featured == Some(t.index)
                    && (self.director.cfg.enabled || out.pinned == Some(t.index))
                    && !quiet;
                let audible = self.audio_tile == Some(t.index) && (!brk.muted || kept || main);
                let had_audio = brk.state == BreakState::Final
                    && self.went_final.get(&t.index).copied().unwrap_or(false);
                TileView {
                    index: t.index,
                    game_id: t.game_id.clone(),
                    featured: out.featured == Some(t.index),
                    audible,
                    pinned: out.pinned == Some(t.index),
                    red_zone: t
                        .game_id
                        .as_deref()
                        .and_then(|g| games.iter().find(|x| x.id == g))
                        .is_some_and(|g| g.red_zone),
                    scoring_position: t
                        .game_id
                        .as_deref()
                        .and_then(|g| games.iter().find(|x| x.id == g))
                        .is_some_and(|g| g.scoring_position),
                    brk,
                    source: self.sources.get(&t.index).cloned(),
                    detection: t.detection,
                    breaks_off: t.breaks_off,
                    linear: t.linear,
                    delay_ms: t.delay_ms,
                    delay_locked: t.delay_locked,
                    picture: picture_status(
                        t.detection,
                        t.delay_locked,
                        self.pictures.get(&t.index),
                    ),
                    matched_by: t.matched_by.clone(),
                    kept,
                    had_audio,
                    closes_at,
                    close_total_ms: closes_at.map(|_| self.director.cfg.finals.auto_close_ms),
                    sample_ms: 0,
                    opened_at: None,
                    screen_clock: self.pictures.get(&t.index).and_then(|w| {
                        let sport = t
                            .game_id
                            .as_deref()
                            .and_then(|id| self.slate.game(id))
                            .map(|g| g.sport)
                            .unwrap_or_default();
                        screen_clock_label(sport, w)
                    }),
                }
            })
            .collect();

        let dwell = out.dwell.map(|d| {
            let on_air_ms = now.saturating_sub(d.since);
            let on_air = clock((on_air_ms / 1000) as u32);
            let hold_ms = d
                .hold_until
                .map(|u| u.saturating_sub(now))
                .filter(|ms| *ms > 0);
            let label = if out.pinned.is_some() {
                "Pinned · director paused".to_string()
            } else if !out.enabled {
                "Director off · suggestions only".to_string()
            } else if hold_ms.is_some() && d.hold_replay {
                format!("On air {on_air} · big moment, holding through the replay")
            } else if let Some(ms) = hold_ms {
                format!(
                    "On air {on_air} · big moment, holding {}s",
                    ms.div_ceil(1000)
                )
            } else if d.stoppage_until.is_some() {
                format!("On air {on_air} · switching when play stops")
            } else if d.free {
                format!("On air {on_air} · free to switch")
            } else {
                format!(
                    "On air {on_air} · a cut needs +{}",
                    d.barrier.round() as u32
                )
            };
            DwellView {
                on_air_ms,
                barrier: d.barrier,
                free: d.free,
                pressure_permille: (d.pressure.clamp(0.0, 1.0) * 1000.0).round() as u16,
                label,
                hold_ms,
            }
        });

        let snap = UiSnapshot {
            now,
            mode: self.mode,
            games,
            tiles,
            featured: out.featured,
            pinned: out.pinned,
            director_on: out.enabled,
            audio_follow: self.director.cfg.enabled,
            audio_tile: self.audio_tile,
            // Only a caption whose facts are the board the stream is showing. The director
            // builds it from that view; this drops one that had to fall back to a later sample.
            caption: out
                .caption
                .as_ref()
                .filter(|_| self.caption_on_stream(out.featured, now))
                .cloned(),
            dwell,
            scores: out.scores.clone(),
            toasts: self.toasts.iter().cloned().collect(),
            news: self.news.iter().cloned().collect(),
            news_rev: self.news_rev,
            detail_rev: self.detail_rev,
            clips: {
                // Titles meet today's board here: clip polls run without the slate (ez-060).
                let mut clips: Vec<Clip> = self.clips.iter().cloned().collect();
                let board: Vec<Arc<Game>> = self.slate.shared_games().cloned().collect();
                self.clip_links.link(&mut clips, &board, now);
                clips
            },
            data_status: None,
            slots: None,
            auto_style: AutoStyle::default(),
            auto_on: Vec::new(),
            league_marks: self.league_marks.values().cloned().collect(),
            news_teams: Vec::new(),
            moments: self.day_log.moments().to_vec(),
            day_summary: self.day_log.summary().cloned(),
            brackets: self.brackets.views().to_vec(),
            playoffs: self.playoffs.views().to_vec(),
            removals: Vec::new(),
        };
        let mut snap = snap;
        snap.slots = self.slots.tick(&snap, &self.director.cfg);
        // The phone only plays tiles on its screens. A stream that won't play can leave while it
        // is still the director's pick; hearing moves to a tile that is actually on screen.
        hear_shown_tile(&mut snap, &mut self.audio_tile, self.director.cfg.enabled);
        let auto = self.auto_layout.tick(&snap, &self.director.cfg);
        snap.auto_style = auto.style;
        snap.auto_on = auto.on;
        self.rank_sampling(&mut snap);
        self.last = Some(out);
        snap
    }

    /// What the screen shows of a game. A tile shows the scoreboard from `now - delay`: a poll at
    /// time T is on the stream at T + delay. Until that moment the score and the down stay off
    /// the view.
    fn shown<'a>(&'a self, live: &'a Arc<Game>, now: Millis) -> Shown<'a> {
        let delay = self
            .tiles
            .iter()
            .find(|t| t.game_id.as_deref() == Some(live.id.as_str()))
            .map(|t| self.stream_delay(t))
            .unwrap_or(0);
        let board = board_for_stream(&self.slate, &live.id, delay, now);
        let score_pending = delay > 0 && board.is_none();
        let game = board.unwrap_or(live);
        let status = if score_pending
            && matches!(
                game.status,
                GameStatus::Halftime | GameStatus::Intermission | GameStatus::Final
            ) {
            GameStatus::InProgress
        } else {
            game.status
        };
        Shown {
            game,
            status,
            score_pending,
            at: now.saturating_sub(delay),
        }
    }

    /// Bring the day's moments up to date with what the screen shows (ez-056).
    fn log_moments(&mut self, now: Millis) {
        let mut log = std::mem::take(&mut self.day_log);
        let shown: Vec<Shown<'_>> = self
            .slate
            .shared_games()
            .map(|g| self.shown(g, now))
            .collect();
        log.update(now, &self.slate, &shown, &self.director.cfg);
        self.day_log = log;
    }

    /// Give each game its place in the top-game order (ez-019). The global scores are computed
    /// again only when they are due; the user's part runs every time. A game its boards dropped
    /// has no place. It leaves the slate keys too, so the order changes at once.
    /// ADR-017: this tick is the spec's background worker. See docs/adrs/017-top-game-ranking.md.
    fn place_games(&mut self, now: Millis) -> HashMap<GameId, u16> {
        let shown: Vec<Shown<'_>> = self
            .slate
            .shared_games()
            .filter(|g| !self.slate.off_board(&g.id))
            .map(|g| self.shown(g, now))
            .collect();
        let slate: Vec<SlateKey> = shown.iter().filter_map(Shown::key).collect();
        if !self.top_games.is_current(now, &slate) {
            let inputs = shown
                .iter()
                .filter_map(|s| {
                    let cfg = self.top_games.config();
                    game_input(s, &self.slate, &self.director.cfg, cfg)
                })
                .collect();
            self.top_games.score(now, slate, inputs);
        }
        self.top_games
            .rank(now)
            .iter()
            .zip(1..)
            .map(|(r, place)| (r.game.game_id.clone(), place))
            .collect()
    }

    /// Rank the tiles whose picture the engine reads by FeatureScore and give each its sampling
    /// interval ([`crate::director::sampling`], ez-006). On the phone only the tiles on its
    /// screens decode, so only they are ranked. The featured, pinned and heard tiles always
    /// sample at the full rate.
    fn rank_sampling(&mut self, snap: &mut UiSnapshot) {
        let on_phone = snap.slots.as_ref().map(|s| s.order.clone());
        let read: Vec<u8> = self
            .tiles
            .iter()
            .filter(|t| !t.linear && decoded_broadcast(self.mode, &self.sources, t))
            .filter(|t| {
                on_phone
                    .as_ref()
                    .is_none_or(|order| order.contains(&t.index))
            })
            .map(|t| t.index)
            .collect();
        let scores: Vec<(u8, f32)> = snap
            .scores
            .iter()
            .filter(|s| read.contains(&s.tile))
            .map(|s| (s.tile, s.score))
            .collect();
        let full: BTreeSet<u8> = snap
            .tiles
            .iter()
            .filter(|t| t.featured || t.pinned || t.audible)
            .map(|t| t.index)
            .chain(snap.featured)
            .chain(snap.pinned)
            .chain(snap.audio_tile)
            .collect();
        self.sample_rates
            .tick(&scores, &full, &self.director.cfg.sampling);
        for t in &mut snap.tiles {
            let every = self.sample_interval_ms(t.index);
            self.detector.set_sample_interval(t.index, every);
            t.sample_ms = if read.contains(&t.index) { every } else { 0 };
        }
    }

    pub fn last_output(&self) -> Option<&DirectorOutput> {
        self.last.as_ref()
    }

    /// Re-apply settings without losing slate, break or director state. The director's on/off
    /// switch is runtime state (D key) and is kept.
    pub fn apply_config(&mut self, cfg: &EngineConfig) {
        let enabled = self.director.cfg.enabled;
        self.director.cfg = DirectorConfig {
            enabled,
            ..cfg.director.clone()
        };
        self.detector.cfg = cfg.breaks.clone();
        self.top_games
            .configure(cfg.ranking.clone(), cfg.user.clone());
    }

    /// Mode label for the top bar (demo vs live).
    pub fn set_mode(&mut self, mode: EngineMode) {
        self.mode = mode;
    }

    /// Polling priorities for every game on the slate (feeds [`crate::data::budget`]). Tiled
    /// games use the director's last FeatureScore; others are rated from their own state.
    pub fn poll_priorities(&self, now: Millis) -> Vec<crate::data::budget::GamePriority> {
        let featured_game = self.last.as_ref().and_then(|o| o.featured_game.clone());
        let watching: HashSet<&str> = self
            .tiles
            .iter()
            .filter_map(|t| t.game_id.as_deref())
            .collect();
        self.slate
            .games()
            .map(|g| {
                let (rated, eval) = self.director.rate_untiled(&self.slate, g, now);
                let tiled = self.last.as_ref().and_then(|o| {
                    o.scores
                        .iter()
                        .find(|l| l.game_id == g.id)
                        .map(|l| (l.score, l.break_state))
                });
                let (score, brk) = tiled.unwrap_or((rated, BreakState::Live));
                crate::data::budget::GamePriority {
                    game_id: g.id.clone(),
                    score,
                    in_red_zone: g.situation.in_red_zone()
                        || scoring_position_now(g)
                        || eval.has(crate::director::Reason::PowerPlay),
                    close_and_late: eval.close_late,
                    just_scored: self.slate.last_score_as_of(&g.id, now).is_some_and(|ls| {
                        now.saturating_sub(ls.at) <= crate::data::budget::JUST_SCORED_WINDOW_MS
                    }),
                    featured: featured_game.as_deref() == Some(g.id.as_str()),
                    in_break: brk.game_off(),
                    live: g.status.is_live(),
                    watching: watching.contains(g.id.as_str()),
                }
            })
            .collect()
    }
}

/// A feed sample older than one scoreboard cap is not used to break a clock tie.
const FEED_CLOCK_MAX_AGE_MS: Millis = 60_000;

/// A decoded HLS or tuner stream, as opposed to a demo tile or a provider window.
fn decoded_broadcast(mode: EngineMode, sources: &BTreeMap<u8, TileSource>, t: &Tile) -> bool {
    mode != EngineMode::Demo
        && t.detection == DetectionMode::DataAndScorebug
        && sources.get(&t.index).is_some_and(|s| {
            matches!(
                s.kind,
                SourceKind::StreamUrl { .. } | SourceKind::Tuner { .. }
            )
        })
}

/// The game on a tile, the way messages name it.
fn matchup(e: &Engine, tile: u8) -> String {
    e.tiles
        .iter()
        .find(|t| t.index == tile)
        .and_then(|t| t.game_id.as_ref())
        .and_then(|g| e.slate.game(g))
        .map(|g| g.matchup())
        .unwrap_or_else(|| format!("Tile {}", tile + 1))
}

/// The board has had the tile's game over for longer than a stream can be behind it, so the final
/// counts whatever the picture says. One that froze or never gave a frame says nothing, and a
/// running clock this late is a replay. ADR-019, see docs/adrs/019-old-games.md.
fn past_any_delay(slate: &Slate, t: &Tile, now: Millis) -> bool {
    let over = t.game_id.as_deref().and_then(|id| slate.over_since(id));
    over.is_some_and(|at| now >= at + MAX_STREAM_DELAY_MS + crate::breaks::PERIOD_BUFFER_MS)
}

/// The picture has left the tile's game, so a final in the feed can take effect. On a fight all the
/// picture can say is that a round is still on ([`Sport::scorebug_stays_up`]).
fn picture_left_game(slate: &Slate, pictures: &BTreeMap<u8, PictureWatch>, t: &Tile) -> bool {
    let watch = pictures.get(&t.index);
    let game = t.game_id.as_deref().and_then(|id| slate.game(id));
    if game.is_some_and(|g| !g.sport.scorebug_stays_up()) {
        return watch.is_none_or(|w| !w.stream_still_playing());
    }
    watch.is_some_and(PictureWatch::broadcast_over)
}

/// The scoreboard a stream delayed by `delay` is showing at `now`.
///
/// A poll stored at time T reaches the picture at T + delay. Before the first stored
/// board has had that long, there is nothing to show: the live board would spoil the score.
fn board_for_stream<'a>(
    slate: &'a Slate,
    id: &str,
    delay: u64,
    now: Millis,
) -> Option<&'a Arc<Game>> {
    if delay == 0 {
        return slate.shared_game(id);
    }
    if now < delay {
        return None;
    }
    slate.shared_as_of(id, now - delay)
}

/// The board the stream is showing. A decoded broadcast that is still on screen keeps the
/// last open board after the feed has gone final.
fn game_for_breaks<'a>(
    slate: &'a Slate,
    pictures: &BTreeMap<u8, PictureWatch>,
    decoded: bool,
    t: &Tile,
    delay: u64,
    now: Millis,
) -> Option<&'a Game> {
    let id = t.game_id.as_deref()?;
    let over = picture_left_game(slate, pictures, t);
    let playing = pictures
        .get(&t.index)
        .is_some_and(|w| w.stream_still_playing());
    let live = slate.game(id);
    if past_any_delay(slate, t, now) {
        return live;
    }
    let shift = match live.map(|g| g.status) {
        Some(GameStatus::Halftime | GameStatus::Intermission | GameStatus::Final) => {
            delay.saturating_add(crate::breaks::PERIOD_BUFFER_MS)
        }
        _ => delay,
    };
    let at = now.saturating_sub(shift);
    let shown = if shift > 0 {
        slate.game_as_of(id, at)
    } else {
        slate.game(id)
    };
    // The scorebug clock is still running, so the stream has not reached the break.
    if decoded && playing && live.is_some_and(|g| g.status != GameStatus::InProgress) {
        if let Some(open) = slate.playing_as_of(id, now) {
            return Some(open);
        }
    }
    if decoded && shown.is_some_and(|g| g.status == GameStatus::Final) && !over {
        return slate.open_as_of(id, at);
    }
    shown
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::breaks::watermark::scenes::{Broadcast, Show};
    use crate::director::ContentType;
    use crate::model::test_support::game;
    use crate::model::{PlayType, Sport, WinProb};

    fn tile(i: u8, g: &str) -> Tile {
        Tile {
            game_id: Some(g.into()),
            matched_by: Some("schedule".into()),
            delay_ms: 0,
            detection: DetectionMode::DataAndScorebug,
            ..Tile::new(i)
        }
    }

    fn clip(id: &str, at: Millis) -> Clip {
        Clip {
            id: id.into(),
            title: format!("Clip {id}"),
            duration_secs: 0,
            game_id: None,
            channel: "Placeholder channel".into(),
            video_id: Some(id.into()),
            url: None,
            image: None,
            at,
        }
    }

    #[test]
    fn a_failure_is_told_apart_from_a_notice() {
        // The phone shows errors and only reads out the rest (ez-040), so it needs the kind by name.
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        e.info(1, "Demo data");
        e.error(2, "Scores: no answer");
        let sent = serde_json::to_value(&e.tick(3).toasts).unwrap();
        let kinds: Vec<_> = sent
            .as_array()
            .unwrap()
            .iter()
            .map(|t| (t["kind"].as_str().unwrap(), t["text"].as_str().unwrap()))
            .collect();
        assert_eq!(
            kinds,
            [("error", "Scores: no answer"), ("info", "Demo data")]
        );
    }

    #[test]
    fn clips_stay_newest_first_whatever_order_playlists_arrive_in() {
        let ids = |e: &Engine| e.clips.iter().map(|c| c.id.clone()).collect::<Vec<_>>();
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        // One playlist of new clips, then one of old clips that would fill the list alone.
        for i in 0..4 {
            e.add_clip(clip(&format!("new-{i}"), 1_000 + i));
        }
        for i in 0..MAX_CLIPS as u64 {
            e.add_clip(clip(&format!("old-{i}"), i));
        }
        assert_eq!(e.clips.len(), MAX_CLIPS);
        assert_eq!(ids(&e)[..5], ["new-3", "new-2", "new-1", "new-0", "old-11"]);
        // Older than everything in a full list: not kept. Already listed: not added twice.
        e.add_clip(clip("ancient", 0));
        e.add_clip(clip("new-3", 1_003));
        assert_eq!(e.clips.len(), MAX_CLIPS);
        assert!(!ids(&e).contains(&"ancient".to_string()));
        // Same time: the later one added leads.
        e.add_clip(clip("tie", 1_003));
        assert_eq!(ids(&e)[..2], ["tie", "new-3"]);
    }

    fn engine() -> Engine {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut a = game("a");
        a.period = 4;
        a.clock_secs = 300;
        a.win_prob = Some(WinProb::new(0.5));
        a.situation.possession = Some(Side::Away);
        a.situation.down = Some(1);
        a.situation.goal_to_go = true;
        a.situation.yards_to_goal = Some(4);
        let mut b = game("b");
        b.period = 2;
        e.set_tiles(vec![tile(0, "a"), tile(1, "b")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![a, b]);
        e
    }

    #[test]
    fn snapshot_has_featured_audio_and_labels() {
        let mut e = engine();
        let s = e.tick(0);
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.audio_tile, Some(0));
        assert!(s.tiles[0].audible && !s.tiles[1].audible);
        assert_eq!(s.games[0].clock_label, "Q4 5:00");
        assert_eq!(s.games[0].situation_label, "1st & Goal · IWS 4");
        assert!(s.games[0].red_zone);
        assert_eq!(
            s.caption.as_ref().map(|c| c.kicker.as_str()),
            Some("Why we're here")
        );
        assert_eq!(
            s.dwell.as_ref().unwrap().label,
            "On air 0:00 · a cut needs +22"
        );
        assert_eq!(s.scores[0].tile, 0);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"clockLabel\":\"Q4 5:00\""));
    }

    #[test]
    fn the_hold_line_says_that_a_cut_is_waiting_for_play_to_stop() {
        let mut e = engine();
        e.ingest_scoreboard(0, vec![game("a"), game("b")]);
        assert_eq!(e.tick(0).featured, Some(0));
        let snap = crate::model::Play {
            id: "a-1".into(),
            game_id: "a".into(),
            seq: 1,
            period: 1,
            clock_secs: 600,
            play_type: PlayType::Rush,
            offense: Some(Side::Home),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(60),
            home_score: 0,
            away_score: 0,
            text: "Rush for 4".into(),
            wallclock: Some(40_000),
            change_of_possession: false,
        };
        let mut b = game("b");
        (b.period, b.clock_secs, b.home_score, b.away_score) = (4, 131, 20, 17);
        b.situation.possession = Some(Side::Away);
        (b.situation.down, b.situation.yards_to_goal) = (Some(1), Some(4));
        b.situation.goal_to_go = true;
        e.ingest_scoreboard(41_000, vec![b]);
        let up = PlaysUpdate {
            plays: vec![snap],
            ..Default::default()
        };
        e.ingest_plays(41_000, "a", up);
        let s = e.tick(42_000);
        assert_eq!(s.featured, Some(0));
        assert_eq!(
            s.dwell.unwrap().label,
            "On air 0:42 · switching when play stops"
        );
        assert_eq!(e.tick(48_000).featured, Some(1));
    }

    #[test]
    fn a_commercial_return_is_not_featured_until_the_next_check() {
        let mut e = engine();
        assert_eq!(e.tick(0).featured, Some(0));
        e.detector.mark_picture_off(0, 500, None);
        assert_eq!(e.tick(1_000).featured, Some(1));
        e.bug_sample(0, 2_000, true);
        e.bug_sample(0, 3_000, true);
        assert_eq!(e.detector.state(0), BreakState::Live);
        assert!(!e.detector.return_confirmed(0));
        let held = e.tick(3_000);
        assert_eq!(held.featured, Some(1));
        assert!(
            !held
                .games
                .iter()
                .find(|g| g.id == "a")
                .unwrap()
                .return_confirmed
        );
        e.bug_sample(0, 4_000, true);
        assert!(e.detector.return_confirmed(0));
        let snap = e.tick(4_000);
        assert!(
            snap.games
                .iter()
                .find(|g| g.id == "a")
                .unwrap()
                .return_confirmed
        );
        assert_eq!(snap.featured, Some(0));
    }

    /// Nov 28 audit E3: a mirror swap to a data-only source (same game) right after a return
    /// must not keep the game out of the picks until its next commercial.
    #[test]
    fn a_return_still_owed_a_check_clears_when_the_tile_goes_data_only() {
        let mut e = engine();
        e.tick(0);
        e.detector.mark_picture_off(0, 500, None);
        assert_eq!(e.tick(1_000).featured, Some(1));
        e.bug_sample(0, 2_000, true);
        e.bug_sample(0, 3_000, true);
        assert!(!e.detector.return_confirmed(0));
        e.tiles[0].detection = DetectionMode::DataOnly;
        let snap = e.tick(3_500);
        assert!(
            snap.games
                .iter()
                .find(|g| g.id == "a")
                .unwrap()
                .return_confirmed
        );
        assert!(e.detector.return_confirmed(0));
    }

    #[test]
    fn a_linear_channel_stays_live_when_the_picture_has_no_scorebug() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut t = Tile::new(0);
        t.linear = true;
        t.source_id = Some("src-1".into());
        t.detection = DetectionMode::DataAndScorebug;
        e.set_tiles(vec![t], BTreeMap::new());
        e.detector.ensure(0, 0);
        e.detector.mark_picture_off(0, 1_000, None);
        assert_eq!(e.detector.state(0), BreakState::Break);
        let snap = e.tick(2_000);
        assert_eq!(snap.tiles[0].brk.state, BreakState::Live);
        assert!(!snap.tiles[0].brk.muted);
    }

    /// Nov 28 audit E1 (c): a network tile the user maps to a game carries that game, so a
    /// commercial on it is a commercial and it is no longer forced live.
    #[test]
    fn a_network_tile_mapped_to_a_game_gets_commercial_detection() {
        let mut e = engine();
        e.tiles[1].linear = true;
        e.tiles[1].game_id = None;
        e.tiles[1].matched_by = Some("channel".into());
        e.tick(0);
        assert!(
            e.command(
                500,
                Command::MapTile {
                    tile: 1,
                    game_id: Some("b".into())
                }
            )
            .ok
        );
        assert!(!e.tiles[1].linear);
        e.tick(1_000);
        e.detector.mark_picture_off(1, 1_500, None);
        let snap = e.tick(2_000);
        assert!(!snap.tiles[1].linear);
        assert_eq!(snap.tiles[1].brk.state, BreakState::Break);
    }

    /// Nov 28 audit E7: a linear channel is never due for a picture sample, so the shell does not
    /// grab or read its frames, and no scorebug box is learned from it. Once it carries a game it
    /// is sampled again, with no box left over.
    #[test]
    fn a_linear_channel_is_never_due_for_a_picture_sample() {
        let mut e = engine();
        e.tiles[1].linear = true;
        for at in [0, 60_000, 600_000] {
            assert!(!e.frame_due(1, at));
        }
        assert!(e.frame_due(0, 0));
        // A frame that arrives anyway is ignored before it is decoded or read.
        send_words(&mut e, 1_000, &["2ND", "9:59", "CWT", "0", "IWS", "0"]);
        assert!(e.tiles[1].bug_box.is_none());
        assert!(!e.pictures.contains_key(&1));
        assert!(
            e.command(
                2_000,
                Command::MapTile {
                    tile: 1,
                    game_id: Some("b".into())
                }
            )
            .ok
        );
        assert!(e.frame_due(1, 2_000));
        assert!(e.tiles[1].bug_box.is_none());
    }

    #[test]
    fn turning_commercials_off_keeps_the_tile_live() {
        let mut e = engine();
        e.tick(0);
        e.detector.mark_picture_off(0, 1_000, None);
        assert_eq!(e.tick(2_000).tiles[0].brk.state, BreakState::Break);

        assert!(
            e.command(2_500, Command::SetCommercials { tile: 0, on: false })
                .ok
        );
        let off = e.tick(3_000);
        assert!(off.tiles[0].breaks_off);
        assert_eq!(off.tiles[0].brk.state, BreakState::Live);
        assert!(!off.tiles[0].brk.muted);
        assert_eq!(e.detector.state(0), BreakState::Live);

        e.detector.mark_picture_off(0, 4_000, None);
        assert_eq!(e.tick(5_000).tiles[0].brk.state, BreakState::Live);

        assert!(
            e.command(5_500, Command::SetCommercials { tile: 0, on: true })
                .ok
        );
        e.detector.mark_picture_off(0, 6_000, None);
        assert_eq!(e.tick(7_000).tiles[0].brk.state, BreakState::Break);
        assert!(
            !e.command(7_500, Command::SetCommercials { tile: 9, on: false })
                .ok
        );
    }

    #[test]
    fn commercials_off_still_holds_a_halftime() {
        let mut e = engine();
        e.tick(0);
        e.tiles[0].breaks_off = true;
        e.detector
            .mark_picture_off(0, 1_000, Some(GameStatus::Halftime));
        let snap = e.tick(2_000);
        assert!(snap.tiles[0].breaks_off);
        assert_eq!(snap.tiles[0].brk.state, BreakState::Halftime);
        assert!(snap.tiles[0].brk.muted);

        e.tiles[0].linear = true;
        assert!(
            !e.command(2_500, Command::SetCommercials { tile: 0, on: true })
                .ok
        );
    }

    /// ez-006 PERF-4: the shell sends a snapshot after a picture sample only when the sample's
    /// tick changed something the viewer acts on. Text that ticks on its own does not count.
    #[test]
    fn only_a_decision_makes_a_frame_snapshot_worth_sending() {
        let mut e = engine();
        assert!(
            e.command(
                0,
                Command::SetSlots {
                    capacity: 2,
                    unplayable: vec![],
                }
            )
            .ok
        );
        let base = e.tick(0);
        assert!(base.slots.is_some());
        assert!(!base.decisions_differ(&base.clone()));
        assert!(
            !base.decisions_differ(&e.tick(1_000)),
            "a second passing is not a decision"
        );

        let mut text = base.clone();
        text.now += 5_000;
        text.dwell = None;
        text.scores.reverse();
        let game = Arc::make_mut(&mut text.games[0]);
        game.clock_label = "Q4 4:55".into();
        game.home_score += 7;
        let t = &mut text.tiles[1];
        t.brk.since += 1;
        t.brk.confidence = 0.4;
        t.brk.evidence = "scorebug gone 3/8".into();
        t.brk.chip = "LIKELY".into();
        t.brk.countdown = Some("1:30".into());
        t.brk.countdown_ms = Some(90_000);
        t.screen_clock = Some("Q2 9:59".into());
        t.delay_ms = 4_000;
        t.picture = PictureStatus::Reading;
        if let Some(s) = text.slots.as_mut() {
            s.candidates.clear();
            s.cut_line = Some(3.0);
        }
        assert!(!base.decisions_differ(&text), "display text only");

        type Flip = fn(&mut UiSnapshot);
        let flips: [(&str, Flip); 18] = [
            ("break state", |s| s.tiles[1].brk.state = BreakState::Break),
            ("mute", |s| s.tiles[1].brk.muted = true),
            ("halftime band", |s| s.tiles[1].brk.halftime = true),
            ("back flash", |s| {
                s.tiles[1].brk.back_flash = Some("It's back".into())
            }),
            ("tile audible", |s| s.tiles[1].audible = true),
            ("tile featured", |s| s.tiles[1].featured = true),
            ("featured", |s| s.featured = Some(1)),
            ("audio tile", |s| s.audio_tile = Some(1)),
            ("pinned", |s| s.pinned = Some(1)),
            ("director", |s| s.director_on = !s.director_on),
            ("caption", |s| s.caption = None),
            ("toast", |s| {
                s.toasts.push(ToastView {
                    id: 99,
                    kind: ToastKind::Info,
                    text: "Switched".into(),
                    at: 0,
                })
            }),
            ("tile set", |s| {
                s.tiles.pop();
            }),
            ("closing final", |s| s.tiles[1].closes_at = Some(300_000)),
            ("game break state", |s| {
                Arc::make_mut(&mut s.games[1]).break_state = BreakState::Break
            }),
            ("phone screens", |s| {
                if let Some(v) = s.slots.as_mut() {
                    v.order.push(7);
                }
            }),
            ("auto layout", |s| s.auto_on = vec![1]),
            ("source", |s| s.tiles[1].source = None),
        ];
        for (what, flip) in flips {
            let mut next = base.clone();
            if what == "source" {
                // A source going away is a decision; give the tile one first.
                next.tiles[1].source = Some(TileSource {
                    id: "s1".into(),
                    label: "HLS".into(),
                    type_label: "HLS stream URL".into(),
                    detail: "stream.example.org".into(),
                    kind: SourceKind::StreamUrl {
                        url: "https://stream.example.org/a.m3u8".into(),
                        headers: vec![],
                    },
                });
                let with = next.clone();
                flip(&mut next);
                assert!(with.decisions_differ(&next), "{what}");
                continue;
            }
            flip(&mut next);
            assert!(base.decisions_differ(&next), "{what}");
        }
    }

    /// The same rule on real frames: a steady game sends nothing per sample; the sample that
    /// calls the commercial does.
    #[test]
    fn steady_frames_change_no_decision_and_the_break_call_does() {
        let mut e = engine();
        let (mut now, _) = run_the_clock(&mut e);
        let mut last = e.tick(now);
        let mut changed = Vec::new();
        for i in 0..10 {
            now += 1_000;
            let s = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
            if last.decisions_differ(&s) {
                changed.push((i, s.tiles[1].brk.state));
            }
            last = s;
        }
        assert_eq!(last.tiles[1].brk.state, BreakState::Break);
        assert!(
            changed.iter().any(|(_, st)| *st == BreakState::Break),
            "the break call is sent: {changed:?}"
        );
        assert!(
            changed.len() <= 3,
            "most commercial samples change nothing the viewer acts on: {changed:?}"
        );
    }

    #[test]
    fn picture_samples_follow_the_commercial_check_interval() {
        let mut e = engine();
        let gray = picture::encode_gray(&[16u8; 64 * 36]);
        let frame = |e: &mut Engine, at: Millis| {
            e.command(
                at,
                Command::ObserveFrame {
                    tile: 0,
                    width: 64,
                    height: 36,
                    gray: gray.clone(),
                    read: None,
                    ocr: None,
                },
            );
        };
        assert!(e.frame_due(0, 0));
        frame(&mut e, 10_000);
        // 1 s default, a quarter of slack for timer jitter.
        assert!(!e.frame_due(0, 10_500));
        assert!(e.frame_due(0, 10_750));
        // Settings → Commercial check 4 s: applied live.
        let mut cfg = EngineConfig::default();
        cfg.breaks.check_interval_ms = 4_000;
        e.apply_config(&cfg);
        assert!(!e.frame_due(0, 11_000));
        assert!(e.frame_due(0, 13_000));
        frame(&mut e, 13_000);
        frame(&mut e, 14_000);
        assert!(!e.frame_due(0, 15_000), "the 14 s sample was dropped");
        // Another tile has its own clock.
        assert!(e.frame_due(1, 14_000));
    }

    /// Synthetic frames through the whole path: picture watch → watermark tracker → candidate →
    /// director. The game with its scorebug teaches the network mark; a replay drops the bug and
    /// shows a REPLAY tag; the rail scores the tile as a highlight (SPEC §3.8 discount), the
    /// break detector does not take the missing scorebug for a commercial, and the tile is live
    /// play again once the scorebug is back.
    #[test]
    fn replay_frames_are_discounted_and_are_not_a_commercial() {
        use crate::breaks::picture::{encode_gray, paint_face, synth, Face};
        let mut e = engine();
        let look = |bug: bool| synth::Look {
            logo: true,
            bug,
            bar: false,
            bar_phase: 0,
            commercial: false,
        };
        let mut clock = 600;
        let mut now = 0;
        let mut send = |e: &mut Engine, bug: bool, tag: Option<&str>| {
            now += 1_000;
            let mut f = synth::frame(clock, &look(bug));
            if bug {
                clock -= 1;
            }
            if let Some(word) = tag {
                paint_face(&mut f, 80, 10, word, Face::Broadcast);
            }
            e.command(
                now,
                Command::ObserveFrame {
                    tile: 1,
                    width: f.width as u16,
                    height: f.height as u16,
                    gray: encode_gray(&f.pixels),
                    read: None,
                    ocr: None,
                },
            );
            (now, e.tick(now))
        };
        let row = |s: &UiSnapshot| s.scores.iter().find(|r| r.tile == 1).cloned().unwrap();
        let mut last = None;
        for _ in 0..12 {
            last = Some(send(&mut e, true, None));
        }
        let (t, s) = last.take().unwrap();
        assert_eq!(row(&s).content, ContentType::LiveGameplay);
        assert_eq!(e.watermark(1, t).state, Watermark::Network);
        let live_score = row(&s).score;
        for _ in 0..10 {
            last = Some(send(&mut e, false, Some("REPLAY")));
        }
        let (t, s) = last.take().unwrap();
        let w = e.watermark(1, t);
        assert_eq!(w.state, Watermark::Replay);
        assert!(w.confidence > 0.9, "{w:?}");
        let r = row(&s);
        assert_eq!(r.content, ContentType::HighlightOrReplay);
        assert_eq!(r.breakdown.content, 0.55);
        assert!(r.score < live_score, "{} vs {live_score}", r.score);
        assert!(
            r.reason_text.starts_with("Highlight — "),
            "{}",
            r.reason_text
        );
        assert_eq!(
            s.tiles[1].brk.state,
            BreakState::Live,
            "ten seconds without the scorebug, but the REPLAY tag says it is the game"
        );
        for _ in 0..6 {
            last = Some(send(&mut e, true, None));
        }
        let (_, s) = last.take().unwrap();
        assert_eq!(row(&s).content, ContentType::LiveGameplay);
    }

    /// Twelve seconds without the scorebug and without a tag: the network mark is still up, so the
    /// director scores a highlight (SPEC §3.8), and a highlight is not a commercial (ADR-011
    /// update): the tile stays live past the eight misses a commercial needs. This stream's mark
    /// was seen to leave for the earlier commercial, so it can be trusted on its own.
    #[test]
    fn a_missing_scorebug_under_the_network_mark_is_a_highlight() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::MarkOnly);
        assert_eq!(e.watermark(1, now).state, Watermark::Network);
        // Twelve frames without the scorebug: more than the eight a live tile needs for a
        // commercial, but the network mark says it is the broadcast.
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        let r = s.scores.iter().find(|r| r.tile == 1).unwrap();
        assert_eq!(r.content, ContentType::HighlightOrReplay);
        assert_eq!(r.breakdown.content, 0.55);
    }

    /// A mark that stays up through a commercial (a restreamer's watermark, a channel that keeps
    /// its bug on ads) says nothing about highlights: a missing scorebug under it still counts.
    #[test]
    fn a_mark_that_stays_through_a_commercial_is_not_a_highlight_cue() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        // The first time, nothing is known about the mark: eight misses are a commercial.
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::MarkOnly);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        // The mark stayed through that commercial, so it is not trusted now either.
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 10, Shot::MarkOnly);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
    }

    /// What a synthetic frame for tile 1 shows.
    #[derive(Clone, Copy, PartialEq)]
    enum Shot {
        /// The scorebug (with its clock) and the network mark.
        Game,
        /// The network mark, no scorebug: a highlight.
        MarkOnly,
        /// The network mark and a REPLAY tag, no scorebug.
        Replay,
        /// A commercial: no scorebug, no network mark.
        Ad,
        /// A REPLAY tag on a commercial-looking frame with no network mark (a promo).
        PromoTag,
    }

    fn shoot(e: &mut Engine, now: Millis, clock: u32, shot: Shot) -> UiSnapshot {
        use crate::breaks::picture::{encode_gray, paint_face, synth, Face};
        let look = synth::Look {
            logo: matches!(shot, Shot::Game | Shot::MarkOnly | Shot::Replay),
            bug: shot == Shot::Game,
            bar: false,
            bar_phase: 0,
            commercial: matches!(shot, Shot::Ad | Shot::PromoTag),
        };
        let mut f = synth::frame(clock, &look);
        if matches!(shot, Shot::Replay | Shot::PromoTag) {
            paint_face(&mut f, 80, 10, "REPLAY", Face::Broadcast);
        }
        e.command(
            now,
            Command::ObserveFrame {
                tile: 1,
                width: f.width as u16,
                height: f.height as u16,
                gray: encode_gray(&f.pixels),
                read: None,
                ocr: None,
            },
        );
        e.tick(now)
    }

    /// `n` frames of `shot` every `step` ms, the game clock running on the scorebug frames.
    /// Returns the last snapshot.
    fn shoot_n(
        e: &mut Engine,
        now: &mut Millis,
        clock: &mut u32,
        step: Millis,
        n: usize,
        shot: Shot,
    ) -> UiSnapshot {
        let mut last = None;
        for _ in 0..n {
            *now += step;
            if shot == Shot::Game {
                *clock -= 1;
            }
            last = Some(shoot(e, *now, *clock, shot));
        }
        last.expect("at least one frame")
    }

    /// Game b's feed clock crosses 2:00 in the 2nd quarter: a likely break with a strong prior
    /// (three missing samples confirm it). The next tick enters it.
    fn feed_two_minute_mark(e: &mut Engine, now: Millis) {
        let mut a = game("a");
        a.period = 4;
        a.clock_secs = 300;
        a.win_prob = Some(WinProb::new(0.5));
        let mut b = game("b");
        b.period = 2;
        b.clock_secs = 115;
        e.ingest_scoreboard(now, vec![a, b]);
    }

    fn content_of(s: &UiSnapshot, tile: u8) -> ContentType {
        s.scores.iter().find(|r| r.tile == tile).unwrap().content
    }

    /// At a 250 ms commercial check a REPLAY tag needs more than a second to settle in the
    /// watermark reader. The frames before that are the replay too, not a missing scorebug, so
    /// they do not confirm a likely break.
    #[test]
    fn a_tagged_replay_at_a_fast_check_does_not_confirm_a_likely_break() {
        let mut e = engine();
        // Settings → Commercial check at its fastest: every 250 ms frame is read.
        e.detector.cfg.check_interval_ms = 250;
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 250, 24, Shot::Game);
        feed_two_minute_mark(&mut e, now);
        let s = shoot_n(&mut e, &mut now, &mut clock, 250, 1, Shot::Replay);
        assert_eq!(s.tiles[1].brk.state, BreakState::LikelyBreak);
        let s = shoot_n(&mut e, &mut now, &mut clock, 250, 12, Shot::Replay);
        assert_eq!(
            s.tiles[1].brk.state,
            BreakState::LikelyBreak,
            "{}",
            s.tiles[1].brk.evidence
        );
        assert_eq!(content_of(&s, 1), ContentType::HighlightOrReplay);
        let s = shoot_n(&mut e, &mut now, &mut clock, 250, 2, Shot::Game);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
    }

    /// A black frame between two replays is not the cut to a commercial.
    #[test]
    fn a_black_frame_during_a_tagged_replay_does_not_confirm_a_likely_break() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        feed_two_minute_mark(&mut e, now);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 4, Shot::Replay);
        assert_eq!(s.tiles[1].brk.state, BreakState::LikelyBreak);
        e.hint(1, now, Hint::BlackFrame);
        assert_eq!(e.tick(now).tiles[1].brk.state, BreakState::LikelyBreak);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 2, Shot::Game);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
    }

    /// The network mark alone covers a highlight for 30 s after the scorebug was last up. Some
    /// channels keep the mark through non-game segments (SPEC §2.3), so past that the missing
    /// scorebug counts again.
    #[test]
    fn the_network_mark_alone_covers_a_highlight_for_thirty_seconds() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Ad);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 28, Shot::MarkOnly);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert_eq!(content_of(&s, 1), ContentType::HighlightOrReplay);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::MarkOnly);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
    }

    /// A commercial (scorebug and mark both gone) still breaks after the usual eight misses.
    #[test]
    fn a_commercial_with_the_mark_gone_still_breaks() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 7, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
    }

    /// Back from a commercial on a replay: a REPLAY tag with the network mark, two samples in a
    /// row, is the broadcast. A REPLAY tag without the mark (a promo inside the pod) is not.
    #[test]
    fn a_tagged_replay_with_the_mark_ends_a_commercial_and_a_promo_tag_does_not() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 6, Shot::PromoTag);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break, "a promo tag");
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 6, Shot::MarkOnly);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break, "the mark alone");
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 4, Shot::Replay);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert_eq!(content_of(&s, 1), ContentType::HighlightOrReplay);
    }

    /// `n` samples of a broadcast with a moving picture on tile 1, one a second, and the tile's
    /// break state after each. Returns the last snapshot too.
    fn air(
        e: &mut Engine,
        now: &mut Millis,
        b: &mut Broadcast,
        show: Show,
        n: usize,
    ) -> (Vec<BreakState>, UiSnapshot) {
        let mut states = Vec::new();
        let mut last = None;
        for _ in 0..n {
            *now += 1_000;
            let f = b.next(show);
            e.command(
                *now,
                Command::ObserveFrame {
                    tile: 1,
                    width: f.width as u16,
                    height: f.height as u16,
                    gray: crate::breaks::picture::encode_gray(&f.pixels),
                    read: None,
                    ocr: None,
                },
            );
            let s = e.tick(*now);
            states.push(s.tiles[1].brk.state);
            last = Some(s);
        }
        (states, last.expect("at least one sample"))
    }

    /// Live play, a commercial and live play again, so the engine knows the stream's mark.
    fn on_air(b: &mut Broadcast) -> (Engine, Millis) {
        let mut e = engine();
        let mut now = 0;
        let (states, s) = air(&mut e, &mut now, b, Show::Live, 40);
        assert!(states.iter().all(|s| *s == BreakState::Live), "{states:?}");
        assert_eq!(content_of(&s, 1), ContentType::LiveGameplay);
        let (states, _) = air(&mut e, &mut now, b, Show::Commercial, 12);
        assert_eq!(states[11], BreakState::Break, "{states:?}");
        let (states, _) = air(&mut e, &mut now, b, Show::Live, 4);
        assert_eq!(states[3], BreakState::Live, "{states:?}");
        (e, now)
    }

    /// The whole path on a moving picture (ez-047): a highlight under a fully visible or a
    /// see-through mark is a highlight and never a commercial, live play is live play, and a
    /// commercial is still called on its eighth sample.
    #[test]
    fn a_highlight_under_a_mark_of_any_opacity_is_not_a_commercial_and_a_commercial_is() {
        for opacity in [1.0, 0.3] {
            let mut b = Broadcast::new(1, Some(opacity));
            let (mut e, mut now) = on_air(&mut b);
            let (states, s) = air(&mut e, &mut now, &mut b, Show::Highlight, 20);
            assert!(
                states.iter().all(|s| *s == BreakState::Live),
                "opacity {opacity}: {states:?}"
            );
            assert!(!s.tiles[1].brk.muted);
            assert_eq!(
                content_of(&s, 1),
                ContentType::HighlightOrReplay,
                "opacity {opacity}"
            );
            let (states, s) = air(&mut e, &mut now, &mut b, Show::Live, 5);
            assert!(states.iter().all(|s| *s == BreakState::Live), "{states:?}");
            assert_eq!(content_of(&s, 1), ContentType::LiveGameplay);
            let (states, s) = air(&mut e, &mut now, &mut b, Show::Commercial, 9);
            let called = states.iter().position(|s| *s == BreakState::Break);
            assert_eq!(called, Some(7), "opacity {opacity}: {states:?}");
            assert!(s.tiles[1].brk.muted);
        }
    }

    /// With no mark on the channel nothing changed: eight samples without the scorebug are a
    /// commercial, whatever they show.
    #[test]
    fn without_a_mark_a_missing_scorebug_is_still_a_commercial() {
        for show in [Show::Highlight, Show::Commercial] {
            let mut b = Broadcast::new(1, None);
            let (mut e, mut now) = on_air(&mut b);
            let (states, _) = air(&mut e, &mut now, &mut b, show, 9);
            let called = states.iter().position(|s| *s == BreakState::Break);
            assert_eq!(called, Some(7), "{show:?}: {states:?}");
        }
    }

    /// The feed says a commercial is likely (the 2:00 mark). Three samples of one confirm it; a
    /// highlight under a see-through mark does not.
    #[test]
    fn a_likely_break_is_confirmed_by_a_commercial_and_not_by_a_highlight_under_the_mark() {
        for (show, want) in [
            (Show::Highlight, BreakState::LikelyBreak),
            (Show::Commercial, BreakState::Break),
        ] {
            let mut b = Broadcast::new(1, Some(0.3));
            let (mut e, mut now) = on_air(&mut b);
            feed_two_minute_mark(&mut e, now);
            let (states, _) = air(&mut e, &mut now, &mut b, show, 10);
            assert_eq!(states[0], BreakState::LikelyBreak, "{states:?}");
            assert_eq!(states[9], want, "{show:?}: {states:?}");
        }
    }

    /// A see-through mark that stays up through commercials (a restreamer's) is no highlight cue.
    #[test]
    fn a_see_through_mark_that_stays_through_commercials_does_not_hide_them() {
        let mut b = Broadcast::new(1, Some(0.3));
        b.stays = true;
        let (mut e, mut now) = on_air(&mut b);
        for show in [Show::Commercial, Show::Highlight] {
            let (states, _) = air(&mut e, &mut now, &mut b, show, 9);
            let called = states.iter().position(|s| *s == BreakState::Break);
            assert_eq!(called, Some(7), "{show:?}: {states:?}");
            air(&mut e, &mut now, &mut b, Show::Live, 4);
        }
    }

    /// The table quoted in docs/EVAL.md ("See-through network marks"), 24 streams a row:
    /// `cargo test -p endzone-core --release --lib see_through_sweep -- --ignored --nocapture`.
    #[test]
    #[ignore = "prints a table; run in release with --ignored --nocapture"]
    fn see_through_sweep() {
        println!(
            "| Mark | Highlights called a commercial | Commercial called after, mean (worst) |"
        );
        println!("|---|---|---|");
        for opacity in [
            Some(1.0),
            Some(0.6),
            Some(0.45),
            Some(0.3),
            Some(0.15),
            None,
        ] {
            let (mut wrong, mut total, mut worst) = (0, 0, 0);
            for seed in 1..=24 {
                let mut b = Broadcast::new(seed, opacity);
                let (mut e, mut now) = (engine(), 0);
                for (show, n) in [
                    (Show::Live, 60),
                    (Show::Commercial, 40),
                    (Show::Live, 20),
                    (Show::Highlight, 20),
                    (Show::Live, 20),
                    (Show::Commercial, 40),
                ] {
                    let (states, _) = air(&mut e, &mut now, &mut b, show, n);
                    let called = states.iter().position(|s| *s == BreakState::Break);
                    if show == Show::Highlight {
                        wrong += usize::from(called.is_some());
                    } else if show == Show::Commercial {
                        let after = called.map_or(n, |i| i + 1);
                        total += after;
                        worst = worst.max(after);
                    }
                }
            }
            let name = opacity.map_or("none".into(), |o| format!("{:.0}%", o * 100.0));
            let mean = total as f64 / 48.0;
            println!("| {name} | {wrong} of 24 | {mean:.1} s ({worst} s) |");
        }
    }

    /// One system-text read on a still plate (desktop OCR or ML Kit on the phone; both arrive as
    /// `ScreenWord`s) for tile 1 at `now`.
    fn send_words(e: &mut Engine, now: Millis, texts: &[&str]) -> UiSnapshot {
        send_words_to(e, 1, now, texts)
    }

    fn send_words_to(e: &mut Engine, tile: u8, now: Millis, texts: &[&str]) -> UiSnapshot {
        use crate::breaks::picture::{encode_gray, ScreenWord};
        use crate::breaks::scorebug::GrayFrame;
        let frame = GrayFrame::filled(192, 108, 40);
        let words = texts
            .iter()
            .enumerate()
            .map(|(i, t)| ScreenWord {
                text: (*t).into(),
                x: 0.02 + i as f32 * 0.06,
                y: 0.04,
                w: 0.05,
                h: 0.06,
            })
            .collect();
        e.command(
            now,
            Command::ObserveFrame {
                tile,
                width: frame.width as u16,
                height: frame.height as u16,
                gray: encode_gray(&frame.pixels),
                read: Some(words),
                ocr: None,
            },
        );
        e.tick(now)
    }

    /// Twelve reads of tile 1's scorebug with its clock running down from 10:00. Returns the
    /// time of the last read and the clock it showed.
    fn run_the_clock(e: &mut Engine) -> (Millis, u32) {
        let mut clock = 600;
        let mut now = 0;
        for _ in 0..12 {
            now += 1_000;
            clock -= 1;
            let shown = format!("{}:{:02}", clock / 60, clock % 60);
            let s = send_words(e, now, &["2ND", &shown, "CWT", "0", "IWS", "0"]);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        }
        (now, clock)
    }

    /// Text with a number in it is not the scorebug once this stream's game clock has run: a
    /// commercial's "SAVE 25%" counts as a missing scorebug, and the return of the stopped clock
    /// ends the break.
    #[test]
    fn commercial_text_with_a_number_is_a_break_once_the_clock_ran() {
        let mut e = engine();
        let (mut now, clock) = run_the_clock(&mut e);
        let mut state = BreakState::Live;
        for _ in 0..10 {
            now += 1_000;
            state = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]).tiles[1]
                .brk
                .state;
        }
        assert_eq!(state, BreakState::Break);
        let stopped = format!("{}:{:02}", clock / 60, clock % 60);
        for _ in 0..3 {
            now += 1_000;
            state = send_words(&mut e, now, &["2ND", &stopped, "CWT", "0", "IWS", "0"]).tiles[1]
                .brk
                .state;
        }
        assert_eq!(state, BreakState::Live);
    }

    /// Four decoded tiles with games that score apart, for the sampling split (ez-006).
    fn four_decoded() -> Engine {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut games = Vec::new();
        let mut tiles = Vec::new();
        let mut sources = BTreeMap::new();
        for (i, (period, clock, home, away)) in [
            (4u8, 120u32, 21u16, 20u16),
            (2, 600, 7, 7),
            (3, 400, 35, 3),
            (1, 800, 0, 0),
        ]
        .into_iter()
        .enumerate()
        {
            let id = format!("g{i}");
            let mut g = game(&id);
            g.period = period;
            g.clock_secs = clock;
            g.home_score = home;
            g.away_score = away;
            g.win_prob = Some(WinProb::new(0.5));
            games.push(g);
            let index = i as u8;
            tiles.push(tile(index, &id));
            sources.insert(
                index,
                TileSource {
                    id: format!("s{i}"),
                    label: "HLS stream URL".into(),
                    type_label: "HLS stream URL".into(),
                    detail: "stream.example.org".into(),
                    kind: SourceKind::StreamUrl {
                        url: format!("https://stream.example.org/{i}.m3u8"),
                        headers: vec![],
                    },
                },
            );
        }
        e.set_tiles(tiles, sources);
        e.ingest_scoreboard(0, games);
        e
    }

    /// ez-006 (Spectra): the decoded tiles are ranked by director score each tick; the lower
    /// half samples at half rate, the upper half and the featured and heard tiles at the full
    /// rate, and the engine's own frame gate follows each tile's interval.
    #[test]
    fn the_lower_scoring_half_of_the_decoded_tiles_samples_at_half_rate() {
        let mut e = four_decoded();
        let s = e.tick(1_000);
        let score = |t: u8| s.scores.iter().find(|r| r.tile == t).map(|r| r.score);
        let slow: Vec<u8> = s
            .tiles
            .iter()
            .filter(|t| t.sample_ms == 2_000)
            .map(|t| t.index)
            .collect();
        let full: Vec<u8> = s
            .tiles
            .iter()
            .filter(|t| t.sample_ms == 1_000)
            .map(|t| t.index)
            .collect();
        assert_eq!((slow.len(), full.len()), (2, 2), "{:?}", s.tiles);
        let featured = s.featured.expect("a featured tile");
        assert!(full.contains(&featured));
        for f in &full {
            for w in &slow {
                assert!(score(*f) >= score(*w), "{f} ranks over {w}: {:?}", s.scores);
            }
        }
        // The frame gate: a slowed tile is due after 1.5 s (2 s less the quarter of slack).
        let (w, f) = (
            slow[0],
            *full.iter().find(|t| **t != featured).unwrap_or(&featured),
        );
        send_words_to(&mut e, w, 2_000, &["2ND", "9:59", "CWT", "0", "IWS", "0"]);
        send_words_to(&mut e, f, 2_000, &["2ND", "9:59", "CWT", "0", "IWS", "0"]);
        assert!(!e.frame_due(w, 3_000) && e.frame_due(w, 3_500));
        assert!(e.frame_due(f, 2_750));
        // Turned off, every tile is back on the commercial check.
        let mut cfg = EngineConfig::default();
        cfg.director.sampling.enabled = false;
        e.apply_config(&cfg);
        assert!(e.tick(4_000).tiles.iter().all(|t| t.sample_ms == 1_000));
    }

    /// A slowed tile's watermark state stays known for three of its own intervals, so one
    /// skipped sample (the last read still in flight) does not blank it (ez-006).
    #[test]
    fn a_half_rate_tile_keeps_its_watermark_for_three_of_its_own_intervals() {
        let mut e = four_decoded();
        let s = e.tick(1_000);
        let w = s
            .tiles
            .iter()
            .find(|t| t.sample_ms == 2_000)
            .map(|t| t.index)
            .expect("a slowed tile");
        let mut now = 1_000;
        for _ in 0..4 {
            now += 2_000;
            send_words_to(&mut e, w, now, &["REPLAY"]);
        }
        assert_eq!(e.sample_interval_ms(w), 2_000, "still in the lower half");
        let known = e.watermark(w, now).state;
        assert_eq!(known, Watermark::Replay);
        // 5.5 s is over three check intervals and the 5 s floor, but under three of its own.
        assert_eq!(e.watermark(w, now + 5_500).state, known);
        assert_eq!(e.watermark(w, now + 6_001).state, Watermark::Unknown);
    }

    /// What the split costs (Spectra: ≈ 8 s → ≈ 16 s): the webview offers a frame every second,
    /// the engine takes what each tile's interval allows, and a commercial starts on one tile.
    /// Returns the time to the break call, the time from the game coming back to the tile being
    /// live again, and the tile's interval during the break.
    #[test]
    fn a_commercial_on_a_slowed_tile_is_called_in_about_twice_the_time() {
        fn lag(slowed: bool) -> (Millis, Millis, u64) {
            let mut e = four_decoded();
            let s = e.tick(1_000);
            let tile = s
                .tiles
                .iter()
                .find(|t| {
                    let want = if slowed { 2_000 } else { 1_000 };
                    t.sample_ms == want && !t.featured && !t.audible
                })
                .or_else(|| s.tiles.iter().find(|t| t.sample_ms == 1_000))
                .map(|t| t.index)
                .expect("a tile");
            let mut now = 1_000;
            let mut clock = 600u32;
            let game_words = |c: u32| format!("{}:{:02}", c / 60, c % 60);
            for _ in 0..30 {
                now += 1_000;
                clock -= 1;
                let shown = game_words(clock);
                for t in 0..4u8 {
                    if e.frame_due(t, now) {
                        send_words_to(&mut e, t, now, &["2ND", &shown, "CWT", "0", "IWS", "0"]);
                    }
                }
            }
            assert_eq!(e.detector.state(tile), BreakState::Live);
            let stopped = game_words(clock);
            let start = now;
            let mut call = None;
            for _ in 0..40 {
                now += 1_000;
                clock -= 1;
                let shown = game_words(clock);
                for t in 0..4u8 {
                    if !e.frame_due(t, now) {
                        continue;
                    }
                    if t == tile {
                        send_words_to(&mut e, t, now, &["SAVE", "25%", "TODAY"]);
                    } else {
                        send_words_to(&mut e, t, now, &["2ND", &shown, "CWT", "0", "IWS", "0"]);
                    }
                }
                if e.detector.state(tile) == BreakState::Break {
                    call = Some(now - start);
                    break;
                }
            }
            let call = call.unwrap_or_else(|| panic!("no break call on tile {tile}"));
            // Thirty seconds more of the commercial, then the game is back on the stopped clock.
            for _ in 0..30 {
                now += 1_000;
                if e.frame_due(tile, now) {
                    send_words_to(&mut e, tile, now, &["SAVE", "25%", "TODAY"]);
                }
            }
            let during = e.sample_interval_ms(tile);
            let back = now;
            for _ in 0..20 {
                now += 1_000;
                if e.frame_due(tile, now) {
                    send_words_to(
                        &mut e,
                        tile,
                        now,
                        &["2ND", &stopped, "CWT", "0", "IWS", "0"],
                    );
                }
                if e.detector.state(tile) == BreakState::Live {
                    return (call, now - back, during);
                }
            }
            panic!("tile {tile} never came back");
        }
        let (full, full_back, full_during) = lag(false);
        let (slow, slow_back, slow_during) = lag(true);
        println!(
            "commercial call: full rate {full} ms, half rate {slow} ms; return: {full_back} ms \
             (sampled every {full_during} ms in the break), {slow_back} ms (every {slow_during} ms)"
        );
        assert!((7_000..=9_000).contains(&full), "full rate: {full} ms");
        assert!((14_000..=17_000).contains(&slow), "half rate: {slow} ms");
        assert!(full_back <= 2 * full_during && slow_back <= 2 * slow_during);
    }

    /// ez-006 (Spectra): sampling pauses while the window is hidden or minimized. Coming back,
    /// misses counted before the gap do not combine with the first fresh ones: a commercial
    /// needs the full count of fresh samples.
    #[test]
    fn samples_after_a_hidden_window_need_a_fresh_count_to_call_a_break() {
        let mut e = engine();
        let (mut now, _) = run_the_clock(&mut e);
        let missing = usize::from(e.detector.cfg.bug_missing_live);
        for _ in 0..missing - 3 {
            now += 1_000;
            let s = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        }
        // Hidden for ten minutes, then shown again.
        now += 600_000;
        for n in 0..missing - 1 {
            let s = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
            assert_eq!(
                s.tiles[1].brk.state,
                BreakState::Live,
                "fresh miss {} of {missing} after the gap",
                n + 1
            );
            now += 1_000;
        }
        let s = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
        assert_eq!(
            s.tiles[1].brk.state,
            BreakState::Break,
            "the full fresh count"
        );
    }

    /// The same for a return: one sample of the game before the window was hidden and one after
    /// it are not the two in a row that end a commercial.
    #[test]
    fn a_return_after_a_hidden_window_needs_fresh_samples_too() {
        let mut e = engine();
        let (mut now, clock) = run_the_clock(&mut e);
        for _ in 0..10 {
            now += 1_000;
            send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
        }
        assert_eq!(e.detector.state(1), BreakState::Break);
        let stopped = format!("{}:{:02}", clock / 60, clock % 60);
        let game = ["2ND", stopped.as_str(), "CWT", "0", "IWS", "0"];
        now += 1_000;
        assert_eq!(
            send_words(&mut e, now, &game).tiles[1].brk.state,
            BreakState::Break
        );
        now += 300_000;
        assert_eq!(
            send_words(&mut e, now, &game).tiles[1].brk.state,
            BreakState::Break,
            "one sample before the gap and one after are not two in a row"
        );
        now += 1_000;
        assert_eq!(
            send_words(&mut e, now, &game).tiles[1].brk.state,
            BreakState::Live
        );
    }

    /// A sample or two skipped while a text read is busy is not a gap: the count carries on.
    #[test]
    fn a_short_skip_in_the_samples_keeps_the_count() {
        let mut e = engine();
        let (mut now, _) = run_the_clock(&mut e);
        let missing = e.detector.cfg.bug_missing_live;
        let mut state = BreakState::Live;
        for n in 0..missing {
            now += if n == 4 { 4_000 } else { 1_000 };
            state = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]).tiles[1]
                .brk
                .state;
        }
        assert_eq!(state, BreakState::Break);
    }

    /// A promo time ("SAT 7:30") never ticks, so it is not the game clock: the tile goes to
    /// a commercial. A clock that stopped for a timeout keeps the tile live.
    #[test]
    fn a_promo_time_is_a_break_and_a_stopped_clock_is_not() {
        let mut e = engine();
        let (mut now, clock) = run_the_clock(&mut e);
        let stopped = format!("{}:{:02}", clock / 60, clock % 60);
        for n in 0..30 {
            now += 1_000;
            let s = send_words(&mut e, now, &["2ND", &stopped, "CWT", "0", "IWS", "0"]);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live, "stopped read {n}");
        }
        let mut state = BreakState::Live;
        for _ in 0..10 {
            now += 1_000;
            state = send_words(&mut e, now, &["SAT", "7:30", "ET"]).tiles[1]
                .brk
                .state;
        }
        assert_eq!(state, BreakState::Break);
    }

    /// Desktop and phone reads take the same path. A baseball tile never learns a game clock
    /// (a pitch clock comes and goes), so its scorebug keeps the number rule.
    #[test]
    fn a_baseball_tile_is_never_clocked() {
        use crate::model::test_support::baseball_game;
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        e.set_tiles(vec![tile(0, "a"), tile(1, "b")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![game("a"), baseball_game("b")]);
        let mut now = 0;
        for clock in [":15", ":14", ":13", ":12", ":11"] {
            now += 1_000;
            send_words(&mut e, now, &["TOP", "3RD", clock, "CWT", "0", "IWS", "0"]);
        }
        assert!(!e.pictures[&1].clocked());
        let mut football = engine();
        run_the_clock(&mut football);
        assert!(football.pictures[&1].clocked());
    }

    // ---- Commercial detection off (6ae6bf7) wins over the clock rule and the highlight path ----

    const AD_TEXT: [&str; 3] = ["SAVE", "25%", "TODAY"];
    const PROMO_TIME: [&str; 3] = ["SAT", "7:30", "ET"];

    fn called_a_commercial(e: &Engine, tile: u8) -> bool {
        e.detector
            .transitions()
            .iter()
            .any(|t| t.tile == tile && matches!(t.to, BreakState::LikelyBreak | BreakState::Break))
    }

    /// Commercial text and promo times on tile 1 (alternating), then the replay harness's own
    /// missing-scorebug reads, the feed's 2:00 mark and a black frame. Asserts tile 1 stays live
    /// and unmuted throughout. Returns the time of the last read.
    fn commercial_evidence_stays_live(e: &mut Engine, mut now: Millis) -> Millis {
        for n in 0..20 {
            now += 1_000;
            let texts: &[&str] = if n % 2 == 0 { &AD_TEXT } else { &PROMO_TIME };
            let s = send_words(e, now, texts);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live, "read {n}");
            assert!(!s.tiles[1].brk.muted, "read {n}");
        }
        for _ in 0..12 {
            now += 1_000;
            e.bug_sample(1, now, false);
        }
        feed_two_minute_mark(e, now);
        e.tick(now);
        e.hint(1, now, Hint::BlackFrame);
        e.hint(1, now, Hint::Silence);
        let s = e.tick(now);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert!(!called_a_commercial(e, 1), "{:?}", e.detector.transitions());
        now
    }

    /// With commercial detection off, the clock rule never calls a commercial. Once the game clock
    /// has run, "SAVE 25%" and a promo time are a missing scorebug and a normal tile goes to a
    /// commercial; the same reads leave a tile with commercials off live. The game clock is still
    /// learned (it syncs the delay), and turned back on, a commercial takes a fresh run of misses.
    #[test]
    fn commercials_off_keeps_a_clocked_stream_live_through_commercial_text() {
        let mut normal = engine();
        let (mut now, _) = run_the_clock(&mut normal);
        for _ in 0..10 {
            now += 1_000;
            send_words(&mut normal, now, &AD_TEXT);
        }
        assert_eq!(normal.tick(now).tiles[1].brk.state, BreakState::Break);

        let mut e = engine();
        assert!(
            e.command(0, Command::SetCommercials { tile: 1, on: false })
                .ok
        );
        let (now, clock) = run_the_clock(&mut e);
        assert!(e.pictures[&1].clocked(), "the game clock is still read");
        let mut now = commercial_evidence_stays_live(&mut e, now);
        assert!(e.tick(now).tiles[1].breaks_off);

        // Back on: the clock learned while off holds, and nothing read while off counts.
        assert!(
            e.command(now, Command::SetCommercials { tile: 1, on: true })
                .ok
        );
        let mut state = BreakState::Live;
        for n in 0..10 {
            now += 1_000;
            state = send_words(&mut e, now, &AD_TEXT).tiles[1].brk.state;
            if n < 7 {
                assert_eq!(state, BreakState::Live, "miss {} since back on", n + 1);
            }
        }
        assert_eq!(state, BreakState::Break);
        let stopped = format!("{}:{:02}", clock / 60, clock % 60);
        for _ in 0..3 {
            now += 1_000;
            state = send_words(&mut e, now, &["2ND", &stopped, "CWT", "0", "IWS", "0"]).tiles[1]
                .brk
                .state;
        }
        assert_eq!(state, BreakState::Live);
    }

    /// A linear channel's detector stays off under the clock rule too, and the toggle cannot turn
    /// it on there (6ae6bf7). Its frames are not read at all (Nov 28 audit E7), so no clock is
    /// learned from them.
    #[test]
    fn a_linear_channel_stays_live_through_commercial_text_on_a_clocked_stream() {
        let mut e = engine();
        e.tiles[1].linear = true;
        let (now, _) = run_the_clock(&mut e);
        assert!(!e.pictures.contains_key(&1));
        let now = commercial_evidence_stays_live(&mut e, now);
        assert!(e.detector.commercials_off(1));
        assert!(
            !e.command(now, Command::SetCommercials { tile: 1, on: true })
                .ok
        );
        commercial_evidence_stays_live(&mut e, now);
    }

    /// A saved toggle is on the tile before the first tick. A kickoff in that first poll must
    /// not call a likely break, and the same for a linear channel. On a normal tile the kickoff
    /// is a likely break, so the cue itself is unchanged.
    #[test]
    fn a_feed_kickoff_does_not_call_a_break_when_detection_is_off() {
        fn kickoff(e: &mut Engine, game_id: &str) {
            let play = crate::model::Play {
                id: format!("k-{game_id}"),
                game_id: game_id.into(),
                seq: 1,
                period: 2,
                clock_secs: 600,
                play_type: PlayType::Kickoff,
                offense: Some(Side::Home),
                down: None,
                distance: None,
                yards_to_goal: Some(75),
                home_score: 0,
                away_score: 0,
                text: "Kickoff".into(),
                wallclock: Some(1_000),
                change_of_possession: false,
            };
            e.ingest_plays(
                1_000,
                game_id,
                PlaysUpdate {
                    plays: vec![play],
                    ..Default::default()
                },
            );
        }
        let mut off = engine();
        off.tiles[1].breaks_off = true;
        let before = off.detector.transitions().len();
        kickoff(&mut off, "b");
        assert_eq!(off.detector.state(1), BreakState::Live);
        assert_eq!(off.detector.transitions().len(), before);
        let s = off.tick(2_000);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert!(!s.tiles[1].brk.muted);
        assert!(s.tiles[1].breaks_off);

        let mut channel = engine();
        channel.tiles[1].linear = true;
        let before = channel.detector.transitions().len();
        kickoff(&mut channel, "b");
        assert_eq!(channel.detector.state(1), BreakState::Live);
        assert_eq!(channel.detector.transitions().len(), before);
        let s = channel.tick(2_000);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert!(!s.tiles[1].brk.muted);
        assert!(s.tiles[1].linear);

        let mut normal = engine();
        kickoff(&mut normal, "b");
        assert_eq!(normal.detector.state(1), BreakState::LikelyBreak);
    }

    /// With commercial detection off the highlight path never yields a commercial, and flipping
    /// the toggle mid-highlight strands nothing: off, the highlight that was on does not stay
    /// on; back on mid-replay, the replay is a highlight, the scorebug is live play and a
    /// commercial needs the usual eight misses.
    #[test]
    fn commercials_off_mid_highlight_never_yields_a_commercial_and_strands_nothing() {
        let mut e = engine();
        let (mut now, mut clock) = (0, 600);
        // A stream whose mark is known to leave for a commercial (as in the highlight tests).
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 4, Shot::MarkOnly);
        assert_eq!(content_of(&s, 1), ContentType::HighlightOrReplay);
        let before = e.detector.transitions().len();

        assert!(
            e.command(now, Command::SetCommercials { tile: 1, on: false })
                .ok
        );
        assert!(
            e.detector.bug_on_screen(1),
            "a highlight stranded while detection is off"
        );
        // Past the mark's 30 s, a commercial, a promo tag, a replay and another commercial.
        for (n, shot) in [
            (40, Shot::MarkOnly),
            (12, Shot::Ad),
            (6, Shot::PromoTag),
            (4, Shot::Replay),
            (12, Shot::Ad),
        ] {
            for i in 0..n {
                let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 1, shot);
                assert_eq!(s.tiles[1].brk.state, BreakState::Live, "frame {i} of {n}");
                assert!(!s.tiles[1].brk.muted);
                assert_ne!(content_of(&s, 1), ContentType::Other, "off air at {now}");
            }
        }
        assert_eq!(
            e.detector.transitions().len(),
            before,
            "no transition while off"
        );

        shoot_n(&mut e, &mut now, &mut clock, 1_000, 2, Shot::Replay);
        assert!(
            e.command(now, Command::SetCommercials { tile: 1, on: true })
                .ok
        );
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Replay);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        assert_eq!(content_of(&s, 1), ContentType::HighlightOrReplay);
        assert!(!e.detector.bug_on_screen(1), "the replay is a highlight");
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
        // (The content label follows the watermark reader's REPLAY tag for its hold time.)
        assert!(e.detector.bug_on_screen(1), "the scorebug is live play");
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 7, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Live, "seven misses");
        let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Ad);
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
    }

    /// Nothing about the network mark is learned while commercial detection is off. On a normal
    /// tile a long run under the mark is called a commercial past 30 s, and the mark staying up
    /// through that "commercial" makes it untrusted, so the next highlight under it is called a
    /// commercial too. With commercials off for that run, the mark keeps its trust.
    #[test]
    fn a_stretch_with_commercials_off_teaches_the_mark_nothing() {
        fn run(off: bool) -> BreakState {
            let mut e = engine();
            let (mut now, mut clock) = (0, 600);
            shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
            shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Ad);
            shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
            if off {
                e.command(now, Command::SetCommercials { tile: 1, on: false });
            }
            shoot_n(&mut e, &mut now, &mut clock, 1_000, 60, Shot::MarkOnly);
            if off {
                e.command(now, Command::SetCommercials { tile: 1, on: true });
            }
            shoot_n(&mut e, &mut now, &mut clock, 1_000, 3, Shot::Game);
            let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::MarkOnly);
            s.tiles[1].brk.state
        }
        assert_eq!(
            run(false),
            BreakState::Break,
            "the mark stayed through a commercial"
        );
        assert_eq!(run(true), BreakState::Live);
    }

    /// A stream with commercial detection off from the start (a saved toggle) is never put off
    /// air by the picture: the learned network mark going away for a commercial is not "Other"
    /// for the director, so the tile can stay featured.
    #[test]
    fn a_stream_with_commercials_off_from_the_start_is_never_off_air() {
        let mut e = engine();
        e.tiles[1].breaks_off = true;
        assert!(e.command(0, Command::Feature { tile: 1 }).ok);
        let (mut now, mut clock) = (0, 600);
        shoot_n(&mut e, &mut now, &mut clock, 1_000, 12, Shot::Game);
        for i in 0..12 {
            let s = shoot_n(&mut e, &mut now, &mut clock, 1_000, 1, Shot::Ad);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live, "ad frame {i}");
            assert_ne!(content_of(&s, 1), ContentType::Other, "ad frame {i}");
        }
        assert_eq!(e.watermark(1, now).state, Watermark::Clear, "the mark left");
    }

    #[test]
    fn a_frame_narrower_than_the_text_window_does_not_panic() {
        let mut e = engine();
        let r = e.command(
            0,
            Command::ObserveFrame {
                tile: 0,
                width: 2,
                height: 2,
                gray: "AAAAAA==".into(),
                read: None,
                ocr: None,
            },
        );
        assert!(r.ok);
    }

    #[test]
    fn commands_pin_back_and_audio() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(1_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(1_000);
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.pinned, Some(1));
        assert_eq!(s.audio_tile, Some(1));
        assert!(s.toasts.iter().any(|t| t.text.starts_with("Pinned")));
        e.command(2_000, Command::Unpin);
        assert_eq!(e.tick(2_000).pinned, None);
        assert!(e.command(2_500, Command::Feature { tile: 0 }).ok);
        let s = e.tick(2_500);
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.pinned, None, "a click switches without pinning");
        // The director is on, so a request to hear another tile does not split the audio.
        e.command(3_000, Command::SetAudioTile { tile: 1 });
        assert_eq!(e.tick(3_000).audio_tile, Some(0));
        let r = e.command(3_000, Command::ItsBack { tile: 0 });
        assert!(!r.ok);
        e.command(
            3_000,
            Command::NudgeDelay {
                tile: 0,
                delta_ms: 500,
            },
        );
        assert_eq!(e.tiles[0].delay_ms, 500);
    }

    #[test]
    fn plays_route_to_detector_and_break_mutes_audio() {
        let mut e = engine();
        e.tick(0);
        let mut p = crate::model::Play {
            id: "k".into(),
            game_id: "b".into(),
            seq: 1,
            period: 2,
            clock_secs: 600,
            play_type: PlayType::Kickoff,
            offense: Some(Side::Home),
            down: None,
            distance: None,
            yards_to_goal: Some(75),
            home_score: 0,
            away_score: 0,
            text: "Kickoff".into(),
            wallclock: Some(1_000),
            change_of_possession: false,
        };
        e.ingest_plays(
            1_000,
            "b",
            PlaysUpdate {
                plays: vec![p.clone()],
                ..Default::default()
            },
        );
        assert_eq!(e.tick(2_000).tiles[1].brk.state, BreakState::LikelyBreak);
        let s = e.tick(60_000);
        assert_eq!(s.tiles[1].brk.state, BreakState::LikelyBreak);
        assert!(!s.tiles[1].brk.muted, "time alone does not mute");
        assert!(e.command(60_000, Command::NotABreak { tile: 1 }).ok);
        assert_eq!(e.tick(60_000).tiles[1].brk.state, BreakState::Live);
        e.detector.mark_picture_off(1, 61_000, None);
        let r = e.command(61_000, Command::ItsBack { tile: 1 });
        assert!(r.ok && r.label.is_some());
        p.id = "r".into();
        p.seq = 2;
        p.play_type = PlayType::Rush;
        e.ingest_plays(
            62_000,
            "b",
            PlaysUpdate {
                plays: vec![p],
                ..Default::default()
            },
        );
        assert_eq!(e.tick(62_000).tiles[1].brk.state, BreakState::Live);
    }

    #[test]
    fn pinning_a_break_tile_explains_why() {
        let mut e = engine();
        e.tick(0);
        e.detector.bind(1, "b", 0);
        e.detector.on_event(
            1,
            &SlateEvent::PeriodEnd {
                at: 0,
                game_id: "b".into(),
                period: 1,
            },
            0,
        );
        e.tick(50_000);
        let r = e.command(50_000, Command::TogglePin { tile: 1 });
        assert!(!r.ok);
        assert!(r.message.unwrap().contains("is in break · press B"));
    }

    #[test]
    fn unmatched_stream_can_be_featured_and_unmuted() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut a = Tile::new(0);
        a.source_id = Some("s0".into());
        let mut b = Tile::new(1);
        b.source_id = Some("s1".into());
        let bare = Tile::new(2);
        let src = |url: &str| TileSource {
            id: String::new(),
            label: "Add-on channel · Example game".into(),
            type_label: "HLS stream URL".into(),
            detail: "stream.example.org".into(),
            kind: SourceKind::StreamUrl {
                url: url.into(),
                headers: vec![],
            },
        };
        let mut sources = BTreeMap::new();
        sources.insert(0, src("https://stream.example.org/a.m3u8"));
        sources.insert(1, src("https://stream.example.org/b.m3u8"));
        e.set_tiles(vec![a, b, bare], sources);
        let s = e.tick(0);
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.audio_tile, Some(0));
        assert!(s.tiles[0].audible);
        assert!(e.command(1_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(1_000);
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.pinned, Some(1));
        assert_eq!(s.audio_tile, Some(1));
        assert!(s.tiles[1].audible);
        assert!(s.toasts.iter().any(|t| t.text.contains("no matched game")));
        let r = e.command(2_000, Command::TogglePin { tile: 2 });
        assert!(!r.ok);
        assert!(r.message.unwrap().contains("no game"));
    }

    #[test]
    fn other_sports_use_their_clock_and_a_score_is_not_a_football_break() {
        let mut hockey = game("h");
        hockey.sport = Sport::Hockey;
        hockey.period = 3;
        hockey.clock_secs = 500;
        assert_eq!(clock_label(&hockey), "P3 8:20");
        let mut hoops = game("b");
        hoops.sport = Sport::Basketball;
        hoops.period = 5;
        hoops.clock_secs = 180;
        assert_eq!(clock_label(&hoops), "OT 3:00");

        let mut e = engine();
        e.tick(0);
        let mut b = e.slate.game("b").unwrap().clone();
        b.sport = Sport::Basketball;
        b.home_score += 3;
        e.ingest_scoreboard(1_000, vec![b]);
        assert_eq!(e.tick(1_000).tiles[1].brk.state, BreakState::Live);

        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.period = 2;
        e.set_tiles(vec![tile(0, "h")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![h.clone()]);
        h.period = 3;
        e.ingest_scoreboard(1_000, vec![h]);
        let early = e.tick(1_000).tiles[0].brk.clone();
        assert_ne!(early.state, BreakState::Intermission);
        let brk = e.tick(31_000).tiles[0].brk.clone();
        assert_eq!(brk.state, BreakState::Intermission);
        assert!(!brk.halftime);
    }

    #[test]
    fn a_baseball_snapshot_has_the_inning_count_runners_and_hold_label() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = crate::model::test_support::baseball_game("bb");
        g.period = 8;
        g.away_score = 3;
        g.home_score = 3;
        {
            let b = g.baseball.as_mut().unwrap();
            b.half = crate::model::InningHalf::Bottom;
            b.outs = 1;
            b.balls = 2;
            b.strikes = 1;
            b.on_second = true;
            b.on_third = true;
            b.doubleheader_game = Some(2);
        }
        g.situation.possession = Some(Side::Home);
        let quiet = crate::model::test_support::baseball_game("q");
        e.set_tiles(vec![tile(0, "bb"), tile(1, "q")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g, quiet]);
        let s = e.tick(0);
        let v = &s.games[0];
        assert_eq!(v.sport, Sport::Baseball);
        assert_eq!(v.clock_label, "Bot 8th");
        assert_eq!(v.situation_label, "1 out · 2-1 · runners on 2nd & 3rd");
        assert!(v.scoring_position && !v.red_zone);
        assert_eq!(v.baseball.as_ref().unwrap().doubleheader_game, Some(2));
        assert!(s.tiles[0].scoring_position);
        assert_eq!(s.featured, Some(0));
        assert_eq!(
            s.caption.as_ref().map(|c| c.kicker.as_str()),
            Some("Why we're here")
        );
        let s = e.tick(21_000);
        assert_eq!(s.featured, Some(0));
        assert!(s
            .dwell
            .as_ref()
            .unwrap()
            .label
            .starts_with("On air 0:21 · "));
        let json = serde_json::to_string(&s.games[0]).unwrap();
        assert!(json.contains("\"scoringPosition\":true"), "{json}");
        assert!(json.contains("\"half\":\"bottom\""), "{json}");
        // A football snapshot carries no baseball block.
        let foot = serde_json::to_string(&engine().tick(0).games[0]).unwrap();
        assert!(!foot.contains("\"baseball\""), "{foot}");
    }

    #[test]
    fn resetting_the_scorebug_forgets_the_saved_box() {
        use crate::model::BugBox;
        let mut e = engine();
        e.tiles[0].bug_box = Some(BugBox {
            x: 0.1,
            y: 0.0,
            w: 0.3,
            h: 0.2,
        });
        let r = e.command(1_000, Command::ResetScorebug { tile: 0 });
        assert!(r.ok);
        assert!(e.tiles[0].bug_box.is_none());
        assert!(!e.command(1_001, Command::ResetScorebug { tile: 9 }).ok);
    }

    fn hold_box(e: &mut Engine, tile: u8) {
        e.tiles[tile as usize].bug_box = Some(crate::model::BugBox {
            x: 0.1,
            y: 0.0,
            w: 0.3,
            h: 0.2,
        });
    }

    #[test]
    fn a_commercial_over_five_minutes_resets_the_scorebug() {
        let mut e = engine();
        e.tick(0);
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 1_000, None);
        assert_eq!(e.tick(1_000).tiles[0].brk.state, BreakState::Break);
        e.tick(1_000 + COMMERCIAL_SCOREBUG_RESET_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "exactly 5 minutes is not yet more than 5"
        );
        e.tick(1_000 + COMMERCIAL_SCOREBUG_RESET_MS + 1);
        assert!(e.tiles[0].bug_box.is_none());
    }

    #[test]
    fn an_intermission_or_halftime_does_not_auto_reset_the_scorebug() {
        let mut e = engine();
        e.tick(0);
        hold_box(&mut e, 0);
        let mut g = e.slate.game("a").unwrap().clone();
        g.status = GameStatus::Halftime;
        e.ingest_scoreboard(1_000, vec![g, e.slate.game("b").unwrap().clone()]);
        e.tick(1_000);
        e.tick(1_000 + COMMERCIAL_SCOREBUG_RESET_MS + 1);
        assert!(e.tiles[0].bug_box.is_some());

        hold_box(&mut e, 1);
        let mut other = e.slate.game("b").unwrap().clone();
        other.status = GameStatus::Intermission;
        e.ingest_scoreboard(2_000, vec![e.slate.game("a").unwrap().clone(), other]);
        e.tick(2_000);
        e.tick(2_000 + COMMERCIAL_SCOREBUG_RESET_MS + 1);
        assert!(e.tiles[1].bug_box.is_some());
    }

    #[test]
    fn leaving_commercial_or_resetting_clears_the_five_minute_timer() {
        let mut e = engine();
        e.tick(0);
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 1_000, None);
        e.tick(1_000);
        e.tick(1_000 + 120_000);
        // Back to live: the stretch ends, so a later commercial starts a new 5 minutes.
        e.detector.release_commercial(0, 130_000);
        e.tick(130_000);
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 131_000, None);
        e.tick(131_000);
        e.tick(131_000 + COMMERCIAL_SCOREBUG_RESET_MS);
        assert!(e.tiles[0].bug_box.is_some());

        // Manual reset clears the timer; a still-stuck commercial must wait another full stretch.
        e.tick(131_000 + COMMERCIAL_SCOREBUG_RESET_MS + 1);
        assert!(e.tiles[0].bug_box.is_none());
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 500_000, None);
        e.tick(500_000);
        assert!(e.command(500_000, Command::ResetScorebug { tile: 0 }).ok);
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 500_100, None);
        e.tick(500_100);
        e.tick(500_100 + 1_000);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "must not loop-reset on the next tick"
        );
    }

    fn miss_clock(e: &mut Engine, at: Millis) {
        observe_words(e, at, &[]);
    }

    fn read_clock(e: &mut Engine, at: Millis) {
        observe_words(e, at, &["3RD", "12:04", "CWT", "24", "IWS", "21"]);
    }

    /// Keep text samples coming so a full span is a watched span, not a stalled capture.
    fn watch_clocks(e: &mut Engine, from: Millis, until: Millis, reads: u64) {
        let mut n = 0u64;
        let mut at = from;
        while at <= until {
            if n < reads {
                read_clock(e, at);
            } else {
                miss_clock(e, at);
            }
            n += 1;
            at = at.saturating_add(10_000);
        }
        if until > from && !(until - from).is_multiple_of(10_000) {
            miss_clock(e, until);
        }
    }

    fn observe_unread(e: &mut Engine, at: Millis) {
        use crate::breaks::picture::encode_gray;
        use crate::breaks::scorebug::GrayFrame;
        let frame = GrayFrame::filled(192, 108, 40);
        assert!(
            e.command(
                at,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: None,
                    ocr: None,
                },
            )
            .ok
        );
    }

    #[test]
    fn fewer_than_five_successful_clock_reads_in_five_minutes_resets_the_scorebug() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        watch_clocks(&mut e, 1_000, 1_000 + CLOCK_READ_WINDOW_MS, 4);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(e.tiles[0].bug_box.is_none());
    }

    #[test]
    fn five_successful_clock_reads_in_five_minutes_do_not_reset() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        watch_clocks(&mut e, 1_000, 1_000 + CLOCK_READ_WINDOW_MS, 5);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(e.tiles[0].bug_box.is_some());
    }

    #[test]
    fn a_clock_read_span_shorter_than_five_minutes_does_not_reset() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        watch_clocks(&mut e, 1_000, 1_000 + CLOCK_READ_WINDOW_MS - 1, 1);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS - 1);
        assert!(e.tiles[0].bug_box.is_some(), "the span is not full yet");

        // A reset starts the span over, so the next five minutes must pass again.
        miss_clock(&mut e, 1_000 + CLOCK_READ_WINDOW_MS);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(e.tiles[0].bug_box.is_none());
        hold_box(&mut e, 0);
        watch_clocks(
            &mut e,
            1_000 + CLOCK_READ_WINDOW_MS + 1,
            1_000 + CLOCK_READ_WINDOW_MS + CLOCK_READ_WINDOW_MS - 1,
            0,
        );
        e.tick(1_000 + CLOCK_READ_WINDOW_MS + CLOCK_READ_WINDOW_MS - 1);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "must not reset again before another full span"
        );
    }

    #[test]
    fn a_clock_read_reset_clears_the_span_and_does_not_loop() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        watch_clocks(&mut e, 1_000, 1_000 + CLOCK_READ_WINDOW_MS, 0);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(e.tiles[0].bug_box.is_none());
        hold_box(&mut e, 0);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS + 1);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "must not loop-reset on the next tick"
        );
    }

    #[test]
    fn intermission_or_a_break_excludes_the_clock_read_span() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        miss_clock(&mut e, 1_000);
        let mut g = e.slate.game("g").unwrap().clone();
        g.status = GameStatus::Halftime;
        e.ingest_scoreboard(2_000, vec![g]);
        e.tick(2_000);
        watch_clocks(&mut e, 3_000, 1_000 + CLOCK_READ_WINDOW_MS, 0);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "halftime does not finish the live span"
        );

        let mut live = e.slate.game("g").unwrap().clone();
        live.status = GameStatus::InProgress;
        e.ingest_scoreboard(1_000 + CLOCK_READ_WINDOW_MS + 1_000, vec![live]);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS + 1_000);
        hold_box(&mut e, 0);
        watch_clocks(
            &mut e,
            1_000 + CLOCK_READ_WINDOW_MS + 2_000,
            1_000 + CLOCK_READ_WINDOW_MS + 2_000 + CLOCK_READ_WINDOW_MS - 1,
            0,
        );
        e.tick(1_000 + CLOCK_READ_WINDOW_MS + 2_000 + CLOCK_READ_WINDOW_MS - 1);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "leaving the break starts a new full span"
        );

        let break_at = 1_000 + CLOCK_READ_WINDOW_MS + 2_000 + CLOCK_READ_WINDOW_MS;
        e.detector.mark_picture_off(0, break_at, None);
        e.tick(break_at);
        watch_clocks(&mut e, break_at + 1_000, break_at + CLOCK_READ_WINDOW_MS, 0);
        e.tick(break_at + CLOCK_READ_WINDOW_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "a commercial does not count the live clock-read span"
        );
    }

    #[test]
    fn switching_the_game_restarts_the_clock_read_span() {
        let mut e = scored(24, 21);
        e.ingest_scoreboard(
            0,
            vec![
                {
                    let mut g = game("g");
                    g.period = 4;
                    g.clock_secs = 5 * 60;
                    g.away_score = 24;
                    g.home_score = 21;
                    g
                },
                game("b"),
            ],
        );
        e.tick(0);
        hold_box(&mut e, 0);
        miss_clock(&mut e, 1_000);
        e.tiles[0].game_id = Some("b".into());
        e.set_tiles(e.tiles.clone(), BTreeMap::new());
        hold_box(&mut e, 0);
        watch_clocks(&mut e, 2_000, 1_000 + CLOCK_READ_WINDOW_MS, 0);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "the old span does not carry across the switch"
        );
        watch_clocks(
            &mut e,
            1_000 + CLOCK_READ_WINDOW_MS,
            2_000 + CLOCK_READ_WINDOW_MS,
            0,
        );
        e.tick(2_000 + CLOCK_READ_WINDOW_MS);
        assert!(e.tiles[0].bug_box.is_none());
    }

    #[test]
    fn unread_frames_do_not_reset_the_scorebug() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        let mut at = 1_000;
        while at <= 1_000 + CLOCK_READ_WINDOW_MS {
            observe_unread(&mut e, at);
            at += 10_000;
        }
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "no text engine means the clock-read span does not run"
        );
    }

    #[test]
    fn a_stalled_capture_does_not_reset_the_scorebug() {
        let mut e = scored(24, 21);
        e.tick(0);
        hold_box(&mut e, 0);
        miss_clock(&mut e, 1_000);
        e.tick(1_000 + CLOCK_READ_WINDOW_MS);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "a span with no later samples is a stalled capture"
        );
    }

    #[test]
    fn switching_the_game_clears_the_commercial_scorebug_timer() {
        let mut e = engine();
        e.tick(0);
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 1_000, None);
        e.tick(1_000);
        e.tick(200_000);
        e.tiles[0].game_id = Some("b".into());
        e.set_tiles(e.tiles.clone(), BTreeMap::new());
        hold_box(&mut e, 0);
        e.detector.mark_picture_off(0, 201_000, None);
        e.tick(201_000);
        e.tick(201_000 + COMMERCIAL_SCOREBUG_RESET_MS);
        assert!(e.tiles[0].bug_box.is_some());
    }

    #[test]
    fn the_player_score_shows_the_clock_read_off_the_stream() {
        use crate::breaks::picture::{encode_gray, paint_face, Face};
        use crate::breaks::scorebug::GrayFrame;
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.period = 4;
        g.clock_secs = 5 * 60;
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g]);
        let mut frame = GrayFrame::filled(192, 108, 30);
        paint_face(&mut frame, 8, 8, "3RD 12:04", Face::Broadcast);
        assert!(
            e.command(
                1_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: None,
                    ocr: None,
                },
            )
            .ok
        );
        let snap = e.tick(1_000);
        assert_eq!(snap.games[0].clock_label, "Q4 5:00");
        assert_eq!(snap.tiles[0].screen_clock.as_deref(), Some("Q3 12:04"));
    }

    #[test]
    fn the_directors_candidate_says_how_long_the_stream_clock_has_stood_still() {
        let mut e = scored(24, 21);
        let stood = |e: &Engine, now| {
            let tiles = e.candidates(now);
            tiles.iter().find(|c| c.tile == 0).unwrap().clock_stopped_ms
        };
        let read = |e: &mut Engine, at, clock: &str| {
            observe_words(e, at, &["3RD", clock, "CWT", "24", "IWS", "21"]);
        };
        // It counts only once it has been seen running: a promo's time stands still too.
        read(&mut e, 1_000, "12:04");
        assert_eq!(stood(&e, 1_000), None);
        for (n, clock) in ["12:03", "12:02", "12:01", "12:00"].into_iter().enumerate() {
            read(&mut e, 2_000 + 1_000 * n as u64, clock);
        }
        assert_eq!(stood(&e, 5_000), Some(0));
        for at in [6_000, 7_000, 8_000, 9_000] {
            read(&mut e, at, "12:00");
        }
        assert_eq!(stood(&e, 9_000), Some(4_000));
        read(&mut e, 10_000, "11:59");
        assert_eq!(stood(&e, 10_000), Some(0));
        // Covered for a while: the last read says nothing any more.
        assert_eq!(stood(&e, 11_000), Some(0));
        assert_eq!(stood(&e, 10_000 + e.picture_gap_ms(0)), None);
    }

    #[test]
    fn a_missed_stream_clock_keeps_the_last_read_instead_of_the_feed() {
        let mut e = scored(24, 21);
        for n in 0..4u64 {
            observe_words(
                &mut e,
                1_000 + n * 1_000,
                &["3RD", "12:04", "CWT", "24", "IWS", "21"],
            );
        }
        let on = e.tick(5_000);
        assert_eq!(on.games[0].clock_label, "Q4 5:00");
        assert_eq!(on.tiles[0].screen_clock.as_deref(), Some("Q3 12:04"));
        for n in 0..3u64 {
            observe_words(&mut e, 6_000 + n * 1_000, &[]);
        }
        let missed = e.tick(9_000);
        assert_eq!(missed.games[0].clock_label, "Q4 5:00");
        assert_eq!(
            missed.tiles[0].screen_clock.as_deref(),
            Some("Q3 12:04"),
            "a missed read keeps the last stream clock"
        );
        assert_eq!(
            e.pictures.get(&0).and_then(|w| w.screen_clock_secs()),
            None,
            "break detection still treats the miss as a missing scorebug clock"
        );
        for n in 0..3u64 {
            observe_words(
                &mut e,
                10_000 + n * 1_000,
                &["3RD", "11:58", "CWT", "24", "IWS", "21"],
            );
        }
        assert_eq!(
            e.tick(13_000).tiles[0].screen_clock.as_deref(),
            Some("Q3 11:58")
        );
    }

    #[test]
    fn the_player_score_uses_the_system_read_not_the_built_in_glyphs() {
        use crate::breaks::picture::{encode_gray, ScreenWord};
        use crate::breaks::scorebug::GrayFrame;
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.period = 4;
        g.clock_secs = 5 * 60;
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g]);
        let frame = GrayFrame::filled(192, 108, 30);
        let read = vec![
            ScreenWord {
                text: "3RD".into(),
                x: 0.04,
                y: 0.04,
                w: 0.1,
                h: 0.06,
            },
            ScreenWord {
                text: "12:04".into(),
                x: 0.16,
                y: 0.04,
                w: 0.14,
                h: 0.06,
            },
        ];
        assert!(
            e.command(
                1_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: Some(read),
                    ocr: None,
                },
            )
            .ok
        );
        let snap = e.tick(1_000);
        assert_eq!(snap.games[0].clock_label, "Q4 5:00");
        assert_eq!(snap.tiles[0].screen_clock.as_deref(), Some("Q3 12:04"));
    }

    fn observe_words(e: &mut Engine, at: Millis, texts: &[&str]) {
        use crate::breaks::picture::{encode_gray, ScreenWord};
        use crate::breaks::scorebug::GrayFrame;
        let frame = GrayFrame::filled(192, 108, 40);
        let read: Vec<ScreenWord> = texts
            .iter()
            .enumerate()
            .map(|(i, t)| ScreenWord {
                text: (*t).into(),
                x: 0.02 + i as f32 * 0.06,
                y: 0.04,
                w: 0.05,
                h: 0.06,
            })
            .collect();
        assert!(
            e.command(
                at,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: Some(read),
                    ocr: None,
                },
            )
            .ok
        );
    }

    fn scored(away: u16, home: u16) -> Engine {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.period = 4;
        g.clock_secs = 5 * 60;
        g.away_score = away;
        g.home_score = home;
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g]);
        e
    }

    #[test]
    fn a_matching_score_keeps_the_game_on_when_the_clock_is_gone() {
        let mut e = scored(24, 21);
        for n in 0..6u64 {
            observe_words(&mut e, 1_000 + n * 1_000, &["CWT", "24", "IWS", "21"]);
        }
        let snap = e.tick(7_000);
        assert_eq!(snap.tiles[0].brk.state, BreakState::Live);
        assert!(!snap.tiles[0].brk.muted);
    }

    #[test]
    fn a_score_from_another_game_is_a_commercial() {
        let mut e = scored(24, 21);
        for n in 0..12u64 {
            observe_words(&mut e, 1_000 + n * 1_000, &["CWT", "3", "IWS", "0"]);
        }
        assert_eq!(e.tick(13_000).tiles[0].brk.state, BreakState::Break);
    }

    #[test]
    fn clockless_overtime_is_the_game_until_the_scorebug_leaves() {
        let mut e = scored(24, 21);
        for n in 0..4u64 {
            observe_words(&mut e, 1_000 + n * 1_000, &["CWT", "24", "IWS", "21", "OT"]);
        }
        let on = e.tick(5_000);
        assert_eq!(on.tiles[0].brk.state, BreakState::Live);
        assert_eq!(on.tiles[0].screen_clock.as_deref(), Some("OT"));
        for n in 0..8u64 {
            observe_words(&mut e, 6_000 + n * 1_000, &[]);
        }
        assert_eq!(e.tick(14_000).tiles[0].brk.state, BreakState::Break);
    }

    #[test]
    fn clockless_overtime_holds_a_feed_halftime_while_the_scorebug_is_up() {
        let stream = TileSource {
            id: "s".into(),
            label: "HLS stream URL".into(),
            type_label: "HLS stream URL".into(),
            detail: String::new(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
        };
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.away_score = 24;
        g.home_score = 21;
        g.period = 4;
        g.clock_secs = 0;
        let mut t = tile(0, "g");
        t.source_id = Some("s".into());
        e.set_tiles(vec![t], [(0, stream)].into_iter().collect());
        e.ingest_scoreboard(0, vec![g.clone()]);
        for n in 0..3u64 {
            observe_words(&mut e, 1_000 + n * 1_000, &["CWT", "24", "IWS", "21", "OT"]);
        }
        g.status = GameStatus::Halftime;
        e.ingest_scoreboard(4_000, vec![g]);
        observe_words(&mut e, 5_000, &["CWT", "24", "IWS", "21", "OT"]);
        // Past the 30s buffer. The overtime mark keeps the pending halftime from firing.
        assert_ne!(
            e.tick(40_000).tiles[0].brk.state,
            BreakState::Halftime,
            "the scorebug still shows overtime"
        );
    }

    #[test]
    fn clockless_second_overtime_holds_a_feed_halftime() {
        let stream = TileSource {
            id: "s".into(),
            label: "HLS stream URL".into(),
            type_label: "HLS stream URL".into(),
            detail: String::new(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
        };
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.away_score = 24;
        g.home_score = 21;
        g.period = 4;
        g.clock_secs = 0;
        let mut t = tile(0, "g");
        t.source_id = Some("s".into());
        e.set_tiles(vec![t], [(0, stream)].into_iter().collect());
        e.ingest_scoreboard(0, vec![g.clone()]);
        for n in 0..3u64 {
            observe_words(
                &mut e,
                1_000 + n * 1_000,
                &["CWT", "24", "IWS", "21", "2nd", "OT", "1ST", "&", "10"],
            );
        }
        let on = e.tick(4_000);
        assert_eq!(on.tiles[0].brk.state, BreakState::Live);
        assert_eq!(on.tiles[0].screen_clock.as_deref(), Some("OT2"));
        g.status = GameStatus::Halftime;
        e.ingest_scoreboard(4_000, vec![g]);
        observe_words(&mut e, 5_000, &["CWT", "24", "IWS", "21", "2nd OT"]);
        assert_ne!(
            e.tick(40_000).tiles[0].brk.state,
            BreakState::Halftime,
            "the scorebug still shows 2nd overtime"
        );
        assert_eq!(e.tick(40_000).tiles[0].screen_clock.as_deref(), Some("OT2"));
    }

    #[test]
    fn a_decoded_baseball_stream_does_not_wait_for_a_game_clock() {
        let stream = TileSource {
            id: "s".into(),
            label: "HLS stream URL".into(),
            type_label: "HLS stream URL".into(),
            detail: String::new(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
        };
        let sources: BTreeMap<u8, TileSource> =
            [(0, stream.clone()), (1, stream)].into_iter().collect();
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let ball = crate::model::test_support::baseball_game("ball");
        let foot = game("foot");
        e.set_tiles(vec![tile(0, "ball"), tile(1, "foot")], sources);
        e.ingest_scoreboard(0, vec![ball, foot]);
        let c = e.candidates(0);
        assert!(c.iter().find(|c| c.tile == 0).unwrap().clock_ready);
        assert!(
            !c.iter().find(|c| c.tile == 1).unwrap().clock_ready,
            "football still lines its clock up first"
        );
    }

    #[test]
    fn a_picture_lines_the_clock_up_and_an_edge_bar_is_not_the_game() {
        use crate::breaks::picture::{encode_gray, synth};
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.period = 2;
        g.clock_secs = 12 * 60 + 11;
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g.clone()]);
        g.clock_secs = 12 * 60;
        e.ingest_scoreboard(11_000, vec![g]);
        let look = synth::Look {
            logo: true,
            bug: true,
            bar: true,
            bar_phase: 0,
            commercial: false,
        };
        for step in 0..=12 {
            let frame = synth::frame(12 * 60 + 11 - step, &look);
            assert!(
                e.command(
                    20_000 + u64::from(step) * 1_000,
                    Command::ObserveFrame {
                        tile: 0,
                        width: frame.width as u16,
                        height: frame.height as u16,
                        gray: encode_gray(&frame.pixels),
                        read: None,
                        ocr: None,
                    },
                )
                .ok
            );
        }
        assert_eq!(e.tiles[0].delay_ms, 20_000);
        assert!(!e.tiles[0].delay_locked);
        assert!(
            e.tiles[0].bug_box.is_some(),
            "the scorebug box is saved on the stream"
        );
        assert_eq!(e.tick(32_000).tiles[0].picture, PictureStatus::Reading);

        let ad = synth::Look {
            logo: false,
            bug: false,
            bar: true,
            bar_phase: 0,
            commercial: true,
        };
        for n in 0..8 {
            let frame = synth::frame(0, &ad);
            e.command(
                33_000 + n * 1_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: None,
                    ocr: None,
                },
            );
        }
        assert_eq!(e.detector.state(0), BreakState::Break);

        e.command(
            41_000,
            Command::NudgeDelay {
                tile: 0,
                delta_ms: 500,
            },
        );
        assert!(e.tiles[0].delay_locked);
        assert_eq!(
            e.tick(41_000).tiles[0].picture,
            PictureStatus::Held,
            "a hand edit holds the delay"
        );
    }

    #[test]
    fn a_stream_with_no_data_feed_still_goes_to_break_when_the_picture_leaves() {
        use crate::breaks::picture::{encode_gray, synth};
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut t = tile(0, "g");
        t.game_id = None;
        t.matched_by = None;
        t.source_id = Some("src-1".into());
        e.set_tiles(vec![t], BTreeMap::new());
        let look = synth::Look {
            logo: true,
            bug: true,
            bar: false,
            bar_phase: 0,
            commercial: false,
        };
        for step in 0..12 {
            let frame = synth::frame(8 * 60 - step, &look);
            assert!(
                e.command(
                    u64::from(step) * 1_000,
                    Command::ObserveFrame {
                        tile: 0,
                        width: frame.width as u16,
                        height: frame.height as u16,
                        gray: encode_gray(&frame.pixels),
                        read: None,
                        ocr: None,
                    },
                )
                .ok
            );
        }
        assert_eq!(e.detector.state(0), BreakState::Live);
        let ad = synth::Look {
            logo: false,
            bug: false,
            bar: true,
            bar_phase: 1,
            commercial: true,
        };
        for n in 0..8 {
            let frame = synth::frame(0, &ad);
            e.command(
                20_000 + n * 1_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: None,
                    ocr: None,
                },
            );
        }
        let snap = e.tick(28_000);
        assert_eq!(snap.tiles[0].brk.state, BreakState::Break);
        assert!(snap.tiles[0].brk.muted);
        assert!(snap.tiles[0].game_id.is_none());
    }

    fn final_on(id: &str, index: u8) -> (Engine, Game) {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut g = game(id);
        g.status = GameStatus::Final;
        let mut t = tile(index, id);
        t.source_id = Some(format!("src-{index}"));
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g.clone()]);
        (e, g)
    }

    #[test]
    fn a_kept_final_never_closes_on_its_own() {
        let (mut e, _) = final_on("g", 0);
        let first = e.tick(1_000);
        assert_eq!(first.tiles[0].brk.state, BreakState::Final);
        assert!(e.command(1_000, Command::KeepStream { tile: 0 }).ok);
        for at in [11 * 60 * 1000, 60 * 60 * 1000, 4 * 60 * 60 * 1000] {
            let snap = e.tick(at);
            assert_eq!(snap.tiles.len(), 1);
            assert!(snap.tiles[0].kept);
            assert!(snap.tiles[0].closes_at.is_none());
            assert!(e.finals_due(at).is_empty());
            assert_eq!(e.tiles[0].source_id.as_deref(), Some("src-0"));
        }
        let json = serde_json::to_string(&e.tick(5 * 60 * 60 * 1000)).unwrap();
        assert!(!json.contains("closesAt"), "{json}");
        assert!(!json.contains("closesInMs"), "{json}");
    }

    #[test]
    fn final_closes_after_auto_close_ms() {
        let (mut e, _) = final_on("g", 0);
        let first = e.tick(1_000);
        assert_eq!(first.tiles[0].closes_at, Some(1_000 + 60_000));
        assert_eq!(first.tiles[0].close_total_ms, Some(60_000));
        assert!(e.finals_due(1_000 + 59_999).is_empty());
        assert_eq!(e.finals_due(1_000 + 60_000), vec![0]);
        // The engine reports the deadline. Replay and the engine tick do not unassign.
        let later = e.tick(1_000 + 60_000);
        assert_eq!(later.tiles.len(), 1);
        assert_eq!(e.tiles[0].source_id.as_deref(), Some("src-0"));
    }

    /// ADR-019: a stream that froze at the end, or that never gave a picture, never shows that the
    /// broadcast is over. The tile used to stay "live" for good.
    #[test]
    fn a_final_counts_once_no_stream_can_be_that_far_behind() {
        for status in [GameStatus::Final, GameStatus::Postponed] {
            let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
            let mut t = tile(0, "g");
            t.source_id = Some("src-0".into());
            let src = TileSource {
                id: "src-0".into(),
                label: "Example".into(),
                type_label: "HLS stream URL".into(),
                detail: String::new(),
                kind: SourceKind::StreamUrl {
                    url: "https://a.example.org/live.m3u8".into(),
                    headers: vec![],
                },
            };
            e.set_tiles(vec![t], BTreeMap::from([(0, src)]));
            e.ingest_scoreboard(0, vec![game("g")]);
            e.tick(1_000);
            let mut g = game("g");
            g.status = status;
            e.ingest_scoreboard(2_000, vec![g]);
            let most = 2_000 + MAX_STREAM_DELAY_MS + crate::breaks::PERIOD_BUFFER_MS;
            let before = e.tick(most - 1).tiles[0].clone();
            let after = e.tick(most).tiles[0].clone();
            if status == GameStatus::Final {
                // The picture could still be in the game, and the score would spoil it.
                assert_eq!(
                    (before.brk.state, before.closes_at),
                    (BreakState::Live, None)
                );
                assert_eq!(after.closes_at, Some(most + 60_000));
            }
            assert_eq!(after.brk.state, BreakState::Final, "{status:?}");
            assert!(after.closes_at.is_some());
        }
    }

    #[test]
    fn keep_stream_clears_the_deadline() {
        let (mut e, _) = final_on("g", 0);
        e.tick(1_000);
        assert!(e.command(2_000, Command::KeepStream { tile: 0 }).ok);
        let snap = e.tick(2_000);
        assert!(snap.tiles[0].kept);
        assert!(snap.tiles[0].closes_at.is_none());
        assert!(e.finals_due(9_000_000).is_empty());
    }

    #[test]
    fn deadline_survives_status_flicker_but_not_unfinal() {
        let (mut e, mut g) = final_on("g", 0);
        let first = e.tick(1_000);
        let deadline = first.tiles[0].closes_at;
        g.status = GameStatus::Final;
        e.ingest_scoreboard(5_000, vec![g.clone()]);
        let again = e.tick(5_000);
        assert_eq!(again.tiles[0].closes_at, deadline);
        g.status = GameStatus::InProgress;
        e.ingest_scoreboard(6_000, vec![g]);
        let open = e.tick(6_000);
        assert!(open.tiles[0].closes_at.is_none());
        assert!(e.finals_due(9_000_000).is_empty());
    }

    #[test]
    fn two_finals_close_on_the_same_tick() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut games = vec![];
        let mut tiles = vec![];
        for index in [0_u8, 1] {
            let id = format!("g{index}");
            let mut g = game(&id);
            g.status = GameStatus::Final;
            games.push(g);
            let mut t = tile(index, &id);
            t.source_id = Some(format!("src-{index}"));
            tiles.push(t);
        }
        e.set_tiles(tiles, BTreeMap::new());
        e.ingest_scoreboard(0, games);
        e.tick(1_000);
        assert_eq!(e.finals_due(1_000 + 60_000), vec![0, 1]);
    }

    #[test]
    fn replay_ignores_final_deadlines() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.status = GameStatus::Final;
        let mut t = tile(0, "g");
        t.source_id = Some("src-0".into());
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g]);
        let before = e.tick(1_000);
        assert!(before.tiles[0].closes_at.is_some());
        let after = e.tick(1_000 + 60_000);
        assert_eq!(after.tiles.len(), before.tiles.len());
        assert_eq!(after.tiles[0].game_id, before.tiles[0].game_id);
        assert_eq!(e.tiles[0].source_id.as_deref(), Some("src-0"));
    }

    #[test]
    fn count_zero_snapshot_has_no_auto_order() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        e.set_news(vec![card(1)]);
        e.command(
            0,
            Command::SetSlots {
                capacity: 4,
                unplayable: vec![],
            },
        );
        let snap = e.tick(1_000);
        let order = snap.slots.map(|s| s.order).unwrap_or_default();
        assert!(order.is_empty());
        assert!(snap.tiles.is_empty());
    }

    #[test]
    fn a_running_scorebug_clock_holds_intermission_past_the_buffer() {
        use crate::breaks::picture::{encode_gray, synth};
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.sport = Sport::Hockey;
        g.period = 1;
        g.clock_secs = 12 * 60;
        let mut t = tile(0, "g");
        t.source_id = Some("src-1".into());
        let mut sources = BTreeMap::new();
        sources.insert(
            0,
            TileSource {
                id: "src-1".into(),
                label: "HLS stream URL".into(),
                type_label: "HLS stream URL".into(),
                detail: "stream.example.org".into(),
                kind: SourceKind::StreamUrl {
                    url: "https://stream.example.org/a.m3u8".into(),
                    headers: vec![],
                },
            },
        );
        e.set_tiles(vec![t], sources);
        e.ingest_scoreboard(0, vec![g.clone()]);
        let look = synth::Look {
            logo: false,
            bug: true,
            bar: false,
            bar_phase: 0,
            commercial: false,
        };
        for step in 0..3u64 {
            let frame = synth::frame(12 * 60 - step as u32, &look);
            assert!(
                e.command(
                    1_000 + step * 1_000,
                    Command::ObserveFrame {
                        tile: 0,
                        width: frame.width as u16,
                        height: frame.height as u16,
                        gray: encode_gray(&frame.pixels),
                        read: None,
                        ocr: None,
                    },
                )
                .ok
            );
        }
        g.status = GameStatus::Intermission;
        e.ingest_scoreboard(5_000, vec![g]);
        let still = synth::frame(11 * 60, &look);
        assert!(
            e.command(
                40_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: still.width as u16,
                    height: still.height as u16,
                    gray: encode_gray(&still.pixels),
                    read: None,
                    ocr: None,
                },
            )
            .ok
        );
        assert_ne!(
            e.tick(40_000).tiles[0].brk.state,
            BreakState::Intermission,
            "the scorebug clock is still running"
        );
        let ad = synth::Look {
            logo: false,
            bug: false,
            bar: true,
            bar_phase: 1,
            commercial: true,
        };
        for n in 0..3u64 {
            let frame = synth::frame(0, &ad);
            e.command(
                41_000 + n * 1_000,
                Command::ObserveFrame {
                    tile: 0,
                    width: frame.width as u16,
                    height: frame.height as u16,
                    gray: encode_gray(&frame.pixels),
                    read: None,
                    ocr: None,
                },
            );
        }
        assert_eq!(e.tick(44_000).tiles[0].brk.state, BreakState::Intermission);
    }

    #[test]
    fn a_feed_final_waits_until_the_stream_reaches_it() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut g = game("g");
        g.status = GameStatus::InProgress;
        let mut t = tile(0, "g");
        t.delay_ms = 30_000;
        t.source_id = Some("src-1".into());
        t.detection = DetectionMode::DataOnly;
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g.clone()]);
        g.status = GameStatus::Final;
        e.ingest_scoreboard(1_000, vec![g]);
        let early = e.tick(1_000);
        assert_ne!(early.tiles[0].brk.state, BreakState::Final);
        let later = e.tick(61_000);
        assert_eq!(later.tiles[0].brk.state, BreakState::Final);
        assert!(later.tiles[0].brk.muted);
    }

    #[test]
    fn a_decoded_stream_stays_up_until_the_picture_ends() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut g = game("g");
        g.status = GameStatus::Final;
        let mut t = tile(0, "g");
        t.source_id = Some("src-1".into());
        let src = TileSource {
            id: "src-1".into(),
            label: "HLS stream URL".into(),
            type_label: "HLS stream URL".into(),
            detail: "stream.example.org".into(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
        };
        let mut sources = BTreeMap::new();
        sources.insert(0, src);
        e.set_tiles(vec![t], sources);
        e.ingest_scoreboard(0, vec![g]);
        let snap = e.tick(1_000);
        assert_ne!(snap.tiles[0].brk.state, BreakState::Final);
        assert!(!snap.tiles[0].kept && !snap.tiles[0].had_audio);
    }

    #[test]
    fn its_back_does_not_keep_a_later_final() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut g = game("g");
        g.period = 1;
        let mut t = tile(0, "g");
        t.source_id = Some("src-1".into());
        t.detection = DetectionMode::DataOnly;
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![g.clone()]);
        e.tick(1_000);
        e.detector.on_event(
            0,
            &SlateEvent::PeriodEnd {
                at: 1_000,
                game_id: "g".into(),
                period: 1,
            },
            1_000,
        );
        let mid = e.tick(50_000);
        assert_eq!(mid.tiles[0].brk.state, BreakState::Break);
        assert!(e.command(50_000, Command::ItsBack { tile: 0 }).ok);
        g.status = GameStatus::Final;
        e.ingest_scoreboard(51_000, vec![g]);
        let held = e.tick(51_000);
        assert_ne!(held.tiles[0].brk.state, BreakState::Final);
        let fin = e.tick(51_000 + 30_000);
        assert_eq!(fin.tiles[0].brk.state, BreakState::Final);
        // ItsBack does not hold the final, and the detector still reports it muted.
        // The featured game stays heard through a final. A commercial would not.
        assert_eq!(fin.featured, Some(0));
        assert!(
            !fin.tiles[0].kept && fin.tiles[0].brk.muted && fin.tiles[0].audible,
            "marking a break over does not keep the final; the featured game stays heard"
        );
    }

    /// Put tile `tile` (game `game`) into a commercial break at `at`, seen on the tick at
    /// `at + 50s` (the same path the detector tests use).
    fn into_break(e: &mut Engine, tile: u8, game: &str, at: Millis) -> UiSnapshot {
        let period = e.slate.game(game).map_or(1, |g| g.period);
        e.detector.bind(tile, game, at);
        e.detector.on_event(
            tile,
            &SlateEvent::PeriodEnd {
                at,
                game_id: game.into(),
                period,
            },
            at,
        );
        e.tick(at + 40_000);
        // The picture leaves the game too, so a decoded tile confirms the commercial.
        e.detector.mark_picture_off(tile, at + 45_000, None);
        e.tick(at + 50_000)
    }

    /// Game `game` goes final on the feed at `at`; the tile enters Final after the 30 s buffer.
    fn into_final(e: &mut Engine, game: &str, at: Millis) -> UiSnapshot {
        let mut g = e.slate.game(game).unwrap().clone();
        g.status = GameStatus::Final;
        e.ingest_scoreboard(at, vec![g]);
        e.tick(at + crate::breaks::PERIOD_BUFFER_MS + 1_000)
    }

    #[test]
    fn auto_mute_rules_r1_to_r10_are_unchanged() {
        // R1 + R6: follow is on by default, only the featured audio tile is heard.
        let mut e = engine();
        let s = e.tick(0);
        assert!(s.audio_follow);
        assert_eq!((s.featured, s.audio_tile), (Some(0), Some(0)));
        assert_eq!(s.tiles.iter().filter(|t| t.audible).count(), 1);
        // R4: a likely break never mutes (covered in detail by
        // plays_route_to_detector_and_break_mutes_audio); here R2 + R7 + R8: the on-air game
        // goes to commercial, it is muted, the director cuts away and the audio moves with it.
        let s = into_break(&mut e, 0, "a", 1_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Break);
        assert!(s.tiles[0].brk.muted && !s.tiles[0].audible);
        assert_eq!(s.featured, Some(1), "the director never features a break");
        assert_eq!(s.audio_tile, Some(1));
        assert!(s.tiles[1].audible);
        // R8: when the first game comes back it does not take the audio back by itself: the
        // audio stays with the featured tile, and only a director cut can move it.
        assert!(e.command(52_000, Command::ItsBack { tile: 0 }).ok);
        let s = e.tick(52_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Live);
        assert_eq!(s.audio_tile, s.featured);
        assert_eq!(s.tiles.iter().filter(|t| t.audible).count(), 1);
        if s.featured == Some(0) {
            let last = e.director.decisions().last().unwrap();
            assert_eq!(last.kind, crate::director::DecisionKind::Switch);
        }

        // With the director off, a break silences the tile that has the audio and
        // "It's back" brings the sound back. The director does not move it.
        let mut e = engine();
        e.tick(0);
        e.command(1_000, Command::SetDirector { on: false });
        let s = into_break(&mut e, 0, "a", 1_000);
        assert_eq!(s.audio_tile, Some(0), "a break does not clear the audio");
        assert!(!s.audio_follow);
        assert!(!s.tiles[0].audible && !s.tiles[1].audible);
        assert!(e.command(52_000, Command::ItsBack { tile: 0 }).ok);
        let s = e.tick(52_000);
        assert!(s.tiles[0].audible, "the sound comes back by itself");

        // While the director is on, hearing another tile is ignored. With it off, a
        // pick holds, and turning the director back on returns the audio to the picture.
        let mut e = engine();
        e.tick(0);
        e.command(1_000, Command::SetAudioTile { tile: 1 });
        assert_eq!(e.tick(1_000).audio_tile, Some(0));
        e.command(2_000, Command::SetDirector { on: false });
        e.command(2_000, Command::SetAudioTile { tile: 1 });
        let s = e.tick(2_000);
        assert!(!s.audio_follow && s.tiles[1].audible && !s.tiles[0].audible);
        e.command(3_000, Command::SetDirector { on: true });
        assert_eq!(e.tick(3_000).audio_tile, Some(0));
        e.command(4_000, Command::SetDirector { on: false });
        e.command(4_000, Command::ClearAudio);
        let s = e.tick(4_000);
        assert!(!s.audio_follow && s.audio_tile.is_none());
        assert!(s.tiles.iter().all(|t| !t.audible));
    }

    #[test]
    fn r5_a_final_stays_muted_unless_kept() {
        let mut e = engine();
        e.tick(0);
        e.command(1_000, Command::SetDirector { on: false });
        let s = into_final(&mut e, "a", 1_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Final);
        assert_eq!(s.audio_tile, Some(0));
        assert!(s.tiles[0].brk.muted && !s.tiles[0].audible && !s.tiles[0].kept);
        assert!(s.tiles[0].had_audio);
        // "It's back" can't hold a final live, so its audio stays muted.
        e.command(40_000, Command::ItsBack { tile: 0 });
        for at in [41_000, 10 * 60 * 1000, 30 * 60 * 1000] {
            let s = e.tick(at);
            assert_eq!(s.tiles[0].brk.state, BreakState::Final);
            assert!(!s.tiles[0].audible);
        }
    }

    #[test]
    fn r11_keep_watching_a_final_you_were_hearing_plays_with_sound() {
        // Director off: the audio stays on the final, so Keep watching brings the sound back.
        let mut e = engine();
        e.tick(0);
        e.command(1_000, Command::SetDirector { on: false });
        into_final(&mut e, "a", 1_000);
        assert!(e.command(40_000, Command::KeepStream { tile: 0 }).ok);
        let s = e.tick(40_000);
        assert!(s.tiles[0].kept && s.tiles[0].audible);
        assert!(
            s.tiles[0].brk.muted,
            "the detector still reports the final as muted"
        );
        assert_eq!(s.tiles[0].brk.state, BreakState::Final);
        assert!(!s.audio_follow);
        assert!(!s.tiles[1].audible, "still only one tile is heard");

        // Director on: the cut away from the final takes the audio with it. Asking to
        // hear the kept final does not split them.
        let mut e = engine();
        e.tick(0);
        let s = into_final(&mut e, "a", 1_000);
        assert_eq!((s.featured, s.audio_tile), (Some(1), Some(1)));
        assert!(s.tiles[0].had_audio && !s.tiles[1].had_audio);
        assert!(e.command(40_000, Command::KeepStream { tile: 0 }).ok);
        e.command(40_000, Command::SetAudioTile { tile: 0 });
        let s = e.tick(40_000);
        assert!(s.tiles[0].kept && !s.tiles[0].audible);
        assert_eq!(s.audio_tile, Some(1));
        assert!(s.audio_follow);
    }

    #[test]
    fn r11_keep_watching_a_final_you_were_not_hearing_keeps_the_picture_only() {
        let mut e = engine();
        e.tick(0);
        let s = into_final(&mut e, "b", 1_000);
        assert_eq!(s.audio_tile, Some(0));
        assert!(!s.tiles[1].had_audio);
        assert!(e.command(40_000, Command::KeepStream { tile: 1 }).ok);
        let s = e.tick(40_000);
        assert!(s.tiles[1].kept && !s.tiles[1].audible);
        assert!(
            s.tiles[0].audible && s.audio_follow,
            "the live game keeps the sound"
        );
        // While the director is on, Listen cannot move the audio onto the final.
        e.command(41_000, Command::SetAudioTile { tile: 1 });
        let s = e.tick(41_000);
        assert!(s.tiles[0].audible && !s.tiles[1].audible && s.audio_follow);
        e.command(42_000, Command::SetDirector { on: false });
        e.command(42_000, Command::SetAudioTile { tile: 1 });
        let s = e.tick(42_000);
        assert!(s.tiles[1].audible && !s.tiles[0].audible && !s.audio_follow);
    }

    #[test]
    fn keep_stream_only_applies_to_a_final_and_the_director_never_features_one() {
        let mut e = engine();
        e.tick(0);
        let r = e.command(500, Command::KeepStream { tile: 1 });
        assert!(!r.ok, "a live tile can't be kept as a final");
        into_final(&mut e, "a", 1_000);
        e.command(40_000, Command::KeepStream { tile: 0 });
        for at in (40_000..=20 * 60 * 1000).step_by(60_000) {
            let s = e.tick(at);
            assert_ne!(s.featured, Some(0), "featured a final at {at}");
            let lev = s.scores.iter().find(|l| l.tile == 0);
            assert!(lev.is_none_or(|l| l.break_state == BreakState::Final));
        }
        // Remapping the tile drops the kept flag.
        e.command(
            21 * 60 * 1000,
            Command::MapTile {
                tile: 0,
                game_id: Some("b".into()),
            },
        );
        assert!(!e.tick(21 * 60 * 1000).tiles[0].kept);
    }

    #[test]
    fn a_pinned_game_in_a_commercial_lets_another_game_be_heard() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(500, Command::TogglePin { tile: 0 }).ok);
        let s = into_break(&mut e, 0, "a", 1_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Break);
        assert!(s.tiles[0].brk.muted);
        assert_eq!(s.pinned, Some(0));
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.audio_tile, Some(1));
        assert!(s.tiles[1].audible && !s.tiles[0].audible);
        assert!(e.command(52_000, Command::ItsBack { tile: 0 }).ok);
        let s = e.tick(52_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Live);
        assert_eq!(s.pinned, Some(0));
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.audio_tile, Some(0));
        assert!(s.tiles[0].audible);
    }

    /// With nothing else on, the director stays on this game. A commercial, a halftime or an
    /// intermission still mutes it.
    #[test]
    fn the_main_game_stays_quiet_through_a_commercial_and_an_intermission() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut a = game("a");
        a.period = 2;
        e.set_tiles(vec![tile(0, "a")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![a]);
        let s = e.tick(0);
        assert_eq!(s.featured, Some(0));
        assert!(s.tiles[0].audible);

        e.detector.mark_picture_off(0, 1_000, None);
        let s = e.tick(2_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Break);
        assert_eq!(s.featured, Some(0));
        assert!(s.tiles[0].brk.muted && !s.tiles[0].audible);

        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut a = game("a");
        a.period = 2;
        e.set_tiles(vec![tile(0, "a")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![a]);
        e.tick(0);
        e.detector
            .mark_picture_off(0, 1_000, Some(GameStatus::Halftime));
        let s = e.tick(2_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Halftime);
        assert_eq!(s.featured, Some(0));
        assert!(s.tiles[0].brk.muted && !s.tiles[0].audible);

        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut h = game("h");
        h.sport = Sport::Hockey;
        h.period = 1;
        e.set_tiles(vec![tile(0, "h")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![h.clone()]);
        e.tick(0);
        h.period = 2;
        e.ingest_scoreboard(1_000, vec![h]);
        let s = e.tick(32_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Intermission);
        assert_eq!(s.featured, Some(0));
        assert!(s.tiles[0].brk.muted && !s.tiles[0].audible);
    }

    #[test]
    fn pinning_moves_the_audio_only_while_the_director_is_on() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(2_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(2_000);
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.pinned, Some(1));
        assert_eq!(s.audio_tile, Some(1));
        e.command(3_000, Command::SetDirector { on: false });
        e.command(3_000, Command::Unpin);
        e.command(3_000, Command::SetAudioTile { tile: 0 });
        assert!(e.command(4_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(4_000);
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.audio_tile, Some(0));
    }

    /// With the director off, a pin changes the picture only. The audio tile stays the
    /// one tile that is heard, and Mute (clear audio) can silence it.
    #[test]
    fn director_off_pin_does_not_add_a_second_audible_tile() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(1_000, Command::SetDirector { on: false }).ok);
        assert!(e.command(1_000, Command::SetAudioTile { tile: 0 }).ok);
        assert!(e.command(2_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(2_000);
        assert!(!s.director_on);
        assert_eq!(s.pinned, Some(1));
        assert_eq!(s.featured, Some(1));
        assert_eq!(s.audio_tile, Some(0));
        assert_eq!(s.tiles.iter().filter(|t| t.audible).count(), 1);
        assert!(
            s.tiles[0].audible && !s.tiles[1].audible,
            "a pin does not play sound of its own while the director is off"
        );
        assert!(e.command(3_000, Command::ClearAudio).ok);
        let s = e.tick(3_000);
        assert!(s.audio_tile.is_none());
        assert!(
            s.tiles.iter().all(|t| !t.audible),
            "mute silences the one tile that was heard"
        );
    }

    #[test]
    fn director_off_mute_silences_a_pinned_tile() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(1_000, Command::SetDirector { on: false }).ok);
        assert!(e.command(1_000, Command::SetAudioTile { tile: 1 }).ok);
        assert!(e.command(2_000, Command::TogglePin { tile: 1 }).ok);
        let s = e.tick(2_000);
        assert_eq!(
            (s.pinned, s.featured, s.audio_tile),
            (Some(1), Some(1), Some(1))
        );
        assert!(s.tiles[1].audible && !s.tiles[0].audible);
        assert!(e.command(3_000, Command::ClearAudio).ok);
        let s = e.tick(3_000);
        assert!(s.audio_tile.is_none());
        assert!(
            s.tiles.iter().all(|t| !t.audible),
            "mute silences the pinned tile when it holds the audio"
        );
    }

    /// A pin holds the picture through a final. The sound stays only while that tile holds
    /// the audio, and Mute can take it away.
    #[test]
    fn a_pinned_final_stays_heard_only_while_it_holds_the_audio() {
        let mut e = engine();
        e.tick(0);
        assert!(e.command(500, Command::TogglePin { tile: 0 }).ok);
        let s = e.tick(500);
        assert_eq!(s.audio_tile, Some(0));
        assert!(e.command(1_000, Command::SetDirector { on: false }).ok);
        let s = into_final(&mut e, "a", 1_000);
        assert!(!s.director_on);
        assert_eq!(
            (s.pinned, s.featured, s.audio_tile),
            (Some(0), Some(0), Some(0))
        );
        assert_eq!(s.tiles[0].brk.state, BreakState::Final);
        assert!(s.tiles[0].brk.muted && !s.tiles[0].kept && s.tiles[0].audible);
        assert!(!s.tiles[1].audible, "still one tile");
        assert!(e.command(40_000, Command::ClearAudio).ok);
        let s = e.tick(40_000);
        assert!(
            s.tiles.iter().all(|t| !t.audible),
            "mute silences a pinned final"
        );
    }

    /// With nothing else on, the director stays on a weather delay and the game stays heard.
    #[test]
    fn the_featured_game_stays_heard_through_a_delay() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut a = game("a");
        e.set_tiles(vec![tile(0, "a")], BTreeMap::new());
        e.ingest_scoreboard(0, vec![a.clone()]);
        let s = e.tick(0);
        assert!(s.director_on && s.tiles[0].audible);
        a.status = GameStatus::Delayed;
        e.ingest_scoreboard(1_000, vec![a]);
        let s = e.tick(1_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Delay);
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.audio_tile, Some(0));
        assert!(
            s.tiles[0].brk.muted && s.tiles[0].audible,
            "the featured game stays heard through a delay"
        );
    }

    #[test]
    fn a_known_delay_holds_the_score_and_the_down_until_the_stream_catches_up() {
        let mut e = engine();
        e.tiles[0].delay_ms = 30_000;
        let mut g = e.slate.game("a").unwrap().clone();
        g.away_score = 7;
        g.situation.down = Some(2);
        g.situation.distance = Some(8);
        g.situation.goal_to_go = false;
        g.situation.yards_to_goal = Some(40);
        e.ingest_scoreboard(1_000, vec![g.clone()]);
        let early = e.tick(1_000);
        let view = early.games.iter().find(|x| x.id == "a").unwrap();
        assert!(view.score_pending);
        assert_eq!(view.away_score, 0);
        assert!(view.situation_label.is_empty());
        assert!(view.clock_label.is_empty());
        assert!(view.home_wp.is_none());
        // The board from t = 0 is what a 30s delay is showing at t = 30s.
        let at_delay = e.tick(30_000);
        let view = at_delay.games.iter().find(|x| x.id == "a").unwrap();
        assert!(!view.score_pending);
        assert_eq!(view.away_score, 0);
        assert_eq!(view.situation_label, "1st & Goal · IWS 4");
        // The 7-point board was polled at t = 1s, so it arrives on the stream one delay later.
        g.away_score = 14;
        g.situation.down = Some(1);
        g.situation.distance = Some(10);
        e.ingest_scoreboard(31_000, vec![g]);
        let caught = e.tick(31_000);
        let view = caught.games.iter().find(|x| x.id == "a").unwrap();
        assert!(!view.score_pending);
        assert_eq!(view.away_score, 7);
        assert!(view.situation_label.starts_with("2nd & 8"));
        let b = caught.games.iter().find(|x| x.id == "b").unwrap();
        assert!(
            !b.score_pending,
            "a tile with no delay shows the live board"
        );
    }

    /// ez-092: every thumbnail reads `status` and `clock_label` for "Final" and its grey picture.
    #[test]
    fn a_game_is_final_only_once_its_delayed_stream_has_shown_the_end() {
        let mut e = engine();
        e.tiles[0].delay_ms = 30_000;
        let board = |id: &str| Game {
            status: GameStatus::Final,
            period: 5,
            ..game(id)
        };
        let seen = |s: &UiSnapshot, id: &str| {
            let g = s.games.iter().find(|g| g.id == id).unwrap();
            (g.status, g.clock_label.clone())
        };
        let done = (GameStatus::Final, "FINAL".to_string());

        // No board is as old as the picture yet. Game b is on a tile with no delay.
        e.ingest_scoreboard(1_000, vec![board("a"), board("b")]);
        let s = e.tick(1_000);
        assert_eq!(seen(&s, "a"), (GameStatus::InProgress, String::new()));
        assert_eq!(seen(&s, "b"), done);
        // The board from before the end is.
        let s = e.tick(30_999);
        assert_eq!(seen(&s, "a").0, GameStatus::InProgress);
        assert_ne!(seen(&s, "a").1, done.1);
        // Nothing but the clock moves, and the game is over.
        assert_eq!(seen(&e.tick(31_000), "a"), done);
    }

    /// The games with a place, best first.
    fn top_games(s: &UiSnapshot) -> Vec<&str> {
        let mut placed: Vec<(u16, &str)> = s
            .games
            .iter()
            .filter_map(|g| Some((g.top_rank?, g.id.as_str())))
            .collect();
        placed.sort_unstable();
        placed.into_iter().map(|(_, id)| id).collect()
    }

    /// A tied game at `period`, `clock_secs`, with the home side at `wp`.
    fn tied(id: &str, period: u8, clock_secs: u32, wp: f32) -> Game {
        Game {
            period,
            clock_secs,
            win_prob: Some(WinProb::new(wp)),
            ..game(id)
        }
    }

    #[test]
    fn every_game_in_the_running_carries_its_place() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let with = |id: &str, status: GameStatus| Game { status, ..game(id) };
        e.ingest_scoreboard(
            0,
            vec![
                with("soon", GameStatus::Scheduled),
                tied("early", 1, 600, 0.5),
                with("off", GameStatus::Postponed),
                with("over", GameStatus::Final),
                tied("late", 4, 300, 0.5),
            ],
        );
        let s = e.tick(0);
        // A game that was over at launch has no known end, so it is not a recent final.
        assert_eq!(top_games(&s), ["late", "early", "soon"]);
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(json["games"][4]["topRank"], 1);
        assert!(json["games"][2].get("topRank").is_none());
        // An older snapshot has no places and still loads.
        let mut old = json["games"][4].clone();
        old.as_object_mut().unwrap().remove("topRank");
        let old: GameView = serde_json::from_value(old).unwrap();
        assert_eq!(old.top_rank, None);
    }

    #[test]
    fn the_order_moves_on_the_refresh_and_at_once_for_a_new_game() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        e.ingest_scoreboard(0, vec![tied("a", 4, 300, 0.5), tied("b", 2, 900, 0.5)]);
        assert_eq!(top_games(&e.tick(0)), ["a", "b"]);
        // `a` is decided. The global scores are 5 seconds old, so the order holds.
        e.ingest_scoreboard(5_000, vec![tied("a", 4, 290, 0.99)]);
        assert_eq!(top_games(&e.tick(5_000)), ["a", "b"]);
        assert_eq!(top_games(&e.tick(14_999)), ["a", "b"]);
        assert_eq!(top_games(&e.tick(15_000)), ["b", "a"]);
        // A new game does not wait for the next refresh.
        e.ingest_scoreboard(16_000, vec![tied("c", 5, 900, 0.5)]);
        assert_eq!(top_games(&e.tick(16_000)), ["c", "b", "a"]);
    }

    #[test]
    fn a_new_favorite_leads_on_the_next_tick() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut mine = tied("mine", 2, 900, 0.9);
        mine.home.id = "42".into();
        e.ingest_scoreboard(0, vec![mine, tied("close", 4, 60, 0.5)]);
        assert_eq!(top_games(&e.tick(0)), ["close", "mine"]);
        // Starred in Settings, the way the app saves it.
        let starred = |sport: &str| {
            let prefs = crate::session::Prefs {
                favorite_teams: vec![crate::session::FavoriteTeam {
                    id: "42".into(),
                    name: "Ironwood State".into(),
                    abbr: "IWS".into(),
                    sport: sport.into(),
                }],
                ..Default::default()
            };
            prefs.engine_config()
        };
        e.apply_config(&starred("college_football"));
        assert_eq!(top_games(&e.tick(1_000)), ["mine", "close"]);
        // The same number in another league is another team.
        e.apply_config(&starred("hockey"));
        assert_eq!(top_games(&e.tick(2_000)), ["close", "mine"]);
    }

    #[test]
    fn the_order_follows_the_delayed_picture_not_the_feed() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut t = tile(0, "a");
        t.delay_ms = 30_000;
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![tied("a", 4, 120, 0.5), tied("b", 3, 900, 0.5)]);
        // Nothing of `a` has reached the picture, so its thriller is not given away.
        assert_eq!(top_games(&e.tick(0)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(29_999)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(30_000)), ["a", "b"]);
        // The feed has it decided at 40 s. The picture gets there at 70 s.
        e.ingest_scoreboard(40_000, vec![tied("a", 4, 60, 0.99)]);
        assert_eq!(top_games(&e.tick(46_000)), ["a", "b"]);
        assert_eq!(top_games(&e.tick(69_000)), ["a", "b"]);
        assert_eq!(top_games(&e.tick(85_000)), ["b", "a"]);
    }

    #[test]
    fn a_stream_further_behind_takes_the_order_back_at_once() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut t = tile(0, "a");
        t.delay_ms = 10_000;
        e.set_tiles(vec![t], BTreeMap::new());
        e.ingest_scoreboard(0, vec![tied("a", 4, 600, 0.99), tied("b", 3, 900, 0.5)]);
        e.ingest_scoreboard(40_000, vec![tied("a", 4, 60, 0.5)]);
        assert_eq!(top_games(&e.tick(50_000)), ["a", "b"]);
        // The stream turns out to be 30 s behind: its picture has not reached the comeback.
        e.tiles[0].delay_ms = 30_000;
        assert_eq!(top_games(&e.tick(51_000)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(65_999)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(81_000)), ["a", "b"]);
    }

    #[test]
    fn a_watched_final_keeps_a_place_for_an_hour() {
        const MIN: Millis = 60_000;
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let over = |id: &str| Game {
            status: GameStatus::Final,
            ..tied(id, 4, 0, 1.0)
        };
        e.ingest_scoreboard(0, vec![tied("a", 4, 5, 0.9), tied("b", 1, 900, 0.5)]);
        e.ingest_scoreboard(MIN, vec![over("a"), over("missed")]);
        assert_eq!(top_games(&e.tick(MIN)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(61 * MIN)), ["b", "a"]);
        assert_eq!(top_games(&e.tick(62 * MIN)), ["b"]);
    }

    // ---- A game its boards dropped (Dec 22 audit E2) ----

    const TEN_MIN: Millis = 10 * 60_000;

    /// A current board for the sport of [`tied`] games, the way the poller feeds one in.
    fn board(e: &mut Engine, now: Millis, games: Vec<Game>) {
        e.ingest_scoreboard(now, games);
        e.note_board(Sport::CollegeFootball, now);
    }

    fn off_board<'a>(s: &'a UiSnapshot, id: &str) -> Option<&'a GameView> {
        let mut games = s.games.iter().map(Arc::as_ref);
        games.find(|g| g.id == id && g.off_board)
    }

    #[test]
    fn a_game_nothing_changed_about_is_drawn_once() {
        let boards = |home: u16| {
            let mut a = tied("a", 4, 120, 0.5);
            a.home_score = home;
            vec![a, tied("b", 2, 900, 0.5)]
        };
        let kept = |was: &UiSnapshot, is: &UiSnapshot| -> Vec<bool> {
            let pairs = was.games.iter().zip(&is.games);
            pairs.map(|(a, b)| Arc::ptr_eq(a, b)).collect()
        };
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        board(&mut e, 0, boards(14));
        let first = e.tick(0);
        // A quiet second, and a poll that says the same.
        let second = e.tick(1_000);
        assert_eq!(kept(&first, &second), [true, true]);
        board(&mut e, 2_000, boards(14));
        let third = e.tick(2_000);
        assert_eq!(kept(&second, &third), [true, true]);
        // A touchdown draws its own game again, not the other.
        board(&mut e, 3_000, boards(21));
        let fourth = e.tick(3_000);
        assert_eq!(kept(&third, &fourth), [false, true]);
        assert_eq!(
            (third.games[0].home_score, fourth.games[0].home_score),
            (14, 21)
        );
        // So does its tile's commercial, from start to end.
        e.set_tiles(vec![tile(0, "b")], BTreeMap::new());
        let on = e.tick(4_000);
        e.detector.mark_picture_off(0, 4_500, None);
        let off = e.tick(5_000);
        assert_eq!(kept(&on, &off), [true, false]);
        assert_eq!(off.games[1].break_state, BreakState::Break);
        assert_eq!(kept(&off, &e.tick(6_000)), [true, true]);
        e.tiles[0].breaks_off = true;
        assert_eq!(e.tick(7_000).games[1].break_state, BreakState::Live);
        // Every view equals the one a new engine draws from the same boards.
        let mut fresh = Engine::new(EngineMode::Live, EngineConfig::default());
        board(&mut fresh, 3_000, boards(21));
        assert_eq!(fresh.tick(3_000).games, fourth.games);
    }

    #[test]
    fn a_game_newer_boards_left_out_loses_its_place() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let (a, b) = (|| tied("a", 4, 120, 0.5), || tied("b", 2, 900, 0.5));
        let soon = || Game {
            status: GameStatus::Scheduled,
            ..game("soon")
        };
        board(&mut e, 0, vec![a(), b(), soon()]);
        assert_eq!(top_games(&e.tick(0)), ["a", "b", "soon"]);
        // The next boards have only `b`. A few odd boards do not drop a game.
        board(&mut e, 15_000, vec![b()]);
        assert_eq!(top_games(&e.tick(15_000)), ["a", "b", "soon"]);
        board(&mut e, TEN_MIN, vec![b()]);
        let s = e.tick(TEN_MIN);
        assert_eq!(top_games(&s), ["a", "b", "soon"]);
        assert!(off_board(&s, "a").is_none());
        // Past ten minutes it is gone at once, without waiting for the 15 s refresh.
        board(&mut e, TEN_MIN + 1_000, vec![b()]);
        let s = e.tick(TEN_MIN + 1_000);
        assert_eq!(top_games(&s), ["b"]);
        assert!(off_board(&s, "a").is_some() && off_board(&s, "soon").is_some());
        assert!(off_board(&s, "b").is_none());
        // It is still on the slate, and a board that has it again gives the place back.
        board(&mut e, TEN_MIN + 2_000, vec![a(), b()]);
        let s = e.tick(TEN_MIN + 2_000);
        assert_eq!(top_games(&s), ["a", "b"]);
        assert!(off_board(&s, "a").is_none());
    }

    #[test]
    fn without_newer_boards_every_game_keeps_its_place() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        board(
            &mut e,
            0,
            vec![tied("a", 4, 120, 0.5), tied("b", 2, 900, 0.5)],
        );
        // Offline for an hour: nothing left the games out.
        assert_eq!(top_games(&e.tick(6 * TEN_MIN)), ["a", "b"]);
        // Another sport's boards say nothing about these.
        e.note_board(Sport::Basketball, 6 * TEN_MIN);
        assert_eq!(top_games(&e.tick(6 * TEN_MIN)), ["a", "b"]);
        // A board with no games on it does.
        board(&mut e, 6 * TEN_MIN, vec![]);
        assert!(top_games(&e.tick(6 * TEN_MIN)).is_empty());
    }

    #[test]
    fn a_final_the_next_board_does_not_have_keeps_its_hour() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let b = || tied("b", 1, 900, 0.5);
        board(&mut e, 0, vec![tied("a", 4, 5, 0.9), b()]);
        let over = Game {
            status: GameStatus::Final,
            ..tied("a", 4, 0, 1.0)
        };
        board(&mut e, 60_000, vec![over, b()]);
        board(&mut e, 3 * TEN_MIN, vec![b()]);
        let s = e.tick(3 * TEN_MIN);
        assert_eq!(top_games(&s), ["b", "a"]);
        assert!(off_board(&s, "a").is_none(), "it is over, not stuck");
    }

    #[test]
    fn a_championship_tag_reaches_the_view_and_an_ordinary_game_has_none() {
        use crate::model::{SeasonType, Sport};
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let noted = |id: &str, note: &str| Game {
            sport: Sport::Basketball,
            season_type: Some(SeasonType::Postseason),
            note: Some(note.into()),
            ..tied(id, 4, 104, 0.5)
        };
        board(
            &mut e,
            0,
            vec![
                noted("title", "NBA Finals - Game 7"),
                noted("early", "East 1st Round - Game 2"),
                tied("plain", 2, 300, 0.5),
            ],
        );
        let s = e.tick(0);
        let tag = |id: &str| {
            let g = s.games.iter().find(|g| g.id == id).unwrap();
            g.champ_label.as_deref()
        };
        assert_eq!(tag("title"), Some("FINALS - GM 7"));
        assert_eq!((tag("early"), tag("plain")), (None, None));
        // The page reads `champLabel`, and an ordinary game does not carry the key at all.
        let json = serde_json::to_value(&s).unwrap();
        let games = json["games"].as_array().unwrap();
        let of = |id: &str| games.iter().find(|g| g["id"] == id).unwrap();
        assert_eq!(of("title")["champLabel"], "FINALS - GM 7");
        assert!(of("plain").get("champLabel").is_none());
        // An older snapshot has no tag and still loads.
        let old: GameView = serde_json::from_value(of("plain").clone()).unwrap();
        assert_eq!(old.champ_label, None);
    }

    #[test]
    fn off_board_is_absent_until_true_and_older_snapshots_load() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        board(&mut e, 0, vec![tied("a", 4, 120, 0.5)]);
        let json = serde_json::to_value(e.tick(0)).unwrap();
        assert!(json["games"][0].get("offBoard").is_none());
        let old: GameView = serde_json::from_value(json["games"][0].clone()).unwrap();
        assert!(!old.off_board);
        board(&mut e, 2 * TEN_MIN, vec![]);
        let json = serde_json::to_value(e.tick(2 * TEN_MIN)).unwrap();
        assert_eq!(json["games"][0]["offBoard"], true);
    }

    /// A college basketball provider tile (0) and a decoded soccer stream (1) at
    /// `soccer_minute`, both with a source so the layouts count them.
    fn hoops_and_pitch(soccer_minute: u32) -> Engine {
        use crate::model::test_support::{cbb_game, soccer_at};
        use crate::model::SourceKind;
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let src = |i: u8| TileSource {
            id: format!("src-{i}"),
            label: format!("Stream {}", i + 1),
            type_label: "HLS stream URL".into(),
            detail: String::new(),
            kind: SourceKind::StreamUrl {
                url: format!("http://example.invalid/{i}.m3u8"),
                headers: vec![],
            },
        };
        let mut hoops = tile(0, "cb");
        hoops.detection = DetectionMode::DataOnly;
        e.set_tiles(
            vec![hoops, tile(1, "sc")],
            [(0, src(0)), (1, src(1))].into_iter().collect(),
        );
        let mut cb = cbb_game("cb");
        cb.period = 2;
        cb.clock_secs = 990;
        e.ingest_scoreboard(0, vec![cb, soccer_at("sc", soccer_minute)]);
        e
    }

    fn poll(e: &mut Engine, now: Millis, id: &str, f: impl FnOnce(&mut Game)) {
        let mut g = e.slate.game(id).unwrap().clone();
        f(&mut g);
        e.ingest_scoreboard(now, vec![g]);
    }

    /// 16:00 passes with the clock running, then the clock stands still: the media timeout.
    fn media_timeout(e: &mut Engine) {
        poll(e, 10_000, "cb", |g| g.clock_secs = 970);
        poll(e, 20_000, "cb", |g| g.clock_secs = 952);
        poll(e, 30_000, "cb", |g| g.clock_secs = 952);
    }

    #[test]
    fn a_college_basketball_media_timeout_mutes_unless_detection_is_off() {
        use crate::director::auto_layout::in_play;
        use crate::director::slots::{input_from_snapshot, SlotPhase};
        let phase = |s: &UiSnapshot, tile: u8| {
            input_from_snapshot(s, &BTreeSet::new())
                .candidates
                .iter()
                .find(|c| c.tile == tile)
                .map(|c| c.phase)
        };
        let mut e = hoops_and_pitch(30);
        e.tick(0);
        media_timeout(&mut e);
        let s = e.tick(31_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::LikelyBreak);
        assert!(s.tiles[0].brk.chip.contains("media timeout"));
        let s = e.tick(80_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Break, "no play for 45 s");
        assert!(s.tiles[0].brk.muted);
        assert!(!in_play(&s).iter().any(|(t, _)| *t == 0));
        assert_eq!(phase(&s, 0), Some(SlotPhase::Break));

        for linear in [false, true] {
            let mut e = hoops_and_pitch(30);
            if linear {
                e.tiles[0].linear = true;
            } else {
                e.tiles[0].breaks_off = true;
            }
            e.tick(0);
            media_timeout(&mut e);
            for now in [31_000, 80_000] {
                let s = e.tick(now);
                assert_eq!(s.tiles[0].brk.state, BreakState::Live, "linear {linear}");
                assert!(!s.tiles[0].brk.muted);
                assert!(in_play(&s).iter().any(|(t, _)| *t == 0), "Auto counts it");
                assert_eq!(phase(&s, 0), Some(SlotPhase::Live), "the phone keeps it on");
            }
            if !linear {
                // Halftime still applies with the toggle off.
                poll(&mut e, 90_000, "cb", |g| {
                    g.period = 1;
                    g.status = GameStatus::Halftime;
                });
                assert_eq!(e.tick(125_000).tiles[0].brk.state, BreakState::Halftime);
            }
        }
    }

    #[test]
    fn a_soccer_stream_never_goes_to_commercial_but_its_period_breaks_still_dim() {
        use crate::director::auto_layout::in_play;
        for breaks_off in [false, true] {
            let mut e = hoops_and_pitch(88);
            e.tiles[1].breaks_off = breaks_off;
            e.tick(0);
            e.bug_sample(1, 1_000, true);
            for i in 0..15 {
                e.bug_sample(1, 2_000 + i * 1_000, false);
            }
            // Extra time starting in the feed is not a quarter-end commercial either.
            poll(&mut e, 20_000, "sc", |g| {
                g.period = 3;
                g.clock_secs = 900;
            });
            let s = e.tick(80_000);
            assert_eq!(
                s.tiles[1].brk.state,
                BreakState::Live,
                "breaks_off {breaks_off}"
            );
            assert!(!s.tiles[1].brk.muted);
            assert!(
                !e.detector
                    .transitions()
                    .iter()
                    .any(|t| t.tile == 1
                        && matches!(t.to, BreakState::LikelyBreak | BreakState::Break)),
                "{:?}",
                e.detector.transitions()
            );
            assert!(in_play(&s).iter().any(|(t, _)| *t == 1));
            // The pause before extra time dims it. (A decoded stream's final waits for the
            // picture to leave the game, as for every sport.)
            poll(&mut e, 90_000, "sc", |g| {
                g.status = GameStatus::Intermission
            });
            assert_eq!(e.tick(125_000).tiles[1].brk.state, BreakState::Intermission);
        }
    }

    /// A soccer scorebug's clock counts up past 20:00 and is learned like any game clock, but
    /// the clock rule never turns commercial text into a commercial on a soccer stream.
    #[test]
    fn a_soccer_clock_is_read_counting_up_and_commercial_text_is_not_a_break() {
        let mut e = hoops_and_pitch(67);
        e.tick(0);
        let mut now = 0;
        for n in 1..=12u32 {
            now += 1_000;
            let shown = format!("67:{n:02}");
            let s = send_words(&mut e, now, &["HBR", "0", "MDW", "0", "2H", &shown]);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live);
        }
        assert!(e.pictures[&1].clocked(), "the count-up clock ran on screen");
        for _ in 0..12 {
            now += 1_000;
            let s = send_words(&mut e, now, &["SAVE", "25%", "TODAY"]);
            assert_eq!(s.tiles[1].brk.state, BreakState::Live);
            assert!(!s.tiles[1].brk.muted);
        }
        assert!(
            !called_a_commercial(&e, 1),
            "{:?}",
            e.detector.transitions()
        );
    }

    #[test]
    fn soccer_and_college_basketball_boards_reach_the_game_views() {
        use crate::data::{espn::EspnAdapter, DataAdapter};
        let espn = EspnAdapter::new(true);
        let soccer = espn
            .parse_scoreboard_for(
                include_str!("../fixtures/espn/soccer-scoreboard.json"),
                Sport::Soccer,
            )
            .unwrap();
        let hoops = espn
            .parse_scoreboard_for(
                include_str!("../fixtures/espn/college-basketball-scoreboard.json"),
                Sport::CollegeBasketball,
            )
            .unwrap();
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut delayed = tile(0, "s1");
        delayed.delay_ms = 30_000;
        e.set_tiles(
            vec![delayed, tile(1, "cb1"), tile(2, "s2")],
            BTreeMap::new(),
        );
        e.ingest_scoreboard(1_000, soccer.into_iter().chain(hoops).collect());
        let view = |s: &UiSnapshot, id: &str| s.games.iter().find(|g| g.id == id).cloned().unwrap();

        let snap = e.tick(1_000);
        let s1 = view(&snap, "s1");
        assert!(s1.score_pending, "the delayed tile has no board yet");
        assert!(
            s1.detail.is_none() && s1.team_stats.is_empty(),
            "nothing ahead of the stream"
        );
        let cb1 = view(&snap, "cb1");
        assert_eq!(cb1.sport, Sport::CollegeBasketball);
        assert_eq!(cb1.clock_label, "2nd half 13:20");
        assert!(
            cb1.detail.is_none(),
            "no soccer detail on a basketball game"
        );
        assert_eq!(
            cb1.team_stats[0],
            ("Field goal %".into(), "41.9".into(), "45.5".into())
        );
        assert_eq!(
            cb1.league.as_deref(),
            Some("College Hoops"),
            "the board's league name reaches the view for Home's league chips"
        );
        let s2 = view(&snap, "s2");
        assert_eq!(s2.league.as_deref(), Some("Harbor League"));
        assert_eq!(s2.clock_label, "90+3'");
        let d = s2.detail.as_ref().unwrap();
        assert_eq!(d.added, Some(3));
        assert_eq!(d.red, Some([1, 0]));
        assert_eq!(d.yellow, None, "no yellow cards, no field");

        let snap = e.tick(31_000);
        let s1 = view(&snap, "s1");
        assert!(
            !s1.score_pending,
            "the board from t = 1s is on the stream at 31s"
        );
        assert_eq!(s1.clock_label, "22'");
        assert_eq!(s1.detail.as_ref().and_then(|d| d.yellow), Some([2, 0]));
        assert_eq!(s1.team_stats.len(), 6);
        let json = serde_json::to_string(&s1).unwrap();
        assert!(json.contains("\"teamStats\":[[\"Possession %\",\"47.7\",\"52.3\"]"));
        assert!(json.contains("\"detail\":{"));
        let ht = view(&snap, "s3");
        assert_eq!(ht.clock_label, "HALF");
        let ht_json = serde_json::to_string(&ht).unwrap();
        assert!(!ht_json.contains("teamStats") && !ht_json.contains("\"detail\""));
    }

    /// Six bouts with the one at `i` in this phase and every bout before it over.
    fn card_at(i: usize, phase: BoutPhase, round: u8, clock_secs: u32) -> Game {
        use crate::fight::test_support::{set, six_bouts};
        let mut bouts = six_bouts();
        for over in &mut bouts[..i] {
            set(over, BoutPhase::Over, 3, 0);
        }
        set(&mut bouts[i], phase, round, clock_secs);
        crate::model::test_support::card_game("card", bouts)
    }

    #[test]
    fn a_fight_card_says_which_bout_it_is_at_and_where_that_bout_is() {
        let labels = |g: Game| {
            let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
            e.set_tiles(vec![tile(0, "card")], BTreeMap::new());
            e.ingest_scoreboard(0, vec![g]);
            let view = e.tick(0).games.remove(0);
            (
                view.status,
                view.clock_label.clone(),
                view.situation_label.clone(),
            )
        };
        let mut judges = card_at(5, BoutPhase::Over, 5, 0);
        {
            let card = judges.fight_card.as_mut().unwrap();
            card.bouts[5].result = None;
            judges.status = card.roll_up("STATUS_IN_PROGRESS", "in").0;
        }
        let prelim = "Ap1 vs. Bp1";
        for (game, status, clock, bout) in [
            (
                card_at(0, BoutPhase::Scheduled, 0, 0),
                GameStatus::Scheduled,
                "PRE",
                "",
            ),
            (
                card_at(2, BoutPhase::Walkouts, 0, 0),
                GameStatus::InProgress,
                "Walkouts",
                prelim,
            ),
            (
                card_at(2, BoutPhase::InRound, 2, 194),
                GameStatus::InProgress,
                "R2 3:14",
                prelim,
            ),
            (
                card_at(2, BoutPhase::BetweenRounds, 2, 0),
                GameStatus::InProgress,
                "End R2",
                prelim,
            ),
            (
                card_at(2, BoutPhase::Over, 3, 0),
                GameStatus::Intermission,
                "Up next",
                "Ap2 vs. Bp2",
            ),
            (judges, GameStatus::InProgress, "Fight over", "Am2 vs. Bm2"),
            (
                card_at(5, BoutPhase::Over, 5, 0),
                GameStatus::Final,
                "FINAL",
                "",
            ),
        ] {
            assert_eq!(labels(game), (status, clock.into(), bout.into()));
        }
    }

    #[test]
    fn a_card_on_a_delayed_stream_tells_no_result_before_the_stream_does() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut late = tile(0, "card");
        late.delay_ms = 30_000;
        e.set_tiles(vec![late], BTreeMap::new());
        e.ingest_scoreboard(1_000, vec![card_at(2, BoutPhase::InRound, 2, 194)]);

        let early = e.tick(1_000).games.remove(0);
        assert!(early.score_pending);
        assert_eq!(
            (early.clock_label.as_str(), early.situation_label.as_str()),
            Default::default()
        );
        let card = early
            .fight_card
            .as_ref()
            .expect("the card as it was announced");
        assert_eq!(card.bouts.len(), 6);
        assert_eq!(card.at, None);
        for bout in &card.bouts {
            assert_eq!((bout.phase, bout.round), (BoutPhase::Scheduled, 0));
            assert_eq!(bout.result, None);
        }

        let shown = e.tick(31_000).games.remove(0);
        assert!(!shown.score_pending);
        let card = shown.fight_card.as_ref().unwrap();
        assert_eq!(card.at, Some(2));
        assert!(card.bouts[..2].iter().all(|b| b.result.is_some()));
        let json = serde_json::to_string(&shown).unwrap();
        assert!(
            json.contains("\"fightCard\":{\"promotion\":\"ufc\""),
            "{json}"
        );
        assert!(json.contains("\"phase\":\"in_round\",\"round\":2,\"clockSecs\":194"));
        let football = serde_json::to_string(&engine().tick(0).games[0]).unwrap();
        assert!(!football.contains("fightCard"));
    }

    #[test]
    fn a_moment_is_on_the_snapshot_when_the_screen_has_it() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut late = tile(0, "a");
        late.delay_ms = 30_000;
        e.set_tiles(vec![late], BTreeMap::new());
        let scored = |id: &str| Game {
            away_score: 7,
            ..game(id)
        };
        e.ingest_scoreboard(0, vec![game("a"), game("b")]);
        assert!(e.tick(30_000).moments.is_empty());
        e.ingest_scoreboard(40_000, vec![scored("a"), scored("b")]);
        let logged = |s: &UiSnapshot| -> Vec<GameId> {
            s.moments.iter().map(|m| m.game_id.clone()).collect()
        };
        // Game b is on no tile, so nothing is behind.
        assert_eq!(logged(&e.tick(40_000)), ["b"]);
        assert_eq!(logged(&e.tick(69_000)), ["b"]);
        let snap = e.tick(70_000);
        assert_eq!(logged(&snap), ["b", "a"]);
        assert!(!snap.games.iter().any(|g| g.score_pending));
        // The same list goes on in the engine that replaces this one.
        let mut next = Engine::new(EngineMode::Live, EngineConfig::default());
        next.set_day_log(e.day_log().clone());
        next.ingest_scoreboard(75_000, vec![scored("a"), scored("b")]);
        assert_eq!(next.tick(75_000).moments, snap.moments);
    }

    /// What is read about the ice between two boards (ez-059) is not a moment, and does not move one.
    #[test]
    fn a_power_play_goal_is_one_moment_when_the_stream_has_it() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut late = tile(0, "a");
        late.delay_ms = 30_000;
        e.set_tiles(vec![late], BTreeMap::new());
        let board = |home_score| {
            let mut g = game("a");
            (g.sport, g.period, g.home_score) = (Sport::Hockey, 2, home_score);
            g
        };
        let ice = |away, home| {
            let side = |skaters| crate::model::OnIce {
                skaters,
                goalie: true,
            };
            let (away, home) = (side(away), side(home));
            PlaysUpdate {
                skaters: Some(crate::model::Skaters { away, home }),
                ..Default::default()
            }
        };
        e.ingest_scoreboard(0, vec![board(0)]);
        e.ingest_power_play(20_000, "a", true);
        e.ingest_plays(25_000, "a", ice(3, 5));
        e.ingest_scoreboard(40_000, vec![board(1)]);
        e.ingest_plays(45_000, "a", ice(4, 5));
        e.ingest_power_play(50_000, "a", false);
        e.ingest_plays(55_000, "a", ice(5, 5));
        assert!(e.tick(69_000).moments.is_empty());
        for at in [70_000, 80_000, 90_000] {
            let moments = e.tick(at).moments;
            assert_eq!(moments.len(), 1, "at {at}: {moments:?}");
            assert_eq!((moments[0].at, moments[0].score), (40_000, Some([0, 1])));
        }
    }

    #[test]
    fn the_day_summary_is_on_the_snapshot_after_the_last_final() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let board = |score, status| Game {
            away_score: 7,
            home_score: score,
            period: 4,
            clock_secs: 30,
            status,
            ..game("a")
        };
        e.ingest_scoreboard(0, vec![board(0, GameStatus::InProgress)]);
        e.push_win_prob("a", 0.04);
        assert!(e.tick(1_000).day_summary.is_none());
        e.ingest_scoreboard(60_000, vec![board(8, GameStatus::Final)]);
        assert!(e.tick(60_000).day_summary.is_none());
        let s = e.tick(120_000).day_summary.expect("the day is over");
        assert_eq!((s.finals, s.swings.len()), (1, 1));
        let low = s.swings[0].low.clone().expect("where it stood");
        assert_eq!((low.down, low.win_pct), (7, Some(4)));
    }

    #[test]
    fn a_cards_title_tag_is_for_the_bout_the_screen_is_at() {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let mut late = tile(0, "card");
        late.delay_ms = 30_000;
        e.set_tiles(vec![late], BTreeMap::new());
        let mut feed = card_at(2, BoutPhase::InRound, 2, 194);
        feed.fight_card.as_mut().unwrap().bouts[5].title = true;
        e.ingest_scoreboard(1_000, vec![feed]);
        // Behind the feed the card is still drawn as its main event, which is for the belt.
        let early = e.tick(1_000).games.remove(0);
        assert!(early.score_pending);
        assert_eq!(early.champ_label.as_deref(), Some("TITLE BOUT"));
        // Then it is an undercard bout's two fighters.
        let shown = e.tick(31_000).games.remove(0);
        assert_eq!(shown.fight_card.as_ref().unwrap().at, Some(2));
        assert_eq!(shown.champ_label, None);
    }

    /// The same reads line a football stream up. A fight broadcast also puts up the time of a
    /// finish, so nothing is taken from its clock: not the delay, not the label.
    #[test]
    fn a_clock_on_a_fight_broadcast_sets_no_delay_and_no_label() {
        let watch = |feed: &dyn Fn(u32) -> Game| {
            let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
            let id = feed(0).id;
            e.set_tiles(vec![tile(0, "a"), tile(1, &id)], BTreeMap::new());
            for i in 0..=6 {
                let left = 300 - i * 10;
                e.ingest_scoreboard(u64::from(i) * 10_000, vec![game("a"), feed(left)]);
            }
            let mut last = None;
            for n in 1..=12u32 {
                // What the feed had forty seconds ago.
                let left = 280 - n;
                let clock = format!("{}:{:02}", left / 60, left % 60);
                let words = ["1ST", &clock, "CWT", "0", "IWS", "0"];
                let shown = send_words(&mut e, 60_000 + u64::from(n) * 1_000, &words);
                last = shown.tiles[1].screen_clock.clone();
            }
            (e.tiles[1].delay_ms, last)
        };
        let (delay, clock) = watch(&|left| Game {
            period: 1,
            clock_secs: left,
            ..game("foot")
        });
        assert!((38_000..=42_000).contains(&delay), "{delay}");
        assert!(clock.is_some());
        let round_one = |left| card_at(0, BoutPhase::InRound, 1, left);
        assert_eq!(watch(&round_one), (0, None));
    }

    /// A fight's clock is on the picture only in a round. In the corner, after the finish and on the
    /// walkouts there is none, and none of that is a replay, a studio shot or a lost picture.
    #[test]
    fn a_fight_stream_without_its_clock_is_still_the_fight() {
        // Half a minute with the scorebug up, then half a minute without it.
        let content = |g: Game, network: Option<f32>| {
            let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
            e.set_tiles(vec![tile(0, &g.id)], BTreeMap::new());
            e.ingest_scoreboard(0, vec![g]);
            let mut seen = vec![];
            for s in 0..60u64 {
                let (now, up) = (s * 1_000, s < 30);
                let network = if up { network.map(|_| 1.0) } else { network };
                e.watermark_sample(0, now, MarkRead { tag: None, network });
                e.bug_sample(0, now, up);
                seen.push(e.tick(now).scores[0].content);
            }
            (seen[29], seen[59])
        };
        let live = ContentType::LiveGameplay;
        for (network, soccer) in [
            (Some(1.0), ContentType::HighlightOrReplay),
            (Some(0.0), ContentType::Other),
            (None, ContentType::Unknown),
        ] {
            // Soccer has no commercials in play either, and its scorebug stays up.
            let match_on = Game {
                sport: Sport::Soccer,
                ..game("a")
            };
            assert_eq!(content(match_on, network), (live, soccer), "{network:?}");
            for phase in [BoutPhase::InRound, BoutPhase::BetweenRounds] {
                let card = card_at(2, phase, 2, 120);
                assert_eq!(
                    content(card, network),
                    (live, live),
                    "{network:?} {phase:?}"
                );
            }
        }
    }

    /// A final closes its tile once the picture has left the game (ADR-016). A fight's clock cannot
    /// say that: it goes after every round, and some streams never show one that can be read. What it
    /// can say is that a round is still on.
    #[test]
    fn a_finished_card_dims_its_tile_unless_a_round_is_still_on_the_picture() {
        use crate::breaks::picture::{encode_gray, ScreenWord};
        // The feed has the card final at 60. When the tile is final, for a stream that has the round's
        // clock up until `round_over`.
        let dimmed = |round_over: u32| {
            let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
            let stream = TileSource {
                id: "s0".into(),
                label: "HLS stream URL".into(),
                type_label: "HLS stream URL".into(),
                detail: "stream.example.org".into(),
                kind: SourceKind::StreamUrl {
                    url: "https://stream.example.org/a.m3u8".into(),
                    headers: vec![],
                },
            };
            e.set_tiles(vec![tile(0, "card")], BTreeMap::from([(0, stream)]));
            e.ingest_scoreboard(0, vec![card_at(5, BoutPhase::InRound, 5, 200)]);
            (1..=240u32).find(|s| {
                let now = u64::from(*s) * 1_000;
                if *s == 60 {
                    e.ingest_scoreboard(now, vec![card_at(5, BoutPhase::Over, 5, 0)]);
                }
                // The plate at the top is still. Below it the picture moves.
                let mut gray = vec![40u8; 192 * 108];
                for (i, p) in gray.iter_mut().enumerate().skip(192 * 40) {
                    *p = ((i as u32 * 31 + s * 97) % 200) as u8;
                }
                let left = 290 - s;
                let clock = (*s <= round_over).then(|| ScreenWord {
                    text: format!("{}:{:02}", left / 60, left % 60),
                    x: 0.08,
                    y: 0.04,
                    w: 0.05,
                    h: 0.06,
                });
                e.command(
                    now,
                    Command::ObserveFrame {
                        tile: 0,
                        width: 192,
                        height: 108,
                        gray: encode_gray(&gray),
                        read: Some(clock.into_iter().collect()),
                        ocr: None,
                    },
                );
                e.tick(now).tiles[0].brk.state == BreakState::Final
            })
        };
        assert_eq!(dimmed(0), Some(90), "30 seconds after the feed's final");
        assert_eq!(
            dimmed(150),
            Some(151),
            "a minute and a half behind the feed"
        );
    }

    #[test]
    fn game_view_lists_the_feed_broadcasts() {
        use crate::model::Broadcast;
        let mut e = engine();
        let mut g = e.slate.game("a").unwrap().clone();
        g.broadcasts = vec![
            Broadcast {
                name: "Harbor Network".into(),
            },
            Broadcast {
                name: "Harbor 2".into(),
            },
        ];
        e.tiles[0].delay_ms = 30_000;
        e.ingest_scoreboard(1_000, vec![g]);
        let early = e.tick(1_000);
        let pending = early.games.iter().find(|x| x.id == "a").unwrap();
        assert!(pending.score_pending);
        assert_eq!(
            pending.broadcasts,
            vec!["Harbor Network".to_string(), "Harbor 2".to_string()],
            "a pending score still lists the feed"
        );
        let shown = e.tick(31_000);
        let view = shown.games.iter().find(|x| x.id == "a").unwrap();
        assert!(!view.score_pending);
        assert_eq!(view.broadcasts, pending.broadcasts);
    }

    #[test]
    fn a_ticker_does_not_move_the_delay_when_the_feed_is_not_at_the_stream() {
        use crate::breaks::picture::{encode_gray, ScreenWord};
        use crate::breaks::scorebug::GrayFrame;
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let mut g = game("g");
        g.period = 4;
        g.clock_secs = 500;
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        e.ingest_scoreboard(10_000, vec![g.clone()]);
        g.clock_secs = 490;
        e.ingest_scoreboard(20_000, vec![g]);
        e.tiles[0].delay_ms = 40_000;
        let frame = GrayFrame::filled(192, 108, 40);
        let read = vec![
            ScreenWord {
                text: "CWT 21 IWS 17 4TH 8:42".into(),
                x: 0.02,
                y: 0.04,
                w: 0.4,
                h: 0.06,
            },
            ScreenWord {
                text: "LAK 7 EMB 3 2ND 8:15".into(),
                x: 0.02,
                y: 0.82,
                w: 0.46,
                h: 0.06,
            },
        ];
        e.command(
            30_000,
            Command::ObserveFrame {
                tile: 0,
                width: 192,
                height: 108,
                gray: encode_gray(&frame.pixels),
                read: Some(read),
                ocr: None,
            },
        );
        assert_eq!(e.tiles[0].delay_ms, 40_000);
    }

    #[test]
    fn a_delay_near_the_max_keeps_the_board() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        e.set_tiles(vec![tile(0, "g")], BTreeMap::new());
        let delay = 595_000u64;
        let mut now: Millis = 0;
        let mut score = 0u16;
        while now < 700_000 {
            let mut g = game("g");
            g.away_score = score;
            g.period = 2;
            g.clock_secs = 400;
            e.ingest_scoreboard(now, vec![g]);
            score = score.saturating_add(1);
            now += 14_000 + (now % 4) * 1_000;
        }
        e.tiles[0].delay_ms = delay;
        let mut checks = 0;
        while now < 900_000 {
            let mut g = game("g");
            g.away_score = score;
            g.period = 2;
            g.clock_secs = 400;
            e.ingest_scoreboard(now, vec![g]);
            let shown = board_for_stream(&e.slate, "g", delay, now).expect("board");
            let expected = e.slate.game_as_of("g", now - delay).expect("sample");
            assert_eq!(shown.away_score, expected.away_score);
            score = score.saturating_add(1);
            now += 15_000;
            checks += 1;
        }
        assert!(checks > 0);
        assert!(board_for_stream(&e.slate, "g", delay, delay - 1).is_none());
    }

    #[test]
    fn the_caption_uses_the_score_on_the_stream() {
        let mut e = engine();
        e.tiles[0].delay_ms = 30_000;
        let mut g = e.slate.game("a").unwrap().clone();
        g.away_score = 7;
        e.ingest_scoreboard(31_000, vec![g]);
        let held = e.tick(31_000);
        let cap = held.caption.expect("caption from the board on the stream");
        assert!(
            cap.headline.contains("tied"),
            "live touchdown leaked into {}",
            cap.headline
        );
        let caught = e.tick(61_000);
        let cap = caught.caption.expect("caption after the delay");
        assert!(
            cap.headline.contains("up 7"),
            "delayed score did not arrive in {}",
            cap.headline
        );
    }

    #[test]
    fn resetting_the_scorebug_clears_a_picture_break_only() {
        let mut e = engine();
        e.tick(0);
        e.detector.mark_picture_off(0, 60_000, None);
        assert_eq!(e.detector.state(0), BreakState::Break);
        assert!(e.command(60_000, Command::ResetScorebug { tile: 0 }).ok);
        let s = e.tick(61_000);
        assert_eq!(s.tiles[0].brk.state, BreakState::Live);
        e.detector.bind(1, "b", 70_000);
        e.detector.on_event(
            1,
            &SlateEvent::PeriodEnd {
                at: 70_000,
                game_id: "b".into(),
                period: 1,
            },
            70_000,
        );
        let mid = e.tick(120_000);
        assert_ne!(mid.tiles[1].brk.state, BreakState::Live);
        let cause = e.detector.cause(1);
        assert!(cause.is_some());
        assert!(e.command(120_000, Command::ResetScorebug { tile: 1 }).ok);
        let still = e.tick(121_000);
        assert_eq!(still.tiles[1].brk.state, mid.tiles[1].brk.state);
        assert_eq!(e.detector.cause(1), cause);
    }

    #[test]
    fn audio_commands_say_when_they_do_nothing() {
        let mut e = engine();
        e.tick(0);
        let r = e.command(1_000, Command::SetAudioTile { tile: 1 });
        assert!(!r.ok);
        assert_eq!(
            r.message.as_deref(),
            Some("Director is on · audio follows the featured game")
        );
        assert_eq!(e.tick(1_000).audio_tile, Some(0));
        e.command(2_000, Command::SetDirector { on: false });
        let r = e.command(2_000, Command::SetAudioTile { tile: 200 });
        assert!(!r.ok);
        assert_eq!(r.message.as_deref(), Some("No such tile"));
        assert_eq!(e.audio_tile, Some(0));
    }

    fn card(i: u8) -> crate::news::NewsCard {
        crate::news::NewsCard {
            id: format!("n{i}"),
            source: "ESPN".into(),
            builtin: true,
            headline: "H".repeat(200),
            at: u64::from(i),
            image: None,
            sport: None,
            teams: vec![],
            teams_confident: vec![],
            game_id: None,
            your_team: false,
            on_tile: None,
            also_in: 0,
        }
    }

    #[test]
    fn slots_order_ignores_news() {
        let mut engine = Engine::new(EngineMode::Demo, EngineConfig::default());
        let before = engine.tick(1_000);
        engine.set_news(vec![card(1), card(2)]);
        let after = engine.tick(2_000);
        assert_eq!(
            before.slots.as_ref().map(|s| s.order.clone()),
            after.slots.as_ref().map(|s| s.order.clone())
        );
        assert_eq!(
            before.tiles.iter().map(|t| t.index).collect::<Vec<_>>(),
            after.tiles.iter().map(|t| t.index).collect::<Vec<_>>()
        );
    }

    /// What the pregame summary alone has stays on the page once the game is on.
    #[test]
    fn the_game_page_keeps_the_pregame_part_after_the_start() {
        use crate::data::{espn::EspnAdapter, DataAdapter};
        let board = |state: &str| {
            let body = include_str!("../fixtures/espn/scoreboard-pregame.json")
                .replace("STATUS_SCHEDULED", "")
                .replace("\"state\": \"pre\"", &format!("\"state\": \"{state}\""));
            EspnAdapter::new(true)
                .parse_scoreboard_for(&body, Sport::CollegeFootball)
                .unwrap()
        };
        let summary = |body: &str| {
            crate::detail::parse_game_detail("p1", Sport::CollegeFootball, 0, body).unwrap()
        };
        let pre_body = include_str!("../fixtures/espn/pregame-football.json");
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        assert!(e.game_page("p1", 1_000).is_none());
        e.ingest_scoreboard(1_000, board("pre"));
        // The board alone: records, the line and the sky.
        let page = e.game_page("p1", 1_000).unwrap();
        assert_eq!(page.linescore[0].abbr, "CWT");
        assert!(page.matchup.as_ref().unwrap().form[0].is_empty());
        assert!(
            e.game_page("p3", 1_000).is_none(),
            "a board with none of it"
        );

        e.set_detail(summary(pre_body), 2_000);
        let rev = e.detail_rev();
        let m = e.game_page("p1", 2_000).unwrap().matchup.unwrap();
        assert_eq!(m.form[0].len(), 5);
        // Words from the board, the wind from the summary.
        let w = m.weather.as_ref().unwrap();
        assert_eq!(
            (w.sky.as_deref(), w.gust_mph),
            (Some("Mostly cloudy"), Some(18))
        );

        // Kickoff: the odds leave the board, and the summary drops form and season stats.
        let mut live = board("in");
        for g in &mut live {
            if let Some(b) = g.matchup_info.as_mut() {
                b.line = None;
            }
        }
        e.ingest_scoreboard(3_000, live);
        let mut v: serde_json::Value = serde_json::from_str(pre_body).unwrap();
        v["header"]["competitions"][0]["status"]["type"]["state"] = "in".into();
        for part in ["lastFiveGames", "pickcenter", "leaders"] {
            v[part] = serde_json::Value::Null;
        }
        v["boxscore"]["teams"] = serde_json::json!([]);
        e.set_detail(summary(&v.to_string()), 3_000);
        assert_ne!(e.detail_rev(), rev);
        let m = e.game_page("p1", 3_000).unwrap().matchup.unwrap();
        assert_eq!(m.form[0].len(), 5);
        assert_eq!(m.season_stats.len(), 8);
        assert_eq!(m.season_leaders.len(), 3);
        assert_eq!(m.line.unwrap().spread, Some(6.5), "the pregame line stays");
        // The same body again is not a change.
        let rev = e.detail_rev();
        e.set_detail(summary(&v.to_string()), 4_000);
        assert_eq!(e.detail_rev(), rev);
    }

    #[test]
    fn director_ignores_news_and_detail() {
        let mut plain = engine();
        let mut with = engine();
        let before = plain.tick(1_000);
        let _ = with.tick(1_000);
        with.set_news(vec![card(1)]);
        let detail = crate::detail::parse_game_detail(
            "a",
            crate::model::Sport::CollegeFootball,
            0,
            include_str!("../fixtures/espn/synthetic-empty-boxscore.json"),
        )
        .unwrap();
        with.set_detail(detail, 1_000);
        let left = plain.tick(2_000);
        let right = with.tick(2_000);
        assert_eq!(left.featured, right.featured);
        assert_eq!(left.scores, right.scores);
        assert_eq!(left.slots, right.slots);
        assert_eq!(left.toasts, right.toasts);
        assert_eq!(left.featured, before.featured);
        assert_eq!(right.news.len(), 1);
        assert!(right.news_rev > before.news_rev);
        assert!(right.detail_rev > before.detail_rev);
        assert!(with.detail("a").is_some());
    }

    #[test]
    fn snapshot_news_is_capped() {
        let mut engine = Engine::new(EngineMode::Demo, EngineConfig::default());
        engine.set_news((0..40u8).map(card).collect());
        assert_eq!(engine.tick(0).news.len(), crate::news::SNAPSHOT_HEADLINES);
    }

    #[test]
    fn snapshot_news_bytes_bounded() {
        let mut demo =
            crate::demo::DemoDriver::new(crate::demo::DEMO_SEED, EngineConfig::default());
        let bare = demo.snapshot_at(0);
        let mut empty = bare.clone();
        empty.news.clear();
        let mut full = empty.clone();
        full.news = (0..12u8).map(card).collect();
        let without = serde_json::to_string(&empty).unwrap().len();
        let with = serde_json::to_string(&full).unwrap().len();
        assert!(
            with - without <= 6 * 1024,
            "news added {} bytes",
            with - without
        );
    }
}
