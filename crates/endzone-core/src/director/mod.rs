//! The director (research §2.7, UI NOTES "The director caption").
//!
//! Deterministic and explainable: every tick it scores each tile's game from data signals, then
//! decides whether to cut, applying (in order):
//! 1. **Pin** — a pinned tile stays featured; suggestions become toasts.
//! 2. **Director off** — the grid stays put; suggestions become toasts.
//! 3. **Never feature a break** — a featured tile that enters LIKELY_BREAK/BREAK is left (after
//!    its stream delay for LIKELY, immediately for BREAK). This is how the director moves off a
//!    game at the score/PAT before the kickoff break.
//!    On a decoded tile a weak stoppage (punt, kickoff, timeout…) with the scorebug still on
//!    screen is held until the bug actually goes, instead of guessing.
//! 4. **Minimum dwell** (default 20 s), **red-zone lock** (no cutting away mid-drive in the red
//!    zone), **hysteresis** (the challenger must beat the featured game by a margin set by
//!    sensitivity 1–7, plus a **switch cost** that fades over 3 minutes after each cut), a
//!    **score-in-flight hold** (a score in the data stays on screen until the stream has shown
//!    it), and a **stream-delay hold** (a cut waits until the target stream has had time to show
//!    the play that made it interesting). An imminent score elsewhere (goal to go, or 4th down
//!    in field-goal range) halves the margin and can break the lock.

pub mod caption;
pub mod signals;

use crate::breaks::Stoppage;
use crate::data::slate::Slate;
use crate::model::{BreakState, Game, GameId, GameStatus, Millis, PlayType, Side};
use caption::{Caption, CaptionFacts, CaptionWriter};
use serde::{Deserialize, Serialize};
use signals::{Score, Weights};
use std::collections::HashMap;

/// Why the featured game is featured. Each has a colour and an icon in the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    RedZone,
    WpSwing,
    CloseLate,
    Upset,
    JustScored,
    Pinned,
    /// Baseball's red zone: runners on second and/or third.
    ScoringPosition,
    /// Baseball: a no-hit or perfect-game bid late.
    NoHitter,
}

impl Reason {
    pub const ALL: [Reason; 8] = [
        Reason::RedZone,
        Reason::WpSwing,
        Reason::CloseLate,
        Reason::Upset,
        Reason::JustScored,
        Reason::Pinned,
        Reason::ScoringPosition,
        Reason::NoHitter,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Reason::RedZone => "Red zone",
            Reason::WpSwing => "Win-prob swing",
            Reason::CloseLate => "Close & late",
            Reason::Upset => "Upset alert",
            Reason::JustScored => "Just scored",
            Reason::Pinned => "Pinned by you",
            Reason::ScoringPosition => "Scoring position",
            Reason::NoHitter => "No-hit watch",
        }
    }

    /// A drive or an at-bat with a score close: challengers with this reason skip the switch
    /// cost, and the featured game holds the lock.
    pub fn is_scoring_chance(self) -> bool {
        matches!(self, Reason::RedZone | Reason::ScoringPosition)
    }
}

/// Scoring-position signal at which a featured baseball game holds the lock (a runner on
/// second with two outs in a lopsided game does not).
pub const SCORING_POSITION_LOCK: f32 = 0.3;

/// What to do when the featured game goes to break (open question 3).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeaturedBreakPolicy {
    /// Swap in the next-best live game (mockup behaviour, default).
    #[default]
    SwapToNextBest,
    /// Keep the big tile on the game and show a "back after break" slate.
    HoldSlate,
}

