//! The engine: one tick = data → break detector → director → [`UiSnapshot`] (ADR-009).
//!
//! Live mode, demo mode and the replay harness all drive this same type, so the demo and the
//! eval exercise exactly the code that runs on a real Saturday.

use crate::breaks::{BreakConfig, BreakDetector, Hint, LabelledExample, TileBreakView};
use crate::data::slate::{Slate, SlateEvent};
use crate::data::PlaysUpdate;
use crate::director::caption::{clock, Caption};
use crate::director::{
    Candidate, Director, DirectorConfig, DirectorOutput, PinError, TileScore, Toast, ToastKind,
};
use crate::media::{Clip, NewsItem};
use crate::model::{
    BreakState, DetectionMode, Game, GameId, GameStatus, Millis, Side, SourceKind, Team, Tile,
    WinProbPoint,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet, VecDeque};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineMode {
    Demo,
    Live,
    Replay,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub director: DirectorConfig,
    pub breaks: BreakConfig,
    pub audio_follow: bool,
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            director: DirectorConfig::default(),
            breaks: BreakConfig::default(),
            audio_follow: true,
        }
    }
}

/// How a tile is shown in the sources table and which player it needs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileSource {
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
    /// "Q4 1:58" / "HALF" / "FINAL" / "PRE"
    pub clock_label: String,
    /// "1st & Goal · IWS 4" (empty when not applicable).
    pub situation_label: String,
    pub possession: Option<Side>,
    pub home_wp: Option<f32>,
    pub red_zone: bool,
    pub break_state: BreakState,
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
    pub brk: TileBreakView,
    pub source: Option<TileSource>,
    pub detection: DetectionMode,
    pub delay_ms: u64,
    pub matched_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DwellView {
    pub remaining_ms: u64,
    pub min_ms: u64,
    /// Fraction 0..1 of the minimum dwell elapsed.
    pub progress_permille: u16,
    pub label: String,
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
    pub games: Vec<GameView>,
    pub tiles: Vec<TileView>,
    pub featured: Option<u8>,
    pub pinned: Option<u8>,
    pub director_on: bool,
    pub audio_follow: bool,
    pub audio_tile: Option<u8>,
    pub caption: Option<Caption>,
    pub dwell: Option<DwellView>,
    pub lock_on: bool,
    pub leverage: Vec<TileScore>,
    pub toasts: Vec<ToastView>,
    pub news: Vec<NewsItem>,
    pub clips: Vec<Clip>,
    /// Data-feed problem or empty-state line (live mode; set by the shell from the poller's
    /// health). Absent when everything is fine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_status: Option<crate::health::DataStatus>,
}

/// User commands from the UI (keyboard map in the NOTES).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    /// Enter/Space on a tile.
    TogglePin { tile: u8 },
    /// Esc.
    Unpin,
    /// B.
    ItsBack { tile: u8 },
    /// N.
    NotABreak { tile: u8 },
    /// D.
    SetDirector { on: bool },
    /// A.
    SetAudioFollow { on: bool },
    /// Click a tile's speaker while audio-follow is off.
    SetAudioTile { tile: u8 },
    /// Delay −/+ in the sources table.
    NudgeDelay { tile: u8, delta_ms: i64 },
    /// Manual game mapping for a tile (None = back to auto).
    MapTile { tile: u8, game_id: Option<GameId> },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    pub ok: bool,
    pub message: Option<String>,
    pub label: Option<LabelledExample>,
}

const MAX_TOASTS: usize = 6;
const MAX_NEWS: usize = 12;
const MAX_CLIPS: usize = 12;

