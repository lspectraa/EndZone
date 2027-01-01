//! The director: EndZone's featured-game algorithm (SPEC v1.1, ADR-010, which supersedes ADR-006).
//!
//! Every tick it computes a FeatureScore for each tile ([`score`]) from the situation triggers of
//! the game's freshest state ([`situations`]), the stream's content type ([`content`]), the user's
//! favorites, the game's stakes and the delayed-stream lookahead ([`inputs`]). Then it picks
//! ([`Director::tick`]):
//!
//! 1. **Pin** — a pinned tile stays featured; suggestions become toasts. A commercial, a
//!    halftime or an intermission on that tile does not: the director (and its audio) moves
//!    to another live game, and comes back when the pin is on again.
//! 2. **Director off** — the grid stays put; suggestions become toasts. A game the user
//!    picked holds for `manual_hold_ms` (a commercial on that tile still leaves at once).
//! 3. **Never feature a break** — a featured tile that enters BREAK is left at once; one in
//!    LIKELY_BREAK after its stream delay (a weak stoppage with the scorebug on screen, or a
//!    review, is held). Tiles in LIKELY_BREAK are never cut *to*. A tile that just came back
//!    from a commercial is not cut to until the next commercial check still shows the game,
//!    unless the featured tile is itself off the air: a known break is left for that game.
//! 4. **Filter and rank** — items below the minimum FeatureScore, and garbage-time games, are not
//!    featured unless they are a favorite team's (or nothing better exists). Ties: higher
//!    leverage, then the game that finishes sooner, then user preference, then live over a
//!    highlight.
//! 5. **Hysteresis** — the featured item keeps a stickiness bonus and a challenger must beat it by
//!    a margin, unless the featured item's score dropped sharply (it entered garbage time, its
//!    situation ended, or its content type degraded). The two are whole right after a cut and ease
//!    while the item stays up (`DirectorConfig::eased_barrier`, ez-082).
//! 6. **Don't cut away before the play is on screen** — the featured game is judged on the better
//!    of its stream's state and its freshest state, a moment that ended in the data before the
//!    stream showed it keeps its score until the stream catches up (`InFlight`), and a score in
//!    the data holds the cut until the stream has shown it.
//! 7. **Cut between plays** — a FeatureScore cut waits for play to stop on the featured stream
//!    (`stoppage`), at most `StoppageConfig::max_wait_ms`. Big moments and breaks do not wait.
//!
//! ADR-018: a fight card goes through the same steps, one bout at a time. The gap between two bouts
//! is an intermission and is left like any other, once the stream has shown the finish and the
//! period-break buffer is over ([`Slate::bout_just_ended`]). The way back is the next bout's
//! **Round Start** on the stream, not its walkouts (`playing`): those run about five minutes and
//! score next to nothing. The hysteresis does not count against that return (`left_for_gap`), or a
//! quiet game elsewhere would keep the picture until its next commercial. See
//! docs/adrs/018-fight-cards.md.
//!
//! Deterministic and explainable: no clock reads, no randomness, no model call. Every score carries
//! its [`FeatureBreakdown`].

pub mod auto_layout;
pub mod caption;
pub mod config;
pub mod content;
pub mod inputs;
pub mod moments;
pub mod sampling;
pub mod score;
pub mod situations;
pub mod slots;
mod stoppage;

use crate::breaks::watermark::WatermarkSignal;
use crate::breaks::Stoppage;
use crate::data::slate::Slate;
use crate::fight::{Bout, FightCard};
use crate::model::{
    BreakState, DetectionMode, Game, GameId, GameStatus, Millis, PlayType, Side,
    MAX_STREAM_DELAY_MS,
};
pub use auto_layout::AutoStyle;
use caption::{Caption, CaptionFacts, CaptionWriter};
pub use config::{
    AutoLayoutConfig, DirectorConfig, FeaturedBreakPolicy, MultiplierConfig, PinMode, SlotConfig,
    SportMultiplier, StoppageConfig, TeamMultiplier,
};
use content::ContentTracker;
pub use content::ContentType;
use inputs::Swing;
pub use moments::{BigMoment, MomentKind};
pub use score::FeatureBreakdown;
use score::{FeatureParts, Lookahead};
use serde::{Deserialize, Serialize};
pub use situations::Reason;
use situations::{EvalCtx, SituationEval};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use stoppage::Play;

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
    /// The watermark reader's state for this tile (REPLAY / HIGHLIGHT / LIVE tag, network mark
    /// on screen or gone) with its confidence. Unknown when the tile has no recent frame.
    #[serde(default)]
    pub watermark: WatermarkSignal,
    /// False after a decoded tile leaves a commercial, until the next commercial check still
    /// shows the game. Older snapshots and tiles that did not just return default to ready.
    #[serde(default = "yes")]
    pub return_confirmed: bool,
    /// How long the game clock on the picture has read the same time (0 while it runs). None when
    /// no clock has been read lately.
    #[serde(default)]
    pub clock_stopped_ms: Option<u64>,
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
    /// A big moment is coming up on this game's stream: its next play can decide the game, or the
    /// feed has a big play that the stream is about to show. Auto shows the game alone for it
    /// (`auto_layout`, ez-080).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub moment_next: bool,
    /// When the first play of it starts on the stream, or the earliest it can. Not after `now` while
    /// it is on. Only Auto reads it, to leave the layout alone right before the play (ez-082).
    #[serde(skip)]
    pub moment_play_at: Option<Millis>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToastKind {
    /// The director cut (quiet).
    Switch,
    /// A suggestion that didn't move the grid (director off or pinned).
    Suggestion,
    Info,
    /// Something failed. The phone shows only these; the rest is read out (ez-040).
    Error,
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
    /// A big moment (scoring play, lead change or other exciting play) preempted the hysteresis.
    BigMoment,
}

/// The big moment behind a [`DecisionKind::BigMoment`] cut.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentCut {
    pub kind: MomentKind,
    /// "Go-ahead touchdown".
    pub label: String,
    pub tier: u8,
    /// When the moment reaches the stream (data time + the tile's stream delay).
    pub air_at: Millis,
    /// When its play starts there, or the earliest it can (ez-082).
    #[serde(default)]
    pub play_at: Millis,
    /// The cut landed this long before the moment aired. Negative: the director learned of it
    /// too late and cut after it aired (logged, still cut).
    pub lead_ms: i64,
}

/// What became of one big moment (the replay report and tests read this log).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MomentOutcome {
    /// Cut to the game `lead_ms` before the moment aired.
    Cut { at: Millis, lead_ms: u64 },
    /// Cut `late_ms` after the moment aired: the director learned of it late, or it waited
    /// behind a hold or the featured game's own score. Still cut, inside the late window.
    Late { at: Millis, late_ms: u64 },
    /// Cut late, and the stream was already showing a replay: the viewer sees the moment
    /// again in the replay instead of live.
    Replay { at: Millis, late_ms: u64 },
    /// It happened on the featured game: held there until it played out.
    Held,
    /// Director off, a pin or a manual pick: shown as a suggestion only.
    Suggested,
    /// Not cut: its window closed behind a stronger hold, a score still reaching the featured
    /// stream, or a break on its own tile.
    Missed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentRecord {
    pub moment: BigMoment,
    pub tile: u8,
    /// When the director first saw the moment in the data.
    pub seen_at: Millis,
    /// When it reaches the tile's stream.
    pub air_at: Millis,
    pub outcome: MomentOutcome,
}

