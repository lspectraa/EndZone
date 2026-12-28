//! Commercial-break detector (research §6.6): per tile `LIVE → LIKELY_BREAK → BREAK → LIVE`.
//!
//! 1. **Data prior (every tile, including DRM):** a natural stoppage (kickoff, score/PAT,
//!    change of possession, quarter end, team timeout, the Q2/Q4 2:00 mark) → LIKELY_BREAK. No
//!    snap within ~45 s → BREAK. The next snap in the feed, shifted by the tile's stream delay,
//!    → LIVE. A long gap with no stoppage (injury, review) only ever reaches LIKELY.
//! 2. **Scorebug confirmation (decoded tiles only):** bug missing 3/3 samples while LIKELY →
//!    BREAK (from LIVE it takes a longer streak, because replays hide the bug); bug back 2/2 →
//!    LIVE, usually before the next play reaches the feed. While the bug is visibly on screen
//!    the 45 s data rule doesn't fire.
//! 3. **Boundary hints:** a black frame or silence while LIKELY → BREAK immediately.
//! 4. Low confidence never goes beyond LIKELY (no mute). Countdown seeded from 2:00–3:20 pods
//!    (halftime ~18:00) and reads "Back any moment" instead of going negative.
//! 5. Manual "It's back" (B) and "Not a break" (N) overrides are logged as labelled examples.

mod ink;
pub mod picture;
pub mod scorebug;
mod text;
pub mod watermark;

use crate::data::slate::{Cue, SlateEvent};
use crate::model::{BreakState, DetectionMode, Game, GameStatus, Millis, PlayType, Sport};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Why a tile is (likely) in break.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stoppage {
    Kickoff,
    ScorePat,
    ChangeOfPossession,
    QuarterEnd,
    TeamTimeout,
    TwoMinuteMark,
    Halftime,
    /// Long gap with no recognised stoppage (injury, review).
    Unknown,
    /// Baseball: the third out. Broadcasts go to commercial between halves.
    HalfInning,
    /// Baseball: a new pitcher inside a half-inning (the warm-up is usually a commercial).
    PitchingChange,
    /// Baseball: a call under replay review. The broadcast stays on, so this never mutes.
    Review,
    /// Baseball: play stopped for weather or field conditions.
    WeatherDelay,
    /// College basketball: the first dead ball under a media-timeout mark (16, 12, 8, 4 minutes
    /// left in a half).
    MediaTimeout,
    /// MMA: one bout of a card is over and the next one has not opened.
    BetweenBouts,
}

impl Stoppage {
    /// Plain-words cause shown in the chip.
    pub fn words(self) -> &'static str {
        match self {
            Stoppage::Kickoff => "kickoff",
            Stoppage::ScorePat => "score + PAT · kickoff next",
            Stoppage::ChangeOfPossession => "change of possession",
            Stoppage::QuarterEnd => "end of quarter",
            Stoppage::TeamTimeout => "team timeout",
            Stoppage::TwoMinuteMark => "2:00 mark",
            Stoppage::Halftime => "halftime",
            Stoppage::Unknown => "no TV-timeout pattern",
            Stoppage::HalfInning => "end of half-inning",
            Stoppage::PitchingChange => "pitching change",
            Stoppage::Review => "replay review",
            Stoppage::WeatherDelay => "weather delay",
            Stoppage::MediaTimeout => "media timeout",
            Stoppage::BetweenBouts => "between bouts",
        }
    }

    /// The game stays on the air through this stoppage (a review shows the replays), so a
    /// featured tile may hold through it even without a scorebug, and it never mutes.
    pub fn on_air(self) -> bool {
        self == Stoppage::Review
    }

    /// A data-only tile may become a break on the clock alone after this stoppage.
    fn mutes_on_data_alone(self) -> bool {
        !matches!(self, Stoppage::Unknown | Stoppage::Review)
    }

    /// How long a data-only tile waits with no play before calling the break. The half-inning
    /// commercial starts right after the third out, so it waits less.
    fn break_after_ms(self, cfg: &BreakConfig) -> u64 {
        match self {
            Stoppage::HalfInning => cfg.half_inning_break_ms.min(cfg.no_snap_to_break_ms),
            _ => cfg.no_snap_to_break_ms,
        }
    }

    /// Prior probability that a media timeout follows.
    pub fn prior(self) -> f32 {
        match self {
            Stoppage::TwoMinuteMark => 0.95,
            Stoppage::Halftime => 1.0,
            Stoppage::QuarterEnd => 0.85,
            Stoppage::ScorePat => 0.8,
            Stoppage::Kickoff => 0.7,
            Stoppage::TeamTimeout => 0.5,
            Stoppage::ChangeOfPossession => 0.45,
            Stoppage::Unknown => 0.38,
            Stoppage::HalfInning => 0.95,
            Stoppage::PitchingChange => 0.8,
            Stoppage::Review => 0.3,
            Stoppage::WeatherDelay | Stoppage::BetweenBouts => 1.0,
            Stoppage::MediaTimeout => 0.9,
        }
    }

    /// Typical pod length, ms (2:00–3:20; halftime ~18:00). Between two bouts it is the median of
    /// the 2026 UFC cards, and half of them are more than four minutes off it, so the tile does not
    /// count down from it.
    pub fn pod_ms(self) -> u64 {
        match self {
            Stoppage::Halftime => 18 * 60_000,
            Stoppage::QuarterEnd => 165_000,
            Stoppage::ScorePat | Stoppage::TwoMinuteMark | Stoppage::MediaTimeout => 150_000,
            Stoppage::HalfInning => 135_000,
            Stoppage::PitchingChange => 125_000,
            Stoppage::Review => 90_000,
            Stoppage::WeatherDelay => 30 * 60_000,
            Stoppage::BetweenBouts => 17 * 60_000,
            _ => 120_000,
        }
    }
}