/// What pinning pauses (open question 4).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PinMode {
    /// Pinning pauses the director for that tile only; unpinning resumes (default).
    #[default]
    PauseForTile,
    /// Pinning turns the director off until it is switched back on.
    TurnDirectorOff,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorConfig {
    pub enabled: bool,
    /// 1 (calm) ..= 7 (twitchy). Sets the hysteresis margin.
    pub sensitivity: u8,
    pub min_dwell_ms: u64,
    pub red_zone_lock: bool,
    pub hold_for_stream_delay: bool,
    pub on_featured_break: FeaturedBreakPolicy,
    pub pin_mode: PinMode,
    pub weights: Weights,
    /// Team ids that get the favourite boost.
    pub favorites: Vec<String>,
    /// Minimum gap between repeated suggestion toasts for the same tile and reason.
    pub suggestion_cooldown_ms: u64,
    /// The featured tile stays through a LIKELY_BREAK while its scorebug is still on screen, if
    /// the stoppage's break prior is at most this: it leaves when the bug goes (BREAK) instead of
    /// guessing, so a punt or kickoff with no commercial doesn't cost a cut. Tiles in LIKELY are
    /// still never cut *to*. Data-only tiles have no scorebug and always leave. 0 turns this off.
    #[serde(default = "default_likely_hold_max_prior")]
    pub likely_hold_max_prior: f32,
    /// Switch cost: extra leverage a challenger needs right after a cut, fading linearly to 0
    /// over `switch_cost_fade_ms`. Red-zone challengers don't pay it.
    #[serde(default)]
    pub switch_cost: f32,
    #[serde(default)]
    pub switch_cost_fade_ms: u64,
    /// A challenger with a score imminent (goal to go, or 4th down in field-goal range) needs
    /// only half the switch margin, and breaks a red-zone lock on a drive that isn't itself
    /// imminent.
    #[serde(default)]
    pub imminent_cut: bool,
}

fn default_likely_hold_max_prior() -> f32 {
    DirectorConfig::default().likely_hold_max_prior
}

impl Default for DirectorConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            sensitivity: 4,
            min_dwell_ms: 20_000,
            red_zone_lock: true,
            hold_for_stream_delay: true,
            on_featured_break: FeaturedBreakPolicy::default(),
            pin_mode: PinMode::default(),
            weights: Weights::default(),
            favorites: vec![],
            suggestion_cooldown_ms: 30_000,
            likely_hold_max_prior: 0.85,
            switch_cost: 20.0,
            switch_cost_fade_ms: 180_000,
            imminent_cut: true,
        }
    }
}

impl DirectorConfig {
    /// Leverage points a challenger needs over the featured game.
    pub fn switch_margin(&self) -> f32 {
        const MARGINS: [f32; 7] = [30.0, 24.0, 18.0, 12.0, 9.0, 6.0, 4.0];
        MARGINS[usize::from(self.sensitivity.clamp(1, 7) - 1)]
    }

    /// Switch cost still owed `on_for_ms` after the last cut, for a challenger with `reason`.
    pub fn switch_cost_at(&self, on_for_ms: u64, reason: Reason) -> f32 {
        if reason.is_scoring_chance() || self.switch_cost_fade_ms == 0 {
            return 0.0;
        }
        let left = 1.0 - (on_for_ms as f32 / self.switch_cost_fade_ms as f32).min(1.0);
        self.switch_cost * left
    }
}

/// A tile the director may feature.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub tile: u8,
    pub game_id: GameId,
    pub break_state: BreakState,
    /// When the tile entered its current break state.
    pub break_since: Millis,
    /// How far the stream lags the data (ms).
    pub delay_ms: u64,
    /// Stoppage behind a LIKELY_BREAK/BREAK (None when live).
    #[serde(default)]
    pub cause: Option<Stoppage>,
    /// The tile's scorebug is visibly on screen (decoded tiles only).
    #[serde(default)]
    pub bug_on_screen: bool,
    /// The stream clock matches the feed, so a moment can change which game is featured.
    /// Demo and data-only tiles are always ready. A decoded stream waits until its picture
    /// clock lines up.
    #[serde(default = "default_clock_ready")]
    pub clock_ready: bool,
}