/// The featured tile is held for a big moment until `until`; only a stronger tier preempts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentHold {
    pub tile: u8,
    pub until: Millis,
    pub tier: u8,
    pub label: String,
    pub side: Side,
    /// When the moment reaches the stream (the rail says "coming up" until then).
    pub air_at: Millis,
    /// The hold's own end. `until` runs past it only while the held stream shows a replay
    /// (`BigMomentConfig::replay_hold_max_ms`).
    #[serde(default)]
    pub base_until: Millis,
    /// The hold is running past `base_until` because the held stream is on a replay.
    #[serde(default)]
    pub replay: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct MomentState {
    seen_at: Millis,
    side: Side,
    kind: moments::MomentKind,
    done: bool,
}

/// A big moment on one tile, with its timing.
#[derive(Debug, Clone)]
struct DueMoment {
    idx: usize,
    m: BigMoment,
    seen_at: Millis,
    air_at: Millis,
    /// When the play starts on the stream.
    play_at: Millis,
    cut_at: Millis,
}

enum MomentStep {
    Idle,
    Wait(Pending),
    Cut(DueMoment),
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
    /// A preemptive switch: driven by the delayed-stream lookahead (SPEC §3.6, §4.5), or a big
    /// moment cut before it reached the stream.
    #[serde(default)]
    pub preemptive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub big_moment: Option<MomentCut>,
    /// How long a FeatureScore cut waited for play to stop (ez-058).
    #[serde(default)]
    pub waited_ms: u64,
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
    /// Points a challenger needs over the featured FeatureScore now: stickiness + margin, eased
    /// while the tile stays up, or 0.
    pub barrier: f32,
    /// The featured item's score dropped sharply: any higher challenger may take over.
    pub free: bool,
    /// Best challenger's score over what it would need, 0..1.
    pub pressure: f32,
    /// A big moment holds the featured tile until this time.
    #[serde(default)]
    pub hold_until: Option<Millis>,
    /// The hold is running on through a replay of the moment.
    #[serde(default)]
    pub hold_replay: bool,
    /// A cut is waiting for play to stop, until this time at the latest.
    #[serde(default)]
    pub stoppage_until: Option<Millis>,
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

/// Play is on, so there is something to cut to. A fight card whose next bout has not started its
/// first round is on the air and is not in play yet.
fn playing(g: &Game) -> bool {
    g.status == GameStatus::InProgress && !g.walkouts()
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
    /// When the lookahead's situation reaches this stream.
    lookahead_airs_at: Option<Millis>,
    /// When the next play starts on this stream, if it could decide the game (football).
    deciding_play: Option<Millis>,
    /// A stronger situation in the scored state than on the stream: what it is worth and when
    /// the stream reaches it.
    in_flight: Option<InFlight>,
    /// The recent swing as of what the stream shows (captions; the score uses the fresh view's).
    swing_stream: Option<Swing>,
    leverage_index: Option<f32>,
    /// Baseball: the side held hitless in the stream's state.
    hitless_stream: Option<(Side, bool)>,
    excitement: f32,
    /// The stream of a fight card shows no round: it is between two bouts, or on the walkouts.
    no_round: bool,
    /// Can stay featured.
    eligible: bool,
    /// Can be cut to.
    cut_ok: bool,
}

/// The stretches of one game, in data time, whose next play could decide it. A delayed stream gets
/// to a short one after the data has left it, so the two current states alone would miss it.
#[derive(Debug, Clone, Default)]
struct Deciding {
    game_id: GameId,
    /// First and last tick of each, oldest first.
    spans: Vec<(Millis, Millis)>,
    /// The last of them is still going on.
    open: bool,
}

impl Scored<'_> {
    fn margin(&self) -> i32 {
        self.eval_fresh.margin
    }

    /// The user set this game's sport or one of its teams to 0x (ez-085): it is featured only
    /// when nothing else can be.
    fn avoided(&self) -> bool {
        self.challenger.avoided()
    }

