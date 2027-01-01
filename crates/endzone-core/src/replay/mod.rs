//! Replay + eval harness (research §2.7 step 4).
//!
//! Replays a recorded slate through the [`Engine`] on a simulated clock and scores the director
//! and the break detector: scoring plays caught live vs missed, red-zone trips featured,
//! switches per hour, time featured while muted in a break (must be 0), and break
//! precision/recall against ground truth (synthetic) or gap-estimated truth (real slates).

#[cfg(test)]
mod big_moments;
pub mod eval;
mod lead;
#[cfg(test)]
mod watermark;

pub use lead::{LeadTiming, Leads};

use crate::breaks::watermark::{MarkRead, Tag};
use crate::breaks::{Hint, LabelKind};
use crate::data::PlaysUpdate;
use crate::director::{Decision, DecisionKind};
use crate::engine::{Command, Engine, EngineConfig, EngineMode, TileSource};
use crate::model::{
    BreakState, DetectionMode, Game, GameId, GameStatus, Millis, Play, SourceKind, Tile,
};
use crate::sim::hash01;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileSpec {
    pub index: u8,
    pub game_id: GameId,
    pub delay_ms: u64,
    pub detection: DetectionMode,
    /// Generic label for the sources table ("Antenna tuner · ch 4.1", "Provider window").
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TruthBreak {
    pub game_id: GameId,
    /// Data-clock start/end (the stream shows it `delay` later).
    pub start: Millis,
    pub end: Millis,
    pub cause: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FixtureEvent {
    /// A scoreboard poll.
    Scoreboard { at: Millis, games: Vec<Game> },
    /// A play plus the game state after it.
    Play {
        at: Millis,
        game: Box<Game>,
        play: Play,
        home_wp: Option<f32>,
    },
    /// A user override recorded during the slate.
    Manual {
        at: Millis,
        tile: u8,
        action: ManualAction,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ManualAction {
    ItsBack,
    NotABreak,
}

impl FixtureEvent {
    pub fn at(&self) -> Millis {
        match self {
            FixtureEvent::Scoreboard { at, .. }
            | FixtureEvent::Play { at, .. }
            | FixtureEvent::Manual { at, .. } => *at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fixture {
    pub name: String,
    pub note: String,
    /// "synthetic", "estimated_from_gaps" or "none".
    pub truth_source: String,
    pub start_ms: Millis,
    pub end_ms: Millis,
    pub games: Vec<Game>,
    pub tiles: Vec<TileSpec>,
    pub events: Vec<FixtureEvent>,
    pub truth_breaks: Vec<TruthBreak>,
}

impl Fixture {
    /// Keep only the first `games` games and the first `minutes` of the slate.
    pub fn trim(&self, games: usize, minutes: u64) -> Fixture {
        let keep: Vec<GameId> = self
            .games
            .iter()
            .take(games)
            .map(|g| g.id.clone())
            .collect();
        let end = self.start_ms + minutes * 60_000;
        let mut fx = self.clone();
        fx.games.retain(|g| keep.contains(&g.id));
        fx.tiles.retain(|t| keep.contains(&t.game_id));
        fx.truth_breaks
            .retain(|b| keep.contains(&b.game_id) && b.start < end);
        fx.events.retain(|e| {
            e.at() <= end
                && match e {
                    FixtureEvent::Scoreboard { games, .. } => {
                        games.iter().all(|g| keep.contains(&g.id))
                    }
                    FixtureEvent::Play { game, .. } => keep.contains(&game.id),
                    FixtureEvent::Manual { tile, .. } => fx.tiles.iter().any(|t| t.index == *tile),
                }
        });
        fx.end_ms = end;
        fx.name = format!("{} — first {games} games, {minutes} min", self.name);
        fx
    }

    pub fn tile_for_game(&self, game_id: &str) -> Option<&TileSpec> {
        self.tiles.iter().find(|t| t.game_id == game_id)
    }

    /// Whether the stream for `tile` shows a commercial at engine time `t`.
    pub fn truth_on_stream(&self, tile: &TileSpec, t: Millis) -> bool {
        self.truth_breaks.iter().any(|b| {
            b.game_id == tile.game_id && t >= b.start + tile.delay_ms && t < b.end + tile.delay_ms
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayOptions {
    pub tick_ms: u64,
    /// Simulate scorebug samples from truth for DataAndScorebug tiles.
    pub simulate_scorebug: bool,
    /// Probability per second that a replay/close-up hides the bug for a few seconds.
    pub bug_dropout_rate: f32,
    /// Also simulate the watermark reader (off by default, so the eval baselines are
    /// unchanged): the network mark is up during the game and gone in a commercial, and half
    /// of the scorebug dropouts are replays with a REPLAY tag (the other half close-ups).
    #[serde(default)]
    pub simulate_watermark: bool,
    /// The feed is read this often, and has a football play's result only once the play is over. 0
    /// hands over every event at once (the eval baselines).
    #[serde(default)]
    pub feed_poll_ms: u64,
    /// Every stream runs this much further behind than the fixture says.
    #[serde(default)]
    pub extra_delay_ms: u64,
    pub seed: u64,
    pub engine: EngineConfig,
}

impl ReplayOptions {
    /// When the feed hands over what happened at `at`.
    fn known_at(&self, at: Millis, football: bool) -> Millis {
        let poll = self.feed_poll_ms;
        if poll == 0 {
            return at;
        }
        (at + if football { lead::SIM_PLAY_MS } else { 0 }).div_ceil(poll) * poll
    }
}

impl Default for ReplayOptions {
    fn default() -> Self {
        Self {
            tick_ms: 1_000,
            simulate_scorebug: true,
            bug_dropout_rate: 0.01,
            simulate_watermark: false,
            feed_poll_ms: 0,
            extra_delay_ms: 0,
            seed: 1,
            engine: EngineConfig::default(),
        }
    }
}

/// Simulated scorebug presence for a tile at `t` (truth + deterministic replay dropouts).
pub fn simulated_bug_present(
    fx: &Fixture,
    tile: &TileSpec,
    t: Millis,
    rate: f32,
    seed: u64,
) -> bool {
    !fx.truth_on_stream(tile, t) && simulated_dropout(tile, t, rate, seed).is_none()
}

/// The second a simulated dropout (a replay or a close-up hiding the scorebug) started, if one
/// covers `t`: a 3–6 s window starting with probability `rate` at each second.
fn simulated_dropout(tile: &TileSpec, t: Millis, rate: f32, seed: u64) -> Option<u64> {
    let sec = t / 1000;
    for back in 0..6u64 {
        let s = sec.saturating_sub(back);
        let h = hash01(seed ^ u64::from(tile.index) << 32, s);
        if h < rate {
            let len = 3 + (hash01(seed, s ^ 0xABCD) * 4.0) as u64;
            if back < len {
                return Some(s);
            }
        }
    }
    None
}

/// What the watermark reader would see on `tile` at `t` ([`ReplayOptions::simulate_watermark`]).
fn simulated_mark(fx: &Fixture, tile: &TileSpec, t: Millis, opts: &ReplayOptions) -> MarkRead {
    if fx.truth_on_stream(tile, t) {
        return MarkRead {
            tag: None,
            network: Some(0.0),
        };
    }
    let replay = simulated_dropout(tile, t, opts.bug_dropout_rate, opts.seed)
        .filter(|s| hash01(opts.seed ^ 0x5EED, *s) < 0.5);
    MarkRead {
        tag: replay.map(|_| (Tag::Replay, 1.0)),
        network: Some(1.0),
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakMetrics {
    pub mode: String,
    pub tiles: usize,
    /// Seconds muted while the stream really showed a break / seconds muted.
    pub precision: f32,
    /// Seconds muted while the stream really showed a break / seconds of real breaks.
    pub recall: f32,
    pub truth_breaks: usize,
    pub truth_breaks_detected: usize,
    pub detected_episodes: usize,
    pub false_episodes: usize,
    /// Mean seconds the tile stayed muted after the stream came back.
    pub mean_return_lag_s: f32,
    /// Mean seconds from the stream going to break until the tile muted.
    pub mean_detect_lag_s: f32,
}

/// Why a scoring play was not caught live (the miss log, backlog item 4). Classified from the
/// director's state on the tick before the play reached the data feed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MissReason {
    /// The game was featured when the play happened, but the director cut away before the play
    /// reached the stream.
    CutAwayBeforeStream,
    /// The scoring game's tile was in LIKELY_BREAK/BREAK, so it could not be featured.
    TileNotLive,
    /// The cut to the scoring game was queued behind a hold on the featured stream (its own score
    /// in flight, or its likely break still reaching the stream).
    CutQueued,
    /// The scoring game was the top-rated game, but not by the hysteresis (stickiness + margin).
    WithinMargin,
    /// A long touchdown from outside the red zone, or a safety, while another game rated higher:
    /// no scoring threat in the data before the play.
    NoWarning,
    /// Another game rated higher.
    Outranked,
}

impl MissReason {
    pub const ALL: [MissReason; 6] = [
        MissReason::CutAwayBeforeStream,
        MissReason::TileNotLive,
        MissReason::CutQueued,
        MissReason::WithinMargin,
        MissReason::NoWarning,
        MissReason::Outranked,
    ];

    pub fn key(self) -> &'static str {
        match self {
            MissReason::CutAwayBeforeStream => "cut_away_before_stream",
            MissReason::TileNotLive => "tile_not_live",
            MissReason::CutQueued => "cut_queued",
            MissReason::WithinMargin => "within_margin",
            MissReason::NoWarning => "no_warning",
            MissReason::Outranked => "outranked",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            MissReason::CutAwayBeforeStream => {
                "Featured, but cut away before the play hit the stream"
            }
            MissReason::TileNotLive => "Tile was in a (likely) break",
            MissReason::CutQueued => {
                "Cut queued behind a hold on the featured stream (score or break still reaching it)"
            }
            MissReason::WithinMargin => "Top-rated, but inside the hysteresis (stickiness + margin)",
            MissReason::NoWarning => "No scoring threat in the data (long touchdown, safety, or a run with nobody on second or third)",
            MissReason::Outranked => "Another game rated higher",
        }
    }
}

/// One scoring play that was not caught live.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Miss {
    /// Seconds from the start of the slate until the play reached the stream.
    pub at_s: u64,
    pub game_id: GameId,
    pub play: String,
    /// Yards to goal when the play started.
    pub from_yards: Option<u8>,
    pub reason: MissReason,
    /// Caught on a look-in (featured within 60 s after it reached the stream).
    pub look_in: bool,
    /// The game that was featured instead (when the play reached the stream).
    pub featured_instead: Option<GameId>,
    /// FeatureScore of the scoring game just before the play.
    #[serde(default)]
    pub score: Option<f32>,
    /// FeatureScore and reason of the featured game just before the play.
    #[serde(default)]
    pub featured_score: Option<f32>,
    #[serde(default)]
    pub featured_reason: Option<crate::director::Reason>,
}

/// Director state kept per tick for the miss log.
struct TickState {
    t: Millis,
    featured: Option<u8>,
    pending: Option<crate::director::Pending>,
    /// (tile, FeatureScore, eligible)
    rows: Vec<(u8, f32, bool)>,
    featured_reason: Option<crate::director::Reason>,
}

fn classify_miss(st: Option<&TickState>, tile: u8, play: &Play) -> MissReason {
    use crate::model::PlayType;
    let big_play = play.play_type == PlayType::Safety
        || play.play_type == PlayType::Touchdown && play.yards_to_goal.is_some_and(|y| y > 20);
    classify_miss_with(st, tile, big_play)
}

/// [`classify_miss`] with the "no warning in the data" call made by the caller (baseball: a
/// run that scored with nobody in scoring position before it, such as a solo home run).
fn classify_miss_with(st: Option<&TickState>, tile: u8, big_play: bool) -> MissReason {
    let Some(st) = st else {
        return if big_play {
            MissReason::NoWarning
        } else {
            MissReason::Outranked
        };
    };
    if st.featured == Some(tile) {
        return MissReason::CutAwayBeforeStream;
    }
    let Some(&(_, lev, eligible)) = st.rows.iter().find(|r| r.0 == tile) else {
        return MissReason::Outranked;
    };
    if !eligible {
        return MissReason::TileNotLive;
    }
    let top = st
        .rows
        .iter()
        .filter(|r| r.2)
        .map(|r| r.1)
        .fold(f32::MIN, f32::max);
    if lev + 1e-3 >= top {
        if st.pending.as_ref().is_some_and(|p| p.tile == tile) {
            return MissReason::CutQueued;
        }
        return MissReason::WithinMargin;
    }
    if big_play {
        MissReason::NoWarning
    } else {
        MissReason::Outranked
    }
}

/// When FeatureScore cuts landed (not gated).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CutTiming {
    pub cuts: usize,
    /// Football: a play was running on the stream that was left.
    pub mid_play: usize,
    /// Cuts that waited for play to stop, and for how long in all.
    pub waited: usize,
    pub waited_ms: u64,
    /// Cuts straight back to the game that the last cut left, within [`QUICK_RETURN_MS`]: the two
    /// games traded places (ez-082). A commercial or a big moment in between does not count.
    #[serde(default)]
    pub quick_returns: usize,
}

/// See [`CutTiming::quick_returns`].
pub const QUICK_RETURN_MS: u64 = 60_000;

impl CutTiming {
    pub fn add(&mut self, other: CutTiming) {
        self.cuts += other.cuts;
        self.mid_play += other.mid_play;
        self.waited += other.waited;
        self.waited_ms += other.waited_ms;
        self.quick_returns += other.quick_returns;
    }

    /// "1922 FeatureScore cuts, 60 in the middle of a play. 900 waited, 9.1 s on average".
    pub fn words(&self, football: bool) -> String {
        let mid = if football {
            format!(", {} in the middle of a play", self.mid_play)
        } else {
            String::new()
        };
        let mean = self.waited_ms as f64 / self.waited.max(1) as f64 / 1_000.0;
        format!(
            "{} FeatureScore cuts{mid}. {} waited for play to stop, {mean:.1} s on average. {} went \
             straight back within a minute",
            self.cuts, self.waited, self.quick_returns
        )
    }

    fn of(fx: &Fixture, decisions: &[Decision]) -> Self {
        let mut out = Self::default();
        for d in decisions.iter().filter(|d| d.kind == DecisionKind::Switch) {
            let left = fx.tiles.iter().find(|t| Some(t.index) == d.from);
            let running =
                left.is_some_and(|t| play_running(fx, &t.game_id, d.at.saturating_sub(t.delay_ms)));
            out.add(CutTiming {
                cuts: 1,
                mid_play: running.into(),
                waited: (d.waited_ms > 0).into(),
                waited_ms: d.waited_ms,
                quick_returns: 0,
            });
        }
        let moves: Vec<&Decision> = decisions
            .iter()
            .filter(|d| d.kind != DecisionKind::Unpin)
            .collect();
        out.quick_returns = moves
            .windows(2)
            .filter(|w| {
                w.iter().all(|d| d.kind == DecisionKind::Switch)
                    && w[0].from == Some(w[1].to)
                    && w[1].at.saturating_sub(w[0].at) <= QUICK_RETURN_MS
            })
            .count();
        out
    }
}

/// Football: a play was snapped less than [`crate::director::StoppageConfig::play_ms`] before `at`.
fn play_running(fx: &Fixture, game_id: &str, at: Millis) -> bool {
    let play_ms = crate::director::StoppageConfig::default().play_ms;
    fx.events.iter().any(|ev| match ev {
        FixtureEvent::Play { game, play, .. } if game.id == game_id => {
            play.play_type.is_snap()
                && play
                    .wallclock
                    .is_some_and(|w| (w..w + play_ms).contains(&at))
        }
        _ => false,
    })
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub scoring_plays: usize,
    pub scoring_caught_live: usize,
    pub scoring_caught_look_in: usize,
    pub scoring_missed: usize,
    /// Scoring plays not caught live, by reason (keys from [`MissReason::key`]).
    #[serde(default)]
    pub miss_reasons: BTreeMap<String, usize>,
    /// Switches that left a featured game because it went to break or ended.
    #[serde(default)]
    pub switches_leave_break: usize,
    /// FeatureScore cuts away from a live game whose offense was in the opponent's half.
    #[serde(default)]
    pub mid_drive_cutaways: usize,
    /// Switches that were big-moment cuts (counted in `switches` too).
    #[serde(default)]
    pub switches_big_moment: usize,
    /// FeatureScore cuts, and how they waited for play to stop on the stream they left (ez-058).
    #[serde(default)]
    pub cuts: CutTiming,
    /// How long before an exciting play the switch to it landed (ez-082).
    #[serde(default)]
    pub leads: LeadTiming,
    /// Big moments by outcome: cut before they aired, cut late, held on the featured game,
    /// suggested only, missed (not gated).
    #[serde(default)]
    pub big_moments: BTreeMap<String, usize>,
    pub red_zone_trips: usize,
    pub red_zone_trips_featured: usize,
    pub switches: usize,
    pub switches_per_hour: f32,
    /// Median seconds a game stayed featured before the next switch (churn metric).
    #[serde(default)]
    pub median_dwell_s: f32,
    /// Hard rule: seconds a muted (BREAK) tile was featured while a live alternative existed.
    pub featured_in_break_s: u64,
    /// Seconds featured while LIKELY_BREAK with no scorebug on screen (the stream-delay hold
    /// before leaving, or a data-only tile): the viewer can't tell whether it's a break.
    pub featured_in_likely_s: u64,
    /// Seconds featured while LIKELY_BREAK with the scorebug still on screen (the director
    /// holding through a punt or kickoff): the game is visibly on. Not gated.
    #[serde(default)]
    pub featured_in_likely_watchable_s: u64,
    /// Seconds the featured stream really showed a commercial (quality metric).
    pub featured_in_true_break_s: u64,
    /// Seconds with no live alternative at all (everything in break or final).
    pub no_live_alternative_s: u64,
    pub live_hours: f32,
    pub breaks: Vec<BreakMetrics>,
    pub labels: BTreeMap<String, usize>,
    /// Baseball-only director metrics, read from the scoreboard (absent for football slates).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseball: Option<BaseballMetrics>,
}

/// Director metrics for a scoreboard-only baseball slate. Each one is read from consecutive
/// boards of the same game, so they need no play feed.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseballMetrics {
    /// Boards on which a team's run total went up (one scoring play each).
    pub run_plays: usize,
    pub runs: usize,
    pub run_plays_caught_live: usize,
    /// Caught on a look-in (featured within 60 s after it reached the stream).
    pub run_plays_caught_look_in: usize,
    pub run_plays_missed: usize,
    /// Half-innings in which the batting team had a runner on second or third.
    pub risp_halves: usize,
    /// ... and the game was featured at some point between the first such board and the end
    /// of the half (plus the stream delay).
    pub risp_halves_featured: usize,
    /// Half-innings from the 8th on where the batting team trails or is tied and has the
    /// tying or go-ahead run on base or at the plate.
    pub big_spots: usize,
    pub big_spots_featured: usize,
    /// Home team took the lead in the bottom of the 9th or later.
    pub walk_offs: usize,
    pub walk_offs_caught_live: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionRow {
    pub at_s: u64,
    pub kind: DecisionKind,
    pub tile: u8,
    pub matchup: String,
    pub reason: String,
    /// FeatureScore of the target.
    pub score: f32,
    /// A preemptive (lookahead-driven) switch.
    #[serde(default)]
    pub preemptive: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayReport {
    pub fixture: String,
    pub note: String,
    pub truth_source: String,
    pub duration_s: u64,
    pub games: usize,
    pub tiles: usize,
    pub metrics: Metrics,
    /// Every scoring play not caught live, with the reason (the miss log).
    #[serde(default)]
    pub misses: Vec<Miss>,
    pub first_decisions: Vec<DecisionRow>,
}

/// Build the engine tiles for a fixture.
pub fn engine_for(fx: &Fixture, mode: EngineMode, cfg: EngineConfig) -> Engine {
    let mut e = Engine::new(mode, cfg);
    let tiles: Vec<Tile> = fx
        .tiles
        .iter()
        .map(|t| Tile {
            game_id: Some(t.game_id.clone()),
            matched_by: Some("schedule".into()),
            delay_ms: t.delay_ms,
            detection: t.detection,
            ..Tile::new(t.index)
        })
        .collect();
    e.set_tiles(tiles, tile_sources(fx));
    e.ingest_scoreboard(fx.start_ms, fx.games.clone());
    e
}

/// The fixture's tile labels as engine tile sources.
pub fn tile_sources(fx: &Fixture) -> BTreeMap<u8, TileSource> {
    fx.tiles
        .iter()
        .map(|t| {
            let (type_label, detail) = t
                .label
                .split_once(" · ")
                .map(|(a, b)| (a.to_string(), b.to_string()))
                .unwrap_or((t.label.clone(), String::new()));
            (
                t.index,
                TileSource {
                    id: String::new(),
                    label: t.label.clone(),
                    type_label,
                    detail,
                    kind: SourceKind::Demo,
                },
            )
        })
        .collect()
}

/// Apply one fixture event to the engine at engine time `now`.
pub fn apply_event(e: &mut Engine, ev: &FixtureEvent, now: Millis) {
    match ev {
        FixtureEvent::Scoreboard { games, .. } => e.ingest_scoreboard(now, games.clone()),
        FixtureEvent::Play {
            game,
            play,
            home_wp,
            ..
        } => {
            // Plays first, then the scoreboard state (see Engine::route).
            e.ingest_plays(
                now,
                &game.id,
                PlaysUpdate {
                    plays: vec![play.clone()],
                    ..Default::default()
                },
            );
            e.ingest_scoreboard(now, vec![(**game).clone()]);
            if let Some(wp) = home_wp {
                e.push_win_prob(&game.id, *wp);
            }
        }
        FixtureEvent::Manual { tile, action, .. } => {
            let cmd = match action {
                ManualAction::ItsBack => Command::ItsBack { tile: *tile },
                ManualAction::NotABreak => Command::NotABreak { tile: *tile },
            };
            e.command(now, cmd);
        }
    }
}

/// Feed simulated scorebug samples and boundary hints for one tick.
pub fn feed_stream_signals(e: &mut Engine, fx: &Fixture, t: Millis, opts: &ReplayOptions) {
    if !opts.simulate_scorebug || fx.truth_source != "synthetic" {
        return;
    }
    for tile in &fx.tiles {
        if tile.detection != DetectionMode::DataAndScorebug {
            continue;
        }
        let live = e
            .slate
            .game(&tile.game_id)
            .is_some_and(|g| g.status.is_live());
        if !live {
            continue;
        }
        if opts.simulate_watermark {
            e.watermark_sample(tile.index, t, simulated_mark(fx, tile, t, opts));
        }
        let present = simulated_bug_present(fx, tile, t, opts.bug_dropout_rate, opts.seed);
        e.bug_sample(tile.index, t, present);
        // Black frame at the start of half the breaks.
        let starts_now = fx.truth_breaks.iter().any(|b| {
            b.game_id == tile.game_id
                && t >= b.start + tile.delay_ms
                && t < b.start + tile.delay_ms + opts.tick_ms
                && hash01(opts.seed, b.start) < 0.5
        });
        if starts_now {
            e.hint(tile.index, t, Hint::BlackFrame);
        }
    }
}

#[derive(Default)]
struct ModeAcc {
    tiles: usize,
    muted: u64,
    muted_true: u64,
    truth: u64,
}

/// Replay a fixture and compute metrics.
pub fn run(fx: &Fixture, opts: &ReplayOptions) -> ReplayReport {
    let mut behind = fx.clone();
    for t in &mut behind.tiles {
        t.delay_ms += opts.extra_delay_ms;
    }
    let fx = &behind;
    let football = fx.games.iter().all(|g| g.sport.is_football());
    let mut leads = lead::LeadWatch::new(fx, |at| opts.known_at(at, football));
    let mut e = engine_for(fx, EngineMode::Replay, opts.engine.clone());
    let tick = opts.tick_ms.max(100);
    let mut cursor = 0usize;
    let mut featured_hist: Vec<(Millis, Option<GameId>)> = Vec::new();
    // Per-tile muted intervals (engine time).
    let mut muted_iv: BTreeMap<u8, Vec<(Millis, Millis)>> = BTreeMap::new();
    let mut muted_since: BTreeMap<u8, Millis> = BTreeMap::new();
    let mut m = Metrics::default();
    let mut acc: BTreeMap<&'static str, ModeAcc> = BTreeMap::new();
    for t in &fx.tiles {
        acc.entry(mode_name(t.detection)).or_default().tiles += 1;
    }
    let mut live_ticks = 0u64;
    let mut states: Vec<TickState> = Vec::new();
    let mut prev_featured: Option<u8> = None;

    let mut t = fx.start_ms;
    while t <= fx.end_ms {
        while cursor < fx.events.len() && opts.known_at(fx.events[cursor].at(), football) <= t {
            apply_event(&mut e, &fx.events[cursor], t);
            cursor += 1;
        }
        feed_stream_signals(&mut e, fx, t, opts);
        let snap = e.tick(t);
        if let Some(out) = e.last_output() {
            // A FeatureScore cut away from a live game driving in the opponent's half.
            if let (Some(pf), Some(nf)) = (prev_featured, out.featured) {
                if pf != nf && out.switched {
                    let from = snap
                        .tiles
                        .iter()
                        .find(|x| x.index == pf)
                        .filter(|x| x.brk.state == BreakState::Live)
                        .and_then(|x| x.game_id.as_deref())
                        .and_then(|g| e.slate.game(g));
                    // Baseball's analog: leaving a half with a runner in scoring position.
                    let risp = |g: &Game| {
                        g.diamond()
                            .is_some_and(|b| b.half.in_play() && b.outs < 3 && b.risp())
                    };
                    if from.is_some_and(|g| {
                        g.status == GameStatus::InProgress
                            && (risp(g)
                                || g.situation.possession.is_some()
                                    && !g.situation.is_try
                                    && g.situation.yards_to_goal.is_some_and(|y| y <= 50))
                    }) {
                        m.mid_drive_cutaways += 1;
                    }
                }
            }
            leads.tick(t, &snap, out.switched);
            prev_featured = out.featured;
            states.push(TickState {
                t,
                featured: out.featured,
                pending: out.pending.clone(),
                rows: out
                    .scores
                    .iter()
                    .map(|r| (r.tile, r.score, !r.excluded))
                    .collect(),
                featured_reason: out.caption.as_ref().map(|c| c.reason),
            });
        }

        let any_live = snap
            .games
            .iter()
            .any(|g| g.status == GameStatus::InProgress);
        if any_live {
            live_ticks += 1;
        }
        let featured_game = snap
            .featured
            .and_then(|f| snap.tiles.iter().find(|x| x.index == f))
            .and_then(|x| x.game_id.clone());
        featured_hist.push((t, featured_game));

        if let Some(f) = snap
            .featured
            .and_then(|f| snap.tiles.iter().find(|x| x.index == f))
        {
            let alt = snap.tiles.iter().any(|x| {
                x.index != f.index
                    && x.brk.state == BreakState::Live
                    && x.game_id.as_ref().is_some_and(|g| {
                        snap.games
                            .iter()
                            .any(|gv| &gv.id == g && gv.status == GameStatus::InProgress)
                    })
            });
            let secs = tick / 1000;
            match f.brk.state {
                state if state.game_off() && alt && snap.pinned.is_none() => {
                    m.featured_in_break_s += secs
                }
                state if state.game_off() => m.no_live_alternative_s += secs,
                BreakState::LikelyBreak if e.detector.bug_on_screen(f.index) => {
                    m.featured_in_likely_watchable_s += secs;
                }
                BreakState::LikelyBreak => m.featured_in_likely_s += secs,
                _ => {}
            }
            if let Some(spec) = fx.tiles.iter().find(|s| s.index == f.index) {
                if fx.truth_on_stream(spec, t) {
                    m.featured_in_true_break_s += secs;
                }
            }
        }
        for tv in &snap.tiles {
            let Some(spec) = fx.tiles.iter().find(|s| s.index == tv.index) else {
                continue;
            };
            let a = acc.entry(mode_name(spec.detection)).or_default();
            let truth = fx.truth_on_stream(spec, t);
            // A final is dimmed for the viewer, but it is not a commercial, so it stays
            // out of the break-detection score.
            let commercial = tv.brk.muted && tv.brk.state != BreakState::Final;
            if commercial {
                a.muted += tick;
                if truth {
                    a.muted_true += tick;
                }
                muted_since.entry(tv.index).or_insert(t);
            } else if let Some(s) = muted_since.remove(&tv.index) {
                muted_iv.entry(tv.index).or_default().push((s, t));
            }
            if truth {
                a.truth += tick;
            }
        }
        t += tick;
    }
    for (tile, s) in muted_since {
        muted_iv.entry(tile).or_default().push((s, fx.end_ms));
    }
    m.live_hours = live_ticks as f32 * tick as f32 / 3_600_000.0;
    m.median_dwell_s = median_dwell_s(&featured_hist, tick);

    // Director decisions.
    let decisions = e.director.decisions().to_vec();
    m.switches = decisions
        .iter()
        .filter(|d| {
            matches!(
                d.kind,
                DecisionKind::Switch | DecisionKind::LeaveBreak | DecisionKind::BigMoment
            )
        })
        .count();
    m.switches_leave_break = decisions
        .iter()
        .filter(|d| d.kind == DecisionKind::LeaveBreak)
        .count();
    m.switches_big_moment = decisions
        .iter()
        .filter(|d| d.kind == DecisionKind::BigMoment)
        .count();
    m.cuts = CutTiming::of(fx, &decisions);
    m.leads = leads.finish(fx, &decisions);
    for r in e.director.moment_log() {
        let key = match r.outcome {
            crate::director::MomentOutcome::Cut { .. } => "cut_before_air",
            crate::director::MomentOutcome::Late { .. } => "cut_late",
            crate::director::MomentOutcome::Replay { .. } => "cut_into_replay",
            crate::director::MomentOutcome::Held => "held_on_featured",
            crate::director::MomentOutcome::Suggested => "suggested",
            crate::director::MomentOutcome::Missed => "missed",
        };
        *m.big_moments.entry(key.to_string()).or_default() += 1;
    }
    m.switches_per_hour = if m.live_hours > 0.0 {
        (m.switches as f32 / m.live_hours * 10.0).round() / 10.0
    } else {
        0.0
    };

    let featured_at = |time: Millis| -> Option<&GameId> {
        let i = featured_hist.partition_point(|(t, _)| *t <= time);
        featured_hist
            .get(i.checked_sub(1)?)
            .and_then(|(_, g)| g.as_ref())
    };
    let featured_during = |gid: &str, a: Millis, b: Millis| -> bool {
        let i = featured_hist.partition_point(|(t, _)| *t < a);
        featured_hist[i..]
            .iter()
            .take_while(|(t, _)| *t <= b)
            .any(|(_, g)| g.as_deref() == Some(gid))
    };

    // Scoring plays and red-zone trips.
    let mut misses: Vec<Miss> = Vec::new();
    let mut trip: BTreeMap<GameId, (Millis, crate::model::Side)> = BTreeMap::new();
    for ev in &fx.events {
        let FixtureEvent::Play { at, game, play, .. } = ev else {
            continue;
        };
        let Some(spec) = fx.tile_for_game(&game.id) else {
            continue;
        };
        if play.is_scoring() {
            m.scoring_plays += 1;
            let on_stream = at + spec.delay_ms;
            if featured_at(on_stream).map(String::as_str) == Some(game.id.as_str()) {
                m.scoring_caught_live += 1;
            } else {
                let look_in = featured_during(&game.id, on_stream, on_stream + 60_000);
                if look_in {
                    m.scoring_caught_look_in += 1;
                } else {
                    m.scoring_missed += 1;
                }
                // Director state on the last tick before the play reached the data feed.
                let i = states.partition_point(|s| s.t < *at);
                let pre = i.checked_sub(1).and_then(|i| states.get(i));
                let reason = classify_miss(pre, spec.index, play);
                *m.miss_reasons.entry(reason.key().to_string()).or_default() += 1;
                misses.push(Miss {
                    at_s: on_stream.saturating_sub(fx.start_ms) / 1000,
                    game_id: game.id.clone(),
                    play: play.text.clone(),
                    from_yards: play.yards_to_goal,
                    reason,
                    look_in,
                    featured_instead: featured_at(on_stream).cloned(),
                    score: pre
                        .and_then(|p| p.rows.iter().find(|r| r.0 == spec.index))
                        .map(|r| r.1),
                    featured_score: pre
                        .and_then(|p| p.rows.iter().find(|r| Some(r.0) == p.featured).map(|r| r.1)),
                    featured_reason: pre.and_then(|p| p.featured_reason),
                });
            }
        }
        let s = &game.situation;
        // A scoring play ends the trip (the feed may still show the drive's down and distance
        // until the try or kickoff).
        let in_rz = game.status == GameStatus::InProgress
            && !play.is_scoring()
            && s.in_red_zone()
            && !s.is_try
            && s.possession.is_some();
        match (trip.get(&game.id).copied(), in_rz) {
            (None, true) => {
                trip.insert(game.id.clone(), (*at, s.possession.unwrap()));
            }
            (Some((start, side)), still) if !still || s.possession != Some(side) => {
                m.red_zone_trips += 1;
                if featured_during(&game.id, start, at + spec.delay_ms) {
                    m.red_zone_trips_featured += 1;
                }
                trip.remove(&game.id);
                if still {
                    trip.insert(game.id.clone(), (*at, s.possession.unwrap()));
                }
            }
            _ => {}
        }
    }

    if fx.games.iter().any(|g| g.sport.is_baseball()) {
        m.baseball = Some(baseball_metrics(
            fx,
            &featured_at,
            &featured_during,
            &states,
            &mut misses,
            &mut m.miss_reasons,
        ));
    }

    // Break metrics per detection mode.
    for (mode, a) in &acc {
        let mut bm = BreakMetrics {
            mode: (*mode).to_string(),
            tiles: a.tiles,
            precision: ratio(a.muted_true, a.muted),
            recall: ratio(a.muted_true, a.truth),
            ..Default::default()
        };
        let mut ret_lag = vec![];
        let mut det_lag = vec![];
        for spec in fx.tiles.iter().filter(|t| mode_name(t.detection) == *mode) {
            let ivs = muted_iv.get(&spec.index).cloned().unwrap_or_default();
            for b in fx.truth_breaks.iter().filter(|b| b.game_id == spec.game_id) {
                bm.truth_breaks += 1;
                let (bs, be) = (b.start + spec.delay_ms, b.end + spec.delay_ms);
                if let Some((ms, me)) = ivs.iter().find(|(s, e)| *s < be && *e > bs) {
                    bm.truth_breaks_detected += 1;
                    ret_lag.push(me.saturating_sub(be) as f32 / 1000.0);
                    det_lag.push(ms.saturating_sub(bs) as f32 / 1000.0);
                }
            }
            for (s, e2) in &ivs {
                bm.detected_episodes += 1;
                let overlaps = fx.truth_breaks.iter().any(|b| {
                    b.game_id == spec.game_id
                        && *s < b.end + spec.delay_ms
                        && *e2 > b.start + spec.delay_ms
                });
                if !overlaps {
                    bm.false_episodes += 1;
                }
            }
        }
        bm.mean_return_lag_s = mean(&ret_lag);
        bm.mean_detect_lag_s = mean(&det_lag);
        m.breaks.push(bm);
    }

    for l in e.detector.labels() {
        let k = match l.kind {
            LabelKind::ItsBack => "its_back",
            LabelKind::NotABreak => "not_a_break",
            LabelKind::AutoClearedBySnap => "auto_cleared_by_snap",
        };
        *m.labels.entry(k.to_string()).or_default() += 1;
    }

    let first_decisions = decisions
        .iter()
        .filter(|d| d.kind != DecisionKind::Unpin)
        .take(25)
        .map(|d| DecisionRow {
            at_s: d.at.saturating_sub(fx.start_ms) / 1000,
            kind: d.kind,
            tile: d.to,
            matchup: e
                .slate
                .game(&d.game_id)
                .map(|g| g.matchup())
                .unwrap_or_default(),
            reason: d.reason.label().to_string(),
            score: (d.score * 10.0).round() / 10.0,
            preemptive: d.preemptive,
        })
        .collect();

    ReplayReport {
        fixture: fx.name.clone(),
        note: fx.note.clone(),
        truth_source: fx.truth_source.clone(),
        duration_s: fx.end_ms.saturating_sub(fx.start_ms) / 1000,
        games: fx.games.len(),
        tiles: fx.tiles.len(),
        metrics: m,
        misses,
        first_decisions,
    }
}

/// An open baseball episode (a half-inning with a runner in scoring position, or a late,
/// close spot): (period, half, start).
type Episode = (u8, crate::model::InningHalf, Millis);

/// Baseball director metrics from consecutive boards of each game.
fn baseball_metrics<'a>(
    fx: &Fixture,
    featured_at: &dyn Fn(Millis) -> Option<&'a GameId>,
    featured_during: &dyn Fn(&str, Millis, Millis) -> bool,
    states: &[TickState],
    misses: &mut Vec<Miss>,
    reasons: &mut BTreeMap<String, usize>,
) -> BaseballMetrics {
    use crate::model::Side;
    let mut bm = BaseballMetrics::default();
    let mut prev: BTreeMap<GameId, Game> = fx
        .games
        .iter()
        .filter(|g| g.sport.is_baseball())
        .map(|g| (g.id.clone(), g.clone()))
        .collect();
    let mut risp: BTreeMap<GameId, Episode> = BTreeMap::new();
    let mut spot: BTreeMap<GameId, Episode> = BTreeMap::new();
    // Close an episode when the half it belongs to is over.
    let close = |open: &mut BTreeMap<GameId, Episode>,
                 g: &Game,
                 at: Millis,
                 delay: u64,
                 n: &mut usize,
                 featured: &mut usize| {
        let Some(&(period, half, start)) = open.get(&g.id) else {
            return;
        };
        let over = g.status != GameStatus::InProgress
            || g.period != period
            || g.diamond().is_none_or(|b| b.half != half || b.outs >= 3);
        if over {
            *n += 1;
            if featured_during(&g.id, start, at + delay) {
                *featured += 1;
            }
            open.remove(&g.id);
        }
    };
    for ev in &fx.events {
        let FixtureEvent::Scoreboard { at, games } = ev else {
            continue;
        };
        for g in games.iter().filter(|g| g.sport.is_baseball()) {
            let Some(spec) = fx.tile_for_game(&g.id) else {
                continue;
            };
            let delay = spec.delay_ms;
            let Some(p) = prev.insert(g.id.clone(), g.clone()) else {
                continue;
            };
            for side in [Side::Home, Side::Away] {
                let runs = g.score(side).saturating_sub(p.score(side));
                if runs == 0 {
                    continue;
                }
                bm.run_plays += 1;
                bm.runs += usize::from(runs);
                let on_stream = at + delay;
                let live = featured_at(on_stream).map(String::as_str) == Some(g.id.as_str());
                let walk_off = side == Side::Home
                    && g.period >= 9
                    && g.home_score > g.away_score
                    && p.home_score <= p.away_score
                    && p.diamond()
                        .is_some_and(|b| b.half == crate::model::InningHalf::Bottom);
                if walk_off {
                    bm.walk_offs += 1;
                    bm.walk_offs_caught_live += usize::from(live);
                }
                if live {
                    bm.run_plays_caught_live += 1;
                    continue;
                }
                let look_in = featured_during(&g.id, on_stream, on_stream + 60_000);
                if look_in {
                    bm.run_plays_caught_look_in += 1;
                } else {
                    bm.run_plays_missed += 1;
                }
                let i = states.partition_point(|s| s.t < *at);
                let pre = i.checked_sub(1).and_then(|i| states.get(i));
                let no_warning = p.diamond().is_none_or(|b| !b.risp());
                let reason = classify_miss_with(pre, spec.index, no_warning);
                *reasons.entry(reason.key().to_string()).or_default() += 1;
                misses.push(Miss {
                    at_s: on_stream.saturating_sub(fx.start_ms) / 1000,
                    game_id: g.id.clone(),
                    play: g.last_play_text.clone().unwrap_or_default(),
                    from_yards: None,
                    reason,
                    look_in,
                    featured_instead: featured_at(on_stream).cloned(),
                    score: pre
                        .and_then(|p| p.rows.iter().find(|r| r.0 == spec.index))
                        .map(|r| r.1),
                    featured_score: pre
                        .and_then(|p| p.rows.iter().find(|r| Some(r.0) == p.featured).map(|r| r.1)),
                    featured_reason: pre.and_then(|p| p.featured_reason),
                });
            }
            close(
                &mut risp,
                g,
                *at,
                delay,
                &mut bm.risp_halves,
                &mut bm.risp_halves_featured,
            );
            close(
                &mut spot,
                g,
                *at,
                delay,
                &mut bm.big_spots,
                &mut bm.big_spots_featured,
            );
            let Some(b) = g.diamond() else { continue };
            if g.status != GameStatus::InProgress || !b.half.in_play() || b.outs >= 3 {
                continue;
            }
            let key = (g.period, b.half, *at);
            if b.risp() {
                risp.entry(g.id.clone()).or_insert(key);
            }
            let bat = if b.half == crate::model::InningHalf::Top {
                Side::Away
            } else {
                Side::Home
            };
            let margin = i32::from(g.score(bat)) - i32::from(g.score(bat.other()));
            let reach = -(i32::from(b.runners_on()) + 1);
            if g.period >= 8 && margin <= 0 && margin >= reach {
                spot.entry(g.id.clone()).or_insert(key);
            }
        }
    }
    bm
}

/// Median length (s) of the runs in which the same game stayed featured. Runs with nothing
/// featured are skipped; the last run is cut off by the end of the slate, so it is skipped too
/// unless it is the only one.
fn median_dwell_s(hist: &[(Millis, Option<GameId>)], tick: u64) -> f32 {
    let mut runs: Vec<u64> = Vec::new();
    let mut cur: Option<(&GameId, u64)> = None;
    for (_, g) in hist {
        match (cur, g) {
            (Some((cg, n)), Some(g2)) if cg == g2 => cur = Some((cg, n + 1)),
            (prev, next) => {
                if let Some((_, n)) = prev {
                    runs.push(n);
                }
                cur = next.as_ref().map(|g2| (g2, 1));
            }
        }
    }
    if runs.is_empty() {
        if let Some((_, n)) = cur {
            runs.push(n);
        }
    }
    if runs.is_empty() {
        return 0.0;
    }
    runs.sort_unstable();
    let mid = runs.len() / 2;
    let ticks = if runs.len() % 2 == 1 {
        runs[mid] as f32
    } else {
        (runs[mid - 1] + runs[mid]) as f32 / 2.0
    };
    (ticks * tick as f32 / 1000.0 * 10.0).round() / 10.0
}

fn mode_name(d: DetectionMode) -> &'static str {
    match d {
        DetectionMode::DataAndScorebug => "data + scorebug",
        DetectionMode::DataOnly => "data only",
    }
}

fn ratio(a: u64, b: u64) -> f32 {
    if b == 0 {
        0.0
    } else {
        ((a as f64 / b as f64) * 1000.0).round() as f32 / 1000.0
    }
}

fn mean(v: &[f32]) -> f32 {
    if v.is_empty() {
        0.0
    } else {
        (v.iter().sum::<f32>() / v.len() as f32 * 10.0).round() / 10.0
    }
}

fn pct(a: usize, b: usize) -> String {
    if b == 0 {
        "n/a".into()
    } else {
        format!("{:.0}%", a as f32 / b as f32 * 100.0)
    }
}

impl ReplayReport {
    pub fn to_markdown(&self) -> String {
        let m = &self.metrics;
        let mut s = String::new();
        s.push_str(&format!("# Replay report: {}\n\n", self.fixture));
        s.push_str(&format!("_{}_\n\n", self.note));
        s.push_str(&format!(
            "- Duration: {:.1} h simulated ({:.1} h with live games) · {} games · {} tiles\n- Break truth: {}\n\n",
            self.duration_s as f32 / 3600.0,
            m.live_hours,
            self.games,
            self.tiles,
            self.truth_source
        ));
        s.push_str("## Director\n\n| Metric | Value |\n|---|---|\n");
        if m.baseball.is_none() {
            s.push_str(&format!(
                "| Scoring plays caught live | {} of {} ({}) |\n",
                m.scoring_caught_live,
                m.scoring_plays,
                pct(m.scoring_caught_live, m.scoring_plays)
            ));
            s.push_str(&format!(
            "| Scoring plays caught on a look-in (≤ 60 s) | {} |\n| Scoring plays missed | {} |\n",
            m.scoring_caught_look_in, m.scoring_missed
        ));
            s.push_str(&format!(
                "| Red-zone trips featured | {} of {} ({}) |\n",
                m.red_zone_trips_featured,
                m.red_zone_trips,
                pct(m.red_zone_trips_featured, m.red_zone_trips)
            ));
        }
        if let Some(b) = &m.baseball {
            s.push_str(&format!(
                "| Run-scoring plays caught live | {} of {} ({}) |\n| Run-scoring plays caught on a look-in (≤ 60 s) | {} |\n| Run-scoring plays missed | {} |\n",
                b.run_plays_caught_live,
                b.run_plays,
                pct(b.run_plays_caught_live, b.run_plays),
                b.run_plays_caught_look_in,
                b.run_plays_missed
            ));
            s.push_str(&format!(
                "| Half-innings with a runner in scoring position featured | {} of {} ({}) |\n| Late, close spots featured (8th on, tying or go-ahead run up) | {} of {} ({}) |\n| Walk-offs caught live | {} of {} |\n",
                b.risp_halves_featured,
                b.risp_halves,
                pct(b.risp_halves_featured, b.risp_halves),
                b.big_spots_featured,
                b.big_spots,
                pct(b.big_spots_featured, b.big_spots),
                b.walk_offs_caught_live,
                b.walk_offs
            ));
        }
        let cutaway = if m.baseball.is_some() {
            "a half with a runner in scoring position"
        } else {
            "a drive in the opponent's half"
        };
        s.push_str(&format!(
            "| Switches | {} ({} per live hour; {} left a break, {} big-moment cuts) |\n| Median dwell on a featured game | {:.0} s |\n| FeatureScore cuts away from {cutaway} | {} |\n",
            m.switches, m.switches_per_hour, m.switches_leave_break, m.switches_big_moment, m.median_dwell_s, m.mid_drive_cutaways
        ));
        s.push_str(&format!(
            "| Cut timing | {} |\n",
            m.cuts.words(m.baseball.is_none())
        ));
        if !m.big_moments.is_empty() {
            let parts: Vec<String> = m
                .big_moments
                .iter()
                .map(|(k, n)| format!("{} {n}", k.replace('_', " ")))
                .collect();
            s.push_str(&format!("| Big moments | {} |\n", parts.join(" · ")));
        }
        s.push_str(&format!(
            "| **Time featured while muted in break (must be 0)** | **{} s** |\n",
            m.featured_in_break_s
        ));
        s.push_str(&format!(
            "| Time featured while LIKELY, no scorebug on screen | {} s |\n| Time featured while LIKELY, scorebug on screen (held) | {} s |\n| Time the featured stream really showed a break | {} s |\n| Time with no live alternative | {} s |\n\n",
            m.featured_in_likely_s, m.featured_in_likely_watchable_s, m.featured_in_true_break_s, m.no_live_alternative_s
        ));
        s.push_str("## Break detector\n\n| Mode | Tiles | Precision | Recall | Breaks detected | False episodes | Detect lag | Return lag |\n|---|---|---|---|---|---|---|---|\n");
        for b in &m.breaks {
            s.push_str(&format!(
                "| {} | {} | {:.1}% | {:.1}% | {} of {} | {} of {} | {:.1} s | {:.1} s |\n",
                b.mode,
                b.tiles,
                b.precision * 100.0,
                b.recall * 100.0,
                b.truth_breaks_detected,
                b.truth_breaks,
                b.false_episodes,
                b.detected_episodes,
                b.mean_detect_lag_s,
                b.mean_return_lag_s
            ));
        }
        s.push_str("\nPrecision/recall are time-based (seconds muted vs seconds the stream showed a break).\n\n");
        if !self.misses.is_empty() {
            s.push_str("## Miss log\n\nScoring plays not caught live, with the reason from the director's state just before the play (or, for a scoreboard-only baseball slate, just before the board that showed the run).\n\n| Reason | Count |\n|---|---|\n");
            for r in MissReason::ALL {
                if let Some(n) = m.miss_reasons.get(r.key()) {
                    s.push_str(&format!("| {} | {n} |\n", r.label()));
                }
            }
            s.push_str(
                "\n| t (s) | Game | Play | From | Reason | Look-in |\n|---|---|---|---|---|---|\n",
            );
            for x in &self.misses {
                s.push_str(&format!(
                    "| {} | {} | {} | {} | {} | {} |\n",
                    x.at_s,
                    x.game_id,
                    x.play,
                    x.from_yards.map_or("—".into(), |y| format!("{y} yd")),
                    x.reason.key(),
                    if x.look_in { "yes" } else { "no" }
                ));
            }
            s.push('\n');
        }
        if !m.labels.is_empty() {
            s.push_str("## Labelled examples\n\n");
            for (k, v) in &m.labels {
                s.push_str(&format!("- {k}: {v}\n"));
            }
            s.push('\n');
        }
        s.push_str("## First decisions\n\n| t (s) | Kind | Tile | Game | Reason | Score |\n|---|---|---|---|---|---|\n");
        for d in &self.first_decisions {
            s.push_str(&format!(
                "| {} | {:?}{} | {} | {} | {} | {} |\n",
                d.at_s,
                d.kind,
                if d.preemptive { " (early)" } else { "" },
                d.tile + 1,
                d.matchup,
                d.reason,
                d.score
            ));
        }
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{demo, sim};

    #[test]
    fn synthetic_saturday_meets_hard_rules_and_quality_bars() {
        let fx = sim::simulate(&demo::saturday_config(11));
        let r = run(&fx, &ReplayOptions::default());
        let m = &r.metrics;
        assert_eq!(m.featured_in_break_s, 0, "hard rule");
        assert!(m.scoring_plays > 40, "{}", m.scoring_plays);
        assert!(m.red_zone_trips > 30, "{}", m.red_zone_trips);
        assert!(
            m.switches_per_hour > 3.0 && m.switches_per_hour < 60.0,
            "{}",
            m.switches_per_hour
        );
        let bug = m
            .breaks
            .iter()
            .find(|b| b.mode == "data + scorebug")
            .unwrap();
        assert!(bug.precision > 0.85, "{bug:?}");
        assert!(bug.recall > 0.85, "{bug:?}");
        let data = m.breaks.iter().find(|b| b.mode == "data only").unwrap();
        assert!(data.precision > 0.6, "{data:?}");
        // A named stoppage with no snap is a break on a data-only tile. Recall
        // collapses when that rule is missing; precision collapses when it is too eager.
        assert!(data.recall > 0.5, "{data:?}");
        let md = r.to_markdown();
        assert!(md.contains("must be 0"));
        assert!(serde_json::to_string(&r)
            .unwrap()
            .contains("featuredInBreakS"));
    }

    #[test]
    fn synthetic_baseball_day_meets_hard_rules_and_quality_bars() {
        let fx = sim::baseball::simulate(&demo::baseball_config(11));
        let r = run(&fx, &ReplayOptions::default());
        let m = &r.metrics;
        if std::env::var_os("EZ_PRINT").is_some() {
            println!("{}", r.to_markdown());
        }
        assert_eq!(m.featured_in_break_s, 0, "hard rule");
        // Scoreboard-only: no football plays, the baseball block carries the director metrics.
        assert_eq!(m.scoring_plays, 0);
        let b = m.baseball.as_ref().expect("baseball metrics");
        assert!(b.run_plays > 20, "{b:?}");
        assert!(b.runs >= b.run_plays);
        assert_eq!(
            b.run_plays,
            b.run_plays_caught_live + b.run_plays_caught_look_in + b.run_plays_missed
        );
        assert_eq!(r.misses.len(), b.run_plays - b.run_plays_caught_live);
        assert!(b.risp_halves > 20 && b.risp_halves_featured > 0, "{b:?}");
        assert!(b.big_spots_featured <= b.big_spots);
        assert!(
            m.switches_per_hour > 2.0 && m.switches_per_hour < 60.0,
            "{}",
            m.switches_per_hour
        );
        let bug = m
            .breaks
            .iter()
            .find(|b| b.mode == "data + scorebug")
            .unwrap();
        assert!(bug.precision > 0.85 && bug.recall > 0.85, "{bug:?}");
        let data = m.breaks.iter().find(|b| b.mode == "data only").unwrap();
        assert!(data.precision > 0.6 && data.recall > 0.5, "{data:?}");
        let md = r.to_markdown();
        assert!(md.contains("runner in scoring position featured"));
        assert!(!md.contains("Red-zone trips featured"));
        // A football report has no baseball block, in memory or on the wire.
        let football = run(
            &sim::simulate(&demo::saturday_config(11)).trim(2, 30),
            &ReplayOptions::default(),
        );
        assert!(football.metrics.baseball.is_none());
        assert!(!serde_json::to_string(&football)
            .unwrap()
            .contains("baseball"));
    }

    #[test]
    fn manual_events_are_replayed_and_labelled() {
        let mut fx = sim::simulate(&demo::saturday_config(3));
        // User marks tile 0 back during its first truth break.
        let tile = fx.tiles[0].clone();
        let b = fx
            .truth_breaks
            .iter()
            .find(|b| b.game_id == tile.game_id && b.cause != "halftime")
            .unwrap()
            .clone();
        let at = b.start + tile.delay_ms + 80_000;
        fx.events.push(FixtureEvent::Manual {
            at,
            tile: tile.index,
            action: ManualAction::ItsBack,
        });
        fx.events.sort_by_key(FixtureEvent::at);
        let r = run(&fx, &ReplayOptions::default());
        assert!(
            r.metrics.labels.contains_key("its_back")
                || r.metrics.labels.contains_key("auto_cleared_by_snap")
        );
    }

    #[test]
    fn committed_fixture_replays_cleanly() {
        let body = include_str!("../../fixtures/replay/synthetic-window.json");
        let fx: Fixture = serde_json::from_str(body).unwrap();
        assert_eq!(fx.truth_source, "synthetic");
        assert_eq!(fx.games.len(), 3);
        let r = run(&fx, &ReplayOptions::default());
        assert_eq!(r.metrics.featured_in_break_s, 0);
        assert!(r.metrics.breaks.iter().all(|b| b.truth_breaks > 0));
        // The committed file is exactly what the generator produces.
        let regen = sim::simulate(&demo::saturday_config(11)).trim(3, 75);
        assert_eq!(
            fx, regen,
            "regenerate with: replay --export-fixture PATH --games 3 --minutes 75"
        );
    }

    #[test]
    fn committed_baseball_fixture_replays_cleanly() {
        let body = include_str!("../../fixtures/replay/synthetic-baseball-window.json");
        let fx: Fixture = serde_json::from_str(body).unwrap();
        assert_eq!(fx.truth_source, "synthetic");
        assert_eq!(fx.games.len(), 3);
        assert!(fx.games.iter().all(|g| g.sport.is_baseball()));
        // Scoreboard-only: every event is a board.
        assert!(fx
            .events
            .iter()
            .all(|e| matches!(e, FixtureEvent::Scoreboard { .. })));
        let r = run(&fx, &ReplayOptions::default());
        assert_eq!(r.metrics.featured_in_break_s, 0);
        assert!(r.metrics.breaks.iter().all(|b| b.truth_breaks > 0));
        assert!(r.metrics.baseball.is_some());
        let regen = sim::baseball::simulate(&demo::baseball_config(11)).trim(3, 45);
        assert_eq!(
            fx, regen,
            "regenerate with: replay --sport baseball --export-fixture PATH --games 3 --minutes 45"
        );
    }

    #[test]
    fn miss_log_explains_every_scoring_play_not_caught_live() {
        let fx = sim::simulate(&demo::saturday_config(4));
        let r = run(&fx, &ReplayOptions::default());
        let m = &r.metrics;
        let not_live = m.scoring_plays - m.scoring_caught_live;
        assert!(not_live > 0);
        assert_eq!(r.misses.len(), not_live);
        assert_eq!(m.miss_reasons.values().sum::<usize>(), not_live);
        assert_eq!(
            r.misses.iter().filter(|x| x.look_in).count(),
            m.scoring_caught_look_in
        );
        for x in &r.misses {
            assert!(m.miss_reasons.contains_key(x.reason.key()));
            assert_ne!(x.featured_instead.as_deref(), Some(x.game_id.as_str()));
        }
        assert!(m.switches_leave_break <= m.switches);
        let md = r.to_markdown();
        assert!(md.contains("## Miss log"));
        assert!(md.contains("left a break"));
    }

    fn st(featured: Option<u8>, rows: Vec<(u8, f32, bool)>) -> TickState {
        TickState {
            t: 0,
            featured,
            pending: None,
            rows,
            featured_reason: None,
        }
    }

    fn scoring(play_type: crate::model::PlayType, from: u8) -> Play {
        Play {
            id: "p".into(),
            game_id: "g".into(),
            seq: 1,
            period: 2,
            clock_secs: 300,
            play_type,
            offense: Some(crate::model::Side::Home),
            down: Some(2),
            distance: Some(5),
            yards_to_goal: Some(from),
            home_score: 7,
            away_score: 0,
            text: "score".into(),
            wallclock: None,
            change_of_possession: false,
        }
    }

    #[test]
    fn classify_miss_reasons() {
        use crate::director::{Pending, Reason};
        use crate::model::PlayType::*;
        let td = scoring(Touchdown, 6);
        let long_td = scoring(Touchdown, 48);
        let rows = vec![(0, 50.0, true), (1, 40.0, true), (2, 60.0, false)];
        assert_eq!(
            classify_miss(Some(&st(Some(1), rows.clone())), 1, &td),
            MissReason::CutAwayBeforeStream
        );
        assert_eq!(
            classify_miss(Some(&st(Some(0), rows.clone())), 2, &td),
            MissReason::TileNotLive
        );
        assert_eq!(
            classify_miss(Some(&st(Some(0), rows.clone())), 1, &td),
            MissReason::Outranked
        );
        assert_eq!(
            classify_miss(Some(&st(Some(0), rows.clone())), 1, &long_td),
            MissReason::NoWarning
        );
        assert_eq!(
            classify_miss(Some(&st(Some(0), rows.clone())), 1, &scoring(Safety, 99)),
            MissReason::NoWarning
        );
        // Top-rated but not featured.
        let top = vec![(0, 50.0, true), (1, 55.0, true)];
        assert_eq!(
            classify_miss(Some(&st(Some(0), top.clone())), 1, &td),
            MissReason::WithinMargin
        );
        let mut queued = st(Some(0), top);
        queued.pending = Some(Pending {
            tile: 1,
            ready_at: 9,
            reason: Reason::RedZone,
        });
        assert_eq!(classify_miss(Some(&queued), 1, &td), MissReason::CutQueued);
        assert_eq!(classify_miss(None, 1, &long_td), MissReason::NoWarning);
        // Every reason has a distinct key.
        let mut keys: Vec<_> = MissReason::ALL.iter().map(|r| r.key()).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), MissReason::ALL.len());
    }

    #[test]
    fn bug_simulation_respects_truth() {
        let fx = sim::simulate(&demo::saturday_config(5));
        let tile = &fx.tiles[0];
        let b = fx
            .truth_breaks
            .iter()
            .find(|b| b.game_id == tile.game_id)
            .unwrap();
        let mid = (b.start + b.end) / 2 + tile.delay_ms;
        assert!(!simulated_bug_present(&fx, tile, mid, 0.0, 1));
        assert!(simulated_bug_present(
            &fx,
            tile,
            b.start.saturating_sub(5_000),
            0.0,
            1
        ));
    }
}
