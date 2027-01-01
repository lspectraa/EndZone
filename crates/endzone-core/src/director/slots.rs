//! Which games the phone shows (Spectra's decision 6, ADR-012).
//!
//! The engine scores up to eight tiles; a phone decodes at most four
//! ([`SlotConfig::MAX_SCREENS`]). This layer picks them. It is pure and deterministic and runs on
//! the engine clock only. The engine runs it inside [`crate::engine::Engine::tick`] once the phone
//! turns it on (`set_slots`); the desktop never does, so its snapshots have no `slots`.
//!
//! Each step, in order:
//!  1. Shown tiles that lost their stream leave. Expired suppressions are forgotten; live ones
//!     are kept whether or not the tile can play right now.
//!  2. If the capacity dropped (mobile data), the weakest tiles leave: never the listening or
//!     program tile, pinned tiles last. Pins that would leave no room for the listening and
//!     program tiles are dropped, weakest first.
//!  3. The listening tile, then the program (featured) tile, must be on screen. If one is not on
//!     screen, it is **forced** in: into a free screen, else over the weakest replaceable tile,
//!     else over the weakest unpinned one. This is how the director's cuts arrive, ADR-011
//!     big-moment cuts included: the engine's featured switch is authoritative, so no margin,
//!     protection, grace or suppression (Keep, Add, a cut's victim) applies to it.
//!     Two kinds stay off: a stream this phone can't play, which left on its own for `remove_ms`
//!     ([`SlotState::left_unplayable`]), and a tile the user took off ([`SlotState::removed`]),
//!     which the engine keeps out of the director's choice as well. With one screen, the listening
//!     tile wins (with the director on, the listening tile is the program).
//!  4. Free screens fill with the best games not on screen, silently.
//!  5. At most one **margin promotion**: the best game not on screen replaces the weakest
//!     replaceable tile when its score beats that tile's by the swap margin or more. Skipped on
//!     a step that forced a cut, so the cut keeps its Keep toast.
//!
//! A tile is *replaceable* unless it is pinned, holds the audio, is the program, came on screen
//! less than `protect_ms` ago, is in a break younger than `break_grace_ms` (likely break,
//! commercial, halftime, intermission, delay), came back from a commercial less than
//! `return_grace_ms` ago and the next check has not confirmed the game yet, or is a final the
//! user chose to keep watching. Promotions record a [`Promotion`]; the UI shows a toast with
//! Keep, which undoes it and keeps the removed game off screen for the protection window.
//!
//! Scores ([`slot_score`]) come from the director rail. A row the director marks `excluded`
//! ("can't be cut to right now": a break, a return not confirmed yet) keeps its real score here;
//! only a game that hasn't started, is postponed or is final scores 0.

use super::config::{DirectorConfig, SlotConfig};
use super::{ContentType, TileScore};
use crate::engine::UiSnapshot;
use crate::model::{BreakState, GameStatus, Millis};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

/// Engine tiles a suppression can name (the sources table's size).
const MAX_TILES: usize = crate::sources::MAX_TILES;

/// What a tile is doing, for the break grace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotPhase {
    Live,
    /// Likely break, commercial, halftime, intermission or delay.
    Break,
    /// Back from a commercial; the next check has not confirmed the game yet.
    Returning,
}