    /// A favorite's close and late game, for the must-feature override (SPEC §3.5).
    fn must_feature(&self) -> bool {
        self.favorite && self.eval_fresh.close_late && !self.avoided()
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
        if let Some(card) = g.card() {
            return 1.0 - card.share_over() as f32;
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
/// "Highlight — CWT two-minute drill (your team)", "Live — Oliveira vs. Lopes title fight".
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
    let bout = g.card().and_then(FightCard::current);
    let subject = match side {
        Some(s) => g.team(s).abbr.clone(),
        None => bout.map_or_else(|| g.matchup(), Bout::matchup),
    };
    let mut out = format!(
        "{} — {} {}",
        content.label(),
        subject,
        reason.label().to_lowercase()
    );
    if favorite {
        out.push_str(if bout.is_some() {
            " (your fighter)"
        } else {
            " (your team)"
        });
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
        .then_with(|| b.avoided().cmp(&a.avoided()))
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

/// What a switch barrier of `points` (SPEC §4.4, whole or eased) comes to over an item with this
/// score. It grows and shrinks with the user's multiplier on the item (ez-085): raising or lowering
/// every game alike leaves the cuts as they were, and a game at 0x gives way at once.
fn barrier_over(points: f32, b: &FeatureBreakdown) -> f32 {
    points * b.user_multiplier
}

/// Fallback when nothing passes the filter (SPEC §3.2, §7): a favorite's game, then the closest
/// game, then the wildest one. A game the user set to 0x comes after every other (ez-085).
fn fallback_rank(a: &Scored, b: &Scored) -> Ordering {
    (b.avoided().cmp(&a.avoided()))
        .then_with(|| a.favorite.cmp(&b.favorite))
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

/// A FeatureScore cut away from `tile` has been waiting for play to stop since `since`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct StoppageWait {
    tile: u8,
    since: Millis,
    until: Millis,
}

#[derive(Debug, Clone)]
pub struct Director {
    pub cfg: DirectorConfig,
    featured: Option<u8>,
    featured_since: Millis,
    /// The tile of a big-moment cut, and when its play starts there. The switch barrier eases from
    /// then, not from the cut (ez-082).
    early_for: Option<(u8, Millis)>,
    reason: Reason,
    pinned: Option<u8>,
    /// Strongest tier the featured game has shown since the cut ("situation ended" detection).
    peak_tier: Option<u8>,
    /// Best content class the featured tile has shown since the cut ("content degraded").
    peak_content: Option<ContentType>,
    /// Since when the featured tile has been on a replay or highlight (the waiver waits for
    /// `ContentConfig::replay_waiver_ms`).
    replay_since: Option<Millis>,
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
    /// Big moments seen, by (game, data time).
    moments: BTreeMap<(GameId, Millis), MomentState>,
    /// The big-moment hold on the featured tile.
    hold: Option<MomentHold>,
    /// When each tile's game had a situation that decides it, in the data (ez-080).
    deciding: BTreeMap<u8, Deciding>,
    /// Tiles with a big moment coming up on this tick, and when its play starts
    /// ([`TileScore::moment_next`], [`TileScore::moment_play_at`]).
    moments_next: BTreeMap<u8, Option<Millis>>,
    /// A click (manual feature) holds this tile until this time. Big moments become
    /// suggestions, and a challenger cannot cut in. A game that goes off (a commercial,
    /// halftime, an intermission, a delay or the final) still leaves.
    manual_until: Millis,
    /// The tile the click held. Only that tile holds: a cut the director makes ends the hold,
    /// so a replacement never inherits the rest of it (Nov 28 audit, E4).
    manual_tile: Option<u8>,
    moment_log: Vec<MomentRecord>,
    /// Fight cards the director left while no round was on. The next bout takes the feature back at
    /// Round Start when it scores more than the game that is up, without the switch barrier, once
    /// for each gap. A pick or a pin by the user forgets them.
    left_for_gap: BTreeSet<GameId>,
    /// Tiles the user took off the phone's screens. They are rated, and never picked.
    left_out: BTreeSet<u8>,
    /// The cut that is waiting for a stoppage. Gone on the first tick that does not want it.
    waiting: Option<StoppageWait>,
    /// The game the last FeatureScore cut left, and when (`HysteresisConfig::return_guard_ms`).
    just_left: Option<(GameId, Millis)>,
}

/// A commercial, a halftime or an intermission: the pin stays, but it does not keep the picture
/// or the audio. A weather delay and a final do not yield the pin.
fn pin_off_air(scored: &[Scored], pin: u8) -> bool {
    scored.iter().any(|s| {
        s.c.tile == pin
            && matches!(
                s.c.break_state,
                BreakState::Break | BreakState::Halftime | BreakState::Intermission
            )
    })
}

impl Director {
    pub fn new(cfg: DirectorConfig) -> Self {
        Self {
            cfg,
            featured: None,
            featured_since: 0,
            early_for: None,
            reason: Reason::BestAvailable,
            pinned: None,
            peak_tier: None,
            peak_content: None,
            replay_since: None,
            in_flight: vec![],
            content: ContentTracker::default(),
            garbage: HashMap::new(),
            fresh_since: HashMap::new(),
            last_suggestion: None,
            log: vec![],
            pending_toasts: vec![],
            moments: BTreeMap::new(),
            hold: None,
            deciding: BTreeMap::new(),
            moments_next: BTreeMap::new(),
            manual_until: 0,
            manual_tile: None,
            moment_log: vec![],
            left_for_gap: BTreeSet::new(),
            left_out: BTreeSet::new(),
            waiting: None,
            just_left: None,
        }
    }

    /// Every big moment the director acted on (or let go), oldest first.
    pub fn moment_log(&self) -> &[MomentRecord] {
        &self.moment_log
    }

    /// The current big-moment hold, if any.
    pub fn hold(&self) -> Option<&MomentHold> {
        self.hold.as_ref()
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

    /// The user pinned, unpinned or picked a tile: what the director kept about the last one goes.
    fn reset_hold(&mut self) {
        self.left_for_gap.clear();
        self.just_left = None;
        self.peak_tier = None;
        self.peak_content = None;
        self.replay_since = None;
        self.in_flight.clear();
        self.hold = None;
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
            big_moment: None,
            waited_ms: 0,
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
            big_moment: None,
            waited_ms: 0,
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
    /// sticks. The director stays off this game for [`DirectorConfig::manual_hold_ms`], except
    /// when the game goes off (a commercial, halftime, an intermission, a delay or the final),
    /// which leaves at once. Clicking the game already on screen restarts that hold.
    pub fn feature(&mut self, tile: u8, now: Millis, matchup: &str) {
        self.manual_until = now.saturating_add(self.cfg.manual_hold_ms);
        self.manual_tile = Some(tile);
        if self.featured == Some(tile) {
            // Still a pick: a card that was left for its gap has to win the picture back.
            self.left_for_gap.clear();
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
            big_moment: None,
            waited_ms: 0,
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
            big_moment: None,
            waited_ms: 0,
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

    /// The user took the last game off. The next tick picks one when there is one to pick.
    pub fn feature_nothing(&mut self) {
        self.featured = None;
        self.manual_tile = None;
        self.reset_hold();
    }

    /// Which tiles the user took off the phone's screens. For the director they are not there: no
    /// cut, no fallback, no big moment. Only their rows stay, for the lists that show the scores.
    pub fn leave_out(&mut self, tiles: BTreeSet<u8>) {
        self.left_out = tiles;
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
            knockdown: slate
                .knockdown_as_of(&g.id, v.at)
                .is_some_and(|at| v.at.saturating_sub(at) < self.cfg.rules.fight.knockdown_ms),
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
        imminent: f32,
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
            imminent: if trusted { imminent } else { 0.0 },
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

    /// A situation that decides the game is on this stream, or gets there within
    /// [`config::AutoFocusConfig::lead_ms`].
    fn decides_soon(&mut self, now: Millis, s: &Scored<'_>) -> bool {
        let focus = &self.cfg.auto_layout.focus;
        let decides = |eval: &SituationEval| !s.garbage && eval.decides_next(focus.situation_tier);
        let delay = s.c.delay_ms;
        let log = self.deciding.entry(s.c.tile).or_default();
        if log.game_id != s.c.game_id {
            *log = Deciding {
                game_id: s.c.game_id.clone(),
                ..Default::default()
            };
        }
        let on = decides(&s.eval_fresh);
        if on {
            match log.spans.last_mut().filter(|_| log.open) {
                Some((_, to)) => *to = s.fresh.at.max(*to),
                None => log.spans.push((s.fresh.at, s.fresh.at)),
            }
        }
        log.open = on;
        log.spans.retain(|(_, to)| to.saturating_add(delay) >= now);
        s.c.clock_ready
            && (decides(&s.eval_stream)
                || log
                    .spans
                    .iter()
                    .any(|(from, _)| from.saturating_add(delay) <= now + focus.lead_ms))
    }

    fn score_candidate<'s>(
        &mut self,
        now: Millis,
        slate: &'s Slate,
        c: &Candidate,
    ) -> Option<Scored<'s>> {
        let (situation_lead, anticipation_lead) = self.leads();
        let is_featured = self.featured == Some(c.tile);
        let on_stream = view(slate, &c.game_id, c.delay_ms, 0, now)?;
        // A featured card stays on a bout that just ended, so the finish is not cut away from.
        let stream = is_featured
            .then(|| slate.bout_just_ended(&c.game_id, on_stream.at))
            .flatten()
            .map_or(on_stream, |game| View {
                game,
                at: on_stream.at,
            });
        let mut fresh = view(slate, &c.game_id, c.delay_ms, situation_lead, now)?;
        // The data can have the end of a bout the stream is still showing. The card is worth that
        // bout until the stream has shown it, however short it was.
        if stream.game.card().is_some() && playing(stream.game) && !playing(fresh.game) {
            fresh = stream;
        }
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
        let raw = content::classify(c);
        let content = self.content.update(
            c.tile,
            raw,
            now,
            self.cfg.content.smoothing_ms,
            c.break_state.game_off(),
        );

        // Delayed-stream lookahead: the strongest P1–P3 trigger in the data ahead of the stream
        // that the stream does not show yet, and when it will.
        let mut lookahead = None;
        let mut lookahead_reason = None;
        let mut lookahead_airs_at = None;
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
                lookahead_airs_at = Some(since + c.delay_ms);
            }
        }
        let approaching =
            trusted && situations::approaching_window(fresh.game, &eval_fresh, &self.cfg);
        let anticipation = score::anticipation_bonus(lookahead, approaching, &self.cfg);
        let swing = inputs::recent_swing(slate, &c.game_id, fresh.at, &self.cfg);
        let swing_stream = inputs::recent_swing(slate, &c.game_id, stream.at, &self.cfg);
        let multiplier = inputs::user_multiplier(fresh.game, &self.cfg);
        let challenger = score::combine(&self.parts(
            fresh.game,
            &eval_fresh,
            &ctx_fresh,
            garbage,
            content,
            anticipation,
            swing,
            trusted,
            score::imminent_bonus(fresh.game, &eval_fresh, &self.cfg),
        ))
        .times(multiplier);
        let on_screen = score::combine(&self.parts(
            stream.game,
            &eval_stream,
            &ctx_stream,
            garbage,
            content,
            0.0,
            swing_stream,
            trusted,
            score::imminent_bonus(stream.game, &eval_stream, &self.cfg),
        ))
        .times(inputs::user_multiplier(stream.game, &self.cfg));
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
            total: challenger.without_anticipation(),
            until: fresh.at + c.delay_ms,
        });
        let favorite = !inputs::favorite_sides(fresh.game, &self.cfg).is_empty();
        let reason = match eval_fresh.primary() {
            Some(p) => p.reason,
            None if challenger.swing > 0.0 => Reason::WpSwing,
            None if challenger.user_team > 0.0 => Reason::FavoriteTeam,
            None => Reason::BestAvailable,
        };
        let content_ok = !(self.cfg.content.exclude_other && content == ContentType::Other);
        // The stream decides whether the game is on: a game final in the data may still be
        // playing on a delayed stream.
        let stream_on = stream.game.status == GameStatus::InProgress;
        let live_tile = c.break_state.is_live() || (is_featured && self.watchable_likely(c));
        // A commercial that just ended is live, but the next check has to agree before a cut.
        // Cutting on the first return puts an ad on the featured tile when the scorebug flash was wrong.
        let cut_ok =
            c.break_state.is_live() && playing(on_stream.game) && content_ok && c.return_confirmed;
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
            lookahead_airs_at,
            deciding_play: None,
            in_flight,
            swing_stream,
            no_round: on_stream.game.card().is_some() && !playing(on_stream.game),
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
            score::imminent_bonus(g, &eval, &self.cfg),
        ))
        .times(inputs::user_multiplier(g, &self.cfg));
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
        let waited = self.waiting.take();
        self.moments_next.clear();
        let replay_max = self.cfg.big_moment.replay_hold_max_ms;
        if self.hold.as_ref().is_some_and(|h| {
            self.featured != Some(h.tile)
                || now >= h.base_until.saturating_add(replay_max)
                || (now >= h.until && replay_max == 0)
        }) {
            self.hold = None;
        }
        let tiles: Vec<u8> = cands.iter().map(|c| c.tile).collect();
        self.content.retain(|t| tiles.contains(&t));
        self.fresh_since.retain(|(t, _), _| tiles.contains(t));
        self.deciding.retain(|t, _| tiles.contains(t));

        // 1. Score every tile. One the user took off only gets its row.
        let (off, cands): (Vec<&Candidate>, Vec<&Candidate>) =
            cands.iter().partition(|c| self.left_out.contains(&c.tile));
        let mut scored: Vec<Scored> = Vec::new();
        for c in cands {
            if let Some(mut s) = self.score_candidate(now, slate, c) {
                let decides = self.decides_soon(now, &s);
                if decides && (!s.avoided() || self.featured == Some(c.tile)) {
                    let play = &self.cfg.stoppage;
                    s.deciding_play = stoppage::next_play(slate, s.stream.game, c, now, play);
                    self.moments_next.insert(c.tile, s.deciding_play);
                }
                scored.push(s);
            }
        }
        let cfg = self.cfg.clone();
        self.hold_through_replay(now, &scored);

        // 2. Filter and rank the challengers (SPEC §4.3).
        let any_clean = scored
            .iter()
            .any(|s| s.cut_ok && !s.garbage && !s.avoided());
        let passes = |s: &Scored| {
            // ADR-010 / ez-085: the floor asks whether the game is worth featuring at all, so it
            // is measured before the user's multiplier.
            // See docs/adr/ADR-010-featured-game-algorithm.md
            let floor = cfg.min_feature_score * s.challenger.user_multiplier;
            s.cut_ok
                && !s.avoided()
                && (s.challenger.total >= floor || s.favorite)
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
                .filter(|s| s.cut_ok && s.must_feature())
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
        // The barrier eases while a game stays up (ez-082). A suggestion moves nothing, so a pin and
        // the director's off switch keep the whole one. In points for a game at 1x: see `barrier_over`.
        let barrier = if cfg.enabled && self.pinned.is_none() {
            let early = self.early_for.filter(|(t, _)| Some(*t) == self.featured);
            let since = early.map_or(0, |(_, at)| at).max(self.featured_since);
            cfg.eased_barrier(now.saturating_sub(since))
        } else {
            cfg.switch_barrier()
        };
        let mut free = false;
        // The challenger the featured game is measured against (the dwell's switch pressure).
        let mut rival: Option<(u8, f32)> = best.as_ref().map(|b| (b.c.tile, b.challenger.total));

        // Big moments first (ADR-011, ez-048): a scoring play, lead change or other
        // exciting play the feed reports cuts to its game before the delayed stream
        // shows it, past the hysteresis.
        let mut moment_pending = None;
        let mut moment_cut = false;
        if self.featured.is_some() && featured_entry.is_some() {
            match self.moment_step(now, slate, &scored, &mut toasts) {
                MomentStep::Cut(d) => {
                    let s = scored[d.idx].clone();
                    let lead = d.air_at as i64 - now as i64;
                    let from = self.featured;
                    self.cut_moment(now, from, &s, &d);
                    toasts.push(self.moment_toast(slate, &s, &d.m, lead));
                    switched = true;
                    preemptive = lead > 0;
                    moment_cut = true;
                }
                MomentStep::Wait(p) => moment_pending = Some(p),
                MomentStep::Idle => {}
            }
        }
        // The featured tile is held for a big moment: normal cuts wait (a break still forces a
        // leave; a likely break waits for the hold).
        let holding = self
            .hold
            .as_ref()
            .filter(|h| Some(h.tile) == self.featured && now < h.until)
            .map(|h| h.until);

        let pin_away = self.pin_away(&scored);
        if moment_cut {
            // Done for this tick.
        } else if let Some(p) = self.pinned.filter(|_| !pin_away) {
            // The pin was on a commercial, a halftime or an intermission and the feature moved.
            // Play is back: return the picture (the engine brings the audio with it).
            if self.featured != Some(p) {
                if let Some(s) = scored
                    .iter()
                    .find(|s| s.c.tile == p && s.c.break_state.is_live() && playing(s.stream.game))
                {
                    let s = s.clone();
                    let from = self.featured;
                    self.cut(now, from, &s, DecisionKind::Switch, false);
                    switched = true;
                    toasts.push(self.switch_toast(slate, &s, false));
                }
            }
            // Pinned: grid stays; suggestions become toasts.
            let needed = scored.iter().find(|s| s.c.tile == p).map_or(barrier, |s| {
                s.incumbent.total + barrier_over(barrier, &s.incumbent)
            });
            if let Some(b) = &best {
                if b.c.tile != p && b.challenger.total > needed {
                    self.suggest(now, b, slate, "you've pinned a game", &mut toasts);
                }
            }
        } else if self.featured.is_none() || featured_entry.is_none() {
            // Initial pick (not a cut): the best item, else the fallback, else the first tile
            // that is not waiting on a commercial-return check.
            let pick = must
                .clone()
                .or_else(|| best.clone())
                .or_else(|| fallback.clone())
                .or_else(|| {
                    scored
                        .iter()
                        .filter(|s| s.c.return_confirmed)
                        .min_by_key(|s| s.avoided())
                        .cloned()
                });
            if let Some(s) = pick {
                self.cut(now, None, &s, DecisionKind::Initial, false);
            }
        } else if let Some(f) = featured_entry.clone() {
            // The user's pick holds the tile. A game that goes off (a commercial, halftime, an
            // intermission, a delay or the final) still leaves, so a click never sits on dead air.
            let user_hold = self.manual_hold(now) == Some(f.c.tile) && !f.c.break_state.game_off();
            if !user_hold && !f.eligible {
                // Featured tile is in (likely) break, off air, or the game ended.
                let ready_at = match f.c.break_state {
                    BreakState::LikelyBreak => {
                        // A field goal or try is itself the stoppage: stay until it has been on
                        // the stream for a moment.
                        let shown = self.score_in_flight(slate, &f.c, now).unwrap_or(0);
                        let held = holding.unwrap_or(0);
                        (f.c.break_since + f.c.delay_ms).max(shown).max(held)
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
                let mut target = must
                    .clone()
                    .or_else(|| best.clone())
                    .or_else(|| fallback.clone())
                    .filter(|t| t.c.tile != f.c.tile);
                // The feature has to leave a game that is off even when the only other live
                // game just came back and is waiting on its confirming check. Staying puts
                // the break on the feature while a game is on somewhere else. The next check
                // still drops a false return. A likely break is not game-off, so it keeps
                // its delay.
                if target.is_none() && f.c.break_state.game_off() {
                    target = scored
                        .iter()
                        .filter(|s| {
                            s.c.tile != f.c.tile
                                && s.c.break_state.is_live()
                                && s.stream.game.status == GameStatus::InProgress
                                && !(cfg.content.exclude_other && s.content == ContentType::Other)
                        })
                        .max_by(|a, b| rank(a, b, |s| s.challenger.total))
                        .cloned();
                }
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
            } else if !user_hold {
                // Hysteresis (SPEC §4.4), waived when the featured item's score dropped sharply.
                let barrier = barrier_over(barrier, &f.incumbent);
                let whole_barrier = barrier_over(cfg.switch_barrier(), &f.incumbent);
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
                // A card on its walkouts gives way to any game worth featuring.
                let waiting = f.stream.game.walkouts();
                let dropped = held.is_none() && (f.garbage || situation_ended || waiting);
                // A replay or highlight waives the barrier only once it has lasted: an in-game
                // replay is part of the broadcast, a highlight package is not live action. A
                // picture that is lost (Unknown) or off (Other) frees the cut at once.
                let replay = f.content == ContentType::HighlightOrReplay;
                let since = if replay {
                    *self.replay_since.get_or_insert(now)
                } else {
                    self.replay_since = None;
                    now
                };
                let degraded = content_degraded
                    && (!replay || now.saturating_sub(since) >= cfg.content.replay_waiver_ms);
                free = dropped || degraded;
                let mut floor = incumbent_total;
                if replay && !dropped && cfg.content.replay_rebound_guard {
                    // The challenger must also be within the barrier of the featured game's
                    // live-picture score, or the end of the replay would cut straight back
                    // (two cuts for one replay). The way back meets the whole barrier.
                    let live = f.incumbent.with_content(cfg.content.live_gameplay);
                    floor = floor.max(live - whole_barrier);
                }
                let required = if free {
                    floor
                } else {
                    floor.max(incumbent_total + barrier)
                };
                // The game the last cut left meets the whole barrier for a while, or the eased one
                // would let two close games trade places (ez-082).
                let guarded = self
                    .just_left
                    .as_ref()
                    .filter(|(_, at)| now.saturating_sub(*at) < cfg.hysteresis.return_guard_ms)
                    .map(|(id, _)| id.clone())
                    .filter(|_| !free);
                let required_for = |b: &Scored| {
                    if guarded.as_ref() == Some(&b.c.game_id) {
                        required.max(incumbent_total + whole_barrier)
                    } else {
                        required
                    }
                };
                // The next bout of a card that was left for the gap before it: no barrier.
                let returning: Option<Scored> = scored
                    .iter()
                    .filter(|s| s.c.tile != f.c.tile && passes(s))
                    .filter(|s| self.left_for_gap.contains(&s.c.game_id))
                    .max_by(|a, b| rank(a, b, |s| s.challenger.total))
                    .filter(|s| s.challenger.total > floor)
                    .cloned();
                // The must-feature override (SPEC §3.5) holds the featured game while it is the
                // user's close-and-late game: only another must-feature game may take over, and
                // only past the hysteresis. Otherwise the next tick would force it straight back.
                let featured_is_must = cfg.user.must_feature_close_late && f.must_feature();
                let forced = must
                    .as_ref()
                    .filter(|m| m.c.tile != f.c.tile && !featured_is_must)
                    .cloned();
                let challenger = if featured_is_must {
                    must.clone().filter(|m| m.c.tile != f.c.tile)
                } else {
                    // The best game that clears its own bar, not only the best game.
                    let clears = |b: &&Scored| {
                        b.c.tile != f.c.tile && passes(b) && b.challenger.total > required_for(b)
                    };
                    forced
                        .clone()
                        .or_else(|| {
                            scored
                                .iter()
                                .filter(clears)
                                .max_by(|a, b| rank(a, b, |s| s.challenger.total))
                                .cloned()
                        })
                        .or_else(|| returning.clone())
                        .or_else(|| best.clone())
                };
                rival = challenger
                    .as_ref()
                    .filter(|b| b.c.tile != f.c.tile)
                    .map(|b| (b.c.tile, b.challenger.total));
                if let Some(b) = challenger {
                    let returns = returning.is_some_and(|r| r.c.tile == b.c.tile);
                    let wins = forced.is_some() || b.challenger.total > required_for(&b) || returns;
                    if b.c.tile != f.c.tile && wins {
                        if let Some(until) = holding.filter(|_| cfg.enabled) {
                            pending = Some(Pending {
                                tile: b.c.tile,
                                ready_at: until,
                                reason: b.reason,
                            });
                        } else if !cfg.enabled {
                            self.suggest(now, &b, slate, "director off", &mut toasts);
                        } else if let Some(ready_at) = self.score_in_flight(slate, &f.c, now) {
                            // A score in the data that the featured stream hasn't shown yet (plus
                            // a few seconds for the call) holds the cut.
                            pending = Some(Pending {
                                tile: b.c.tile,
                                ready_at,
                                reason: b.reason,
                            });
                        } else if moment_pending.as_ref().is_some_and(|p| p.tile == b.c.tile) {
                            // This score is already a big moment that is not due to cut yet.
                            // Switching on the score now would land on the game without the
                            // moment, and the moment would then only hold a game it did not cut to.
                            pending = moment_pending.clone();
                        } else if let Some(wait) = self
                            .wait_for_stoppage(now, slate, &f, &b, waited)
                            // The picture is not the game any more, or the next bout is on.
                            .filter(|_| !degraded && !returns)
                        {
                            pending = Some(Pending {
                                tile: b.c.tile,
                                ready_at: wait.until,
                                reason: b.reason,
                            });
                            self.waiting = Some(wait);
                        } else {
                            // Preemptive: the reason is still ahead of the target's stream, or
                            // the lookahead bonus is what cleared the bar (SPEC §3.6, §4.5).
                            let pre = b.challenger.anticipation > 0.0
                                && b.lookahead_reason.is_some()
                                && (b.lookahead_reason == Some(b.reason)
                                    || b.challenger.without_anticipation() <= required);
                            self.cut(now, Some(f.c.tile), &b, DecisionKind::Switch, pre);
                            self.just_left = Some((f.c.game_id.clone(), now));
                            if let (Some(cut), Some(w)) = (self.log.last_mut(), waited) {
                                cut.waited_ms = now.saturating_sub(w.since);
                            }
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
        if let Some(left) = featured_entry.as_ref().filter(|_| switched) {
            if left.no_round {
                self.left_for_gap.insert(left.c.game_id.clone());
            }
        }
        // Not when its tile goes: the shell takes one off the grid for the gap. The stream decides
        // when the card is over: the data has a quick knockout before a delayed picture shows it.
        self.left_for_gap.retain(|id| {
            let on_stream = scored.iter().find(|s| s.c.game_id == *id);
            featured_now.is_none_or(|f| f.c.game_id != *id)
                && on_stream
                    .map(|s| s.stream.game)
                    .or_else(|| slate.game(id))
                    .is_some_and(|g| !matches!(g.status, GameStatus::Final | GameStatus::Postponed))
        });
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
        // A cut just happened, or a big moment holds the tile: nothing is free to take over.
        if switched || holding.is_some() {
            free = false;
        }
        if moment_pending.is_some() {
            pending = moment_pending;
        }

        // 4. Output.
        let caption = featured_now.and_then(|f| self.caption_for(f, &scored, writer));
        let off: Vec<Scored> = off
            .into_iter()
            .filter_map(|c| self.score_candidate(now, slate, c))
            .collect();
        let mut rows: Vec<TileScore> = scored
            .iter()
            .chain(&off)
            .map(|s| {
                let is_featured = self.featured == Some(s.c.tile);
                let b = if is_featured {
                    s.incumbent
                } else {
                    s.challenger
                };
                let moment = self
                    .hold
                    .as_ref()
                    .filter(|h| is_featured && h.tile == s.c.tile && now < h.until);
                TileScore {
                    tile: s.c.tile,
                    game_id: s.c.game_id.clone(),
                    matchup: s.fresh.game.matchup(),
                    score: (b.total * 10.0).round() / 10.0,
                    reason: if moment.is_some() {
                        Reason::BigMoment
                    } else {
                        s.reason
                    },
                    reason_text: match moment {
                        Some(h) => format!(
                            "{} — {} {}{}",
                            s.content.label(),
                            s.fresh.game.team(h.side).abbr,
                            h.label.to_lowercase(),
                            if now < h.air_at { " · coming up" } else { "" }
                        ),
                        None => s.reason_text(),
                    },
                    content: s.content,
                    anticipation: s.challenger.anticipation > 0.0 && s.lookahead_reason.is_some(),
                    garbage: s.garbage,
                    excluded: !s.eligible || self.left_out.contains(&s.c.tile),
                    break_state: s.c.break_state,
                    breakdown: b.rounded(),
                    moment_next: self.moments_next.contains_key(&s.c.tile),
                    moment_play_at: self.moments_next.get(&s.c.tile).copied().flatten(),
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
            let own = scored.iter().find(|s| s.c.tile == ft).map(|s| s.incumbent);
            let f_score = own.map_or(0.0, |b| b.total).max(held.unwrap_or(0.0));
            let barrier = own.map_or(barrier, |b| barrier_over(barrier, &b));
            let need = if free { f_score } else { f_score + barrier };
            let hold = self.hold.as_ref().filter(|h| h.tile == ft && now < h.until);
            let hold_until = hold.map(|h| h.until);
            let hold_replay = hold.is_some_and(|h| h.replay);
            let pressure = rival
                .filter(|(tile, _)| *tile != ft)
                .map_or(0.0, |(_, total)| (total / need.max(1.0)).clamp(0.0, 1.0));
            Dwell {
                since: self.featured_since,
                barrier: if free { 0.0 } else { barrier },
                free,
                pressure,
                hold_until,
                hold_replay,
                stoppage_until: self.waiting.map(|w| w.until),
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
    /// only just showed). Cutting away now would miss it on screen. Returns when it has been seen.
    /// A fight card's score is the end of a bout (ez-038).
    fn score_in_flight(&self, slate: &Slate, c: &Candidate, now: Millis) -> Option<Millis> {
        let score = slate.last_score(&c.game_id).map(|ls| ls.at);
        let at = score.or_else(|| slate.last_finish(&c.game_id))?;
        let seen = at + c.delay_ms + self.cfg.safeguards.score_on_stream_grace_ms;
        (at..seen).contains(&now).then_some(seen)
    }

    /// The cut from `f` to `b` has to wait: play is on in the featured game, and `b` can spare the
    /// time. None when it can go now. `waited` is the wait the last tick left.
    fn wait_for_stoppage(
        &self,
        now: Millis,
        slate: &Slate,
        f: &Scored,
        b: &Scored,
        waited: Option<StoppageWait>,
    ) -> Option<StoppageWait> {
        let cfg = &self.cfg.stoppage;
        if !cfg.enabled {
            return None;
        }
        let urgent = b
            .eval_stream
            .top_tier()
            .is_some_and(|t| t <= cfg.urgent_tier);
        if urgent
            || stoppage::on_stream(slate, f.stream.game, &f.c, f.content, now, cfg) != Play::On
        {
            return None;
        }
        let tile = f.c.tile;
        let since = waited.filter(|w| w.tile == tile).map_or(now, |w| w.since);
        let mut until = since.saturating_add(cfg.max_wait_ms);
        // The other stream is about to show what the cut is for: be there in time.
        if let Some(airs_at) = b.lookahead_airs_at {
            until = until.min(airs_at);
        }
        // And its play: well before the snap, if the cut came up while there was time for that.
        // ADR-011 / ez-082. See docs/adr/ADR-011-big-moments-latency-watermarks.md
        let in_time = |at: &Millis| *at >= since + config::BigMomentConfig::MIN_LEAD_MS;
        if let Some(play_at) = b.deciding_play.filter(in_time) {
            until = until.min(
                play_at
                    .saturating_sub(self.cfg.big_moment.lead_ms())
                    .max(since),
            );
        }
        (now < until).then_some(StoppageWait { tile, since, until })
    }

    /// The pin does not hold the picture now: its game is off the air, or it is a fight card the
    /// feature left between two bouts and the next one has not started. The feature comes back to
    /// that at Round Start, not at the walkouts (ez-038).
    fn pin_away(&self, scored: &[Scored]) -> bool {
        self.pinned.is_some_and(|p| {
            let walkouts = |s: &Scored| s.c.tile == p && s.stream.game.walkouts();
            pin_off_air(scored, p) || (self.featured != Some(p) && scored.iter().any(walkouts))
        })
    }

    /// The tile a click still holds: the hold has time left and that tile is the feature.
    fn manual_hold(&self, now: Millis) -> Option<u8> {
        self.manual_tile
            .filter(|t| now < self.manual_until && self.featured == Some(*t))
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
        self.early_for = None;
        self.reason = s.reason;
        // The director's own cut ends a click's hold (Nov 28 audit, E4).
        self.manual_until = 0;
        self.manual_tile = None;
        self.peak_tier = s.eval_fresh.top_tier();
        self.peak_content = Some(s.content);
        self.replay_since = None;
        self.in_flight = s.in_flight.into_iter().collect();
        self.hold = None;
        self.just_left = None;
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
            big_moment: None,
            waited_ms: 0,
        });
    }

    fn record_moment(&mut self, d: &DueMoment, tile: u8, outcome: MomentOutcome) {
        self.moment_log.push(MomentRecord {
            moment: d.m.clone(),
            tile,
            seen_at: d.seen_at,
            air_at: d.air_at,
            outcome,
        });
        let extra = self.moment_log.len().saturating_sub(256);
        if extra > 0 {
            self.moment_log.drain(0..extra);
        }
    }

    /// Mark a moment (and its twin log entries of the same kind) handled.
    fn finish_moment(&mut self, m: &BigMoment) {
        for ((g, at), st) in self.moments.iter_mut() {
            if g == &m.game_id
                && st.side == m.side
                && st.kind == m.kind
                && at.abs_diff(m.at) <= moments::SAME_MOMENT_MS
            {
                st.done = true;
            }
        }
    }

    /// Mark only this non-preempting play handled. A later touchdown on the same side stays live.
    fn skip_moment(&mut self, m: &BigMoment) {
        if let Some(st) = self.moments.get_mut(&(m.game_id.clone(), m.at)) {
            st.done = true;
        }
    }

    fn extend_hold(&mut self, tile: u8, until: Millis, m: &BigMoment, air_at: Millis) {
        match &mut self.hold {
            Some(h) if h.tile == tile => {
                if until > h.until {
                    h.until = until;
                    h.base_until = until;
                    h.replay = false;
                    h.label = m.label();
                    h.side = m.side;
                    h.air_at = air_at;
                }
                h.tier = h.tier.min(m.tier);
            }
            _ => {
                self.hold = Some(MomentHold {
                    tile,
                    until,
                    tier: m.tier,
                    label: m.label(),
                    side: m.side,
                    air_at,
                    base_until: until,
                    replay: false,
                });
            }
        }
    }

    /// Hold through the replay (ADR-011): a hold that ends while the held stream shows
    /// a replay or highlight (most often the replay of the moment itself) runs on until the
    /// stream is back to live play, at most `replay_hold_max_ms` past its own end. Otherwise an
    /// ended hold is dropped. The extension never starts again once the stream was live at the
    /// end of the hold.
    fn hold_through_replay(&mut self, now: Millis, scored: &[Scored]) {
        let max = self.cfg.big_moment.replay_hold_max_ms;
        let Some(h) = self.hold.as_mut() else {
            return;
        };
        if now < h.until {
            return;
        }
        let replay = scored
            .iter()
            .find(|s| s.c.tile == h.tile)
            .is_some_and(|s| s.content == ContentType::HighlightOrReplay);
        let cap = h.base_until.saturating_add(max);
        if replay && now < cap {
            h.until = now.saturating_add(1);
            h.replay = true;
        } else {
            self.hold = None;
        }
    }

    /// The big-moment step: find the moments in the data on every tile, hold the featured game
    /// through its own, and pick the one moment elsewhere to cut to (strongest tier, then the
    /// one that airs first, then the higher FeatureScore, then the lower tile).
    ///
    /// Timing: a moment at data time `at` reaches its stream at `air = at + delay` (the tile's
    /// learned or set delay, else the default stream delay), and its play starts there at
    /// `starts_at + delay`. The cut is scheduled for `pre_roll` before that start, ten seconds at
    /// the least (ez-082), and never before the director saw it: with a short delay the feed has
    /// the play too late for the whole lead, and the cut goes at once. If the director only learns
    /// of it after `air`, it still cuts, logged as late, until `air + late_window`.
    /// See docs/adr/ADR-011-big-moments-latency-watermarks.md
    ///
    /// Guards: a pin, director off or a recent click turn it into a suggestion; the target must
    /// be cut-eligible (live, never a break); a score still reaching the featured stream holds
    /// the cut (+ grace); an active hold lets only a stronger tier through.
    fn moment_step(
        &mut self,
        now: Millis,
        slate: &Slate,
        scored: &[Scored],
        toasts: &mut Vec<Toast>,
    ) -> MomentStep {
        let bm = self.cfg.big_moment.clone();
        if !bm.enabled {
            self.hold = None;
            return MomentStep::Idle;
        }
        let focus = self.cfg.auto_layout.focus.clone();
        let window = bm.late_window_ms.max(bm.hold_ms);
        let floor = now.saturating_sub(MAX_STREAM_DELAY_MS.saturating_add(window));
        self.moments.retain(|(_, at), _| *at >= floor);
        let mut due: Vec<DueMoment> = Vec::new();
        for (idx, s) in scored.iter().enumerate() {
            let delay = s.c.delay_ms;
            let from = now.saturating_sub(delay.saturating_add(window));
            for m in moments::detect(slate, &s.c.game_id, from, now, &self.cfg) {
                let key = (m.game_id.clone(), m.at);
                if !self.moments.contains_key(&key) {
                    // The same score logged twice (the board, then the play) is one moment.
                    let twin = self
                        .moments
                        .iter()
                        .find(|((g, at), st)| {
                            g == &m.game_id
                                && st.side == m.side
                                && st.kind == m.kind
                                && at.abs_diff(m.at) <= moments::SAME_MOMENT_MS
                        })
                        .map(|(_, st)| *st);
                    let st = twin.unwrap_or(MomentState {
                        seen_at: now,
                        side: m.side,
                        kind: m.kind,
                        done: false,
                    });
                    self.moments.insert(key.clone(), st);
                }
                let st = self.moments[&key];
                let air_at = m.at.saturating_add(delay);
                let play_at = m.starts_at.saturating_add(delay);
                // Also one the featured game is already held for: its stream has yet to show it.
                if m.preempts()
                    && (!s.avoided() || self.featured == Some(s.c.tile))
                    && m.tier <= focus.play_tier
                    && air_at > now
                    && play_at <= now.saturating_add(focus.lead_ms)
                {
                    let first = self.moments_next.entry(s.c.tile).or_default();
                    *first = Some(first.map_or(play_at, |at| at.min(play_at)));
                }
                if st.done {
                    continue;
                }
                let cut_at = st.seen_at.max(play_at.saturating_sub(bm.lead_ms()));
                due.push(DueMoment {
                    idx,
                    m,
                    seen_at: st.seen_at,
                    air_at,
                    play_at,
                    cut_at,
                });
            }
        }
        let featured = self.featured;
        // Two tiles on one game: one moment, on the featured tile if it is one of them, else the
        // tile whose picture is live play rather than a replay, then the one that airs first.
        due.sort_by(|a, b| {
            let (sa, sb) = (&scored[a.idx], &scored[b.idx]);
            (a.m.game_id.as_str(), a.m.at)
                .cmp(&(b.m.game_id.as_str(), b.m.at))
                .then((Some(sb.c.tile) == featured).cmp(&(Some(sa.c.tile) == featured)))
                .then(sa.content.rank().cmp(&sb.content.rank()))
                .then(a.air_at.cmp(&b.air_at))
                .then(sa.c.tile.cmp(&sb.c.tile))
        });
        due.dedup_by(|b, a| a.m.game_id == b.m.game_id && a.m.at == b.m.at);
        let mut rest: Vec<DueMoment> = Vec::new();
        for d in due {
            let tile = scored[d.idx].c.tile;
            if Some(tile) == featured {
                // On the featured stream already: stay until it has aired and played out.
                let until = d.air_at.max(now).saturating_add(bm.hold_ms);
                self.extend_hold(tile, until, &d.m, d.air_at);
                self.finish_moment(&d.m);
                self.record_moment(&d, tile, MomentOutcome::Held);
            } else if !d.m.preempts() || scored[d.idx].avoided() {
                // A mid-game interception or other non-decisive exciting play stays a label
                // and a hold. It does not pull the feature off another game (ez-048). Nor does
                // any moment in a game the user set to 0x (ez-085).
                if now >= d.cut_at {
                    self.skip_moment(&d.m);
                }
            } else if now >= d.air_at.saturating_add(bm.late_window_ms) {
                self.finish_moment(&d.m);
                self.record_moment(&d, tile, MomentOutcome::Missed);
            } else {
                rest.push(d);
            }
        }
        let Some(best) = rest.into_iter().min_by(|a, b| {
            let (sa, sb) = (&scored[a.idx], &scored[b.idx]);
            a.m.tier
                .cmp(&b.m.tier)
                .then(a.air_at.cmp(&b.air_at))
                .then_with(|| {
                    sb.challenger
                        .total
                        .partial_cmp(&sa.challenger.total)
                        .unwrap_or(Ordering::Equal)
                })
                .then(sa.c.tile.cmp(&sb.c.tile))
        }) else {
            return MomentStep::Idle;
        };
        let s = &scored[best.idx];
        let tile = s.c.tile;
        // A pin holds the feature, except while that game is in a commercial, a halftime or an
        // intermission: the picture and the audio move, then return when the pin is on again.
        let pin_holds = self.pinned.is_some() && !self.pin_away(scored);
        if pin_holds || !self.cfg.enabled || self.manual_hold(now).is_some() {
            // The user's choice wins: say so once it is due, then let it go.
            if now >= best.cut_at {
                let why = if self.pinned.is_some() {
                    "you've pinned a game"
                } else if !self.cfg.enabled {
                    "director off"
                } else {
                    "you picked a game"
                };
                let who = slate
                    .game(&s.c.game_id)
                    .map(|g| g.matchup())
                    .unwrap_or_default();
                toasts.push(Toast {
                    kind: ToastKind::Suggestion,
                    text: format!("Director suggests {who} ({}) · {why}", best.m.label()),
                });
                self.finish_moment(&best.m);
                self.record_moment(&best, tile, MomentOutcome::Suggested);
            }
            return MomentStep::Idle;
        }
        if !s.cut_ok {
            // Never cut to a break or a game that is off; it may come back inside the window.
            return MomentStep::Idle;
        }
        let mut ready = best.cut_at;
        if let Some(f) = featured.and_then(|f| scored.iter().find(|x| x.c.tile == f)) {
            // A featured tile in a break is left at once; otherwise its own score airs first, its
            // hold lets only a stronger moment through, and a decisive spot of its own (P1/P2)
            // yields only to a decisive moment.
            if !f.c.break_state.game_off() {
                let protected = f.eligible
                    && f.incumbent_tier
                        .is_some_and(|t| t <= bm.protect_situation_tier);
                if protected && best.m.tier > 1 {
                    return MomentStep::Idle;
                }
                if let Some(shown) = self.score_in_flight(slate, &f.c, now) {
                    ready = ready.max(shown);
                }
                if let Some(h) = self
                    .hold
                    .as_ref()
                    .filter(|h| h.tile == f.c.tile && now < h.until)
                {
                    if best.m.tier >= h.tier {
                        // Its own moment has been seen: the rest of the hold is worth less than
                        // being at the next one in time (ez-082).
                        let seen = h.air_at + self.cfg.safeguards.score_on_stream_grace_ms;
                        let leave = seen.max(best.cut_at).max(now);
                        let in_time = leave + config::BigMomentConfig::MIN_LEAD_MS <= best.play_at;
                        ready = ready.max(if in_time { leave.min(h.until) } else { h.until });
                    }
                }
            }
        }
        if now < ready {
            return MomentStep::Wait(Pending {
                tile,
                ready_at: ready,
                reason: Reason::BigMoment,
            });
        }
        MomentStep::Cut(best)
    }

    fn cut_moment(&mut self, now: Millis, from: Option<u8>, s: &Scored, d: &DueMoment) {
        let lead = d.air_at as i64 - now as i64;
        self.cut(now, from, s, DecisionKind::BigMoment, lead > 0);
        self.reason = Reason::BigMoment;
        // The time before the play is not time the game has had on screen. Without this, a cut made
        // early would meet the lowest barrier when the hold ends.
        self.early_for = Some((s.c.tile, d.play_at));
        if let Some(last) = self.log.last_mut() {
            last.reason = Reason::BigMoment;
            last.big_moment = Some(MomentCut {
                kind: d.m.kind,
                label: d.m.label(),
                tier: d.m.tier,
                air_at: d.air_at,
                play_at: d.play_at,
                lead_ms: lead,
            });
        }
        let until = d
            .air_at
            .max(now)
            .saturating_add(self.cfg.big_moment.hold_ms);
        self.extend_hold(s.c.tile, until, &d.m, d.air_at);
        self.finish_moment(&d.m);
        let outcome = if lead >= 0 {
            MomentOutcome::Cut {
                at: now,
                lead_ms: lead as u64,
            }
        } else if s.content == ContentType::HighlightOrReplay {
            MomentOutcome::Replay {
                at: now,
                late_ms: lead.unsigned_abs(),
            }
        } else {
            MomentOutcome::Late {
                at: now,
                late_ms: lead.unsigned_abs(),
            }
        };
        self.record_moment(d, s.c.tile, outcome);
    }

    fn moment_toast(&self, slate: &Slate, s: &Scored, m: &BigMoment, lead_ms: i64) -> Toast {
        let who = slate
            .game(&s.c.game_id)
            .map(Game::title)
            .unwrap_or_default();
        let what = m.label();
        let text = if lead_ms > 0 {
            format!("Switched early to {who} — {what} coming up on this stream")
        } else if lead_ms < 0 && s.content == ContentType::HighlightOrReplay {
            format!("Switched to {who} · replay of the {}", what.to_lowercase())
        } else if lead_ms < 0 {
            format!("Switched to {who} · {what} (just aired)")
        } else {
            format!("Switched to {who} · {what}")
        };
        Toast {
            kind: ToastKind::Switch,
            text,
        }
    }

    fn switch_toast(&self, slate: &Slate, s: &Scored, preemptive: bool) -> Toast {
        let who = slate
            .game(&s.c.game_id)
            .map(Game::title)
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
mod fight_tests;
#[cfg(test)]
mod tests;
