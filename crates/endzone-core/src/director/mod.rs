//! The director: EndZone's featured-game algorithm (SPEC v1.1, ADR-010, which supersedes ADR-006).
//!
//! Every tick it computes a FeatureScore for each tile ([`score`]) from the situation triggers of
//! the game's freshest state ([`situations`]), the stream's content type ([`content`]), the user's
//! favorites, the game's stakes and the delayed-stream lookahead ([`inputs`]). Then it picks
//! ([`Director::tick`]):
//!
//! 1. **Pin** — a pinned tile stays featured; suggestions become toasts.
//! 2. **Director off** — the grid stays put; suggestions become toasts.
//! 3. **Never feature a break** — a featured tile that enters BREAK is left at once; one in
//!    LIKELY_BREAK after its stream delay (a weak stoppage with the scorebug on screen, or a
//!    review, is held). Tiles in LIKELY_BREAK are never cut *to*.
//! 4. **Filter and rank** — items below the minimum FeatureScore, and garbage-time games, are not
//!    featured unless they are a favorite team's (or nothing better exists). Ties: higher
//!    leverage, then the game that finishes sooner, then user preference, then live over a
//!    highlight.
//! 5. **Hysteresis** — the featured item keeps a stickiness bonus and a challenger must beat it by
//!    a margin, unless the featured item's score dropped sharply (it entered garbage time, its
//!    situation ended, or its content type degraded).
//! 6. **Don't cut away before the play is on screen** — the featured game is judged on the better
//!    of its stream's state and its freshest state, a moment that ended in the data before the
//!    stream showed it keeps its score until the stream catches up (`InFlight`), and a score in
//!    the data holds the cut until the stream has shown it.
//!
//! Deterministic and explainable: no clock reads, no randomness, no model call. Every score carries
//! its [`FeatureBreakdown`].

pub mod caption;
pub mod config;
pub mod content;
pub mod inputs;
pub mod score;
pub mod situations;

use crate::breaks::Stoppage;
use crate::data::slate::Slate;
use crate::model::{BreakState, DetectionMode, Game, GameId, GameStatus, Millis, PlayType, Side};
use caption::{Caption, CaptionFacts, CaptionWriter};
pub use config::{DirectorConfig, FeaturedBreakPolicy, PinMode};
use content::ContentTracker;
pub use content::ContentType;
use inputs::Swing;
pub use score::FeatureBreakdown;
use score::{FeatureParts, Lookahead};
use serde::{Deserialize, Serialize};
pub use situations::Reason;
use situations::{EvalCtx, SituationEval};
use std::cmp::Ordering;
use std::collections::HashMap;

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
    #[serde(default = "yes")]
    pub clock_ready: bool,
    /// Whether the tile has frames to read (decoded / simulated) or is data only.
    #[serde(default = "data_only")]
    pub detection: DetectionMode,
    /// Network watermark on screen. STUB: no detector fills this yet (`WatermarkSource`).
    #[serde(default)]
    pub watermark_on_screen: Option<bool>,
}

fn yes() -> bool {
    true
}

fn data_only() -> DetectionMode {
    DetectionMode::DataOnly
}

/// One row of the director rail: a tile's FeatureScore and why.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileScore {
    pub tile: u8,
    pub game_id: GameId,
    pub matchup: String,
    /// FeatureScore (rounded to 0.1). Unbounded: multipliers can take it past 100.
    pub score: f32,
    pub reason: Reason,
    /// Short human-readable reason with the content type ("Live — CWT two-minute drill").
    pub reason_text: String,
    pub content: ContentType,
    /// The delayed-stream lookahead bonus is part of this score.
    pub anticipation: bool,
    /// The game is in garbage time (sticky).
    pub garbage: bool,
    /// Not eligible (break / not live / non-content).
    pub excluded: bool,
    pub break_state: BreakState,
    pub breakdown: FeatureBreakdown,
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
    /// A FeatureScore-driven cut.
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
    /// FeatureScore of the target when the decision was made.
    pub score: f32,
    #[serde(default = "unknown_content")]
    pub content: ContentType,
    /// A preemptive switch: driven by the delayed-stream lookahead (SPEC §3.6, §4.5).
    #[serde(default)]
    pub preemptive: bool,
}

fn unknown_content() -> ContentType {
    ContentType::Unknown
}

/// How firmly the featured tile is held right now.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dwell {
    /// When the tile became featured.
    pub since: Millis,
    /// Points a challenger needs over the featured FeatureScore (stickiness + margin, or 0).
    pub barrier: f32,
    /// The featured item's score dropped sharply: any higher challenger may take over.
    pub free: bool,
    /// Best challenger's score over what it would need, 0..1.
    pub pressure: f32,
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
    /// The cut this tick was preemptive (driven by the lookahead).
    pub preemptive: bool,
    pub caption: Option<Caption>,
    pub scores: Vec<TileScore>,
    pub dwell: Option<Dwell>,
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

/// The game state a stream shows, or the freshest state the scorer may look at for it.
#[derive(Debug, Clone, Copy)]
struct View<'a> {
    game: &'a Game,
    at: Millis,
}