#[derive(Debug, Clone)]
pub struct Engine {
    pub mode: EngineMode,
    pub slate: Slate,
    pub detector: BreakDetector,
    pub director: Director,
    pub tiles: Vec<Tile>,
    sources: BTreeMap<u8, TileSource>,
    audio_follow: bool,
    audio_tile: Option<u8>,
    has_pbp: HashSet<GameId>,
    news: VecDeque<NewsItem>,
    clips: VecDeque<Clip>,
    toasts: VecDeque<ToastView>,
    next_toast: u64,
    last: Option<DirectorOutput>,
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
    if g.status != GameStatus::InProgress {
        return String::new();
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

pub fn clock_label(g: &Game) -> String {
    match g.status {
        GameStatus::Scheduled => "PRE".into(),
        GameStatus::Final => "FINAL".into(),
        GameStatus::Halftime => "HALF".into(),
        GameStatus::InProgress => {
            format!("{} {}", g.sport.period_label(g.period), clock(g.clock_secs))
        }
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
            audio_follow: cfg.audio_follow,
            audio_tile: None,
            has_pbp: HashSet::new(),
            news: VecDeque::new(),
            clips: VecDeque::new(),
            toasts: VecDeque::new(),
            next_toast: 1,
            last: None,
        }
    }

    /// Replace the tile layout (sources panel changes).
    pub fn set_tiles(&mut self, tiles: Vec<Tile>, sources: BTreeMap<u8, TileSource>) {
        for old in &self.tiles {
            if !tiles
                .iter()
                .any(|t| t.index == old.index && t.game_id == old.game_id)
            {
                self.detector.unbind(old.index);
            }
        }
        self.tiles = tiles;
        self.sources = sources;
    }

    pub fn ingest_scoreboard(&mut self, now: Millis, games: Vec<Game>) {
        let ev = self.slate.apply_scoreboard(now, games);
        self.route(&ev);
    }

    pub fn ingest_plays(&mut self, now: Millis, game_id: &str, up: PlaysUpdate) {
        if !up.plays.is_empty() {
            self.has_pbp.insert(game_id.to_string());
        }
        let ev = self.slate.apply_plays(now, game_id, up);
        self.route(&ev);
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
                if t.game_id.as_deref() == Some(ev.game_id()) {
                    self.detector.bind(t.index, ev.game_id(), ev.at());
                    self.detector.on_event_for(t.index, ev, t.delay_ms, sport);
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
            self.detector.on_bug_sample(tile, at, present);
        }
    }

    pub fn hint(&mut self, tile: u8, at: Millis, hint: Hint) {
        if self
            .tiles
            .iter()
            .any(|t| t.index == tile && t.detection == DetectionMode::DataAndScorebug)
        {
            self.detector.on_hint(tile, at, hint);
        }
    }

    pub fn add_news(&mut self, item: NewsItem) {
        if self.news.iter().any(|n| n.id == item.id) {
            return;
        }
        self.news.push_front(item);
        self.news.truncate(MAX_NEWS);
    }

    pub fn add_clip(&mut self, clip: Clip) {
        if self.clips.iter().any(|c| c.id == clip.id) {
            return;
        }
        self.clips.push_front(clip);
        self.clips.truncate(MAX_CLIPS);
    }

    pub fn clear_media(&mut self) {
        self.news.clear();
        self.clips.clear();
    }

    /// Informational toast from the shell (data errors, mode changes).
    pub fn info(&mut self, now: Millis, text: impl Into<String>) {
        self.toast(now, ToastKind::Info, text.into());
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

    fn candidates(&self) -> Vec<Candidate> {
        self.tiles
            .iter()
            .filter_map(|t| {
                Some(Candidate {
                    tile: t.index,
                    game_id: t.game_id.clone()?,
                    break_state: self.detector.state(t.index),
                    break_since: self.detector.since(t.index),
                    delay_ms: t.delay_ms,
                    cause: self.detector.cause(t.index),
                    bug_on_screen: self.detector.bug_on_screen(t.index),
                })
            })
            .collect()
    }

    pub fn command(&mut self, now: Millis, cmd: Command) -> CommandResult {
        let matchup = |e: &Engine, tile: u8| {
            e.tiles
                .iter()
                .find(|t| t.index == tile)
                .and_then(|t| t.game_id.as_ref())
                .and_then(|g| e.slate.game(g))
                .map(|g| g.matchup())
                .unwrap_or_else(|| format!("Tile {}", tile + 1))
        };
        let mut res = CommandResult {
            ok: true,
            ..Default::default()
        };
        match cmd {
            Command::TogglePin { tile } => {
                let cands = self.candidates();
                let matched = cands.iter().any(|c| c.tile == tile);
                let sourced = self.sources.contains_key(&tile);
                let known = self.tiles.iter().any(|t| t.index == tile);
                if known && !matched && sourced {
                    if self.director.feature_manual(tile, now) {
                        self.audio_tile = Some(tile);
                    }
                } else {
                    match self.director.toggle_pin(tile, now, &self.slate, &cands) {
                        Ok(()) => {
                            if self.director.pinned() == Some(tile) {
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
            Command::SetDirector { on } => self.director.set_enabled(on),
            Command::SetAudioFollow { on } => {
                self.audio_follow = on;
                if on {
                    self.audio_tile = self.director.featured();
                    self.toast(
                        now,
                        ToastKind::Info,
                        "Audio follows the featured game".into(),
                    );
                } else {
                    let who = self
                        .audio_tile
                        .map(|t| matchup(self, t))
                        .unwrap_or_else(|| "this tile".into());
                    self.toast(now, ToastKind::Info, format!("Audio stays on {who}"));
                }
            }
            Command::SetAudioTile { tile } => {
                self.audio_follow = false;
                self.audio_tile = Some(tile);
            }
            Command::NudgeDelay { tile, delta_ms } => {
                if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                    t.nudge_delay(delta_ms);
                } else {
                    res.ok = false;
                }
            }
            Command::MapTile { tile, game_id } => {
                if let Some(t) = self.tiles.iter_mut().find(|t| t.index == tile) {
                    t.matched_by = game_id.as_ref().map(|_| "manual".to_string());
                    t.game_id = game_id;
                    self.detector.unbind(tile);
                } else {
                    res.ok = false;
                }
            }
        }
        res
    }

    /// Advance to `now` and produce the UI snapshot.
    pub fn tick(&mut self, now: Millis) -> UiSnapshot {
        // Break detector per tile.
        let mut views: BTreeMap<u8, TileBreakView> = BTreeMap::new();
        for t in &self.tiles {
            if let Some(gid) = &t.game_id {
                self.detector.bind(t.index, gid, now);
            }
            let game = t.game_id.as_deref().and_then(|g| self.slate.game(g));
            let v = self
                .detector
                .tick(t.index, now, game, t.delay_ms, t.detection);
            views.insert(t.index, v);
        }
        // Director. With no matched games, keep the first stream large and audible
        // so the grid is usable before a scoreboard arrives.
        let cands = self.candidates();
        if self.director.featured().is_none()
            && self.director.pinned().is_none()
            && cands.is_empty()
        {
            if let Some(tile) = self
                .tiles
                .iter()
                .find(|t| self.sources.contains_key(&t.index))
                .map(|t| t.index)
            {
                self.director.hold_unmatched(tile, now);
            }
        }
        let out = self.director.tick(now, &self.slate, &cands);
        for Toast { kind, text } in out.toasts.clone() {
            self.toast(now, kind, text);
        }
        if self.audio_follow {
            if let Some(f) = out.featured {
                self.audio_tile = Some(f);
            }
        }

        let tile_of_game: BTreeMap<&str, u8> = self
            .tiles
            .iter()
            .filter_map(|t| Some((t.game_id.as_deref()?, t.index)))
            .collect();
        let games: Vec<GameView> = self
            .slate
            .games()
            .map(|g| GameView {
                id: g.id.clone(),
                home: g.home.clone(),
                away: g.away.clone(),
                home_score: g.home_score,
                away_score: g.away_score,
                status: g.status,
                period: g.period,
                clock_secs: g.clock_secs,
                clock_label: clock_label(g),
                situation_label: situation_label(g),
                possession: g.situation.possession,
                home_wp: g.win_prob.map(|w| (w.home * 1000.0).round() / 1000.0),
                red_zone: g.status == GameStatus::InProgress
                    && g.situation.in_red_zone()
                    && g.situation.possession.is_some(),
                break_state: tile_of_game
                    .get(g.id.as_str())
                    .map(|t| self.detector.state(*t))
                    .unwrap_or_default(),
            })
            .collect();

        let tiles: Vec<TileView> = self
            .tiles
            .iter()
            .map(|t| {
                let brk = views.get(&t.index).cloned().expect("view per tile");
                let audible = self.audio_tile == Some(t.index) && !brk.muted;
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
                    brk,
                    source: self.sources.get(&t.index).cloned(),
                    detection: t.detection,
                    delay_ms: t.delay_ms,
                    matched_by: t.matched_by.clone(),
                }
            })
            .collect();

        let dwell = out.dwell.map(|d| {
            let label = if out.pinned.is_some() {
                "Pinned · director paused".to_string()
            } else if !out.enabled {
                "Director off · suggestions only".to_string()
            } else if d.remaining_ms > 0 {
                format!(
                    "Min dwell · {} more",
                    clock(d.remaining_ms.div_ceil(1000) as u32)
                )
            } else if out.lock_on {
                "Dwell met · red-zone lock holds".to_string()
            } else {
                "Dwell met · free to switch".to_string()
            };
            let elapsed = d.min_ms.saturating_sub(d.remaining_ms);
            DwellView {
                remaining_ms: d.remaining_ms,
                min_ms: d.min_ms,
                progress_permille: (elapsed * 1000)
                    .checked_div(d.min_ms)
                    .map_or(1000, |v| v.min(1000)) as u16,
                label,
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
            audio_follow: self.audio_follow,
            audio_tile: self.audio_tile,
            caption: out.caption.clone(),
            dwell,
            lock_on: out.lock_on,
            leverage: out.leverage.clone(),
            toasts: self.toasts.iter().cloned().collect(),
            news: self.news.iter().cloned().collect(),
            clips: self.clips.iter().cloned().collect(),
            data_status: None,
        };
        self.last = Some(out);
        snap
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
        if self.audio_follow != cfg.audio_follow {
            self.audio_follow = cfg.audio_follow;
            if cfg.audio_follow {
                self.audio_tile = self.director.featured();
            }
        }
    }

    /// Mode label for the top bar (demo vs live).
    pub fn set_mode(&mut self, mode: EngineMode) {
        self.mode = mode;
    }

    /// Polling priorities for every game on the slate (feeds [`crate::data::budget`]). Tiled
    /// games use the director's last leverage; others are scored from their signals.
    pub fn poll_priorities(&self, now: Millis) -> Vec<crate::data::budget::GamePriority> {
        use crate::director::signals;
        let featured_game = self.last.as_ref().and_then(|o| o.featured_game.clone());
        let fav = &self.director.cfg.favorites;
        self.slate
            .games()
            .map(|g| {
                let sig = signals::compute(g, &self.slate, now, fav);
                let tiled = self.last.as_ref().and_then(|o| {
                    o.leverage
                        .iter()
                        .find(|l| l.game_id == g.id)
                        .map(|l| (l.leverage, l.break_state))
                });
                let (leverage, brk) = tiled.unwrap_or_else(|| {
                    (
                        signals::score(sig.clone(), &self.director.cfg.weights).leverage,
                        BreakState::Live,
                    )
                });
                crate::data::budget::GamePriority {
                    game_id: g.id.clone(),
                    leverage,
                    in_red_zone: g.situation.in_red_zone(),
                    close_and_late: sig.is_close_and_late,
                    just_scored: sig.just_scored > 0.0,
                    featured: featured_game.as_deref() == Some(g.id.as_str()),
                    in_break: brk == BreakState::Break,
                    live: g.status.is_live(),
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert_eq!(s.caption.as_ref().unwrap().reason_label, "Red zone");
        assert_eq!(s.dwell.as_ref().unwrap().label, "Min dwell · 0:20 more");
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"clockLabel\":\"Q4 5:00\""));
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
        // Audio-follow off keeps audio where it is.
        e.command(3_000, Command::SetAudioFollow { on: false });
        e.command(3_000, Command::SetAudioTile { tile: 0 });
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
        assert_eq!(s.tiles[1].brk.state, BreakState::Break);
        assert!(s.tiles[1].brk.muted);
        // Not a break only applies to LIKELY.
        assert!(!e.command(60_000, Command::NotABreak { tile: 1 }).ok);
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
        let brk = e.tick(1_000).tiles[0].brk.clone();
        assert_eq!(brk.cause, Some(crate::breaks::Stoppage::QuarterEnd));
        assert!(!brk.halftime);
    }
}