/// One tile that can play on the phone.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotCandidate {
    pub tile: u8,
    /// Comparable director score ([`slot_score`]).
    pub score: f32,
    pub phase: SlotPhase,
    /// Engine time the phase began (the break view's `since`).
    pub since: Millis,
    /// Final, and the user picked Keep watching.
    pub kept_final: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotInput {
    pub now: Millis,
    /// Tiles that can play here, in tile order.
    pub candidates: Vec<SlotCandidate>,
    /// Holds the audio (engine `audio_tile`, else the featured tile).
    pub listening: Option<u8>,
    /// The director's featured tile.
    pub program: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromotionKind {
    Margin,
    Program,
    Listening,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Promotion {
    pub id: u64,
    pub at: Millis,
    pub kind: PromotionKind,
    pub incoming: u8,
    pub outgoing: u8,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotState {
    /// Tiles on screen, in screen order.
    pub order: Vec<u8>,
    /// When each shown tile came on screen.
    pub promoted_at: BTreeMap<u8, Millis>,
    /// Pinned shown tiles (never demoted). See [`SlotRules`] for the limit.
    pub pins: Vec<u8>,
    /// Tile → engine time until which it isn't brought back automatically.
    pub suppressed: BTreeMap<u8, Millis>,
    /// Tile → engine time until which a stream that left because this phone can't play it stays
    /// off, even when it is the program or holds the audio. Only [`SlotLayer::tick`] fills it.
    #[serde(default)]
    pub left_unplayable: BTreeMap<u8, Millis>,
    /// Tile → engine time until which a tile the user removed or swapped out stays off. The
    /// director does not feature it either, or it would bring the game straight back (ez-087).
    #[serde(default)]
    pub removed: BTreeMap<u8, Millis>,
    pub seq: u64,
    /// The newest promotion (the toast), cleared by Keep.
    pub last: Option<Promotion>,
    /// Engine time of the last step. A smaller `now` is a new engine clock (Demo ↔ Live).
    pub last_now: Option<Millis>,
}

/// The numbers one step uses: [`SlotConfig`] clamped into its bounds, the capacity the phone
/// asked for and the director's switch margin.
#[derive(Debug, Clone, PartialEq)]
pub struct SlotRules {
    /// Screens that may play at once (4 on Wi-Fi; 1, 2 or 4 on mobile data).
    pub capacity: u8,
    /// Points a game must beat the weakest replaceable tile by (`directorMargin`).
    pub margin: f32,
    pub protect_ms: u64,
    pub break_grace_ms: u64,
    pub return_grace_ms: u64,
    pub remove_ms: u64,
}

impl SlotRules {
    pub fn new(cfg: &DirectorConfig, capacity: u8) -> Self {
        let s = &cfg.slots;
        let margin = cfg.hysteresis.margin;
        Self {
            capacity: capacity.clamp(1, SlotConfig::MAX_SCREENS),
            margin: if margin.is_finite() {
                margin.max(0.0)
            } else {
                0.0
            },
            protect_ms: SlotConfig::PROTECT.clamp(s.protect_ms),
            break_grace_ms: SlotConfig::BREAK_GRACE.clamp(s.break_grace_ms),
            return_grace_ms: SlotConfig::RETURN_GRACE.clamp(s.return_grace_ms),
            remove_ms: SlotConfig::REMOVE.clamp(s.remove_ms),
        }
    }

    fn cap(&self) -> usize {
        usize::from(self.capacity.clamp(1, SlotConfig::MAX_SCREENS))
    }
}

/// Why a user action changed nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotRefusal {
    NotShown,
    AlreadyShown,
    NotPlayable,
    PinLimit,
    Expired,
    NoRoom,
    /// The phone's screens are off (the desktop, or before `set_slots`).
    Off,
}

impl SlotRefusal {
    /// What the phone shows.
    pub fn message(self) -> &'static str {
        match self {
            SlotRefusal::NotShown => "That game isn't on screen",
            SlotRefusal::AlreadyShown => "Already on screen",
            SlotRefusal::NotPlayable => "That stream doesn't play on the phone",
            SlotRefusal::PinLimit => {
                "Screens stay free for the director and the audio tile. Unpin a tile first"
            }
            SlotRefusal::Expired => "Too late to undo that",
            SlotRefusal::NoRoom => "Every other screen is pinned",
            SlotRefusal::Off => "The phone's screens are off",
        }
    }
}

/// Why a shown tile can't be replaced right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotGuard {
    Pinned,
    Listening,
    Program,
    /// Came on screen less than `protect_ms` ago.
    New,
    /// In a break younger than `break_grace_ms`.
    Break,
    /// Back from a commercial, not confirmed yet.
    Returning,
    Kept,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotNext {
    pub tile: u8,
    pub score: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotInsight {
    /// Score a waiting game needs to come on screen (weakest replaceable + margin), or None.
    pub cut_line: Option<f32>,
    /// Best game waiting off screen.
    pub next: Option<SlotNext>,
    /// Why each guarded shown tile can't be replaced right now. Absent: replaceable.
    pub guards: BTreeMap<u8, SlotGuard>,
}

/// The phone's screens in the snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotsView {
    pub capacity: u8,
    pub margin: f32,
    pub protect_ms: u64,
    pub break_grace_ms: u64,
    pub return_grace_ms: u64,
    pub remove_ms: u64,
    /// Tiles on screen, in screen order.
    pub order: Vec<u8>,
    pub pins: Vec<u8>,
    pub last: Option<Promotion>,
    /// Every tile that can play here, with its slot score.
    pub candidates: Vec<SlotCandidate>,
    pub cut_line: Option<f32>,
    pub next: Option<SlotNext>,
    pub guards: BTreeMap<u8, SlotGuard>,
}

// ---- scores and input ----

fn round1(x: f32) -> f32 {
    (x * 10.0).round() / 10.0
}

/// The director score compared between screens.
///
/// A tile nobody is decoding has no picture, so the director scores its content as unknown
/// (×0.75); on the phone most games are off screen, so unknown content counts as live here
/// ([`super::FeatureBreakdown::with_content`] at 1.0). Replay, highlight and other discounts
/// still count. `excluded` is **not** "worthless": a tile in a break or just back from one is
/// excluded from cuts but keeps its score. Only a game that hasn't started, is postponed or is
/// final scores 0 (a kept final is held by its guard instead).
pub fn slot_score(row: Option<&TileScore>, status: Option<GameStatus>) -> f32 {
    let Some(row) = row else { return 0.0 };
    if row.break_state == BreakState::Final
        || matches!(
            status,
            Some(GameStatus::Scheduled | GameStatus::Postponed | GameStatus::Final)
        )
    {
        return 0.0;
    }
    let v = if row.content == ContentType::Unknown {
        row.breakdown.with_content(1.0)
    } else {
        row.score
    };
    if v.is_finite() {
        round1(v.max(0.0))
    } else {
        0.0
    }
}

/// The phone's view of a snapshot. Tiles without a stream, and `unplayable` ones (streams this
/// device can't play), are not candidates.
pub fn input_from_snapshot(snap: &UiSnapshot, unplayable: &BTreeSet<u8>) -> SlotInput {
    let candidates = snap
        .tiles
        .iter()
        .filter(|t| t.source.is_some() && !unplayable.contains(&t.index))
        .map(|t| {
            let game = t
                .game_id
                .as_deref()
                .and_then(|id| snap.games.iter().find(|g| g.id == id));
            let row = snap.scores.iter().find(|r| r.tile == t.index);
            // A stream with commercial detection off, or a linear channel, is never in a
            // commercial: it gets no break grace for one.
            let phase = match t.layout_state() {
                BreakState::LikelyBreak
                | BreakState::Break
                | BreakState::Halftime
                | BreakState::Intermission
                | BreakState::Delay => SlotPhase::Break,
                BreakState::Live if game.is_some_and(|g| !g.return_confirmed) => {
                    SlotPhase::Returning
                }
                BreakState::Live | BreakState::Final => SlotPhase::Live,
            };
            SlotCandidate {
                tile: t.index,
                score: slot_score(row, game.map(|g| g.status)),
                phase,
                since: t.brk.since,
                kept_final: t.brk.state == BreakState::Final && t.kept,
            }
        })
        .collect();
    SlotInput {
        now: snap.now,
        candidates,
        listening: snap.audio_tile.or(snap.featured),
        program: snap.featured,
    }
}

// ---- helpers ----

struct Ctx<'a> {
    input: &'a SlotInput,
    rules: &'a SlotRules,
    required: Vec<u8>,
}