/// The scoreboard from `now − (delay − lead)` (never later than now). With `lead = 0` this is what
/// the stream is showing; with the lookahead it is the freshest state that reaches the stream
/// within `lead`. While the history is still shorter than the delay, the earliest sample stands
/// in. Once history covers the delay, `game_as_of` keeps the sample that was in effect then,
/// including the one sitting on the retention boundary.
fn view<'a>(slate: &'a Slate, id: &str, delay: u64, lead: u64, now: Millis) -> Option<View<'a>> {
    let back = delay.saturating_sub(lead);
    if back == 0 {
        return slate.game(id).map(|game| View { game, at: now });
    }
    let at = now.saturating_sub(back);
    if let Some(game) = slate.game_as_of(id, at) {
        return Some(View { game, at });
    }
    if let Some((at, game)) = slate.earliest(id) {
        return Some(View { game, at });
    }
    slate.game(id).map(|game| View { game, at: now })
}

/// Everything the director worked out for one tile this tick.
#[derive(Debug, Clone)]
struct Scored<'a> {
    c: Candidate,
    stream: View<'a>,
    fresh: View<'a>,
    eval_fresh: SituationEval,
    eval_stream: SituationEval,
    /// Score as a challenger (freshest state + lookahead).
    challenger: FeatureBreakdown,
    /// Score as the featured item: the better of the stream's state and the freshest state.
    incumbent: FeatureBreakdown,
    /// Strongest tier in either state (for "situation ended").
    incumbent_tier: Option<u8>,
    reason: Reason,
    content: ContentType,
    garbage: bool,
    favorite: bool,
    lookahead_reason: Option<Reason>,
    /// A stronger situation in the scored state than on the stream: what it is worth and when
    /// the stream reaches it.
    in_flight: Option<InFlight>,
    /// The recent swing as of what the stream shows (captions; the score uses the fresh view's).
    swing_stream: Option<Swing>,
    leverage_index: Option<f32>,
    /// Baseball: the side held hitless in the stream's state.
    hitless_stream: Option<(Side, bool)>,
    excitement: f32,
    /// Can stay featured.
    eligible: bool,
    /// Can be cut to.
    cut_ok: bool,
}

impl Scored<'_> {
    fn margin(&self) -> i32 {
        self.eval_fresh.margin
    }

    /// Share of the game left (the game that finishes sooner wins a tie).
    fn share_left(&self) -> f32 {
        let g = self.fresh.game;
        if let Some(b) = g.diamond() {
            let half = if b.half.batting() == Some(Side::Away)
                || b.half == crate::model::InningHalf::Middle
            {
                1.0
            } else {
                0.5
            };
            return (f32::from(g.sport.periods().saturating_sub(g.period)) + half) / 9.0;
        }
        let total = (u32::from(g.sport.periods()) * g.sport.period_secs()).max(1) as f32;
        g.regulation_secs_left() as f32 / total
    }

    fn reason_text(&self) -> String {
        reason_text(
            self.content,
            self.reason,
            self.fresh.game,
            self.favorite,
            self.lookahead_reason == Some(self.reason),
        )
    }
}

/// Short reason string with the content type (SPEC §3.8, §4.2): "Live — CWT two-minute drill",
/// "Highlight — CWT two-minute drill (your team)".
pub fn reason_text(
    content: ContentType,
    reason: Reason,
    g: &Game,
    favorite: bool,
    coming_up: bool,
) -> String {
    let side = match reason {
        Reason::TwoMinuteDrill
        | Reason::GoalToGo
        | Reason::RedZone
        | Reason::FourthDown
        | Reason::TwoPointTry
        | Reason::LastShot
        | Reason::TyingRunUp
        | Reason::WalkOff
        | Reason::LateHighLeverage
        | Reason::HighLeverage => g.situation.possession,
        _ => None,
    };
    let subject = side.map_or_else(|| g.matchup(), |s| g.team(s).abbr.clone());
    let mut out = format!(
        "{} — {} {}",
        content.label(),
        subject,
        reason.label().to_lowercase()
    );
    if favorite {
        out.push_str(" (your team)");
    }
    if coming_up {
        out.push_str(" · coming up");
    }
    out
}

/// Tie-break order (SPEC §4.3): FeatureScore, then higher live leverage, then the game that
/// finishes sooner, then stronger user preference, then live gameplay over a highlight, then the
/// wilder game, then the lower tile number (determinism).
fn rank(a: &Scored, b: &Scored, score: impl Fn(&Scored) -> f32) -> Ordering {
    let cmp_f = |x: f32, y: f32| {
        if (x - y).abs() <= 1e-3 {
            Ordering::Equal
        } else {
            x.partial_cmp(&y).unwrap_or(Ordering::Equal)
        }
    };
    cmp_f(score(a), score(b))
        .then_with(|| {
            cmp_f(
                a.leverage_index.unwrap_or(0.0),
                b.leverage_index.unwrap_or(0.0),
            )
        })
        .then_with(|| cmp_f(b.share_left(), a.share_left()))
        .then_with(|| cmp_f(a.challenger.user_team, b.challenger.user_team))
        .then_with(|| b.content.rank().cmp(&a.content.rank()))
        .then_with(|| cmp_f(a.excitement, b.excitement))
        .then_with(|| b.c.tile.cmp(&a.c.tile))
}