fn default_clock_ready() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileScore {
    pub tile: u8,
    pub game_id: GameId,
    pub matchup: String,
    pub leverage: f32,
    pub reason: Reason,
    /// Not eligible (break / not live).
    pub excluded: bool,
    pub break_state: BreakState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToastKind {
    /// The director cut (quiet).
    Switch,
    /// A suggestion that didn't move the grid (director off or pinned).
    Suggestion,
    Info,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    pub kind: ToastKind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionKind {
    /// First pick when the stage starts.
    Initial,
    /// Normal leverage-driven cut.
    Switch,
    /// Left a featured tile because it went to break / ended.
    LeaveBreak,
    Pin,
    Unpin,
}

/// One logged decision, for the replay harness.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub at: Millis,
    pub kind: DecisionKind,
    pub from: Option<u8>,
    pub to: u8,
    pub game_id: GameId,
    pub reason: Reason,
    pub leverage: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dwell {
    pub since: Millis,
    pub min_ms: u64,
    pub remaining_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub tile: u8,
    pub ready_at: Millis,
    pub reason: Reason,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorOutput {
    pub enabled: bool,
    pub featured: Option<u8>,
    pub featured_game: Option<GameId>,
    pub switched: bool,
    pub caption: Option<Caption>,
    pub leverage: Vec<TileScore>,
    pub dwell: Option<Dwell>,
    pub lock_on: bool,
    pub pinned: Option<u8>,
    pub pending: Option<Pending>,
    pub toasts: Vec<Toast>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PinError {
    #[error("tile {0} has no game")]
    NoGame(u8),
    #[error("{0} is in break · press B if it's back")]
    InBreak(String),
}

#[derive(Debug, Clone)]
struct Lock {
    game_id: GameId,
    possession: Option<Side>,
    score_total: u32,
}

#[derive(Debug, Clone)]
pub struct Director {
    pub cfg: DirectorConfig,
    featured: Option<u8>,
    featured_since: Millis,
    reason: Reason,
    pinned: Option<u8>,
    lock: Option<Lock>,
    /// tile → (dominant reason, since)
    signal_since: HashMap<u8, (Reason, Millis)>,
    last_suggestion: Option<(u8, Reason, Millis)>,
    log: Vec<Decision>,
    pending_toasts: Vec<Toast>,
}

impl Director {
    pub fn new(cfg: DirectorConfig) -> Self {
        Self {
            cfg,
            featured: None,
            featured_since: 0,
            reason: Reason::CloseLate,
            pinned: None,
            lock: None,
            signal_since: HashMap::new(),
            last_suggestion: None,
            log: vec![],
            pending_toasts: vec![],
        }
    }

    pub fn featured(&self) -> Option<u8> {
        self.featured
    }

    pub fn pinned(&self) -> Option<u8> {
        self.pinned
    }

    pub fn decisions(&self) -> &[Decision] {
        &self.log
    }

    pub fn set_enabled(&mut self, on: bool) {
        self.cfg.enabled = on;
        self.pending_toasts.push(Toast {
            kind: ToastKind::Info,
            text: if on {
                "Director on".into()
            } else {
                "Director off · grid stays put, suggestions show as toasts".into()
            },
        });
    }

    fn push_log(&mut self, decision: Decision) {
        self.log.push(decision);
        let extra = self.log.len().saturating_sub(256);
        if extra > 0 {
            self.log.drain(0..extra);
        }
    }

    /// Pin a tile (or unpin if it's already pinned).
    pub fn toggle_pin(
        &mut self,
        tile: u8,
        now: Millis,
        slate: &Slate,
        cands: &[Candidate],
    ) -> Result<(), PinError> {
        if self.pinned == Some(tile) {
            self.unpin(now);
            return Ok(());
        }
        let c = cands
            .iter()
            .find(|c| c.tile == tile)
            .ok_or(PinError::NoGame(tile))?;
        let matchup = slate
            .game(&c.game_id)
            .map(|g| g.matchup())
            .unwrap_or_default();
        if !c.break_state.is_live() {
            return Err(PinError::InBreak(matchup));
        }
        let from = self.featured;
        self.pinned = Some(tile);
        self.featured = Some(tile);
        self.featured_since = now;
        self.reason = Reason::Pinned;
        self.lock = None;
        if self.cfg.pin_mode == PinMode::TurnDirectorOff {
            self.cfg.enabled = false;
        }
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Pin,
            from,
            to: tile,
            game_id: c.game_id.clone(),
            reason: Reason::Pinned,
            leverage: 0.0,
        });
        self.pending_toasts.push(Toast {
            kind: ToastKind::Info,
            text: format!("Pinned {matchup} · director paused for this tile"),
        });
        Ok(())
    }

    pub fn unpin(&mut self, now: Millis) {
        let Some(tile) = self.pinned.take() else {
            return;
        };
        self.featured_since = now;
        self.reason = Reason::CloseLate; // recomputed next tick
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Unpin,
            from: Some(tile),
            to: tile,
            game_id: String::new(),
            reason: Reason::Pinned,
            leverage: 0.0,
        });
        self.pending_toasts.push(Toast {
            kind: ToastKind::Info,
            text: if self.cfg.enabled {
                "Unpinned · director resumes".into()
            } else {
                "Unpinned · director is off (press D to turn it on)".into()
            },
        });
    }

    /// Show this tile large without pinning it. A pin on another tile is released
    /// so the switch sticks; the director can cut away after the minimum dwell.
    pub fn feature(&mut self, tile: u8, now: Millis, matchup: &str) {
        if self.featured == Some(tile) {
            return;
        }
        let from = self.featured;
        self.pinned = None;
        self.featured = Some(tile);
        self.featured_since = now;
        self.lock = None;
        self.reason = Reason::CloseLate;
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Switch,
            from,
            to: tile,
            game_id: String::new(),
            reason: Reason::CloseLate,
            leverage: 0.0,
        });
        self.pending_toasts.push(Toast {
            kind: ToastKind::Info,
            text: format!("Watching {matchup}"),
        });
    }

    /// Feature a tile the user chose when no game is matched to it.
    /// Returns whether the tile is pinned afterwards.
    pub fn feature_manual(&mut self, tile: u8, now: Millis) -> bool {
        if self.pinned == Some(tile) {
            self.unpin(now);
            return false;
        }
        let from = self.featured;
        self.pinned = Some(tile);
        self.featured = Some(tile);
        self.featured_since = now;
        self.reason = Reason::Pinned;
        self.lock = None;
        if self.cfg.pin_mode == PinMode::TurnDirectorOff {
            self.cfg.enabled = false;
        }
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Pin,
            from,
            to: tile,
            game_id: String::new(),
            reason: Reason::Pinned,
            leverage: 0.0,
        });
        self.pending_toasts.push(Toast {
            kind: ToastKind::Info,
            text: format!(
                "Featured tile {} · no matched game, so the director is holding here",
                tile + 1
            ),
        });
        true
    }

    /// Keep one sourced tile large when nothing is matched yet, without pinning it.
    pub fn hold_unmatched(&mut self, tile: u8, now: Millis) {
        if self.featured.is_some() || self.pinned.is_some() {
            return;
        }
        self.featured = Some(tile);
        self.featured_since = now;
    }

    /// Run one decision step.
    pub fn tick(&mut self, now: Millis, slate: &Slate, cands: &[Candidate]) -> DirectorOutput {
        self.tick_with_writer(now, slate, cands, None)
    }

    pub fn tick_with_writer(
        &mut self,
        now: Millis,
        slate: &Slate,
        cands: &[Candidate],
        writer: Option<&dyn CaptionWriter>,
    ) -> DirectorOutput {
        let mut toasts = std::mem::take(&mut self.pending_toasts);

        // 1. Score every tile.
        let mut scored: Vec<(Candidate, Score, bool)> = Vec::new();
        for c in cands {
            let Some((g, at, aligned)) = stream_view(
                slate,
                &c.game_id,
                c.delay_ms,
                now,
                self.cfg.hold_for_stream_delay,
            ) else {
                continue;
            };
            let mut sig = signals::compute(g, slate, at, &self.cfg.favorites);
            // A moment the picture has not reached must not pull the feature or sit on a
            // commercial. A decoded stream with no clock match is not caught up yet.
            if !aligned || !c.clock_ready {
                sig.red_zone = 0.0;
                sig.close_late = 0.0;
                sig.scoring_threat = 0.0;
                sig.just_scored = 0.0;
                sig.wp_swing = 0.0;
                sig.swing_abs = 0.0;
                sig.upset = 0.0;
                sig.is_close_and_late = false;
                sig.is_upset = false;
                sig.scoring_position = 0.0;
                sig.no_hitter = 0.0;
                sig.is_perfect = false;
                sig.walk_off = 0.0;
                sig.pressure = 0.0;
            }
            let sc = signals::score(sig, &self.cfg.weights);
            let eligible = (c.break_state.is_live()
                || (self.featured == Some(c.tile) && self.watchable_likely(c)))
                && g.status == GameStatus::InProgress;
            let entry = self.signal_since.entry(c.tile).or_insert((sc.reason, now));
            if entry.0 != sc.reason {
                *entry = (sc.reason, now);
            }
            scored.push((c.clone(), sc, eligible));
        }
        let lev_of = |tile: u8| {
            scored
                .iter()
                .find(|(c, _, _)| c.tile == tile)
                .map(|(_, s, _)| s.leverage)
                .unwrap_or(0.0)
        };
        let best = scored
            .iter()
            .filter(|(_, _, e)| *e)
            .max_by(|a, b| {
                a.1.leverage
                    .partial_cmp(&b.1.leverage)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then(b.0.tile.cmp(&a.0.tile))
            })
            .map(|(c, s, _)| (c.clone(), s.clone()));
        let hold_ready = |this: &Self, c: &Candidate| -> Millis {
            let since = this.signal_since.get(&c.tile).map_or(now, |(_, t)| *t);
            // The score above already used the picture from `now - delay`, so the fact is on
            // the stream. Waiting another full delay would miss it. With no history yet, fall
            // back to holding the live fact for the whole delay.
            let aligned = stream_view(
                slate,
                &c.game_id,
                c.delay_ms,
                now,
                this.cfg.hold_for_stream_delay,
            )
            .is_some_and(|(_, _, aligned)| aligned);
            if !this.cfg.hold_for_stream_delay || aligned {
                since
            } else {
                since + c.delay_ms
            }
        };

        // 2. Red-zone lock bookkeeping for the featured game.
        self.update_lock(now, slate, &scored);

        let mut switched = false;
        let mut pending = None;
        let featured_entry = self
            .featured
            .and_then(|f| scored.iter().find(|(c, _, _)| c.tile == f).cloned());

        if let Some(p) = self.pinned {
            // Pinned: grid stays; suggestions become toasts.
            if let Some((bc, bs)) = &best {
                if bc.tile != p && bs.leverage >= lev_of(p) + self.cfg.switch_margin() {
                    self.suggest(now, bc, bs, slate, "you've pinned a game", &mut toasts);
                }
            }
        } else if self.featured.is_none() || featured_entry.is_none() {
            // Initial pick (not a cut): best eligible, or the first tile.
            let pick = best
                .clone()
                .or_else(|| scored.first().map(|(c, s, _)| (c.clone(), s.clone())));
            if let Some((c, s)) = pick {
                self.cut(now, None, &c, &s, DecisionKind::Initial);
            }
        } else if let Some((fc, fs, f_ok)) = featured_entry {
            if !f_ok {
                // Featured tile is in (likely) break or the game ended.
                let ready_at = match fc.break_state {
                    BreakState::LikelyBreak if self.cfg.hold_for_stream_delay => {
                        // A field goal or try is itself the stoppage: stay until it has been
                        // on the stream for a moment.
                        let shown = slate
                            .last_score(&fc.game_id)
                            .filter(|_| score_in_flight(slate, &fc, now))
                            .map_or(0, |ls| ls.at + fc.delay_ms + SCORE_ON_STREAM_GRACE_MS);
                        (fc.break_since + fc.delay_ms).max(shown)
                    }
                    _ => now,
                };
                let hold_slate = self.cfg.on_featured_break == FeaturedBreakPolicy::HoldSlate
                    && fc.break_state != BreakState::Live;
                if self.cfg.enabled && !hold_slate {
                    if now >= ready_at {
                        // Prefer a target whose delay hold is satisfied.
                        let target = scored
                            .iter()
                            .filter(|(c, _, e)| *e && hold_ready(self, c) <= now)
                            .max_by(|a, b| {
                                a.1.leverage
                                    .partial_cmp(&b.1.leverage)
                                    .unwrap_or(std::cmp::Ordering::Equal)
                                    .then(b.0.tile.cmp(&a.0.tile))
                            })
                            .map(|(c, s, _)| (c.clone(), s.clone()))
                            .or(best.clone());
                        if let Some((c, s)) = target {
                            self.cut(now, Some(fc.tile), &c, &s, DecisionKind::LeaveBreak);
                            switched = true;
                            toasts.push(self.switch_toast(slate, &c, s.reason));
                        }
                    } else {
                        pending = best.as_ref().map(|(c, s)| Pending {
                            tile: c.tile,
                            ready_at,
                            reason: s.reason,
                        });
                    }
                } else if !self.cfg.enabled {
                    if let Some((bc, bs)) = &best {
                        self.suggest(now, bc, bs, slate, "director off", &mut toasts);
                    }
                }
            } else if let Some((bc, bs)) = best.clone() {
                // The switch cost is about pacing cuts; with the director off nothing cuts, so
                // suggestions don't pay it.
                let cost = if self.cfg.enabled {
                    self.cfg
                        .switch_cost_at(now.saturating_sub(self.featured_since), bs.reason)
                } else {
                    0.0
                };
                let imminent = self.cfg.imminent_cut
                    && signals::imminent(&bs.signals)
                    && !signals::imminent(&fs.signals);
                let margin = if imminent {
                    self.cfg.switch_margin() / 2.0
                } else {
                    self.cfg.switch_margin() + cost
                };
                if bc.tile != fc.tile && bs.leverage >= fs.leverage + margin {
                    if !self.cfg.enabled {
                        self.suggest(now, &bc, &bs, slate, "director off", &mut toasts);
                    } else {
                        let dwell_ok =
                            now.saturating_sub(self.featured_since) >= self.cfg.min_dwell_ms;
                        // A score already in the data but not yet on the featured stream (plus
                        // a few seconds for the call) holds the cut, like the red-zone lock.
                        let lock_on =
                            (self.lock.is_some() && !imminent) || score_in_flight(slate, &fc, now);
                        let ready_at = hold_ready(self, &bc);
                        if dwell_ok && !lock_on && now >= ready_at {
                            self.cut(now, Some(fc.tile), &bc, &bs, DecisionKind::Switch);
                            switched = true;
                            toasts.push(self.switch_toast(slate, &bc, bs.reason));
                        } else {
                            pending = Some(Pending {
                                tile: bc.tile,
                                ready_at: ready_at.max(self.featured_since + self.cfg.min_dwell_ms),
                                reason: bs.reason,
                            });
                        }
                    }
                }
            }
        }

        // 3. Caption reason for the featured game.
        let featured_score = self
            .featured
            .and_then(|f| scored.iter().find(|(c, _, _)| c.tile == f));
        if let (Some((fc, fs, _)), None) = (featured_score, self.pinned) {
            let sig = &fs.signals;
            let aligned = stream_view(
                slate,
                &fc.game_id,
                fc.delay_ms,
                now,
                self.cfg.hold_for_stream_delay,
            )
            .is_some_and(|(_, _, aligned)| aligned);
            let just_scored_since_featured = if aligned {
                sig.just_scored > 0.0
            } else {
                slate
                    .last_score(&fc.game_id)
                    .is_some_and(|ls| ls.at + fc.delay_ms <= now && sig.just_scored > 0.0)
            };
            if just_scored_since_featured {
                self.reason = Reason::JustScored;
            } else if self.reason == Reason::JustScored || !reason_still_holds(self.reason, sig) {
                self.reason = fs.reason;
            }
        }
        self.update_lock(now, slate, &scored);

        // 4. Output.
        let caption = featured_score.and_then(|(fc, fs, _)| {
            if !fc.break_state.is_live() || !fc.clock_ready {
                return None;
            }
            let (g, view_at, aligned) = stream_view(
                slate,
                &fc.game_id,
                fc.delay_ms,
                now,
                self.cfg.hold_for_stream_delay,
            )?;
            if !aligned || !caption_visible(self.reason, &fs.signals) {
                return None;
            }
            let ls = slate.last_score_as_of(&fc.game_id, view_at);
            let max_swing = scored
                .iter()
                .map(|(_, s, _)| s.signals.swing_abs)
                .fold(0.0f32, f32::max);
            let facts = CaptionFacts {
                game: g,
                signals: &fs.signals,
                lock_on: self.lock.is_some(),
                biggest_swing: fs.signals.swing_abs >= max_swing && max_swing >= 0.10,
                score_wp: ls.and_then(|l| l.wp),
                scoring_side: ls.map(|l| l.side),
                score_kind: if g.sport.is_baseball() {
                    ls.map(|_| "Run")
                } else {
                    ls.and_then(|l| l.play_type).map(|t| match t {
                        PlayType::Touchdown => "Touchdown",
                        PlayType::FieldGoalGood => "Field goal",
                        PlayType::Safety => "Safety",
                        _ => "Score",
                    })
                },
            };
            let base = caption::build(self.reason, &facts);
            Some(caption::with_writer(base, writer, &facts))
        });

        let mut leverage: Vec<TileScore> = scored
            .iter()
            .map(|(c, s, e)| TileScore {
                tile: c.tile,
                game_id: c.game_id.clone(),
                matchup: slate
                    .game(&c.game_id)
                    .map(|g| g.matchup())
                    .unwrap_or_default(),
                leverage: (s.leverage * 10.0).round() / 10.0,
                reason: s.reason,
                excluded: !e,
                break_state: c.break_state,
            })
            .collect();
        leverage.sort_by(|a, b| {
            a.excluded
                .cmp(&b.excluded)
                .then(
                    b.leverage
                        .partial_cmp(&a.leverage)
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
                .then(a.tile.cmp(&b.tile))
        });

        DirectorOutput {
            enabled: self.cfg.enabled,
            featured: self.featured,
            featured_game: featured_score.map(|(c, _, _)| c.game_id.clone()),
            switched,
            caption,
            leverage,
            dwell: self.featured.map(|_| Dwell {
                since: self.featured_since,
                min_ms: self.cfg.min_dwell_ms,
                remaining_ms: (self.featured_since + self.cfg.min_dwell_ms).saturating_sub(now),
            }),
            lock_on: self.lock.is_some(),
            pinned: self.pinned,
            pending,
            toasts,
        }
    }

    /// The featured tile is in LIKELY_BREAK but visibly still showing the game (see
    /// [`DirectorConfig::likely_hold_max_prior`]).
    fn watchable_likely(&self, c: &Candidate) -> bool {
        let held = c.bug_on_screen
            && c.cause
                .is_some_and(|s| s.prior() <= self.cfg.likely_hold_max_prior);
        // A review keeps the game on the air even where there is no scorebug to read.
        let on_air = c.cause.is_some_and(Stoppage::on_air);
        c.break_state == BreakState::LikelyBreak && (held || on_air)
    }

    fn update_lock(&mut self, now: Millis, slate: &Slate, scored: &[(Candidate, Score, bool)]) {
        if !self.cfg.red_zone_lock || self.pinned.is_some() {
            self.lock = None;
            return;
        }
        let Some(f) = self.featured else {
            self.lock = None;
            return;
        };
        let Some((c, s, eligible)) = scored.iter().find(|(c, _, _)| c.tile == f) else {
            self.lock = None;
            return;
        };
        let Some((g, _, _)) = stream_view(
            slate,
            &c.game_id,
            c.delay_ms,
            now,
            self.cfg.hold_for_stream_delay,
        ) else {
            self.lock = None;
            return;
        };
        let total = u32::from(g.home_score) + u32::from(g.away_score);
        // Football: any red-zone drive. Baseball: runners in scoring position in a game that
        // is still on; the half-inning ending (batting side changes) or a run ends it.
        let in_rz = (s.signals.red_zone > 0.0
            || s.signals.scoring_position >= SCORING_POSITION_LOCK)
            && *eligible;
        match &self.lock {
            Some(l)
                if l.game_id == c.game_id
                    && in_rz
                    && l.possession == g.situation.possession
                    && l.score_total == total => {}
            _ if in_rz => {
                self.lock = Some(Lock {
                    game_id: c.game_id.clone(),
                    possession: g.situation.possession,
                    score_total: total,
                });
                // A score (total changed) or turnover while locked ends that drive; the new
                // lock above only re-engages if the new possession is itself in the red zone.
                if self.reason == Reason::JustScored {
                    self.lock = None;
                }
            }
            _ => self.lock = None,
        }
    }

    fn cut(&mut self, now: Millis, from: Option<u8>, c: &Candidate, s: &Score, kind: DecisionKind) {
        self.featured = Some(c.tile);
        self.featured_since = now;
        self.reason = s.reason;
        self.lock = None;
        self.push_log(Decision {
            at: now,
            kind,
            from,
            to: c.tile,
            game_id: c.game_id.clone(),
            reason: s.reason,
            leverage: s.leverage,
        });
    }

    fn switch_toast(&self, slate: &Slate, c: &Candidate, reason: Reason) -> Toast {
        let who = slate
            .game(&c.game_id)
            .map(|g| format!("{} at {}", g.away.name, g.home.name))
            .unwrap_or_default();
        Toast {
            kind: ToastKind::Switch,
            text: format!("Switched to {who} — {}", reason.label()),
        }
    }

    fn suggest(
        &mut self,
        now: Millis,
        c: &Candidate,
        s: &Score,
        slate: &Slate,
        why: &str,
        toasts: &mut Vec<Toast>,
    ) {
        let repeat = self.last_suggestion.is_some_and(|(t, r, at)| {
            t == c.tile && r == s.reason && now.saturating_sub(at) < self.cfg.suggestion_cooldown_ms
        });
        if repeat {
            return;
        }
        self.last_suggestion = Some((c.tile, s.reason, now));
        let m = slate
            .game(&c.game_id)
            .map(|g| g.matchup())
            .unwrap_or_default();
        toasts.push(Toast {
            kind: ToastKind::Suggestion,
            text: format!("Director suggests {m} ({}) · {why}", s.reason.label()),
        });
    }
}