impl<'a> Ctx<'a> {
    fn new(input: &'a SlotInput, rules: &'a SlotRules) -> Self {
        let mut required = vec![];
        for t in [input.listening, input.program].into_iter().flatten() {
            if input.candidates.iter().any(|c| c.tile == t) && !required.contains(&t) {
                required.push(t);
            }
        }
        required.truncate(rules.cap());
        Self {
            input,
            rules,
            required,
        }
    }

    fn cand(&self, t: u8) -> Option<&SlotCandidate> {
        self.input.candidates.iter().find(|c| c.tile == t)
    }

    fn has(&self, t: u8) -> bool {
        self.cand(t).is_some()
    }

    fn score(&self, t: u8) -> f32 {
        self.cand(t).map_or(0.0, |c| c.score)
    }

    /// Best first; ties go to the lower tile number.
    fn best(&self, a: u8, b: u8) -> Ordering {
        self.score(b)
            .partial_cmp(&self.score(a))
            .unwrap_or(Ordering::Equal)
            .then(a.cmp(&b))
    }

    fn sorted(&self, tiles: impl IntoIterator<Item = u8>) -> Vec<u8> {
        let mut v: Vec<u8> = tiles.into_iter().collect();
        v.sort_by(|a, b| self.best(*a, *b));
        v
    }

