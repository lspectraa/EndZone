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

pub mod scorebug;

use crate::data::slate::SlateEvent;
use crate::model::{BreakState, DetectionMode, Game, GameStatus, Millis, PlayType, Sport};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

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
        }
    }

    /// Typical pod length, ms (2:00–3:20; halftime ~18:00).
    pub fn pod_ms(self) -> u64 {
        match self {
            Stoppage::Halftime => 18 * 60_000,
            Stoppage::QuarterEnd => 165_000,
            Stoppage::ScorePat | Stoppage::TwoMinuteMark => 150_000,
            _ => 120_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakConfig {
    /// LIKELY → BREAK after this long without a snap.
    pub no_snap_to_break_ms: u64,
    /// LIVE → LIKELY (cause Unknown) after this long without a snap mid-drive.
    pub gap_to_likely_ms: u64,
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
}

impl Default for BreakConfig {
    fn default() -> Self {
        Self {
            no_snap_to_break_ms: 45_000,
            gap_to_likely_ms: 60_000,
            mute_confidence: 0.6,
            bug_missing_likely: 3,
            bug_missing_weak: 7,
            bug_missing_live: 8,
            bug_back: 2,
            try_wait_ms: 75_000,
        }
    }
}

/// Stoppages with a break prior below this are "weak" (see [`BreakConfig::bug_missing_weak`]).
pub const WEAK_PRIOR: f32 = 0.75;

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
    awaiting_try_since: Option<Millis>,
    bug_missing: u8,
    bug_present: u8,
    bug_active: bool,
    last_clock: Option<(u8, u32)>,
    back_flash: Option<(Millis, String)>,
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
            bug_missing: 0,
            bug_present: 0,
            bug_active: false,
            last_clock: None,
            back_flash: None,
        }
    }
}