/// The word for "the next play" in chips and evidence: a snap, a pitch, or a play.
fn pace(sport: Sport) -> &'static str {
    if sport.is_football() {
        "snap"
    } else if sport.is_baseball() {
        "pitch"
    } else {
        "play"
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakConfig {
    /// LIKELY → BREAK after this long without a snap, on data-only tiles.
    pub no_snap_to_break_ms: u64,
    /// Minimum confidence to enter BREAK (and mute).
    pub mute_confidence: f32,
    /// Bug-missing samples needed while LIKELY.
    pub bug_missing_likely: u8,
    /// Bug-missing samples needed while LIKELY from a weak stoppage (break prior below
    /// [`WEAK_PRIOR`]: change of possession, team timeout, unknown gap). Replays after a punt or
    /// a turnover hide the bug for 3–6 s; this keeps them from muting the tile.
    #[serde(default = "default_bug_missing_weak")]
    pub bug_missing_weak: u8,
    /// Bug-missing samples needed while LIVE (replays hide the bug briefly).
    pub bug_missing_live: u8,
    /// Bug-present samples needed to call it back.
    pub bug_back: u8,
    /// After a touchdown, wait this long for the try before treating it as score + PAT.
    pub try_wait_ms: u64,
    /// Baseball: a pitching change inside a half-inning is a likely commercial. Off keeps the
    /// tile live through the warm-up.
    #[serde(default = "default_true")]
    pub pitching_change_breaks: bool,
    /// Baseball: a data-only tile calls the half-inning break after this long with no pitch.
    #[serde(default = "default_half_inning_break_ms")]
    pub half_inning_break_ms: u64,
    /// How often a decoded stream's picture is checked for a commercial (scorebug, black frame)
    /// and the shell re-runs the detector (Settings → "Commercial check"). Faster costs CPU;
    /// slower notices a commercial later, since a break is confirmed by a count of samples.
    #[serde(default = "default_check_interval_ms")]
    pub check_interval_ms: u64,
    /// A frame with no scorebug but the learned network mark counts as a highlight (not a
    /// missing scorebug) for this long after the scorebug was last on screen. Some channels keep
    /// the mark through non-game segments (SPEC §2.3), so past this the miss counts again.
    #[serde(default = "default_network_highlight_max_ms")]
    pub network_highlight_max_ms: u64,
}

fn default_network_highlight_max_ms() -> u64 {
    BreakConfig::default().network_highlight_max_ms
}

fn default_check_interval_ms() -> u64 {
    BreakConfig::CHECK_INTERVAL.default
}

impl BreakConfig {
    /// Settings bounds for [`BreakConfig::check_interval_ms`]. The default is the 1 s frame
    /// sampler and shell tick the app has always used.
    pub const CHECK_INTERVAL: crate::model::MsBounds = crate::model::MsBounds {
        min: 250,
        max: 5_000,
        default: 1_000,
    };
}

fn default_true() -> bool {
    true
}

fn default_half_inning_break_ms() -> u64 {
    BreakConfig::default().half_inning_break_ms
}

impl Default for BreakConfig {
    fn default() -> Self {
        Self {
            no_snap_to_break_ms: 45_000,
            mute_confidence: 0.6,
            bug_missing_likely: 3,
            bug_missing_weak: 7,
            bug_missing_live: 8,
            bug_back: 2,
            try_wait_ms: 75_000,
            pitching_change_breaks: true,
            half_inning_break_ms: 20_000,
            check_interval_ms: Self::CHECK_INTERVAL.default,
            network_highlight_max_ms: 30_000,
        }
    }
}

/// Stoppages with a break prior below this are "weak" (see [`BreakConfig::bug_missing_weak`]).
pub const WEAK_PRIOR: f32 = 0.75;

/// After the viewer marks a game back, ignore new "it's away" evidence for this long.
const BACK_GRACE_MS: Millis = 10_000;

/// Extra wait on top of the stream delay before an intermission, a halftime, or a
/// final dims the tile. The clock estimate can be a few seconds short.
pub const PERIOD_BUFFER_MS: Millis = 30_000;

fn stream_hold(delay_ms: u64) -> u64 {
    delay_ms.saturating_add(PERIOD_BUFFER_MS)
}

/// Stay live this long after the try is in the feed, so the kick is on screen
/// before a commercial is called. The feed often records it during the score.
const AFTER_PAT_MS: Millis = 20_000;

/// A confirmed stoppage becomes a halftime, an intermission, or a commercial.
/// Football quarter ends are commercials: the scorebug coming back ends them.
/// Hockey and basketball period breaks stay intermissions.
fn confirmed_state(cause: Option<Stoppage>, sport: Sport) -> BreakState {
    match cause {
        Some(Stoppage::Halftime) => BreakState::Halftime,
        Some(Stoppage::WeatherDelay) => BreakState::Delay,
        Some(Stoppage::QuarterEnd) if !sport.is_football() => BreakState::Intermission,
        _ => BreakState::Break,
    }
}

/// States a snap or a returning scorebug can bring back to live. Final stays final.
fn can_return(state: BreakState) -> bool {
    matches!(
        state,
        BreakState::Break | BreakState::Halftime | BreakState::Intermission | BreakState::Delay
    )
}

fn default_bug_missing_weak() -> u8 {
    BreakConfig::default().bug_missing_weak
}

/// Boundary hint from audio/video analysis.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Hint {
    BlackFrame,
    Silence,
}

/// What on a frame without the scorebug says the broadcast is showing its own highlight or
/// replay (ADR-011 update, 2026-12-05).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HighlightCue {
    /// A REPLAY or HIGHLIGHT tag (on this frame, or the watermark reader's settled state).
    pub tag: bool,
    /// The network mark learned while the scorebug was up (on this frame, or settled).
    pub mark: bool,
    /// Both were read on this very frame. Only that can end a commercial: the settled state
    /// lags, so a promo's tag a second ago plus the mark now is not a replay.
    pub on_frame: bool,
}

impl HighlightCue {
    pub fn any(self) -> bool {
        self.tag || self.mark
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LabelKind {
    /// User pressed "It's back" (B).
    ItsBack,
    /// User pressed "Not a break" (N).
    NotABreak,
    /// A snap arrived while LIKELY: the detector cleared its own false positive.
    AutoClearedBySnap,
}

/// A labelled example for the replay/eval harness.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelledExample {
    pub at: Millis,
    pub tile: u8,
    pub game_id: String,
    pub kind: LabelKind,
    pub state_before: BreakState,
    pub cause: Option<Stoppage>,
    pub confidence: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    pub at: Millis,
    pub tile: u8,
    pub game_id: String,
    pub from: BreakState,
    pub to: BreakState,
    pub cause: Option<Stoppage>,
    pub confidence: f32,
    pub evidence: String,
}

/// What the UI shows for a tile's break state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileBreakView {
    pub state: BreakState,
    pub since: Millis,
    pub confidence: f32,
    pub cause: Option<Stoppage>,
    /// Plain words, e.g. "94% sure · scorebug gone 3/3 · no snap 47s".
    pub evidence: String,
    /// LIKELY chip text, e.g. "Likely break · kickoff · no snap 12s".
    pub chip: String,
    /// "Back in ~2:08" / "Back any moment" while in BREAK.
    pub countdown: Option<String>,
    /// Milliseconds until the estimated return (negative once overdue).
    pub countdown_ms: Option<i64>,
    pub muted: bool,
    pub halftime: bool,
    pub mode: DetectionMode,
    /// Short-lived "Back · scorebug back 2/2" flash text after returning.
    pub back_flash: Option<String>,
}

impl TileBreakView {
    /// Live and unmuted. A linear channel uses this: the network mark is learned only
    /// while a scorebug is up, and a channel has no scorebug, so a missing bug is not a commercial.
    pub fn on_air(mode: DetectionMode) -> Self {
        Self {
            state: BreakState::Live,
            since: 0,
            confidence: 0.0,
            cause: None,
            evidence: String::new(),
            chip: String::new(),
            countdown: None,
            countdown_ms: None,
            muted: false,
            halftime: false,
            mode,
            back_flash: None,
        }
    }
}

#[derive(Debug, Clone)]
struct Fsm {
    game_id: String,
    state: BreakState,
    since: Millis,
    cause: Option<Stoppage>,
    stoppage_at: Millis,
    confidence: f32,
    evidence_extra: Vec<String>,
    last_snap: Option<Millis>,
    /// Snap seen in the feed while in BREAK: go LIVE at this time (delay-shifted).
    pending_live_at: Option<Millis>,
    pending_live_why: String,
    /// The play that ended the break is itself a stoppage (e.g. kickoff).
    pending_stoppage: Option<Stoppage>,
    /// Touchdown time. The try has not been seen yet, so this stays live.
    awaiting_try_since: Option<Millis>,
    /// When a score-and-PAT may become a likely break. Set only after the try.
    score_pat_at: Option<Millis>,
    bug_missing: u8,
    bug_present: u8,
    bug_active: bool,
    /// Picture samples still required before the director may cut here, after a commercial.
    /// The sample that ends the commercial is the first check; one more sample that still
    /// shows the game clears it. A false return (an ad that looked like the scorebug) does
    /// not get featured.
    return_checks_owed: u8,
    /// When the last scorebug or highlight sample arrived (the return-check time bound).
    last_sample_at: Option<Millis>,
    /// The picture confirmed the game graphic left, so a feed update cannot bring it back.
    picture_off: bool,
    /// The last picture sample was a highlight (no scorebug, a tag or the network mark).
    on_highlight: bool,
    /// When the scorebug was last on screen.
    last_bug_at: Option<Millis>,
    /// Samples in a row, during a commercial, with a highlight tag and the network mark.
    highlight_back: u8,
    last_clock: Option<(u8, u32)>,
    back_flash: Option<(Millis, String)>,
    /// "It's back" holds the tile live until this time.
    grace_until: Millis,
    sport: Sport,
    /// Period break (halftime / intermission) waits until the stream delay has elapsed.
    pending_status_at: Option<Millis>,
    pending_status: Option<GameStatus>,
}