/// Fallback when nothing passes the filter (SPEC §3.2, §7): a favorite's game, then the closest
/// game, then the wildest one.
fn fallback_rank(a: &Scored, b: &Scored) -> Ordering {
    a.favorite
        .cmp(&b.favorite)
        .then_with(|| b.margin().cmp(&a.margin()))
        .then_with(|| {
            a.excitement
                .partial_cmp(&b.excitement)
                .unwrap_or(Ordering::Equal)
        })
        .then_with(|| rank(a, b, |s| s.challenger.total))
}

/// A moment the featured game's data showed before its stream did. Until the stream reaches it
/// (`until`), the featured game keeps at least `total` and the "situation ended" and garbage-time
/// waivers wait, so the director never drops a moment the viewer hasn't seen yet.
#[derive(Debug, Clone, Copy, PartialEq)]
struct InFlight {
    /// FeatureScore of the moment as the scorer saw it, without the lookahead bonus.
    total: f32,
    until: Millis,
}

/// Add a moment to the held set, keeping only entries that no other entry covers (a bigger score
/// held at least as long).
fn hold_moment(held: &mut Vec<InFlight>, m: InFlight) {
    if held
        .iter()
        .any(|h| h.total >= m.total && h.until >= m.until)
    {
        return;
    }
    held.retain(|h| !(h.total <= m.total && h.until <= m.until));
    held.push(m);
}

#[derive(Debug, Clone)]
pub struct Director {
    pub cfg: DirectorConfig,
    featured: Option<u8>,
    featured_since: Millis,
    reason: Reason,
    pinned: Option<u8>,
    /// Strongest tier the featured game has shown since the cut ("situation ended" detection).
    peak_tier: Option<u8>,
    /// Best content class the featured tile has shown since the cut ("content degraded").
    peak_content: Option<ContentType>,
    /// Moments of the featured game still on their way to its stream.
    in_flight: Vec<InFlight>,
    content: ContentTracker,
    /// Sticky garbage time: game → the margin line it must fall back below.
    garbage: HashMap<GameId, i32>,
    /// (tile, trigger) → when the trigger first showed in the freshest state.
    fresh_since: HashMap<(u8, Reason), Millis>,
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
            reason: Reason::BestAvailable,
            pinned: None,
            peak_tier: None,
            peak_content: None,
            in_flight: vec![],
            content: ContentTracker::default(),
            garbage: HashMap::new(),
            fresh_since: HashMap::new(),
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

    fn reset_hold(&mut self) {
        self.peak_tier = None;
        self.peak_content = None;
        self.in_flight.clear();
    }