    /// Weakest of `tiles` (lowest score; ties go to the higher tile number).
    fn weakest(&self, tiles: impl IntoIterator<Item = u8>) -> Option<u8> {
        self.sorted(tiles).last().copied()
    }

    fn required(&self, t: u8) -> bool {
        self.required.contains(&t)
    }

    /// Pins and the required tiles that aren't pinned must fit on screen, and one screen stays
    /// unpinned for the director.
    fn pins_fit(&self, pins: &[u8]) -> bool {
        let cap = self.rules.cap();
        let unpinned_required = self.required.iter().filter(|t| !pins.contains(t)).count();
        pins.len() < cap && pins.len() + unpinned_required <= cap
    }

    fn guard(&self, s: &SlotState, t: u8) -> Option<SlotGuard> {
        let now = self.input.now;
        if s.pins.contains(&t) {
            return Some(SlotGuard::Pinned);
        }
        if Some(t) == self.input.listening && self.required(t) {
            return Some(SlotGuard::Listening);
        }
        if self.required(t) {
            return Some(SlotGuard::Program);
        }
        if s.promoted_at
            .get(&t)
            .is_some_and(|at| now.saturating_sub(*at) < self.rules.protect_ms)
        {
            return Some(SlotGuard::New);
        }
        let c = self.cand(t)?;
        let age = now.saturating_sub(c.since);
        match c.phase {
            SlotPhase::Break if age < self.rules.break_grace_ms => return Some(SlotGuard::Break),
            SlotPhase::Returning if age < self.rules.return_grace_ms => {
                return Some(SlotGuard::Returning)
            }
            _ => {}
        }
        c.kept_final.then_some(SlotGuard::Kept)
    }

    fn replaceable(&self, s: &SlotState, t: u8) -> bool {
        self.guard(s, t).is_none()
    }

    /// Games off screen that may come on automatically, best first.
    fn waiting(&self, s: &SlotState) -> Vec<u8> {
        let now = self.input.now;
        self.sorted(
            self.input.candidates.iter().map(|c| c.tile).filter(|t| {
                !s.order.contains(t) && !suppressed(s, *t, now) && !stays_off(s, *t, now)
            }),
        )
    }
}

fn suppressed(s: &SlotState, t: u8, now: Millis) -> bool {
    s.suppressed.get(&t).is_some_and(|until| *until > now)
}

/// Off for now even as the program: it won't play here, or the user took it off.
fn stays_off(s: &SlotState, t: u8, now: Millis) -> bool {
    let until = [s.left_unplayable.get(&t), s.removed.get(&t)];
    until.into_iter().flatten().any(|until| *until > now)
}

fn place(s: &mut SlotState, incoming: u8, outgoing: Option<u8>, now: Millis) {
    match outgoing {
        None => s.order.push(incoming),
        Some(out) => {
            for t in s.order.iter_mut() {
                if *t == out {
                    *t = incoming;
                }
            }
            s.promoted_at.remove(&out);
            s.pins.retain(|p| *p != out);
        }
    }
    s.promoted_at.insert(incoming, now);
    s.removed.remove(&incoming);
}

fn record(s: &mut SlotState, kind: PromotionKind, incoming: u8, outgoing: u8, now: Millis) {
    s.seq += 1;
    s.last = Some(Promotion {
        id: s.seq,
        at: now,
        kind,
        incoming,
        outgoing,
    });
}

// ---- the step ----