impl Fsm {
    fn new(game_id: &str, now: Millis) -> Self {
        Self {
            game_id: game_id.to_string(),
            state: BreakState::Live,
            since: now,
            cause: None,
            stoppage_at: now,
            confidence: 0.0,
            evidence_extra: vec![],
            last_snap: None,
            pending_live_at: None,
            pending_live_why: String::new(),
            pending_stoppage: None,
            awaiting_try_since: None,
            score_pat_at: None,
            bug_missing: 0,
            bug_present: 0,
            bug_active: false,
            return_checks_owed: 0,
            last_sample_at: None,
            picture_off: false,
            on_highlight: false,
            last_bug_at: None,
            highlight_back: 0,
            last_clock: None,
            back_flash: None,
            grace_until: 0,
            sport: Sport::CollegeFootball,
            pending_status_at: None,
            pending_status: None,
        }
    }
}

impl Fsm {
    /// See [`BreakDetector::bug_on_screen`].
    fn bug_on_screen(&self, cfg: &BreakConfig) -> bool {
        self.bug_active && !self.on_highlight && self.bug_missing < self.bug_missing_needed(cfg)
    }

    /// Bug-missing samples that confirm a break while LIKELY.
    fn bug_missing_needed(&self, cfg: &BreakConfig) -> u8 {
        if self.cause.is_some_and(|c| c.prior() < WEAK_PRIOR) {
            cfg.bug_missing_weak.max(cfg.bug_missing_likely)
        } else {
            cfg.bug_missing_likely
        }
    }
}

const FLASH_MS: Millis = 2_500;

/// A return still owed its picture check counts as confirmed once this many of the tile's
/// sample intervals pass with no picture sample: the frames stopped, so no check is coming
/// (Nov 28 audit, E3).
const RETURN_CHECK_WAIT_INTERVALS: u64 = 3;

/// A picture sample this many sampling intervals after the tile's last one (and at least
/// [`PICTURE_GAP_MIN_MS`]) comes after a gap: the window was hidden or minimized, the machine
/// slept, or the player stalled. The scorebug counts start over on it (ez-006). A sample or two
/// skipped while a text read is busy is well inside this.
pub const PICTURE_GAP_INTERVALS: u64 = 6;
/// See [`PICTURE_GAP_INTERVALS`].
pub const PICTURE_GAP_MIN_MS: u64 = 10_000;

#[derive(Debug, Clone, Default)]
pub struct BreakDetector {
    pub cfg: BreakConfig,
    tiles: BTreeMap<u8, Fsm>,
    /// Tiles whose stream has commercial detection off: the user's toggle (`breaks_off`) or a
    /// linear channel ([`BreakDetector::set_commercials_off`]). Kept apart from the per-game
    /// record, so a rebind to another game does not turn detection back on.
    commercials_off: BTreeSet<u8>,
    /// Tiles sampled less often than `check_interval_ms` (ranked sampling, `director::sampling`)
    /// and their interval ([`BreakDetector::set_sample_interval`]).
    sample_ms: BTreeMap<u8, Millis>,
    transitions: Vec<Transition>,
    labels: Vec<LabelledExample>,
}

fn fmt_mmss(ms: u64) -> String {
    let s = ms.div_ceil(1000);
    format!("{}:{:02}", s / 60, s % 60)
}

impl BreakDetector {
    pub fn new(cfg: BreakConfig) -> Self {
        Self {
            cfg,
            ..Default::default()
        }
    }

    pub fn transitions(&self) -> &[Transition] {
        &self.transitions
    }

    pub fn labels(&self) -> &[LabelledExample] {
        &self.labels
    }

    pub fn state(&self, tile: u8) -> BreakState {
        self.tiles.get(&tile).map_or(BreakState::Live, |f| f.state)
    }

    /// The stoppage behind the tile's current LIKELY_BREAK/BREAK (None when live).
    pub fn cause(&self, tile: u8) -> Option<Stoppage> {
        self.tiles
            .get(&tile)
            .filter(|f| f.state != BreakState::Live)
            .and_then(|f| f.cause)
    }

    /// A decoded tile that just left a commercial is not ready to be featured until the next
    /// picture sample still shows the game. Every other tile is ready.
    pub fn return_confirmed(&self, tile: u8) -> bool {
        self.tiles
            .get(&tile)
            .is_none_or(|f| f.return_checks_owed == 0)
    }

    /// The tile is sampled for a scorebug and the bug has not been confirmed gone (fewer than
    /// `bug_missing_likely` misses in a row), so the stream is still showing the game. A replay
    /// hiding the bug for a second or two doesn't flip this; a real cut to commercial does, and
    /// takes the tile to BREAK at the same moment. A sample the engine called a highlight
    /// ([`BreakDetector::on_highlight_sample`]) turns it off until the scorebug is back, so the
    /// director scores the highlight, not live play.
    pub fn bug_on_screen(&self, tile: u8) -> bool {
        self.tiles
            .get(&tile)
            .is_some_and(|f| f.bug_on_screen(&self.cfg))
    }

    pub fn since(&self, tile: u8) -> Millis {
        self.tiles.get(&tile).map_or(0, |f| f.since)
    }

    /// Bind a tile to a game (resets state if the game changed).
    pub fn bind(&mut self, tile: u8, game_id: &str, now: Millis) {
        let reset = self.tiles.get(&tile).is_none_or(|f| f.game_id != game_id);
        if reset {
            self.tiles.insert(tile, Fsm::new(game_id, now));
        }
    }

    pub fn unbind(&mut self, tile: u8) {
        self.tiles.remove(&tile);
    }