/// The game a stream is showing: the scoreboard from `now - delay`, once that picture exists.
/// The third value is true when that picture covers the delay (facts already match the stream).
fn stream_view<'a>(
    slate: &'a Slate,
    game_id: &str,
    delay_ms: u64,
    now: Millis,
    hold: bool,
) -> Option<(&'a Game, Millis, bool)> {
    let delay = if hold { delay_ms } else { 0 };
    if delay == 0 {
        return slate.game(game_id).map(|g| (g, now, true));
    }
    let at = now.saturating_sub(delay);
    if let Some(g) = slate.game_as_of(game_id, at) {
        Some((g, at, true))
    } else if let Some((sample_at, g)) = slate.earliest(game_id) {
        // The saved history is still ahead of the stream. Don't treat it as on screen.
        Some((g, sample_at, false))
    } else {
        slate.game(game_id).map(|g| (g, now, false))
    }
}

/// How long after a scoring play reaches a stream the director keeps it on screen.
pub const SCORE_ON_STREAM_GRACE_MS: Millis = 6_000;

/// The candidate's game has a scoring play in the data that its stream hasn't shown yet (or only
/// just showed). Cutting away now would miss it on screen.
fn score_in_flight(slate: &Slate, c: &Candidate, now: Millis) -> bool {
    slate
        .last_score(&c.game_id)
        .is_some_and(|ls| now >= ls.at && now < ls.at + c.delay_ms + SCORE_ON_STREAM_GRACE_MS)
}

fn reason_still_holds(r: Reason, s: &signals::Signals) -> bool {
    match r {
        Reason::RedZone => s.red_zone > 0.0,
        Reason::ScoringPosition => s.scoring_position > 0.0,
        Reason::NoHitter => s.no_hitter > 0.0,
        Reason::WpSwing => s.wp_swing > 0.2,
        Reason::CloseLate => s.close_late > 0.2 || s.is_close_and_late,
        Reason::Upset => s.is_upset,
        Reason::JustScored => s.just_scored > 0.0,
        Reason::Pinned => false,
    }
}

/// The card only appears for a reason that is actually happening. A blowout is not close.
fn caption_visible(r: Reason, s: &signals::Signals) -> bool {
    match r {
        Reason::RedZone => s.red_zone > 0.2,
        Reason::ScoringPosition => s.scoring_position > 0.2,
        Reason::NoHitter => s.no_hitter > 0.2,
        Reason::WpSwing => s.wp_swing > 0.2,
        Reason::CloseLate => s.is_close_and_late,
        Reason::Upset => s.is_upset,
        Reason::JustScored => s.just_scored > 0.0,
        Reason::Pinned => true,
    }
}

#[cfg(test)]
mod tests;