/// One director step.
pub fn step(prev: &SlotState, input: &SlotInput, rules: &SlotRules) -> SlotState {
    let c = Ctx::new(input, rules);
    let now = input.now;
    let cap = rules.cap();
    let mut s = prev.clone();

    // A new engine run (Demo ↔ Live, the demo loop) restarts its clock: times from the old run
    // don't count. A deadline further out than any rule can set is from another clock too.
    let horizon = now.saturating_add(rules.remove_ms.max(rules.protect_ms));
    let restarted = s.last_now.is_some_and(|t| now < t)
        || s.promoted_at.values().any(|at| *at > now)
        || s.last.as_ref().is_some_and(|p| p.at > now)
        || s.suppressed.values().any(|u| *u > horizon)
        || s.left_unplayable.values().any(|u| *u > horizon)
        || s.removed.values().any(|u| *u > horizon);
    if restarted {
        for at in s.promoted_at.values_mut() {
            *at = now;
        }
        s.suppressed.clear();
        s.left_unplayable.clear();
        s.removed.clear();
        s.last = None;
    }
    s.last_now = Some(now);

    // 1. Gone tiles leave; forget stale bookkeeping. Suppressions last until they expire, so a
    // stream that blips doesn't bring a removed game straight back.
    s.order.retain(|t| c.has(*t));
    let order = s.order.clone();
    s.pins.retain(|t| order.contains(t));
    s.promoted_at.retain(|t, _| order.contains(t));
    s.suppressed
        .retain(|t, until| *until > now && usize::from(*t) < MAX_TILES);
    s.left_unplayable
        .retain(|t, until| *until > now && usize::from(*t) < MAX_TILES);
    s.removed
        .retain(|t, until| *until > now && usize::from(*t) < MAX_TILES);
    if s.last
        .as_ref()
        .is_some_and(|p| !c.has(p.incoming) || !c.has(p.outgoing))
    {
        s.last = None;
    }

    // 2. Over capacity: keep required, then pinned, then the best; screen order is preserved.
    if s.order.len() > cap {
        let rank = |t: u8| {
            if c.required(t) {
                0
            } else if s.pins.contains(&t) {
                1
            } else {
                2
            }
        };
        let mut ranked = s.order.clone();
        ranked.sort_by(|a, b| rank(*a).cmp(&rank(*b)).then(c.best(*a, *b)));
        let keep: BTreeSet<u8> = ranked.into_iter().take(cap).collect();
        s.order.retain(|t| keep.contains(t));
        s.pins.retain(|t| keep.contains(t));
    }
    // Pins never crowd out the listening and program tiles (nor the director's free screen).
    while !s.pins.is_empty() && !c.pins_fit(&s.pins) {
        let drop = c
            .weakest(s.pins.iter().copied().filter(|t| !c.required(*t)))
            .or_else(|| c.weakest(s.pins.iter().copied()));
        match drop {
            Some(d) => s.pins.retain(|t| *t != d),
            None => break,
        }
    }

    // 3. The listening and program tiles must be on screen, unless the stream won't play here or
    // the user took the tile off. No other suppression holds a cut.
    let mut forced = false;
    for &r in &c.required {
        if s.order.contains(&r) || stays_off(&s, r, now) {
            continue;
        }
        if s.order.len() < cap {
            place(&mut s, r, None, now);
            continue;
        }
        let others: Vec<u8> = s
            .order
            .iter()
            .copied()
            .filter(|t| !c.required(*t))
            .collect();
        let replaceable = c.weakest(others.iter().copied().filter(|t| c.replaceable(&s, *t)));
        let victim = replaceable
            .or_else(|| c.weakest(others.iter().copied().filter(|t| !s.pins.contains(t))));
        let Some(victim) = victim else { continue };
        let kind = if Some(r) == input.program {
            PromotionKind::Program
        } else {
            PromotionKind::Listening
        };
        place(&mut s, r, Some(victim), now);
        record(&mut s, kind, r, victim, now);
        forced = true;
        if replaceable.is_none() {
            // A protected tile gave way: don't bring it straight back over another screen.
            s.suppressed
                .insert(victim, now.saturating_add(rules.protect_ms));
        }
    }

    // 4. Fill free screens, best first.
    for t in c.waiting(&s) {
        if s.order.len() >= cap {
            break;
        }
        place(&mut s, t, None, now);
    }

    // 5. One margin promotion, unless this step already forced a cut.
    if !forced {
        let challenger = c.waiting(&s).first().copied();
        let target = c.weakest(s.order.iter().copied().filter(|t| c.replaceable(&s, *t)));
        if let (Some(ch), Some(tg)) = (challenger, target) {
            if c.score(ch) >= c.score(tg) + rules.margin {
                place(&mut s, ch, Some(tg), now);
                record(&mut s, PromotionKind::Margin, ch, tg, now);
            }
        }
    }

    s
}

