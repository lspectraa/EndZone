//! Replay + eval harness (research §2.7 step 4).
//!
//! Replays a recorded slate through the [`Engine`] on a simulated clock and scores the director
//! and the break detector: scoring plays caught live vs missed, red-zone trips featured,
//! switches per hour, time featured while muted in a break (must be 0), and break
//! precision/recall against ground truth (synthetic) or gap-estimated truth (real slates).

pub mod cfbd;
pub mod eval;

use crate::breaks::{Hint, LabelKind};
use crate::data::PlaysUpdate;
use crate::director::DecisionKind;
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
    pub seed: u64,
    pub engine: EngineConfig,
}

impl Default for ReplayOptions {
    fn default() -> Self {
        Self {
            tick_ms: 1_000,
            simulate_scorebug: true,
            bug_dropout_rate: 0.01,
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
    if fx.truth_on_stream(tile, t) {
        return false;
    }
    // Dropouts: a 3–6 s window starting with probability `rate` at each second.
    let sec = t / 1000;
    for back in 0..6u64 {
        let s = sec.saturating_sub(back);
        let h = hash01(seed ^ u64::from(tile.index) << 32, s);
        if h < rate {
            let len = 3 + (hash01(seed, s ^ 0xABCD) * 4.0) as u64;
            if back < len {
                return false;
            }
        }
    }
    true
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

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub scoring_plays: usize,
    pub scoring_caught_live: usize,
    pub scoring_caught_look_in: usize,
    pub scoring_missed: usize,
    pub red_zone_trips: usize,
    pub red_zone_trips_featured: usize,
    pub switches: usize,
    pub switches_per_hour: f32,
    /// Median seconds a game stayed featured before the next switch (churn metric).
    #[serde(default)]
    pub median_dwell_s: f32,
    /// Hard rule: seconds a muted (BREAK) tile was featured while a live alternative existed.
    pub featured_in_break_s: u64,
    /// Seconds featured while LIKELY_BREAK (only during the stream-delay hold before leaving).
    pub featured_in_likely_s: u64,
    /// Seconds the featured stream really showed a commercial (quality metric).
    pub featured_in_true_break_s: u64,
    /// Seconds with no live alternative at all (everything in break or final).
    pub no_live_alternative_s: u64,
    pub live_hours: f32,
    pub breaks: Vec<BreakMetrics>,
    pub labels: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionRow {
    pub at_s: u64,
    pub kind: DecisionKind,
    pub tile: u8,
    pub matchup: String,
    pub reason: String,
    pub leverage: f32,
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
    let sources: BTreeMap<u8, TileSource> = fx
        .tiles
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
                    label: t.label.clone(),
                    type_label,
                    detail,
                    kind: SourceKind::Demo,
                },
            )
        })
        .collect();
    e.set_tiles(tiles, sources);
    e.ingest_scoreboard(fx.start_ms, fx.games.clone());
    e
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

    let mut t = fx.start_ms;
    while t <= fx.end_ms {
        while cursor < fx.events.len() && fx.events[cursor].at() <= t {
            apply_event(&mut e, &fx.events[cursor], t);
            cursor += 1;
        }
        feed_stream_signals(&mut e, fx, t, opts);
        let snap = e.tick(t);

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
                BreakState::Break if alt && snap.pinned.is_none() => m.featured_in_break_s += secs,
                BreakState::Break if !alt => m.no_live_alternative_s += secs,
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
            if tv.brk.muted {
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
        .filter(|d| matches!(d.kind, DecisionKind::Switch | DecisionKind::LeaveBreak))
        .count();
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
            } else if featured_during(&game.id, on_stream, on_stream + 60_000) {
                m.scoring_caught_look_in += 1;
            } else {
                m.scoring_missed += 1;
            }
        }
        let s = &game.situation;
        let in_rz = game.status == GameStatus::InProgress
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
            leverage: (d.leverage * 10.0).round() / 10.0,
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
        first_decisions,
    }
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
        s.push_str(&format!(
            "| Switches | {} ({} per live hour) |\n| Median dwell on a featured game | {:.0} s |\n",
            m.switches, m.switches_per_hour, m.median_dwell_s
        ));
        s.push_str(&format!(
            "| **Time featured while muted in break (must be 0)** | **{} s** |\n",
            m.featured_in_break_s
        ));
        s.push_str(&format!(
            "| Time featured while LIKELY (stream-delay hold) | {} s |\n| Time the featured stream really showed a break | {} s |\n| Time with no live alternative | {} s |\n\n",
            m.featured_in_likely_s, m.featured_in_true_break_s, m.no_live_alternative_s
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
        if !m.labels.is_empty() {
            s.push_str("## Labelled examples\n\n");
            for (k, v) in &m.labels {
                s.push_str(&format!("- {k}: {v}\n"));
            }
            s.push('\n');
        }
        s.push_str("## First decisions\n\n| t (s) | Kind | Tile | Game | Reason | Leverage |\n|---|---|---|---|---|---|\n");
        for d in &self.first_decisions {
            s.push_str(&format!(
                "| {} | {:?} | {} | {} | {} | {} |\n",
                d.at_s,
                d.kind,
                d.tile + 1,
                d.matchup,
                d.reason,
                d.leverage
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
        assert!(data.recall > 0.4, "{data:?}");
        let md = r.to_markdown();
        assert!(md.contains("must be 0"));
        assert!(serde_json::to_string(&r)
            .unwrap()
            .contains("featuredInBreakS"));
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