    /// The biggest moment of the featured game that its stream hasn't reached yet.
    fn held_moment(&self, now: Millis) -> Option<f32> {
        self.in_flight
            .iter()
            .filter(|h| now < h.until)
            .map(|h| h.total)
            .reduce(f32::max)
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
        self.reset_hold();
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
            score: 0.0,
            content: ContentType::Unknown,
            preemptive: false,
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
        self.reason = Reason::BestAvailable; // recomputed next tick
        self.reset_hold();
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Unpin,
            from: Some(tile),
            to: tile,
            game_id: String::new(),
            reason: Reason::Pinned,
            score: 0.0,
            content: ContentType::Unknown,
            preemptive: false,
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

    /// Show this tile large without pinning it. A pin on another tile is released so the switch
    /// sticks; the director can cut away when a challenger clears the hysteresis.
    pub fn feature(&mut self, tile: u8, now: Millis, matchup: &str) {
        if self.featured == Some(tile) {
            return;
        }
        let from = self.featured;
        self.pinned = None;
        self.featured = Some(tile);
        self.featured_since = now;
        self.reason = Reason::BestAvailable;
        self.reset_hold();
        self.push_log(Decision {
            at: now,
            kind: DecisionKind::Switch,
            from,
            to: tile,
            game_id: String::new(),
            reason: Reason::BestAvailable,
            score: 0.0,
            content: ContentType::Unknown,
            preemptive: false,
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
        self.reset_hold();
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
            score: 0.0,
            content: ContentType::Unknown,
            preemptive: false,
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

    /// Lookahead windows: SituationScore counts the freshest state that reaches a stream within
    /// `full_lead_ms`; the anticipation bonus looks as far as `max_lead_ms` (faded). Turning the
    /// lookahead off scores what the stream shows.
    fn leads(&self) -> (u64, u64) {
        let a = &self.cfg.anticipation;
        if a.enabled {
            (a.full_lead_ms, a.max_lead_ms.max(a.full_lead_ms))
        } else {
            (0, 0)
        }
    }

    fn eval_ctx(&self, slate: &Slate, v: View<'_>) -> EvalCtx {
        let g = v.game;
        let dead_ball_after_score = slate.last_play_as_of(&g.id, v.at).is_some_and(|p| {
            p.play_type.is_scoring()
                || matches!(p.play_type, PlayType::ExtraPoint | PlayType::TwoPoint)
        });
        EvalCtx {
            dead_ball_after_score,
            home_wp: inputs::home_wp(g, &self.cfg).map(|(wp, _)| wp),
            feed_wp: g.win_prob.map(|w| w.home),
            leverage_index: inputs::leverage_index(g, &self.cfg),
            stage: inputs::stakes(g).0,
            hitless: inputs::hitless_side(g, slate, &self.cfg),
        }
    }

    /// FeatureScore parts shared by both views.
    #[allow(clippy::too_many_arguments)]
    fn parts(
        &self,
        g: &Game,
        eval: &SituationEval,
        ctx: &EvalCtx,
        garbage: bool,
        content: ContentType,
        anticipation: f32,
        swing: Option<Swing>,
        trusted: bool,
    ) -> FeatureParts {
        let cfg = &self.cfg;
        let li = if trusted { ctx.leverage_index } else { None };
        let situation = score::situation_score(eval, ctx.home_wp, li, cfg);
        let favorites = inputs::favorite_sides(g, cfg);
        let (stage, high_implication) = inputs::stakes(g);
        FeatureParts {
            situation,
            sport_weight: cfg.sport_weight(g.sport),
            playoff: stage.multiplier(cfg),
            liveness: if garbage { cfg.liveness.garbage } else { 1.0 },
            content: content.multiplier(&cfg.content),
            user_team: score::user_team_bonus(&favorites, g, eval, cfg),
            user_sport: if cfg.favorite_sports.contains(&g.sport) {
                cfg.user.sport_bonus
            } else {
                0.0
            },
            anticipation,
            swing: score::swing_bonus(swing, cfg),
            upset_ranked: score::upset_ranked_bonus(g, eval, cfg),
            high_implication: if high_implication {
                cfg.playoff.high_implication_bonus
            } else {
                0.0
            },
        }
    }

    /// Sticky garbage time (SPEC §3.2): once in, a game stays in until its margin falls back below
    /// the line it crossed. The stored line only ever moves down: a lead that grows while the
    /// game is in garbage time does not raise the bar for leaving it.
    fn garbage_now(&mut self, g: &Game, eval: &SituationEval) -> bool {
        match eval.garbage_line {
            Some(line) => {
                self.garbage
                    .entry(g.id.clone())
                    .and_modify(|l| *l = (*l).min(line))
                    .or_insert(line);
                true
            }
            None => match self.garbage.get(&g.id) {
                Some(line) if eval.margin >= *line => true,
                Some(_) => {
                    self.garbage.remove(&g.id);
                    false
                }
                None => false,
            },
        }
    }

    fn score_candidate<'s>(
        &mut self,
        now: Millis,
        slate: &'s Slate,
        c: &Candidate,
    ) -> Option<Scored<'s>> {
        let (situation_lead, anticipation_lead) = self.leads();
        let stream = view(slate, &c.game_id, c.delay_ms, 0, now)?;
        let fresh = view(slate, &c.game_id, c.delay_ms, situation_lead, now)?;
        let ahead = view(slate, &c.game_id, c.delay_ms, anticipation_lead, now)?;
        // A decoded stream whose clock has not lined up with the feed cannot win the feature on a
        // moment: its triggers, leverage and lookahead do not count until it is synced.
        let trusted = c.clock_ready;
        let ctx_fresh = self.eval_ctx(slate, fresh);
        let ctx_stream = self.eval_ctx(slate, stream);
        let mut eval_fresh = situations::evaluate(fresh.game, &ctx_fresh, &self.cfg);
        let mut eval_stream = if stream.at == fresh.at {
            eval_fresh.clone()
        } else {
            situations::evaluate(stream.game, &ctx_stream, &self.cfg)
        };
        let mut eval_ahead = if ahead.at == fresh.at {
            eval_fresh.clone()
        } else {
            situations::evaluate(ahead.game, &self.eval_ctx(slate, ahead), &self.cfg)
        };
        if !trusted {
            eval_fresh.triggers.clear();
            eval_stream.triggers.clear();
            eval_ahead.triggers.clear();
        }
        let garbage = self.garbage_now(fresh.game, &eval_fresh);
        let raw = content::classify(c, &self.cfg.content);
        let content = self
            .content
            .update(c.tile, raw, now, self.cfg.content.smoothing_ms);

        // Delayed-stream lookahead: the strongest P1–P3 trigger in the data ahead of the stream
        // that the stream does not show yet, and when it will.
        let mut lookahead = None;
        let mut lookahead_reason = None;
        let top = eval_ahead
            .triggers
            .iter()
            .find(|t| t.reason.tier().is_some_and(|tier| tier <= 3))
            .copied();
        self.fresh_since
            .retain(|(tile, r), _| *tile != c.tile || eval_ahead.has(*r));
        if let Some(t) = top {
            let since = *self
                .fresh_since
                .entry((c.tile, t.reason))
                .or_insert(ahead.at);
            if ahead.at > stream.at && !eval_stream.has(t.reason) {
                lookahead = Some(Lookahead {
                    tier: t.reason.tier().unwrap_or(9),
                    remaining_ms: (since + c.delay_ms).saturating_sub(now),
                });
                lookahead_reason = Some(t.reason);
            }
        }
        let approaching =
            trusted && situations::approaching_window(fresh.game, &eval_fresh, &self.cfg);
        let anticipation = score::anticipation_bonus(lookahead, approaching, &self.cfg);
        let swing = inputs::recent_swing(slate, &c.game_id, fresh.at, &self.cfg);
        let swing_stream = inputs::recent_swing(slate, &c.game_id, stream.at, &self.cfg);
        let challenger = score::combine(&self.parts(
            fresh.game,
            &eval_fresh,
            &ctx_fresh,
            garbage,
            content,
            anticipation,
            swing,
            trusted,
        ));
        let on_screen = score::combine(&self.parts(
            stream.game,
            &eval_stream,
            &ctx_stream,
            garbage,
            content,
            0.0,
            swing_stream,
            trusted,
        ));
        let incumbent = if on_screen.total > challenger.total {
            on_screen
        } else {
            challenger
        };
        let incumbent_tier = match (eval_fresh.top_tier(), eval_stream.top_tier()) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        // The scored state shows a stronger situation than the stream does: the stream reaches it
        // at `fresh.at + delay`. Held for the featured game so the moment airs before a cut.
        let tier_rank = |t: Option<u8>| t.unwrap_or(u8::MAX);
        let in_flight = (fresh.at > stream.at
            && tier_rank(eval_fresh.top_tier()) < tier_rank(eval_stream.top_tier()))
        .then(|| InFlight {
            total: challenger.total - challenger.anticipation,
            until: fresh.at + c.delay_ms,
        });
        let favorite = !inputs::favorite_sides(fresh.game, &self.cfg).is_empty();
        let reason = match eval_fresh.primary() {
            Some(p) => p.reason,
            None if challenger.swing > 0.0 => Reason::WpSwing,
            None if challenger.user_team > 0.0 => Reason::FavoriteTeam,
            None => Reason::BestAvailable,
        };
        let is_featured = self.featured == Some(c.tile);
        let content_ok = !(self.cfg.content.exclude_other && content == ContentType::Other);
        // The stream decides whether the game is on: a game final in the data may still be
        // playing on a delayed stream.
        let stream_on = stream.game.status == GameStatus::InProgress;
        let live_tile = c.break_state.is_live() || (is_featured && self.watchable_likely(c));
        let cut_ok = c.break_state.is_live() && stream_on && content_ok;
        let eligible = if is_featured {
            live_tile && stream_on && content_ok
        } else {
            cut_ok
        };
        Some(Scored {
            c: c.clone(),
            stream,
            fresh,
            hitless_stream: ctx_stream.hitless,
            leverage_index: if trusted {
                ctx_fresh.leverage_index
            } else {
                None
            },
            excitement: inputs::excitement(slate, &c.game_id, fresh.at),
            eval_fresh,
            eval_stream,
            challenger,
            incumbent,
            incumbent_tier,
            reason,
            content,
            garbage,
            favorite,
            lookahead_reason,
            in_flight,
            swing_stream,
            eligible,
            cut_ok,
        })
    }

    /// FeatureScore of a game with no tile (for the polling budget): no stream, content unknown.
    pub fn rate_untiled(&self, slate: &Slate, g: &Game, now: Millis) -> (f32, SituationEval) {
        let v = View { game: g, at: now };
        let ctx = self.eval_ctx(slate, v);
        let eval = situations::evaluate(g, &ctx, &self.cfg);
        let garbage = eval.garbage_line.is_some()
            || self
                .garbage
                .get(&g.id)
                .is_some_and(|line| eval.margin >= *line);
        let approaching = situations::approaching_window(g, &eval, &self.cfg);
        let anticipation = score::anticipation_bonus(None, approaching, &self.cfg);
        let swing = inputs::recent_swing(slate, &g.id, now, &self.cfg);
        let b = score::combine(&self.parts(
            g,
            &eval,
            &ctx,
            garbage,
            ContentType::Unknown,
            anticipation,
            swing,
            true,
        ));
        (b.total, eval)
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
        let tiles: Vec<u8> = cands.iter().map(|c| c.tile).collect();
        self.content.retain(|t| tiles.contains(&t));
        self.fresh_since.retain(|(t, _), _| tiles.contains(t));

        // 1. Score every tile.
        let mut scored: Vec<Scored> = Vec::new();
        for c in cands {
            if let Some(s) = self.score_candidate(now, slate, c) {
                scored.push(s);
            }
        }
        let cfg = self.cfg.clone();

        // 2. Filter and rank the challengers (SPEC §4.3).
        let any_clean = scored.iter().any(|s| s.cut_ok && !s.garbage);
        let passes = |s: &Scored| {
            s.cut_ok
                && (s.challenger.total >= cfg.min_feature_score || s.favorite)
                && (!s.garbage || (s.favorite && !any_clean))
        };
        let best: Option<Scored> = scored
            .iter()
            .filter(|s| passes(s))
            .max_by(|a, b| rank(a, b, |s| s.challenger.total))
            .cloned();
        let fallback: Option<Scored> = scored
            .iter()
            .filter(|s| s.cut_ok)
            .max_by(|a, b| fallback_rank(a, b))
            .cloned();
        // Optional "must feature my team if close and late" override (SPEC §3.5).
        let must: Option<Scored> = if cfg.user.must_feature_close_late {
            scored
                .iter()
                .filter(|s| s.cut_ok && s.favorite && s.eval_fresh.close_late)
                .max_by(|a, b| rank(a, b, |s| s.challenger.total))
                .cloned()
        } else {
            None
        };

        let mut switched = false;
        let mut preemptive = false;
        let mut pending = None;
        let featured_entry = self
            .featured
            .and_then(|f| scored.iter().find(|s| s.c.tile == f).cloned());
        let barrier = cfg.switch_barrier();
        let mut free = false;
        // The challenger the featured game is measured against (the dwell's switch pressure).
        let mut rival: Option<(u8, f32)> = best.as_ref().map(|b| (b.c.tile, b.challenger.total));

        if let Some(p) = self.pinned {
            // Pinned: grid stays; suggestions become toasts.
            let pinned_score = scored
                .iter()
                .find(|s| s.c.tile == p)
                .map_or(0.0, |s| s.incumbent.total);
            if let Some(b) = &best {
                if b.c.tile != p && b.challenger.total > pinned_score + barrier {
                    self.suggest(now, b, slate, "you've pinned a game", &mut toasts);
                }
            }
        } else if self.featured.is_none() || featured_entry.is_none() {
            // Initial pick (not a cut): the best item, else the fallback, else the first tile.
            let pick = must
                .clone()
                .or_else(|| best.clone())
                .or_else(|| fallback.clone())
                .or_else(|| scored.first().cloned());
            if let Some(s) = pick {
                self.cut(now, None, &s, DecisionKind::Initial, false);
            }
        } else if let Some(f) = featured_entry.clone() {
            if !f.eligible {
                // Featured tile is in (likely) break, off air, or the game ended.
                let ready_at = match f.c.break_state {
                    BreakState::LikelyBreak => {
                        // A field goal or try is itself the stoppage: stay until it has been on
                        // the stream for a moment.
                        let shown = slate
                            .last_score(&f.c.game_id)
                            .filter(|_| self.score_in_flight(slate, &f.c, now))
                            .map_or(0, |ls| {
                                ls.at + f.c.delay_ms + cfg.safeguards.score_on_stream_grace_ms
                            });
                        (f.c.break_since + f.c.delay_ms).max(shown)
                    }
                    _ => now,
                };
                // Hold-slate keeps a featured game through a break, never past its end (SPEC §7:
                // a game that is over leaves the feature).
                let game_over = f.c.break_state == BreakState::Final
                    || f.stream.game.status != GameStatus::InProgress;
                let hold_slate = cfg.on_featured_break == FeaturedBreakPolicy::HoldSlate
                    && f.c.break_state != BreakState::Live
                    && !game_over;
                let target = must
                    .clone()
                    .or_else(|| best.clone())
                    .or_else(|| fallback.clone())
                    .filter(|t| t.c.tile != f.c.tile);
                if cfg.enabled && !hold_slate {
                    if now >= ready_at {
                        if let Some(t) = target {
                            self.cut(now, Some(f.c.tile), &t, DecisionKind::LeaveBreak, false);
                            switched = true;
                            toasts.push(self.switch_toast(slate, &t, false));
                        }
                    } else {
                        pending = target.map(|t| Pending {
                            tile: t.c.tile,
                            ready_at,
                            reason: t.reason,
                        });
                    }
                } else if !cfg.enabled {
                    if let Some(t) = &target {
                        self.suggest(now, t, slate, "director off", &mut toasts);
                    }
                }
            } else {
                // Hysteresis (SPEC §4.4), waived when the featured item's score dropped sharply.
                let situation_ended = self
                    .peak_tier
                    .is_some_and(|peak| f.incumbent_tier.is_none_or(|now_tier| now_tier > peak));
                let content_degraded = self
                    .peak_content
                    .is_some_and(|c0| f.content.rank() > c0.rank());
                // A moment still on its way to the featured stream keeps its score, and the
                // drop waivers wait until it has aired. A degraded picture still frees the cut:
                // the stream isn't showing the game.
                let held = self.held_moment(now);
                let incumbent_total = held.map_or(f.incumbent.total, |h| h.max(f.incumbent.total));
                free = (held.is_none() && (f.garbage || situation_ended)) || content_degraded;
                let required = if free {
                    incumbent_total
                } else {
                    incumbent_total + barrier
                };
                // The must-feature override (SPEC §3.5) holds the featured game while it is the
                // user's close-and-late game: only another must-feature game may take over, and
                // only past the hysteresis. Otherwise the next tick would force it straight back.
                let featured_is_must =
                    cfg.user.must_feature_close_late && f.favorite && f.eval_fresh.close_late;
                let forced = must
                    .as_ref()
                    .filter(|m| m.c.tile != f.c.tile && !featured_is_must)
                    .cloned();
                let challenger = if featured_is_must {
                    must.clone().filter(|m| m.c.tile != f.c.tile)
                } else {
                    forced.clone().or_else(|| best.clone())
                };
                rival = challenger
                    .as_ref()
                    .filter(|b| b.c.tile != f.c.tile)
                    .map(|b| (b.c.tile, b.challenger.total));
                if let Some(b) = challenger {
                    let wins = forced.is_some() || b.challenger.total > required;
                    if b.c.tile != f.c.tile && wins {
                        if !cfg.enabled {
                            self.suggest(now, &b, slate, "director off", &mut toasts);
                        } else if self.score_in_flight(slate, &f.c, now) {
                            // A score in the data that the featured stream hasn't shown yet (plus
                            // a few seconds for the call) holds the cut.
                            let ready_at = slate.last_score(&f.c.game_id).map_or(now, |ls| {
                                ls.at + f.c.delay_ms + cfg.safeguards.score_on_stream_grace_ms
                            });
                            pending = Some(Pending {
                                tile: b.c.tile,
                                ready_at,
                                reason: b.reason,
                            });
                        } else {
                            // Preemptive: the reason is still ahead of the target's stream, or
                            // the lookahead bonus is what cleared the bar (SPEC §3.6, §4.5).
                            let pre = b.challenger.anticipation > 0.0
                                && b.lookahead_reason.is_some()
                                && (b.lookahead_reason == Some(b.reason)
                                    || b.challenger.total - b.challenger.anticipation <= required);
                            self.cut(now, Some(f.c.tile), &b, DecisionKind::Switch, pre);
                            switched = true;
                            preemptive = pre;
                            toasts.push(self.switch_toast(slate, &b, pre));
                        }
                    }
                }
            }
        }

        // 3. Hold bookkeeping and the caption reason for the featured game.
        let featured_now = self
            .featured
            .and_then(|f| scored.iter().find(|s| s.c.tile == f));
        if let (Some(f), None) = (featured_now, self.pinned) {
            if !switched
                && featured_entry
                    .as_ref()
                    .is_some_and(|e| e.c.tile == f.c.tile)
            {
                if let Some(t) = f.incumbent_tier {
                    self.peak_tier = Some(self.peak_tier.map_or(t, |p| p.min(t)));
                }
                if self
                    .peak_content
                    .is_none_or(|c0| f.content.rank() < c0.rank())
                {
                    self.peak_content = Some(f.content);
                }
                self.in_flight.retain(|h| now < h.until);
                if let Some(m) = f.in_flight {
                    hold_moment(&mut self.in_flight, m);
                }
            }
            self.reason = f.reason;
        }
        if switched {
            free = false;
        }

        // 4. Output.
        let caption = featured_now.and_then(|f| self.caption_for(f, &scored, writer));
        let mut rows: Vec<TileScore> = scored
            .iter()
            .map(|s| {
                let is_featured = self.featured == Some(s.c.tile);
                let b = if is_featured {
                    s.incumbent
                } else {
                    s.challenger
                };
                TileScore {
                    tile: s.c.tile,
                    game_id: s.c.game_id.clone(),
                    matchup: s.fresh.game.matchup(),
                    score: (b.total * 10.0).round() / 10.0,
                    reason: s.reason,
                    reason_text: s.reason_text(),
                    content: s.content,
                    anticipation: s.challenger.anticipation > 0.0 && s.lookahead_reason.is_some(),
                    garbage: s.garbage,
                    excluded: !s.eligible,
                    break_state: s.c.break_state,
                    breakdown: b.rounded(),
                }
            })
            .collect();
        rows.sort_by(|a, b| {
            a.excluded
                .cmp(&b.excluded)
                .then(b.score.partial_cmp(&a.score).unwrap_or(Ordering::Equal))
                .then(a.tile.cmp(&b.tile))
        });

        let held = self.held_moment(now);
        let dwell = self.featured.map(|ft| {
            let f_score = scored
                .iter()
                .find(|s| s.c.tile == ft)
                .map_or(0.0, |s| s.incumbent.total)
                .max(held.unwrap_or(0.0));
            let need = if free { f_score } else { f_score + barrier };
            let pressure = rival
                .filter(|(tile, _)| *tile != ft)
                .map_or(0.0, |(_, total)| (total / need.max(1.0)).clamp(0.0, 1.0));
            Dwell {
                since: self.featured_since,
                barrier: if free { 0.0 } else { barrier },
                free,
                pressure,
            }
        });

        DirectorOutput {
            enabled: self.cfg.enabled,
            featured: self.featured,
            featured_game: featured_now.map(|s| s.c.game_id.clone()),
            switched,
            preemptive,
            caption,
            scores: rows,
            dwell,
            pinned: self.pinned,
            pending,
            toasts,
        }
    }

    /// The "Why we're here" card for the featured tile, from what its stream shows. It only
    /// appears for a reason that is on screen (or coming up on it), never over a commercial.
    fn caption_for(
        &self,
        f: &Scored,
        all: &[Scored],
        writer: Option<&dyn CaptionWriter>,
    ) -> Option<Caption> {
        if !f.c.break_state.is_live() || !f.c.clock_ready {
            return None;
        }
        let g = f.stream.game;
        let (reason, coming_up) = if self.pinned.is_some() {
            (Reason::Pinned, false)
        } else if let Some(p) = f.eval_stream.primary() {
            (p.reason, false)
        } else if let Some(r) = f.lookahead_reason {
            (r, true)
        } else if f
            .swing_stream
            .is_some_and(|w| w.abs >= self.cfg.swing.min_swing)
        {
            (Reason::WpSwing, false)
        } else {
            return None;
        };
        // The swing as of what each stream shows, so it agrees with the win probability printed
        // beside it.
        let max_swing = all
            .iter()
            .filter_map(|s| s.swing_stream.map(|w| w.abs))
            .fold(0.0f32, f32::max);
        let facts = CaptionFacts {
            game: g,
            eval: &f.eval_stream,
            content: f.content,
            coming_up,
            favorite: f.favorite,
            feed_wp: g.win_prob.map(|w| w.home),
            swing: f.swing_stream,
            biggest_swing: f
                .swing_stream
                .is_some_and(|w| w.abs >= max_swing && max_swing >= self.cfg.swing.min_swing),
            hitless: f.hitless_stream,
        };
        let base = caption::build(reason, &facts);
        Some(caption::with_writer(base, writer, &facts))
    }

    /// The featured tile is in LIKELY_BREAK but visibly still showing the game.
    fn watchable_likely(&self, c: &Candidate) -> bool {
        let held = c.bug_on_screen
            && c.cause
                .is_some_and(|s| s.prior() <= self.cfg.safeguards.likely_hold_max_prior);
        // A review keeps the game on the air even where there is no scorebug to read.
        let on_air = c.cause.is_some_and(Stoppage::on_air);
        c.break_state == BreakState::LikelyBreak && (held || on_air)
    }

    /// The candidate's game has a scoring play in the data that its stream hasn't shown yet (or
    /// only just showed). Cutting away now would miss it on screen.
    fn score_in_flight(&self, slate: &Slate, c: &Candidate, now: Millis) -> bool {
        let grace = self.cfg.safeguards.score_on_stream_grace_ms;
        slate
            .last_score(&c.game_id)
            .is_some_and(|ls| now >= ls.at && now < ls.at + c.delay_ms + grace)
    }

    fn cut(
        &mut self,
        now: Millis,
        from: Option<u8>,
        s: &Scored,
        kind: DecisionKind,
        preemptive: bool,
    ) {
        self.featured = Some(s.c.tile);
        self.featured_since = now;
        self.reason = s.reason;
        self.peak_tier = s.eval_fresh.top_tier();
        self.peak_content = Some(s.content);
        self.in_flight = s.in_flight.into_iter().collect();
        self.push_log(Decision {
            at: now,
            kind,
            from,
            to: s.c.tile,
            game_id: s.c.game_id.clone(),
            reason: s.reason,
            score: s.challenger.total,
            content: s.content,
            preemptive,
        });
    }

    fn switch_toast(&self, slate: &Slate, s: &Scored, preemptive: bool) -> Toast {
        let who = slate
            .game(&s.c.game_id)
            .map(|g| format!("{} at {}", g.away.name, g.home.name))
            .unwrap_or_default();
        let text = if preemptive {
            format!(
                "Switched early to {who} — {} coming up on this stream",
                s.lookahead_reason.unwrap_or(s.reason).label()
            )
        } else {
            format!("Switched to {who} · {}", s.reason_text())
        };
        Toast {
            kind: ToastKind::Switch,
            text,
        }
    }

    fn suggest(
        &mut self,
        now: Millis,
        s: &Scored,
        slate: &Slate,
        why: &str,
        toasts: &mut Vec<Toast>,
    ) {
        let repeat = self.last_suggestion.is_some_and(|(t, r, at)| {
            t == s.c.tile
                && r == s.reason
                && now.saturating_sub(at) < self.cfg.safeguards.suggestion_cooldown_ms
        });
        if repeat {
            return;
        }
        self.last_suggestion = Some((s.c.tile, s.reason, now));
        let m = slate
            .game(&s.c.game_id)
            .map(|g| g.matchup())
            .unwrap_or_default();
        toasts.push(Toast {
            kind: ToastKind::Suggestion,
            text: format!("Director suggests {m} ({}) · {why}", s.reason.label()),
        });
    }
}

#[cfg(test)]
mod tests;