// ---- user actions ----

/// Keep: undo the promotion with this id. The removed game comes back where the incoming one
/// sat; the incoming one can't return automatically for `protect_ms`. When the incoming tile is
/// the program or holds the audio (a forced cut), it stays and the weakest unpinned other tile
/// makes room instead.
pub fn keep(
    s: &SlotState,
    input: &SlotInput,
    rules: &SlotRules,
    id: u64,
) -> Result<SlotState, SlotRefusal> {
    let c = Ctx::new(input, rules);
    let now = input.now;
    let p = s.last.clone().ok_or(SlotRefusal::Expired)?;
    if p.id != id
        || p.kind == PromotionKind::Manual
        || now.saturating_sub(p.at) > rules.protect_ms
        || !s.order.contains(&p.incoming)
        || s.order.contains(&p.outgoing)
        || !c.has(p.outgoing)
    {
        return Err(SlotRefusal::Expired);
    }
    let gives = if c.required(p.incoming) {
        c.weakest(
            s.order
                .iter()
                .copied()
                .filter(|t| *t != p.incoming && !c.required(*t) && !s.pins.contains(t)),
        )
    } else {
        Some(p.incoming)
    };
    let gives = gives.ok_or(SlotRefusal::NoRoom)?;
    let mut next = s.clone();
    place(&mut next, p.outgoing, Some(gives), now);
    next.suppressed
        .insert(gives, now.saturating_add(rules.protect_ms));
    next.last = None;
    Ok(next)
}

/// Pin or unpin a shown tile. Room always stays for the listening and program tiles, and one
/// screen stays unpinned for the director.
pub fn toggle_pin(
    s: &SlotState,
    input: &SlotInput,
    rules: &SlotRules,
    tile: u8,
) -> Result<SlotState, SlotRefusal> {
    let c = Ctx::new(input, rules);
    let mut next = s.clone();
    if s.pins.contains(&tile) {
        next.pins.retain(|t| *t != tile);
        return Ok(next);
    }
    if !s.order.contains(&tile) {
        return Err(SlotRefusal::NotShown);
    }
    next.pins.push(tile);
    if !c.pins_fit(&next.pins) {
        return Err(SlotRefusal::PinLimit);
    }
    Ok(next)
}

/// Swap game: put `incoming` where `outgoing` is. The removed game stays off for `protect_ms`. Any
/// shown tile can go; the engine hands the program and the audio over ([`SlotLayer::next_best`]).
pub fn swap(
    s: &SlotState,
    input: &SlotInput,
    rules: &SlotRules,
    outgoing: u8,
    incoming: u8,
) -> Result<SlotState, SlotRefusal> {
    let c = Ctx::new(input, rules);
    if !s.order.contains(&outgoing) {
        return Err(SlotRefusal::NotShown);
    }
    if s.order.contains(&incoming) {
        return Err(SlotRefusal::AlreadyShown);
    }
    if !c.has(incoming) {
        return Err(SlotRefusal::NotPlayable);
    }
    let now = input.now;
    let mut next = s.clone();
    place(&mut next, incoming, Some(outgoing), now);
    record(&mut next, PromotionKind::Manual, incoming, outgoing, now);
    next.removed
        .insert(outgoing, now.saturating_add(rules.protect_ms));
    next.suppressed.remove(&incoming);
    next.left_unplayable.remove(&incoming);
    Ok(next)
}

/// Trade places: two shown tiles swap screen positions. Nothing leaves the screen, so pins,
/// protection and the program and audio tiles are untouched; only the order changes.
pub fn trade(s: &SlotState, a: u8, b: u8) -> Result<SlotState, SlotRefusal> {
    let (Some(ia), Some(ib)) = (
        s.order.iter().position(|t| *t == a),
        s.order.iter().position(|t| *t == b),
    ) else {
        return Err(SlotRefusal::NotShown);
    };
    if ia == ib {
        return Err(SlotRefusal::AlreadyShown);
    }
    let mut next = s.clone();
    next.order.swap(ia, ib);
    Ok(next)
}