    /// Drop a commercial call. Halftime, intermission, a delay and the final stay.
    pub fn release_commercial(&mut self, tile: u8, now: Millis) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        if !matches!(f.state, BreakState::Break | BreakState::LikelyBreak) {
            return;
        }
        f.state = BreakState::Live;
        f.since = now;
        f.cause = None;
        f.confidence = 0.0;
        f.picture_off = false;
        f.bug_missing = 0;
        f.return_checks_owed = 0;
        f.evidence_extra.clear();
        f.pending_live_at = None;
        f.pending_stoppage = None;
        // A highlight read during the dropped call is not carried into live play.
        f.on_highlight = false;
        f.highlight_back = 0;
    }

    /// Commercial detection on or off for the stream on `tile`: the user's toggle (`breaks_off`)
    /// or a linear channel. The engine sets it before the detector reads anything for the tile.
    ///
    /// While it is off nothing calls a commercial or a likely break there. Scorebug, highlight
    /// and picture-off samples and black-frame or silence hints are ignored, and a stoppage in
    /// the feed leaves the tile live. Halftime, intermission, a delay and the final still apply.
    /// Turning it off drops a commercial call ([`BreakDetector::release_commercial`]). A change
    /// either way starts the picture evidence over: a miss run, a highlight or a return still
    /// being checked from before the change does not carry across it.
    pub fn set_commercials_off(&mut self, tile: u8, off: bool, now: Millis) {
        let changed = if off {
            self.commercials_off.insert(tile)
        } else {
            self.commercials_off.remove(&tile)
        };
        if !changed {
            return;
        }
        if off {
            self.release_commercial(tile, now);
        }
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.bug_missing = 0;
            f.bug_present = 0;
            f.picture_off = false;
            f.on_highlight = false;
            f.highlight_back = 0;
            f.return_checks_owed = 0;
        }
    }

    /// Commercial detection is off for this tile ([`BreakDetector::set_commercials_off`]).
    pub fn commercials_off(&self, tile: u8) -> bool {
        self.commercials_off.contains(&tile)
    }

    /// The sport of the game on `tile`. The engine sets it when it binds the tile, so the rules
    /// below hold from the first event or picture sample, before the first tick.
    pub fn set_sport(&mut self, tile: u8, sport: Sport) {
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.sport = sport;
        }
    }

    /// Nothing may call a commercial or a likely break on `tile`: detection is off for its
    /// stream, or its sport takes no commercials while the game is on (soccer,
    /// [`Sport::in_play_commercials`]). Halftime, intermission, a delay and the final still
    /// apply. Unlike detection off, a soccer tile still reads its scorebug, so a replay is still
    /// scored as a highlight; a run of misses just never becomes a commercial.
    fn no_commercials(&self, tile: u8) -> bool {
        self.commercials_off.contains(&tile)
            || self
                .tiles
                .get(&tile)
                .is_some_and(|f| !f.sport.in_play_commercials())
    }

    fn set(
        &mut self,
        tile: u8,
        at: Millis,
        to: BreakState,
        cause: Option<Stoppage>,
        conf: f32,
        ev: String,
    ) {
        // The last line for a tile with commercial detection off, or a sport with no
        // commercials in play: no path calls a commercial.
        if self.no_commercials(tile) && matches!(to, BreakState::LikelyBreak | BreakState::Break) {
            return;
        }
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        let from = f.state;
        if from.game_off() && to == BreakState::Live {
            f.back_flash = Some((at, format!("Back · {ev}")));
        }
        if from != to {
            if to != BreakState::Live {
                f.return_checks_owed = 0;
            } else if from == BreakState::Break && f.bug_active {
                // The picture check that ended the commercial is not enough to feature
                // the game. The next check has to still show it.
                f.return_checks_owed = 1;
            } else {
                f.return_checks_owed = 0;
            }
        }
        f.state = to;
        f.since = at;
        f.cause = cause;
        f.confidence = conf;
        if !can_return(to) {
            f.pending_live_at = None;
            f.pending_stoppage = None;
        }
        if to == BreakState::Live {
            f.evidence_extra.clear();
            f.picture_off = false;
        }
        if from != to {
            self.transitions.push(Transition {
                at,
                tile,
                game_id: f.game_id.clone(),
                from,
                to,
                cause,
                confidence: conf,
                evidence: ev,
            });
            let extra = self.transitions.len().saturating_sub(400);
            if extra > 0 {
                self.transitions.drain(0..extra);
            }
        }
    }

    fn remember_label(&mut self, ex: LabelledExample) {
        self.labels.push(ex);
        let extra = self.labels.len().saturating_sub(200);
        if extra > 0 {
            self.labels.drain(0..extra);
        }
    }

    fn in_grace(&self, tile: u8, at: Millis) -> bool {
        self.tiles.get(&tile).is_some_and(|f| at < f.grace_until)
    }

    fn enter_likely(&mut self, tile: u8, at: Millis, cause: Stoppage) {
        if self.in_grace(tile, at) {
            return;
        }
        // Commercial detection is off, or the sport has no commercials in play: a stoppage
        // leaves the tile live. Halftime still applies.
        if cause != Stoppage::Halftime && self.no_commercials(tile) {
            return;
        }
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        if f.state.game_off() {
            return;
        }
        // A stronger cause replaces a weaker one; the stoppage clock restarts.
        let keep = f.state == BreakState::LikelyBreak
            && f.cause.is_some_and(|c| c.prior() >= cause.prior());
        if keep {
            return;
        }
        f.stoppage_at = at;
        f.evidence_extra.clear();
        f.bug_missing = 0;
        let conf = cause.prior() * 0.75;
        if cause == Stoppage::Halftime {
            self.set(
                tile,
                at,
                BreakState::Halftime,
                Some(cause),
                1.0,
                "data feed: End of Half".into(),
            );
            return;
        }
        self.set(
            tile,
            at,
            BreakState::LikelyBreak,
            Some(cause),
            conf,
            cause.words().into(),
        );
    }

    fn snap(&mut self, tile: u8, at: Millis, delay_ms: u64, also_stoppage: Option<Stoppage>) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        f.last_snap = Some(f.last_snap.map_or(at, |s| s.max(at)));
        // A decoded tile that has already lost the scorebug is still in the break.
        // The feed's next play is ahead of that picture, so it does not clear the tile.
        let picture_holding = f.bug_active && (f.picture_off || f.bug_missing > 0);
        match f.state {
            BreakState::Live => {
                if let Some(s) = also_stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            BreakState::LikelyBreak if picture_holding => {}
            BreakState::LikelyBreak => {
                let (cause, conf) = (f.cause, f.confidence);
                let game_id = f.game_id.clone();
                let words = format!("{} detected · not a break", pace(f.sport));
                self.remember_label(LabelledExample {
                    at,
                    tile,
                    game_id,
                    kind: LabelKind::AutoClearedBySnap,
                    state_before: BreakState::LikelyBreak,
                    cause,
                    confidence: conf,
                });
                self.set(tile, at, BreakState::Live, None, 1.0, words);
                if let Some(s) = also_stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            BreakState::Break
            | BreakState::Halftime
            | BreakState::Intermission
            | BreakState::Delay => {
                // The earliest snap after the pause decides the return. A final does not.
                if f.pending_live_at.is_none() {
                    f.pending_live_at = Some(at + delay_ms);
                    f.pending_live_why = format!("next {} in feed", pace(f.sport));
                    f.pending_stoppage = also_stoppage;
                }
            }
            BreakState::Final => {}
        }
    }

    fn waiting_for_pat(&self, tile: u8) -> bool {
        self.tiles
            .get(&tile)
            .is_some_and(|f| f.awaiting_try_since.is_some() || f.score_pat_at.is_some())
    }

    /// A touchdown. Stay live through the celebration and the try.
    fn note_touchdown(&mut self, tile: u8, at: Millis) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        if f.score_pat_at.is_none() {
            f.awaiting_try_since.get_or_insert(at);
        }
    }

    /// The try is in the feed. A commercial waits until the kick can be on screen,
    /// and at least [`BreakConfig::try_wait_ms`] after the touchdown when the feed
    /// posted the try early.
    fn note_pat(&mut self, tile: u8, at: Millis, delay_ms: u64) {
        let try_wait = self.cfg.try_wait_ms;
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        let when = match f.awaiting_try_since {
            Some(td) => td
                .saturating_add(try_wait)
                .max(at.saturating_add(AFTER_PAT_MS)),
            None => at.saturating_add(AFTER_PAT_MS),
        }
        .saturating_add(delay_ms);
        f.score_pat_at = Some(when);
        f.awaiting_try_since = None;
    }

    /// Test shorthand: feed a slate event as a college football game. Live code always passes
    /// the game's sport through [`Self::on_event_for`].
    #[cfg(test)]
    pub fn on_event(&mut self, tile: u8, ev: &SlateEvent, delay_ms: u64) {
        self.on_event_for(tile, ev, delay_ms, Sport::CollegeFootball);
    }

    /// Feed a slate event, using `sport` so a hockey intermission isn't called halftime.
    pub fn on_event_for(&mut self, tile: u8, ev: &SlateEvent, delay_ms: u64, sport: Sport) {
        let Some(f) = self.tiles.get(&tile) else {
            return;
        };
        if ev.game_id() != f.game_id {
            return;
        }
        match ev {
            SlateEvent::Play { at, play } => {
                let at = *at;
                let waiting_pat = self.waiting_for_pat(tile);
                if play.play_type == PlayType::Touchdown {
                    self.note_touchdown(tile, at);
                } else if matches!(play.play_type, PlayType::ExtraPoint | PlayType::TwoPoint) {
                    self.note_pat(tile, at, delay_ms);
                }
                let stoppage = match play.play_type {
                    // The kickoff after a score is still the try's broadcast. The
                    // scheduled score-and-PAT owns that commercial.
                    PlayType::Kickoff if waiting_pat => None,
                    PlayType::Kickoff => Some(Stoppage::Kickoff),
                    // The try itself is not the commercial. `note_pat` schedules it
                    // for after the kick has had time to air.
                    PlayType::ExtraPoint | PlayType::TwoPoint | PlayType::Touchdown => None,
                    PlayType::FieldGoalGood | PlayType::Safety => Some(Stoppage::ScorePat),
                    PlayType::Punt | PlayType::Turnover | PlayType::FieldGoalMissed => {
                        Some(Stoppage::ChangeOfPossession)
                    }
                    PlayType::Timeout => Some(Stoppage::TeamTimeout),
                    PlayType::EndPeriod => Some(Stoppage::QuarterEnd),
                    PlayType::EndHalf => Some(Stoppage::Halftime),
                    _ if play.change_of_possession && play.play_type != PlayType::Touchdown => {
                        Some(Stoppage::ChangeOfPossession)
                    }
                    _ => None,
                };
                if play.play_type.is_snap() {
                    self.snap(tile, at, delay_ms, stoppage);
                } else if let Some(s) = stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            SlateEvent::ScoreboardSnap { at, .. } => {
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.sport = sport;
                }
                self.snap(tile, *at, delay_ms, None)
            }
            SlateEvent::Cue { at, cue, .. } => {
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.sport = sport;
                }
                match cue {
                    Cue::HalfInningEnd => self.enter_likely(tile, *at, Stoppage::HalfInning),
                    Cue::PitchingChange if self.cfg.pitching_change_breaks => {
                        self.enter_likely(tile, *at, Stoppage::PitchingChange)
                    }
                    Cue::Review => self.enter_likely(tile, *at, Stoppage::Review),
                    // A mound visit is half a minute on the air: not a break.
                    Cue::PitchingChange | Cue::MoundVisit => {}
                    Cue::MediaTimeout => self.enter_likely(tile, *at, Stoppage::MediaTimeout),
                }
            }
            SlateEvent::Score { .. } if sport.is_baseball() => {
                // A run is not a commercial. The pitch snap that carries it keeps the tile
                // live; the half-inning cue owns the break.
            }
            SlateEvent::Score { at, points, .. } => {
                // 6 is a touchdown. 7 or 8 is a touchdown with the try already
                // folded into the score. Either way the kick is still ahead on
                // the broadcast, so this stays live until the try window ends.
                let awaiting = self.waiting_for_pat(tile);
                if *points == 6 || *points == 7 || *points == 8 {
                    self.note_touchdown(tile, *at);
                } else if *points == 1 || (*points == 2 && awaiting) {
                    self.note_pat(tile, *at, delay_ms);
                } else {
                    self.enter_likely(tile, *at, Stoppage::ScorePat);
                }
            }
            SlateEvent::PeriodEnd { at, period, .. } => {
                // Football and basketball break at the middle of regulation. Hockey's three
                // periods are intermissions, not a halftime and not a commercial.
                let mid = sport.periods() / 2;
                if sport.is_baseball() || sport == Sport::Mma {
                    // A new inning number comes after the half-inning cue that already
                    // started the break. Inning 4 is not a halftime. The minute between two
                    // rounds of a fight is on the air.
                } else if sport == Sport::Hockey {
                    // The feed is ahead of the stream. Wait out the delay, plus a buffer.
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.sport = sport;
                        f.pending_status_at = Some(at.saturating_add(stream_hold(delay_ms)));
                        f.pending_status = Some(GameStatus::Intermission);
                    }
                } else if mid > 0 && *period == mid {
                    self.enter_likely(tile, *at, Stoppage::Halftime);
                } else {
                    self.enter_likely(tile, *at, Stoppage::QuarterEnd);
                }
            }
            SlateEvent::Status { at, status, .. } => {
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.sport = sport;
                }
                if matches!(*status, GameStatus::Halftime | GameStatus::Intermission) {
                    // Always wait the stream delay plus the safety buffer, so the
                    // picture can reach the break before the tile dims.
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.pending_status_at = Some(at.saturating_add(stream_hold(delay_ms)));
                        f.pending_status = Some(*status);
                    }
                } else if *status == GameStatus::Delayed {
                    if delay_ms > 0 {
                        if let Some(f) = self.tiles.get_mut(&tile) {
                            f.pending_status_at = Some(at.saturating_add(delay_ms));
                            f.pending_status = Some(GameStatus::Delayed);
                        }
                    } else {
                        self.enter_delay(tile, *at);
                    }
                } else if *status == GameStatus::Final {
                    // Same wait as an intermission: the stream delay, plus 30 seconds.
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.pending_status_at = Some(at.saturating_add(stream_hold(delay_ms)));
                        f.pending_status = Some(GameStatus::Final);
                    }
                } else if *status == GameStatus::Postponed {
                    self.enter_final(tile, *at, "data feed: postponed");
                } else if *status == GameStatus::InProgress {
                    // The next period is in the feed. Wait out the stream delay before
                    // brightening; the picture confirms a commercial sooner than this.
                    let off = matches!(
                        self.state(tile),
                        BreakState::Intermission | BreakState::Halftime | BreakState::Delay
                    );
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        // The next bout can open while a far-behind stream is still short of the
                        // gap before it. The gap comes first, then this.
                        let ahead = sport == Sport::Mma
                            && f.pending_status == Some(GameStatus::Intermission);
                        if (off || ahead) && f.pending_live_at.is_none() {
                            f.pending_live_at = Some(*at + delay_ms);
                            f.pending_live_why = match sport {
                                Sport::Mma => "next bout in feed".into(),
                                _ => "next period in feed".into(),
                            };
                        }
                    }
                }
            }
        }
    }

    /// How often the tile's picture is sampled now (the engine's ranked sampling). Time bounds
    /// counted in sample intervals (the return check's wait) use the tile's own interval, so a
    /// tile sampled at half rate is not given half the samples' slack (ez-006).
    pub fn set_sample_interval(&mut self, tile: u8, every_ms: Millis) {
        if every_ms > self.cfg.check_interval_ms {
            self.sample_ms.insert(tile, every_ms);
        } else {
            self.sample_ms.remove(&tile);
        }
    }

    /// The tile's picture sample interval: never shorter than `check_interval_ms`.
    fn sample_interval(&self, tile: u8) -> Millis {
        self.sample_ms
            .get(&tile)
            .copied()
            .unwrap_or(0)
            .max(self.cfg.check_interval_ms)
    }

    /// The picture samples stopped for a while and are coming back (ez-006): the scorebug
    /// counts start over, so a break call needs `bug_missing_*` fresh misses and a return needs
    /// `bug_back` fresh samples, not counts left from before the gap. The state stays: a tile in
    /// a commercial stays in it until the picture shows the game again.
    pub fn restart_picture(&mut self, tile: u8) {
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.bug_missing = 0;
            f.bug_present = 0;
            f.highlight_back = 0;
            f.on_highlight = false;
        }
    }

    /// Scorebug sample (decoded tiles only; ignored for data-only tiles by the caller).
    pub fn on_bug_sample(&mut self, tile: u8, at: Millis, present: bool) {
        if self.in_grace(tile, at) || self.commercials_off.contains(&tile) {
            return;
        }
        let cfg = self.cfg.clone();
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        f.bug_active = true;
        f.last_sample_at = Some(at);
        f.on_highlight = false;
        f.highlight_back = 0;
        if present {
            f.bug_present = f.bug_present.saturating_add(1);
            f.bug_missing = 0;
            f.last_bug_at = Some(at);
        } else {
            f.bug_missing = f.bug_missing.saturating_add(1);
            f.bug_present = 0;
            if f.bug_missing >= f.bug_missing_needed(&cfg) {
                f.picture_off = true;
            }
        }
        let (state, missing, present_n) = (f.state, f.bug_missing, f.bug_present);
        let stoppage_at = f.stoppage_at;
        let needed = f.bug_missing_needed(&cfg);
        match state {
            // A commercial ends when the scorebug or the game clock is back on screen.
            // An intermission and a halftime keep their scorebug up, so a mark on screen
            // is not the period starting again.
            BreakState::Break if present_n >= cfg.bug_back => {
                let ev = format!("scorebug back {}/{}", cfg.bug_back, cfg.bug_back);
                self.set(tile, at, BreakState::Live, None, 1.0, ev);
            }
            // The stream shows the game. That overrides a data prior, whether or not
            // the graphic had left.
            BreakState::LikelyBreak if present_n >= cfg.bug_back => {
                let n = cfg.bug_back;
                let ev = format!("game is on screen {n}/{n}");
                self.set(tile, at, BreakState::Live, None, 1.0, ev);
            }
            BreakState::LikelyBreak if missing >= needed => {
                let gap = at.saturating_sub(stoppage_at) / 1000;
                let n = needed;
                let ev = format!("scorebug gone {n}/{n} · no snap {gap}s");
                let cause = f.cause;
                let sport = f.sport;
                let to = confirmed_state(cause, sport);
                self.set(tile, at, to, cause, 0.94, ev);
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.evidence_extra = vec![format!("scorebug gone {n}/{n}")];
                }
            }
            BreakState::Live if missing >= cfg.bug_missing_live => {
                let n = cfg.bug_missing_live;
                self.set(
                    tile,
                    at,
                    BreakState::Break,
                    Some(Stoppage::Unknown),
                    0.75,
                    format!("scorebug gone {n}/{n}"),
                );
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.stoppage_at = at;
                    f.evidence_extra = vec![format!("scorebug gone {n}/{n}")];
                }
            }
            // A final stays final. A mark on the postgame is not the game coming back.
            _ => {}
        }
        // The sample that flipped a commercial to live does not count again. A later
        // sample that still shows the game is the second check.
        if state == BreakState::Live && present {
            if let Some(f) = self.tiles.get_mut(&tile) {
                if f.state == BreakState::Live {
                    f.return_checks_owed = f.return_checks_owed.saturating_sub(1);
                }
            }
        }
    }

    /// A picture sample with no scorebug that shows the broadcast's own highlight: a REPLAY or
    /// HIGHLIGHT tag, or the network mark (ADR-011 update, 2026-12-05).
    ///
    /// - LIVE and LIKELY: not a missing scorebug. The miss run resets, the tile stays where it
    ///   is, the director scores a highlight (`bug_on_screen` is false) and black-frame or
    ///   silence hints are ignored until the scorebug is back. The network mark alone counts
    ///   only for [`BreakConfig::network_highlight_max_ms`] after the scorebug was last up;
    ///   past that it is a miss.
    /// - BREAK: a tag together with the network mark, both read on the frame, on
    ///   [`BreakConfig::bug_back`] samples in a row is the broadcast back on a replay. A tag alone (a promo in the pod) or the mark
    ///   alone is a miss, as before.
    /// - Halftime, intermission, delay and final ignore highlights (the halftime show has them).
    /// - Commercial detection off ([`BreakDetector::set_commercials_off`]): ignored, like a
    ///   scorebug sample, so a highlight cannot leave or end a commercial there.
    pub fn on_highlight_sample(&mut self, tile: u8, at: Millis, cue: HighlightCue) {
        if self.commercials_off.contains(&tile) {
            return;
        }
        if !cue.any() {
            self.on_bug_sample(tile, at, false);
            return;
        }
        if self.in_grace(tile, at) {
            return;
        }
        let cfg = self.cfg.clone();
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        f.last_sample_at = Some(at);
        let mark_fresh = f
            .last_bug_at
            .is_some_and(|t| at.saturating_sub(t) <= cfg.network_highlight_max_ms);
        match f.state {
            BreakState::Live | BreakState::LikelyBreak if cue.tag || mark_fresh => {
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.bug_active = true;
                    f.on_highlight = true;
                    f.highlight_back = 0;
                    f.bug_missing = 0;
                    f.bug_present = 0;
                    f.picture_off = false;
                }
            }
            BreakState::Break if cue.tag && cue.mark && cue.on_frame => {
                let back = f.highlight_back.saturating_add(1);
                if let Some(f) = self.tiles.get_mut(&tile) {
                    f.bug_active = true;
                    f.bug_present = 0;
                    f.highlight_back = back;
                }
                if back >= cfg.bug_back {
                    let n = cfg.bug_back;
                    let ev = format!("replay on screen {n}/{n}");
                    self.set(tile, at, BreakState::Live, None, 1.0, ev);
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.on_highlight = true;
                        f.highlight_back = 0;
                        f.bug_missing = 0;
                    }
                }
            }
            BreakState::Live | BreakState::LikelyBreak | BreakState::Break => {
                self.on_bug_sample(tile, at, false);
            }
            BreakState::Halftime
            | BreakState::Intermission
            | BreakState::Delay
            | BreakState::Final => {}
        }
    }

    /// Insert a tile record if sampling started before a game was bound. Does not reset.
    pub fn ensure(&mut self, tile: u8, now: Millis) {
        self.tiles.entry(tile).or_insert_with(|| Fsm::new("", now));
    }

    /// The picture says the game is not on, and we never learned a mark to count misses.
    /// A live tile dims immediately. Halftime, intermission and final are left as they are.
    pub fn mark_picture_off(&mut self, tile: u8, now: Millis, status: Option<GameStatus>) {
        if self.in_grace(tile, now) {
            return;
        }
        self.ensure(tile, now);
        let target = match status {
            Some(GameStatus::Final) => BreakState::Final,
            Some(GameStatus::Halftime) => BreakState::Halftime,
            _ => BreakState::Break,
        };
        // Commercial detection is off, or the sport has no commercials in play: a quiet
        // picture is not a commercial. Halftime and the final still apply.
        if target == BreakState::Break && self.no_commercials(tile) {
            return;
        }
        let state = self.state(tile);
        // A quiet picture dims a live or "likely" tile. Final replaces anything that is not
        // already final. Halftime and intermission stay what the data said they were.
        let soft = state == BreakState::Live || state == BreakState::LikelyBreak;
        if soft || (target == BreakState::Final && state != BreakState::Final) {
            let words = match target {
                BreakState::Final => "picture: game is not on · final",
                BreakState::Halftime => "picture: game is not on · halftime",
                _ => "picture: game is not on",
            };
            self.set(tile, now, target, None, 0.9, words.into());
        }
    }

    /// Forget picture evidence for a scorebug the user just reset.
    /// A break that came only from that picture goes back to live. A break the
    /// feed named (a quarter, a timeout) is left as it is.
    pub fn clear_picture_break(&mut self, tile: u8, now: Millis) {
        let picture_only = self.tiles.get(&tile).is_some_and(|f| {
            matches!(f.state, BreakState::LikelyBreak | BreakState::Break)
                && f.cause.is_none_or(|c| c == Stoppage::Unknown)
        });
        if !picture_only {
            return;
        }
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.bug_missing = 0;
            f.bug_present = 0;
            f.picture_off = false;
            f.bug_active = false;
        }
        self.set(
            tile,
            now,
            BreakState::Live,
            None,
            1.0,
            "scorebug search reset".into(),
        );
    }

    fn enter_final(&mut self, tile: u8, at: Millis, evidence: &str) {
        if self.state(tile) != BreakState::Final {
            self.set(tile, at, BreakState::Final, None, 1.0, evidence.into());
        }
    }

    /// Weather delay: dim and mute until the feed says play resumed (plus the stream delay).
    fn enter_delay(&mut self, tile: u8, at: Millis) {
        if self.in_grace(tile, at) {
            return;
        }
        let state = self.state(tile);
        if state == BreakState::Delay || state == BreakState::Final {
            return;
        }
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.stoppage_at = at;
        }
        self.set(
            tile,
            at,
            BreakState::Delay,
            Some(Stoppage::WeatherDelay),
            1.0,
            "data feed: delay".into(),
        );
    }

    fn enter_intermission(&mut self, tile: u8, at: Millis) {
        if self.in_grace(tile, at) {
            return;
        }
        let state = self.state(tile);
        if state == BreakState::Intermission
            || state == BreakState::Halftime
            || state == BreakState::Final
        {
            return;
        }
        let cause = match self.tiles.get(&tile).map(|f| f.sport) {
            Some(Sport::Mma) => Stoppage::BetweenBouts,
            _ => Stoppage::QuarterEnd,
        };
        self.set(
            tile,
            at,
            BreakState::Intermission,
            Some(cause),
            1.0,
            "intermission".into(),
        );
    }

    /// Black-frame / silence hint.
    pub fn on_hint(&mut self, tile: u8, at: Millis, hint: Hint) {
        let Some(f) = self.tiles.get(&tile) else {
            return;
        };
        // A black frame or silence between two replays is not the cut to a commercial, and with
        // commercial detection off nothing is.
        if f.state != BreakState::LikelyBreak || f.on_highlight || self.no_commercials(tile) {
            return;
        }
        let words = match hint {
            Hint::BlackFrame => "black frame",
            Hint::Silence => "silence",
        };
        let cause = f.cause;
        let conf = (f.confidence + 0.3).min(0.97);
        let gap = at.saturating_sub(f.stoppage_at) / 1000;
        self.set(
            tile,
            at,
            BreakState::Break,
            cause,
            conf,
            format!("{words} · no snap {gap}s"),
        );
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.evidence_extra = vec![words.into()];
        }
    }

    /// Manual "It's back" (B). Returns the logged example if it applied.
    pub fn manual_back(&mut self, tile: u8, now: Millis) -> Option<LabelledExample> {
        let f = self.tiles.get(&tile)?;
        if f.state == BreakState::Live {
            return None;
        }
        let ex = LabelledExample {
            at: now,
            tile,
            game_id: f.game_id.clone(),
            kind: LabelKind::ItsBack,
            state_before: f.state,
            cause: f.cause,
            confidence: f.confidence,
        };
        self.remember_label(ex.clone());
        self.set(
            tile,
            now,
            BreakState::Live,
            None,
            1.0,
            "marked by you".into(),
        );
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.last_snap = Some(now);
            f.grace_until = now.saturating_add(BACK_GRACE_MS);
            f.bug_missing = 0;
            f.bug_present = 0;
            // The viewer watched the return. It does not wait for another check.
            f.return_checks_owed = 0;
        }
        Some(ex)
    }

    /// Manual "Not a break" (N): cancels LIKELY only.
    pub fn not_a_break(&mut self, tile: u8, now: Millis) -> Option<LabelledExample> {
        let f = self.tiles.get(&tile)?;
        if f.state != BreakState::LikelyBreak {
            return None;
        }
        let ex = LabelledExample {
            at: now,
            tile,
            game_id: f.game_id.clone(),
            kind: LabelKind::NotABreak,
            state_before: f.state,
            cause: f.cause,
            confidence: f.confidence,
        };
        self.remember_label(ex.clone());
        self.set(
            tile,
            now,
            BreakState::Live,
            None,
            1.0,
            "not a break (you)".into(),
        );
        if let Some(f) = self.tiles.get_mut(&tile) {
            f.last_snap = Some(now);
        }
        Some(ex)
    }

    /// The on-screen clock matches the in-progress feed, so a period break is over.
    /// A commercial still ends from the scorebug itself. An intermission countdown
    /// does not match the feed's game clock, so it does not come back early.
    pub fn confirm_picture_live(&mut self, tile: u8, at: Millis) {
        if self.in_grace(tile, at) {
            return;
        }
        match self.state(tile) {
            BreakState::Halftime | BreakState::Intermission => {
                self.set(
                    tile,
                    at,
                    BreakState::Live,
                    None,
                    1.0,
                    "on-screen clock matches the feed".into(),
                );
            }
            _ => {}
        }
    }

    /// The picture still shows a running clock, so a scheduled intermission waits.
    pub fn defer_period_break(&mut self, tile: u8, until: Millis) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        if matches!(
            f.pending_status,
            Some(GameStatus::Halftime | GameStatus::Intermission | GameStatus::Final)
        ) {
            let when = f.pending_status_at.unwrap_or(0).max(until);
            f.pending_status_at = Some(when);
        }
    }

    /// Advance time for a tile and return its view.
    pub fn tick(
        &mut self,
        tile: u8,
        now: Millis,
        game: Option<&Game>,
        delay_ms: u64,
        mode: DetectionMode,
    ) -> TileBreakView {
        let cfg = self.cfg.clone();
        let every = self.sample_interval(tile);
        let due_status = self.tiles.get(&tile).and_then(|f| {
            let when = f.pending_status_at?;
            let st = f.pending_status?;
            (now >= when).then_some(st)
        });
        if let Some(st) = due_status {
            if let Some(f) = self.tiles.get_mut(&tile) {
                f.pending_status_at = None;
                f.pending_status = None;
            }
            match st {
                GameStatus::Halftime => self.enter_likely(tile, now, Stoppage::Halftime),
                GameStatus::Intermission => self.enter_intermission(tile, now),
                GameStatus::Final => self.enter_final(tile, now, "data feed: final"),
                GameStatus::Delayed => self.enter_delay(tile, now),
                _ => {}
            }
        }
        if let (Some(g), Some(f)) = (game, self.tiles.get_mut(&tile)) {
            f.sport = g.sport;
            // Two-minute mark (Q2/Q4) from the clock crossing 2:00.
            let crossed = g.sport.is_football()
                && matches!(f.last_clock, Some((p, c)) if p == g.period && c > 120 && g.clock_secs <= 120)
                && (g.period == 2 || g.period == 4)
                && g.status == GameStatus::InProgress;
            f.last_clock = Some((g.period, g.clock_secs));
            let try_at = f.awaiting_try_since.and_then(|t| {
                let due = t.saturating_add(cfg.try_wait_ms).saturating_add(delay_ms);
                (now >= due).then_some(due)
            });
            let pat_at = f.score_pat_at.filter(|t| now >= *t);
            if try_at.is_some() {
                f.awaiting_try_since = None;
            }
            if pat_at.is_some() {
                f.score_pat_at = None;
            }
            if g.status == GameStatus::Final {
                self.enter_final(tile, now, "data feed: final");
            } else if g.status == GameStatus::Postponed {
                self.enter_final(tile, now, "data feed: postponed");
            } else if g.status == GameStatus::Delayed {
                // Held for the whole delay, like an intermission. The return is scheduled
                // when the feed shows play again.
                self.enter_delay(tile, now);
            } else if g.status == GameStatus::Halftime {
                self.enter_likely(tile, now, Stoppage::Halftime);
            } else if g.status == GameStatus::Intermission {
                // Hold the dim for the whole intermission. A scorebug that never left,
                // or a snap from the feed that is ahead of the stream, must not brighten it.
                // The scheduled return (pending_live_at) stays, so the tile comes back
                // delay_ms after the feed's next period instead of waiting for a later snap.
                self.enter_intermission(tile, now);
            } else {
                if crossed {
                    self.enter_likely(tile, now, Stoppage::TwoMinuteMark);
                }
                if let Some(at) = pat_at.or(try_at) {
                    self.enter_likely(tile, at, Stoppage::ScorePat);
                }
            }
        }
        let Some(f) = self.tiles.get_mut(&tile) else {
            return TileBreakView {
                state: BreakState::Live,
                since: 0,
                confidence: 0.0,
                cause: None,
                evidence: String::new(),
                chip: String::new(),
                countdown: None,
                countdown_ms: None,
                muted: false,
                halftime: false,
                mode,
                back_flash: None,
            };
        };
        // A return still owed its picture check (Nov 28 audit, E3): no check is coming when the
        // tile is no longer sampled for a scorebug (a mirror swap to a provider window or embed,
        // or the user's mode change) or its frames stopped. Don't keep the game out of the
        // director's picks and Home's recommendations until its next commercial.
        if f.return_checks_owed > 0 {
            let last = f.last_sample_at.unwrap_or(0).max(f.since);
            let wait = RETURN_CHECK_WAIT_INTERVALS.saturating_mul(every);
            if mode != DetectionMode::DataAndScorebug || now >= last.saturating_add(wait) {
                f.return_checks_owed = 0;
            }
        }
        let no_snap_s = now.saturating_sub(f.stoppage_at.max(f.last_snap.unwrap_or(0))) / 1000;
        let state = f.state;
        let cause_now = f.cause.unwrap_or(Stoppage::Unknown);
        let gap = now.saturating_sub(f.stoppage_at);
        let sport_now = f.sport;
        let bug_on_screen = f.bug_on_screen(&cfg);
        let present_n = f.bug_present;
        let picture_owns_return = f.bug_active && state == BreakState::Break;
        let pending_at = f.pending_live_at;
        let pending_why = f.pending_live_why.clone();
        let pending_next = f.pending_stoppage;

        match state {
            // A quiet stretch in the feed is not a commercial. The picture decides.
            BreakState::Live => {}
            BreakState::LikelyBreak => {
                if bug_on_screen && present_n >= cfg.bug_back {
                    let n = cfg.bug_back;
                    self.set(
                        tile,
                        now,
                        BreakState::Live,
                        None,
                        1.0,
                        format!("game is on screen {n}/{n}"),
                    );
                } else if mode == DetectionMode::DataOnly
                    && cause_now.mutes_on_data_alone()
                    && gap >= cause_now.break_after_ms(&cfg)
                {
                    // Decoded tiles stay on the picture. A provider window has no frames,
                    // so a named stoppage with no snap becomes a break on the clock alone.
                    let pace = pace(game.map_or(sport_now, |g| g.sport));
                    let conf = (cause_now.prior() * 0.75 + 0.15).min(0.97);
                    self.set(
                        tile,
                        now,
                        confirmed_state(Some(cause_now), sport_now),
                        Some(cause_now),
                        conf,
                        format!("no {pace} for {}s", gap / 1000),
                    );
                } else if let Some(f) = self.tiles.get_mut(&tile) {
                    // Confidence creeps up with the gap, but Unknown never passes the mute bar.
                    let creep = (gap as f32 / cfg.no_snap_to_break_ms as f32).min(1.0) * 0.15;
                    let cap = if !cause_now.mutes_on_data_alone() {
                        cfg.mute_confidence - 0.01
                    } else {
                        0.97
                    };
                    f.confidence = (cause_now.prior() * 0.75 + creep).min(cap);
                }
            }
            BreakState::Break
            | BreakState::Halftime
            | BreakState::Intermission
            | BreakState::Delay => {
                // A commercial ends when the scorebug or the clock is back on screen, not
                // when the feed's next snap arrives ahead of the stream. A period break
                // keeps its scorebug up the whole time, so that one still follows the
                // delayed feed unless the on-screen clock already matches it.
                if !picture_owns_return {
                    if let Some(t) = pending_at {
                        if now >= t {
                            self.set(tile, t, BreakState::Live, None, 1.0, pending_why);
                            if let Some(s) = pending_next {
                                self.enter_likely(tile, t, s);
                            }
                        }
                    }
                }
            }
            BreakState::Final => {}
        }

        let f = self.tiles.get(&tile).expect("tile exists");
        let cause = f.cause;
        let mut evidence = Vec::new();
        let pct = (f.confidence * 100.0).round() as u32;
        let chip;
        let mut countdown = None;
        let mut countdown_ms = None;
        let halftime = f.state == BreakState::Halftime;
        let pace = pace(game.map_or(f.sport, |g| g.sport));
        match f.state {
            BreakState::Live => chip = String::new(),
            BreakState::LikelyBreak => {
                let c = cause.unwrap_or(Stoppage::Unknown);
                chip = if c == Stoppage::Unknown {
                    format!("Likely break · no {pace} {no_snap_s}s · {}", c.words())
                } else {
                    format!("Likely break · {} · no {pace} {no_snap_s}s", c.words())
                };
                evidence.push(format!("{pct}% likely"));
            }
            BreakState::Break
            | BreakState::Halftime
            | BreakState::Intermission
            | BreakState::Delay => {
                chip = String::new();
                if halftime {
                    evidence.push("data feed: End of Half".into());
                } else if f.state == BreakState::Delay {
                    evidence.push("data feed: delay".into());
                    evidence.push(format!("no {pace} {no_snap_s}s"));
                } else if f.state == BreakState::Intermission {
                    evidence.push("intermission".into());
                    evidence.extend(f.evidence_extra.iter().cloned());
                    evidence.push(format!("no {pace} {no_snap_s}s"));
                } else {
                    evidence.push(format!("{pct}% sure"));
                    if mode == DetectionMode::DataOnly {
                        evidence.push("data only (DRM tile)".into());
                    }
                    evidence.extend(f.evidence_extra.iter().cloned());
                    evidence.push(format!("no {pace} {no_snap_s}s"));
                }
                if f.state == BreakState::Delay {
                    // A delay has no typical length. Say so instead of guessing.
                    countdown = Some("Back when play resumes".into());
                } else if cause == Some(Stoppage::BetweenBouts) {
                    countdown = Some("Back at the next bout".into());
                } else {
                    let pod = cause.unwrap_or(Stoppage::Unknown).pod_ms();
                    let end = f.stoppage_at + delay_ms + pod;
                    let rem = end as i64 - now as i64;
                    countdown_ms = Some(rem);
                    countdown = Some(if rem > 1_000 {
                        format!("Back in ~{}", fmt_mmss(rem as u64))
                    } else {
                        "Back any moment".into()
                    });
                }
            }
            BreakState::Final => {
                chip = String::new();
                evidence.push("data feed: final".into());
            }
        }
        let back_flash = f
            .back_flash
            .as_ref()
            .filter(|(t, _)| now.saturating_sub(*t) < FLASH_MS && f.state == BreakState::Live)
            .map(|(_, s)| s.clone());
        TileBreakView {
            state: f.state,
            since: f.since,
            confidence: f.confidence,
            cause,
            evidence: evidence.join(" · "),
            chip,
            countdown,
            countdown_ms,
            muted: f.state.game_off(),
            halftime,
            mode,
            back_flash,
        }
    }
}

#[cfg(test)]
mod tests;