impl Fsm {
    /// See [`BreakDetector::bug_on_screen`].
    fn bug_on_screen(&self, cfg: &BreakConfig) -> bool {
        self.bug_active && self.bug_missing < self.bug_missing_needed(cfg)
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

#[derive(Debug, Clone, Default)]
pub struct BreakDetector {
    pub cfg: BreakConfig,
    tiles: BTreeMap<u8, Fsm>,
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

    /// The tile is sampled for a scorebug and the bug has not been confirmed gone (fewer than
    /// `bug_missing_likely` misses in a row), so the stream is still showing the game. A replay
    /// hiding the bug for a second or two doesn't flip this; a real cut to commercial does, and
    /// takes the tile to BREAK at the same moment.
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

    fn set(
        &mut self,
        tile: u8,
        at: Millis,
        to: BreakState,
        cause: Option<Stoppage>,
        conf: f32,
        ev: String,
    ) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        let from = f.state;
        if from == BreakState::Break && to == BreakState::Live {
            f.back_flash = Some((at, format!("Back · {ev}")));
        }
        f.state = to;
        f.since = at;
        f.cause = cause;
        f.confidence = conf;
        if to != BreakState::Break {
            f.pending_live_at = None;
            f.pending_stoppage = None;
        }
        if to == BreakState::Live {
            f.evidence_extra.clear();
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
        }
    }

    fn enter_likely(&mut self, tile: u8, at: Millis, cause: Stoppage) {
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        if f.state == BreakState::Break {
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
                BreakState::Break,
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
        match f.state {
            BreakState::Live => {
                if let Some(s) = also_stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            BreakState::LikelyBreak => {
                let (cause, conf) = (f.cause, f.confidence);
                let game_id = f.game_id.clone();
                self.labels.push(LabelledExample {
                    at,
                    tile,
                    game_id,
                    kind: LabelKind::AutoClearedBySnap,
                    state_before: BreakState::LikelyBreak,
                    cause,
                    confidence: conf,
                });
                self.set(
                    tile,
                    at,
                    BreakState::Live,
                    None,
                    1.0,
                    "snap detected · not a break".into(),
                );
                if let Some(s) = also_stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            BreakState::Break => {
                // The earliest snap after the break decides the return.
                if f.pending_live_at.is_none() {
                    f.pending_live_at = Some(at + delay_ms);
                    f.pending_live_why = "next snap in feed".into();
                    f.pending_stoppage = also_stoppage;
                }
            }
        }
    }

    /// Feed a slate event for the game bound to `tile`. College football is assumed when the
    /// caller doesn't know the sport.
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
                let stoppage = match play.play_type {
                    PlayType::Kickoff => Some(Stoppage::Kickoff),
                    PlayType::ExtraPoint
                    | PlayType::TwoPoint
                    | PlayType::FieldGoalGood
                    | PlayType::Safety => Some(Stoppage::ScorePat),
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
                if let Some(f) = self.tiles.get_mut(&tile) {
                    if play.play_type == PlayType::Touchdown {
                        f.awaiting_try_since = Some(at);
                    } else if stoppage == Some(Stoppage::ScorePat) {
                        f.awaiting_try_since = None;
                    }
                }
                if play.play_type.is_snap() {
                    self.snap(tile, at, delay_ms, stoppage);
                } else if let Some(s) = stoppage {
                    self.enter_likely(tile, at, s);
                }
            }
            SlateEvent::ScoreboardSnap { at, .. } => self.snap(tile, *at, delay_ms, None),
            SlateEvent::Score { at, points, .. } => {
                if *points == 6 {
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.awaiting_try_since.get_or_insert(*at);
                    }
                } else {
                    if let Some(f) = self.tiles.get_mut(&tile) {
                        f.awaiting_try_since = None;
                    }
                    self.enter_likely(tile, *at, Stoppage::ScorePat);
                }
            }
            SlateEvent::PeriodEnd { at, period, .. } => {
                // Football and basketball break at the middle of regulation. Hockey's three
                // periods are intermissions, not a halftime.
                let mid = sport.periods() / 2;
                let s = if sport != Sport::Hockey && mid > 0 && *period == mid {
                    Stoppage::Halftime
                } else {
                    Stoppage::QuarterEnd
                };
                self.enter_likely(tile, *at, s);
            }
            SlateEvent::Status { at, status, .. } => {
                if *status == GameStatus::Halftime {
                    self.enter_likely(tile, *at, Stoppage::Halftime);
                }
            }
        }
    }

    /// Scorebug sample (decoded tiles only; ignored for data-only tiles by the caller).
    pub fn on_bug_sample(&mut self, tile: u8, at: Millis, present: bool) {
        let cfg = self.cfg.clone();
        let Some(f) = self.tiles.get_mut(&tile) else {
            return;
        };
        f.bug_active = true;
        if present {
            f.bug_present = f.bug_present.saturating_add(1);
            f.bug_missing = 0;
        } else {
            f.bug_missing = f.bug_missing.saturating_add(1);
            f.bug_present = 0;
        }
        let (state, missing, present_n) = (f.state, f.bug_missing, f.bug_present);
        let stoppage_at = f.stoppage_at;
        let needed = f.bug_missing_needed(&cfg);
        match state {
            BreakState::Break if present_n >= cfg.bug_back => {
                let ev = format!("scorebug back {}/{}", cfg.bug_back, cfg.bug_back);
                self.set(tile, at, BreakState::Live, None, 1.0, ev);
            }
            BreakState::LikelyBreak if missing >= needed => {
                let gap = at.saturating_sub(stoppage_at) / 1000;
                let n = needed;
                let ev = format!("scorebug gone {n}/{n} · no snap {gap}s");
                let cause = f.cause;
                self.set(tile, at, BreakState::Break, cause, 0.94, ev);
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
            _ => {}
        }
    }

    /// Black-frame / silence hint.
    pub fn on_hint(&mut self, tile: u8, at: Millis, hint: Hint) {
        let Some(f) = self.tiles.get(&tile) else {
            return;
        };
        if f.state != BreakState::LikelyBreak {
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
        self.labels.push(ex.clone());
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
        self.labels.push(ex.clone());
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
        if let (Some(g), Some(f)) = (game, self.tiles.get_mut(&tile)) {
            // Two-minute mark (Q2/Q4) from the clock crossing 2:00.
            let crossed = g.sport.is_football()
                && matches!(f.last_clock, Some((p, c)) if p == g.period && c > 120 && g.clock_secs <= 120)
                && (g.period == 2 || g.period == 4)
                && g.status == GameStatus::InProgress;
            f.last_clock = Some((g.period, g.clock_secs));
            let try_due = f
                .awaiting_try_since
                .is_some_and(|t| now.saturating_sub(t) >= cfg.try_wait_ms);
            if try_due {
                f.awaiting_try_since = None;
            }
            if crossed {
                self.enter_likely(tile, now, Stoppage::TwoMinuteMark);
            }
            if try_due {
                self.enter_likely(tile, now, Stoppage::ScorePat);
            }
            if g.status == GameStatus::Halftime {
                self.enter_likely(tile, now, Stoppage::Halftime);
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
        let live_game = game.is_some_and(|g| g.status == GameStatus::InProgress);
        let last_activity = f.last_snap.unwrap_or(f.since).max(f.since);
        let no_snap_s = now.saturating_sub(f.stoppage_at.max(f.last_snap.unwrap_or(0))) / 1000;

        match f.state {
            BreakState::Live => {
                if live_game && now.saturating_sub(last_activity) >= cfg.gap_to_likely_ms {
                    self.enter_likely(tile, now, Stoppage::Unknown);
                }
            }
            BreakState::LikelyBreak => {
                let cause = f.cause.unwrap_or(Stoppage::Unknown);
                let gap = now.saturating_sub(f.stoppage_at);
                // On a decoded tile the scorebug decides: the no-snap rule only fires once the
                // bug isn't on screen (a one-sample dropout from a replay no longer mutes it).
                let bug_on_screen = f.bug_on_screen(&cfg);
                let data_conf = (cause.prior() + 0.2).min(0.97);
                if gap >= cfg.no_snap_to_break_ms
                    && cause != Stoppage::Unknown
                    && data_conf >= cfg.mute_confidence
                    && !bug_on_screen
                {
                    let words = if mode == DetectionMode::DataOnly {
                        format!("data only (DRM tile) · no snap {}s", gap / 1000)
                    } else {
                        format!("no snap {}s", gap / 1000)
                    };
                    let at = (f.stoppage_at + cfg.no_snap_to_break_ms).max(f.since);
                    self.set(tile, at, BreakState::Break, Some(cause), data_conf, words);
                } else if let Some(f) = self.tiles.get_mut(&tile) {
                    // Confidence creeps up with the gap, but Unknown never passes the mute bar.
                    let creep = (gap as f32 / cfg.no_snap_to_break_ms as f32).min(1.0) * 0.15;
                    let cap = if cause == Stoppage::Unknown {
                        cfg.mute_confidence - 0.01
                    } else {
                        0.97
                    };
                    f.confidence = (cause.prior() * 0.75 + creep).min(cap);
                }
            }
            BreakState::Break => {
                if let Some(t) = f.pending_live_at {
                    if now >= t {
                        let why = f.pending_live_why.clone();
                        let next = f.pending_stoppage;
                        self.set(tile, t, BreakState::Live, None, 1.0, why);
                        if let Some(s) = next {
                            self.enter_likely(tile, t, s);
                        }
                    }
                }
            }
        }

        let f = self.tiles.get(&tile).expect("tile exists");
        let cause = f.cause;
        let mut evidence = Vec::new();
        let pct = (f.confidence * 100.0).round() as u32;
        let chip;
        let mut countdown = None;
        let mut countdown_ms = None;
        let halftime = cause == Some(Stoppage::Halftime) && f.state == BreakState::Break;
        match f.state {
            BreakState::Live => chip = String::new(),
            BreakState::LikelyBreak => {
                let c = cause.unwrap_or(Stoppage::Unknown);
                chip = if c == Stoppage::Unknown {
                    format!("Likely break · no snap {no_snap_s}s · {}", c.words())
                } else {
                    format!("Likely break · {} · no snap {no_snap_s}s", c.words())
                };
                evidence.push(format!("{pct}% likely"));
            }
            BreakState::Break => {
                chip = String::new();
                if halftime {
                    evidence.push("data feed: End of Half".into());
                } else {
                    evidence.push(format!("{pct}% sure"));
                    if mode == DetectionMode::DataOnly {
                        evidence.push("data only (DRM tile)".into());
                    }
                    evidence.extend(f.evidence_extra.iter().cloned());
                    evidence.push(format!("no snap {no_snap_s}s"));
                }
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
            muted: f.state == BreakState::Break,
            halftime,
            mode,
            back_flash,
        }
    }
}

#[cfg(test)]
mod tests;