/// Add a game from the Games list: a free screen, else over the weakest unpinned tile.
pub fn add(
    s: &SlotState,
    input: &SlotInput,
    rules: &SlotRules,
    tile: u8,
) -> Result<SlotState, SlotRefusal> {
    let c = Ctx::new(input, rules);
    if s.order.contains(&tile) {
        return Err(SlotRefusal::AlreadyShown);
    }
    if !c.has(tile) {
        return Err(SlotRefusal::NotPlayable);
    }
    let now = input.now;
    let mut next = s.clone();
    next.suppressed.remove(&tile);
    next.left_unplayable.remove(&tile);
    if s.order.len() < rules.cap() {
        place(&mut next, tile, None, now);
        return Ok(next);
    }
    let others: Vec<u8> = s
        .order
        .iter()
        .copied()
        .filter(|t| !c.required(*t) && !s.pins.contains(t))
        .collect();
    let victim = c
        .weakest(others.iter().copied().filter(|t| c.replaceable(s, *t)))
        .or_else(|| c.weakest(others.iter().copied()))
        .ok_or(SlotRefusal::NoRoom)?;
    place(&mut next, tile, Some(victim), now);
    record(&mut next, PromotionKind::Manual, tile, victim, now);
    next.suppressed
        .insert(victim, now.saturating_add(rules.protect_ms));
    Ok(next)
}

/// Remove tile: off screen for `remove_ms`; the next step fills the screen with the best waiting
/// game. It is never refused for what the tile is doing: a refusal here, and the hand-off in two
/// steps the phone made of it, is how a tile could not be removed at all (ez-087).
pub fn remove(
    s: &SlotState,
    input: &SlotInput,
    rules: &SlotRules,
    tile: u8,
) -> Result<SlotState, SlotRefusal> {
    if !s.order.contains(&tile) {
        return Err(SlotRefusal::NotShown);
    }
    let mut next = s.clone();
    next.order.retain(|t| *t != tile);
    next.pins.retain(|t| *t != tile);
    next.promoted_at.remove(&tile);
    next.removed
        .insert(tile, input.now.saturating_add(rules.remove_ms));
    if next
        .last
        .as_ref()
        .is_some_and(|p| p.incoming == tile || p.outgoing == tile)
    {
        next.last = None;
    }
    Ok(next)
}

// ---- reading the state ----

pub fn insight(s: &SlotState, input: &SlotInput, rules: &SlotRules) -> SlotInsight {
    let c = Ctx::new(input, rules);
    let target = c.weakest(s.order.iter().copied().filter(|t| c.replaceable(s, *t)));
    let next = c.waiting(s).first().map(|t| SlotNext {
        tile: *t,
        score: c.score(*t),
    });
    let guards = s
        .order
        .iter()
        .filter_map(|t| c.guard(s, *t).map(|g| (*t, g)))
        .collect();
    SlotInsight {
        cut_line: target.map(|t| round1(c.score(t) + rules.margin)),
        next,
        guards,
    }
}

// ---- the engine's layer ----

/// A user action on the phone's screens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotAction {
    Keep { id: u64 },
    Pin { tile: u8 },
    Swap { outgoing: u8, incoming: u8 },
    Trade { a: u8, b: u8 },
    Add { tile: u8 },
    Remove { tile: u8 },
}

/// The slot layer as the engine holds it: off until the phone asks for it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SlotLayer {
    capacity: Option<u8>,
    unplayable: BTreeSet<u8>,
    state: SlotState,
    input: Option<SlotInput>,
}

impl SlotLayer {
    /// `capacity` 1–4 turns the layer on (larger values are capped); 0 turns it off and forgets
    /// the screens. `unplayable`: tiles whose stream this device can't play.
    pub fn configure(&mut self, capacity: u8, unplayable: impl IntoIterator<Item = u8>) {
        if capacity == 0 {
            *self = Self::default();
            return;
        }
        self.capacity = Some(capacity.min(SlotConfig::MAX_SCREENS));
        self.unplayable = unplayable
            .into_iter()
            .filter(|t| usize::from(*t) < MAX_TILES)
            .collect();
    }

    pub fn enabled(&self) -> bool {
        self.capacity.is_some()
    }

    pub fn state(&self) -> &SlotState {
        &self.state
    }

    /// Tiles the user took off, for now.
    pub fn removed(&self, now: Millis) -> BTreeSet<u8> {
        let off = self.state.removed.iter().filter(|(_, until)| **until > now);
        off.map(|(t, _)| *t).collect()
    }

    /// The user asked for this tile, so an earlier Remove no longer counts.
    pub fn allow(&mut self, tile: u8) {
        self.state.removed.remove(&tile);
    }

    /// Something else is on this tile now. What kept the last game off says nothing about it.
    pub fn forget(&mut self, tile: u8) {
        self.state.removed.remove(&tile);
        self.state.suppressed.remove(&tile);
        self.state.left_unplayable.remove(&tile);
    }

    /// Which tile takes over from one the user removed: the best one on screen whose game is not
    /// over, else the best one waiting. `over` says whose is. None when there is no other.
    pub fn next_best(&self, now: Millis, over: impl Fn(u8) -> bool) -> Option<u8> {
        let waits = |t: u8| !self.state.order.contains(&t);
        let all = self.input.iter().flat_map(|i| &i.candidates);
        all.filter(|c| !stays_off(&self.state, c.tile, now))
            .min_by(|a, b| {
                let rank = |t: u8| (over(t), waits(t));
                rank(a.tile)
                    .cmp(&rank(b.tile))
                    .then(b.score.total_cmp(&a.score))
                    .then(a.tile.cmp(&b.tile))
            })
            .map(|c| c.tile)
    }

    /// One step on this snapshot; the view for it. None while the layer is off.
    pub fn tick(&mut self, snap: &UiSnapshot, cfg: &DirectorConfig) -> Option<SlotsView> {
        let capacity = self.capacity?;
        let rules = SlotRules::new(cfg, capacity);
        let input = input_from_snapshot(snap, &self.unplayable);
        // A stream this phone can't play leaves (it is no candidate) and stays off for the
        // removal window, so clearing the flag on the next command doesn't put the program
        // straight back on screen. Recorded after the step, so a clock restart can't drop it.
        let now = input.now;
        let leaving: Vec<u8> = self
            .state
            .order
            .iter()
            .copied()
            .filter(|t| self.unplayable.contains(t))
            .collect();
        self.state = step(&self.state, &input, &rules);
        let until = now.saturating_add(rules.remove_ms);
        for t in leaving {
            self.state.left_unplayable.insert(t, until);
        }
        let view = self.view(&input, &rules);
        self.input = Some(input);
        Some(view)
    }

    /// Apply a user action at `now`, on the candidates of the last step.
    pub fn act(
        &mut self,
        now: Millis,
        cfg: &DirectorConfig,
        action: SlotAction,
    ) -> Result<(), SlotRefusal> {
        let capacity = self.capacity.ok_or(SlotRefusal::Off)?;
        let rules = SlotRules::new(cfg, capacity);
        let mut input = self.input.clone().ok_or(SlotRefusal::NotPlayable)?;
        input.now = now.max(input.now);
        let s = &self.state;
        self.state = match action {
            SlotAction::Keep { id } => keep(s, &input, &rules, id),
            SlotAction::Pin { tile } => toggle_pin(s, &input, &rules, tile),
            SlotAction::Swap { outgoing, incoming } => swap(s, &input, &rules, outgoing, incoming),
            SlotAction::Trade { a, b } => trade(s, a, b),
            SlotAction::Add { tile } => add(s, &input, &rules, tile),
            SlotAction::Remove { tile } => remove(s, &input, &rules, tile),
        }?;
        Ok(())
    }

    fn view(&self, input: &SlotInput, rules: &SlotRules) -> SlotsView {
        let i = insight(&self.state, input, rules);
        SlotsView {
            capacity: rules.capacity,
            margin: rules.margin,
            protect_ms: rules.protect_ms,
            break_grace_ms: rules.break_grace_ms,
            return_grace_ms: rules.return_grace_ms,
            remove_ms: rules.remove_ms,
            order: self.state.order.clone(),
            pins: self.state.pins.clone(),
            last: self.state.last.clone(),
            candidates: input.candidates.clone(),
            cut_line: i.cut_line,
            next: i.next,
            guards: i.guards,
        }
    }
}

#[cfg(test)]
mod tests;
