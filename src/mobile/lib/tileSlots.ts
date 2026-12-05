import type { TileScore, TileView, UiSnapshot } from '../../types';

/**
 * Which games the phone shows (Spectra's decision 6).
 *
 * The engine scores up to eight tiles; a phone decodes at most four. This layer picks the four:
 * pure, deterministic, driven only by the engine clock (`snapshot.now`), no system time.
 *
 * Each step, in order:
 *  1. Shown tiles that lost their stream leave; expired suppressions are forgotten.
 *  2. If the capacity dropped (mobile data), the weakest tiles leave: never the listening or program
 *     tile, pinned tiles last.
 *  3. The listening tile, then the program (featured) tile, must be on screen. If one is not, it is
 *     **forced** in: into a free screen, else over the weakest replaceable tile, else over the weakest
 *     unpinned one. This is how the director's cuts arrive, ADR-011 big-moment cuts included: the
 *     engine's featured switch is authoritative, so no margin, protection or grace applies to it.
 *  4. Free screens fill with the best games not on screen, silently.
 *  5. At most one **margin promotion**: the best game not on screen replaces the weakest replaceable
 *     tile when its score beats that tile's by the swap margin (or more).
 *
 * A tile is *replaceable* unless it is pinned, holds the audio, is the program, was promoted less
 * than `protectMs` ago, is in a commercial that started less than `breakGraceMs` ago, or is a final
 * the user chose to keep watching. Promotions record a {@link Promotion}; the UI shows a toast with
 * Keep, which undoes it and keeps the removed game off screen for the protection window.
 */

export type Layout = 'one_plus_three' | 'grid';

export interface SlotConfig {
  /** Screens that may play at once (4 on Wi-Fi; 1, 2 or 4 on mobile data). */
  capacity: number;
  /** Points a game must beat the weakest replaceable tile by. */
  margin: number;
  /** A tile that just came on screen can't be replaced for this long; also the Keep window. */
  protectMs: number;
  /** A tile in a commercial can't be replaced until its break is this old. */
  breakGraceMs: number;
  /** A tile the user removed stays off screen this long (unless it becomes the program). */
  removeMs: number;
}

/** Hard limit on the phone (decision 6). */
export const MAX_MOBILE_TILES = 4;

export const DEFAULT_SLOT_CONFIG: SlotConfig = {
  capacity: MAX_MOBILE_TILES,
  margin: 8,
  protectMs: 20_000,
  // A commercial break runs about two and a half minutes: don't drop a tile just before it returns.
  breakGraceMs: 180_000,
  removeMs: 300_000,
};

/** Director sensitivity 1 (calm) … 7 (eager); 4 is the default and gives the 8-point margin. */
export const SENSITIVITY_MIN = 1;
export const SENSITIVITY_MAX = 7;
export const SENSITIVITY_DEFAULT = 4;

export function marginForSensitivity(s: number): number {
  const v = Math.round(Number.isFinite(s) ? s : SENSITIVITY_DEFAULT);
  const c = Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, v));
  return 8 + 2 * (SENSITIVITY_DEFAULT - c);
}

export interface SlotCandidate {
  tile: number;
  /** Comparable director score ({@link slotScore}). */
  score: number;
  /** Engine time the current commercial began, or null when not in a commercial. */
  commercialSince: number | null;
  /** Final, and the user picked Keep watching. */
  keptFinal: boolean;
}

export interface SlotInput {
  now: number;
  /** Tiles that can play here, in any order. */
  candidates: SlotCandidate[];
  /** Holds the audio (engine `audioTile`, else the featured tile). */
  listening: number | null;
  /** The director's featured tile. */
  program: number | null;
}

export type PromotionKind = 'margin' | 'program' | 'listening' | 'manual';

export interface Promotion {
  id: number;
  at: number;
  kind: PromotionKind;
  incoming: number;
  outgoing: number;
}

export interface SlotState {
  /** Tiles on screen, in screen order. */
  order: number[];
  /** When each shown tile came on screen. */
  promotedAt: Record<number, number>;
  /** Pinned shown tiles (never demoted). At most capacity − 1. */
  pins: number[];
  /** Tile → engine time until which it isn't brought back automatically. */
  suppressed: Record<number, number>;
  seq: number;
  /** The newest promotion (the toast), cleared by Keep. */
  last: Promotion | null;
}

export function initialSlots(): SlotState {
  return { order: [], promotedAt: {}, pins: [], suppressed: {}, seq: 0, last: null };
}

// ---- scores ----

/**
 * The director score compared between screens. A tile nobody is decoding has no picture, so the
 * core scores its content as unknown (×0.75); on the phone most games are off screen, so unknown
 * content counts as live here (the core's `FeatureBreakdown::with_content(1.0)`). Replay, highlight
 * and other discounts still count. Excluded rows (no game, not started, final) score 0.
 */
export function slotScore(row: TileScore | undefined): number {
  if (!row || row.excluded) return 0;
  const b = row.breakdown;
  if (row.content !== 'unknown' || !b) return row.score;
  const base = b.situation * b.sportWeight * b.playoff * b.liveness;
  const live = b.total + base * (1 - b.content);
  return Math.round(live * 10) / 10;
}

/** The phone's view of a snapshot. `playable` drops tiles that can't play here. */
export function slotInput(
  snap: Pick<UiSnapshot, 'now' | 'tiles' | 'scores' | 'audioTile' | 'featured'>,
  playable: (t: TileView) => boolean = (t) => t.source !== null,
): SlotInput {
  const rows = new Map(snap.scores.map((r) => [r.tile, r]));
  const candidates: SlotCandidate[] = snap.tiles.filter(playable).map((t) => ({
    tile: t.index,
    score: slotScore(rows.get(t.index)),
    commercialSince: t.brk.state === 'break' && !t.brk.halftime ? t.brk.since : null,
    keptFinal: t.brk.state === 'final' && t.kept === true,
  }));
  return { now: snap.now, candidates, listening: snap.audioTile ?? snap.featured, program: snap.featured };
}

// ---- helpers ----

type Ctx = {
  input: SlotInput;
  cfg: SlotConfig;
  byTile: Map<number, SlotCandidate>;
  required: number[];
};

function ctx(input: SlotInput, cfg: SlotConfig): Ctx {
  const byTile = new Map(input.candidates.map((c) => [c.tile, c]));
  const required: number[] = [];
  for (const t of [input.listening, input.program]) {
    if (t !== null && byTile.has(t) && !required.includes(t)) required.push(t);
  }
  return { input, cfg, byTile, required: required.slice(0, capacityOf(cfg)) };
}

function capacityOf(cfg: SlotConfig): number {
  return Math.max(1, Math.min(MAX_MOBILE_TILES, Math.floor(cfg.capacity)));
}

const scoreOf = (c: Ctx, t: number) => c.byTile.get(t)?.score ?? 0;

/** Best first; ties go to the lower tile number. */
const best = (c: Ctx) => (a: number, b: number) => scoreOf(c, b) - scoreOf(c, a) || a - b;

/** Weakest of `tiles` (lowest score; ties go to the higher tile number), or null. */
function weakest(c: Ctx, tiles: number[]): number | null {
  if (tiles.length === 0) return null;
  return [...tiles].sort(best(c))[tiles.length - 1] ?? null;
}

function isReplaceable(c: Ctx, s: SlotState, t: number): boolean {
  const { now } = c.input;
  if (s.pins.includes(t) || c.required.includes(t)) return false;
  const at = s.promotedAt[t];
  if (at !== undefined && now - at < c.cfg.protectMs) return false;
  const cand = c.byTile.get(t);
  if (!cand) return true;
  if (cand.commercialSince !== null && now - cand.commercialSince < c.cfg.breakGraceMs) return false;
  return !cand.keptFinal;
}

const isSuppressed = (s: SlotState, t: number, now: number) => (s.suppressed[t] ?? -Infinity) > now;

/** Games off screen that may come on automatically, best first. */
function waiting(c: Ctx, s: SlotState): number[] {
  return c.input.candidates
    .map((x) => x.tile)
    .filter((t) => !s.order.includes(t) && !isSuppressed(s, t, c.input.now))
    .sort(best(c));
}

function place(s: SlotState, incoming: number, outgoing: number | null, now: number): SlotState {
  const order =
    outgoing === null ? [...s.order, incoming] : s.order.map((t) => (t === outgoing ? incoming : t));
  const promotedAt = { ...s.promotedAt, [incoming]: now };
  if (outgoing !== null) delete promotedAt[outgoing];
  return { ...s, order, promotedAt, pins: s.pins.filter((t) => t !== outgoing) };
}

function record(
  s: SlotState,
  kind: PromotionKind,
  incoming: number,
  outgoing: number,
  now: number,
): SlotState {
  const id = s.seq + 1;
  return { ...s, seq: id, last: { id, at: now, kind, incoming, outgoing } };
}

function sameState(a: SlotState, b: SlotState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---- the step ----

/** One director step. Returns `prev` itself when nothing changed. */
export function stepSlots(
  prev: SlotState,
  input: SlotInput,
  cfg: SlotConfig = DEFAULT_SLOT_CONFIG,
): SlotState {
  const c = ctx(input, cfg);
  const { now } = input;
  const cap = capacityOf(cfg);
  let s: SlotState = { ...prev };

  // A new engine run (Demo ↔ Live) restarts its clock: times from the old run don't count.
  if (Object.values(s.promotedAt).some((at) => at > now) || (s.last && s.last.at > now)) {
    s.promotedAt = Object.fromEntries(Object.keys(s.promotedAt).map((t) => [t, now]));
    s.suppressed = {};
    s.last = null;
  }

  // 1. Gone tiles leave; forget stale bookkeeping.
  s.order = s.order.filter((t) => c.byTile.has(t));
  s.pins = s.pins.filter((t) => s.order.includes(t));
  s.promotedAt = Object.fromEntries(
    Object.entries(s.promotedAt).filter(([t]) => s.order.includes(Number(t))),
  );
  s.suppressed = Object.fromEntries(
    Object.entries(s.suppressed).filter(([t, until]) => until > now && c.byTile.has(Number(t))),
  );
  if (s.last && (!c.byTile.has(s.last.incoming) || !c.byTile.has(s.last.outgoing))) s.last = null;

  // 2. Over capacity: keep required, then pinned, then the best; screen order is preserved.
  if (s.order.length > cap) {
    const rank = (t: number) => (c.required.includes(t) ? 0 : s.pins.includes(t) ? 1 : 2);
    const keep = new Set([...s.order].sort((a, b) => rank(a) - rank(b) || best(c)(a, b)).slice(0, cap));
    s.order = s.order.filter((t) => keep.has(t));
    s.pins = s.pins.filter((t) => keep.has(t));
  }
  if (s.pins.length > cap - 1) s.pins = [...s.pins].sort(best(c)).slice(0, Math.max(0, cap - 1));

  // 3. The listening and program tiles must be on screen.
  for (const r of c.required) {
    if (s.order.includes(r)) continue;
    if (s.order.length < cap) {
      s = place(s, r, null, now);
      continue;
    }
    const others = s.order.filter((t) => !c.required.includes(t));
    const victim =
      weakest(
        c,
        others.filter((t) => isReplaceable(c, s, t)),
      ) ??
      weakest(
        c,
        others.filter((t) => !s.pins.includes(t)),
      );
    if (victim === null) continue; // only pinned tiles left to give: pins outrank the program
    s = record(place(s, r, victim, now), r === input.program ? 'program' : 'listening', r, victim, now);
  }

  // 4. Fill free screens, best first.
  for (const t of waiting(c, s)) {
    if (s.order.length >= cap) break;
    s = place(s, t, null, now);
  }

  // 5. One margin promotion.
  const challenger = waiting(c, s)[0];
  const target = weakest(
    c,
    s.order.filter((t) => isReplaceable(c, s, t)),
  );
  if (
    challenger !== undefined &&
    target !== null &&
    scoreOf(c, challenger) >= scoreOf(c, target) + cfg.margin
  ) {
    s = record(place(s, challenger, target, now), 'margin', challenger, target, now);
  }

  return sameState(prev, s) ? prev : s;
}

// ---- user actions ----

export type SlotRefusal =
  | 'not_shown'
  | 'already_shown'
  | 'not_playable'
  | 'pin_limit'
  | 'holds_audio'
  | 'is_program'
  | 'expired'
  | 'no_room';

export interface SlotAction {
  state: SlotState;
  /** Why nothing changed; absent on success. */
  refused?: SlotRefusal;
}

const refuse = (state: SlotState, refused: SlotRefusal): SlotAction => ({ state, refused });

function requiredRefusal(c: Ctx, t: number): SlotRefusal | null {
  if (t === c.input.listening) return 'holds_audio';
  if (t === c.input.program) return 'is_program';
  return null;
}

/**
 * Keep: undo the promotion with this id. The removed game comes back where the incoming one sat;
 * the incoming one can't return automatically for `protectMs`. When the incoming tile is the program
 * or holds the audio (a forced cut), it stays and the weakest unpinned other tile makes room instead.
 */
export function keepPromotion(s: SlotState, input: SlotInput, cfg: SlotConfig, id: number): SlotAction {
  const c = ctx(input, cfg);
  const { now } = input;
  const p = s.last;
  if (!p || p.id !== id || p.kind === 'manual' || now - p.at > cfg.protectMs) return refuse(s, 'expired');
  if (!s.order.includes(p.incoming) || s.order.includes(p.outgoing) || !c.byTile.has(p.outgoing)) {
    return refuse(s, 'expired');
  }
  let gives: number | null = p.incoming;
  if (c.required.includes(p.incoming)) {
    gives = weakest(
      c,
      s.order.filter((t) => t !== p.incoming && !c.required.includes(t) && !s.pins.includes(t)),
    );
  }
  if (gives === null) return refuse(s, 'no_room');
  const next = place(s, p.outgoing, gives, now);
  return {
    state: { ...next, suppressed: { ...next.suppressed, [gives]: now + cfg.protectMs }, last: null },
  };
}

/** Pin or unpin a shown tile. One screen always stays free for the director. */
export function togglePin(s: SlotState, cfg: SlotConfig, tile: number): SlotAction {
  if (s.pins.includes(tile)) return { state: { ...s, pins: s.pins.filter((t) => t !== tile) } };
  if (!s.order.includes(tile)) return refuse(s, 'not_shown');
  if (s.pins.length >= capacityOf(cfg) - 1) return refuse(s, 'pin_limit');
  return { state: { ...s, pins: [...s.pins, tile] } };
}

/** Swap game: put `incoming` where `outgoing` is. The removed game stays off for `protectMs`. */
export function swapTile(
  s: SlotState,
  input: SlotInput,
  cfg: SlotConfig,
  outgoing: number,
  incoming: number,
): SlotAction {
  const c = ctx(input, cfg);
  if (!s.order.includes(outgoing)) return refuse(s, 'not_shown');
  if (s.order.includes(incoming)) return refuse(s, 'already_shown');
  if (!c.byTile.has(incoming)) return refuse(s, 'not_playable');
  const why = requiredRefusal(c, outgoing);
  if (why) return refuse(s, why);
  const now = input.now;
  const next = record(place(s, incoming, outgoing, now), 'manual', incoming, outgoing, now);
  const suppressed = { ...next.suppressed, [outgoing]: now + cfg.protectMs };
  delete suppressed[incoming];
  return { state: { ...next, suppressed } };
}

/** Add a game from the Games list: a free screen, else over the weakest unpinned tile. */
export function addTile(s: SlotState, input: SlotInput, cfg: SlotConfig, tile: number): SlotAction {
  const c = ctx(input, cfg);
  if (s.order.includes(tile)) return refuse(s, 'already_shown');
  if (!c.byTile.has(tile)) return refuse(s, 'not_playable');
  const now = input.now;
  const suppressed = { ...s.suppressed };
  delete suppressed[tile];
  const base = { ...s, suppressed };
  if (s.order.length < capacityOf(cfg)) return { state: place(base, tile, null, now) };
  const others = s.order.filter((t) => !c.required.includes(t) && !s.pins.includes(t));
  const victim =
    weakest(
      c,
      others.filter((t) => isReplaceable(c, s, t)),
    ) ?? weakest(c, others);
  if (victim === null) return refuse(s, 'no_room');
  const next = record(place(base, tile, victim, now), 'manual', tile, victim, now);
  return { state: { ...next, suppressed: { ...next.suppressed, [victim]: now + cfg.protectMs } } };
}

/** Remove tile: off screen for `removeMs`; the next step fills the screen with the best waiting game. */
export function removeTile(s: SlotState, input: SlotInput, cfg: SlotConfig, tile: number): SlotAction {
  const c = ctx(input, cfg);
  if (!s.order.includes(tile)) return refuse(s, 'not_shown');
  const why = requiredRefusal(c, tile);
  if (why) return refuse(s, why);
  const promotedAt = { ...s.promotedAt };
  delete promotedAt[tile];
  return {
    state: {
      ...s,
      order: s.order.filter((t) => t !== tile),
      pins: s.pins.filter((t) => t !== tile),
      promotedAt,
      suppressed: { ...s.suppressed, [tile]: input.now + cfg.removeMs },
      last: s.last && (s.last.incoming === tile || s.last.outgoing === tile) ? null : s.last,
    },
  };
}

// ---- reading the state ----

/** Screen order for a layout: 1+3 puts the program on the big screen. Doesn't change the state. */
export function displayOrder(order: number[], program: number | null, layout: Layout): number[] {
  if (layout !== 'one_plus_three' || program === null) return order;
  const at = order.indexOf(program);
  if (at <= 0) return order;
  const out = order.slice();
  out[at] = order[0] ?? program;
  out[0] = program;
  return out;
}

export interface SlotInsight {
  /** Score a waiting game needs to come on screen (weakest replaceable + margin), or null. */
  cutLine: number | null;
  /** Best game waiting off screen. */
  next: { tile: number; score: number } | null;
  /** Why each shown tile can't be replaced right now. */
  guard: Record<number, 'pinned' | 'listening' | 'program' | 'new' | 'break' | 'kept' | null>;
}

export function slotInsight(
  s: SlotState,
  input: SlotInput,
  cfg: SlotConfig = DEFAULT_SLOT_CONFIG,
): SlotInsight {
  const c = ctx(input, cfg);
  const target = weakest(
    c,
    s.order.filter((t) => isReplaceable(c, s, t)),
  );
  const w = waiting(c, s)[0];
  const guard: SlotInsight['guard'] = {};
  for (const t of s.order) {
    const cand = c.byTile.get(t);
    const at = s.promotedAt[t];
    guard[t] = s.pins.includes(t)
      ? 'pinned'
      : t === input.listening
        ? 'listening'
        : t === input.program && c.required.includes(t)
          ? 'program'
          : at !== undefined && input.now - at < cfg.protectMs
            ? 'new'
            : cand?.commercialSince != null && input.now - cand.commercialSince < cfg.breakGraceMs
              ? 'break'
              : cand?.keptFinal
                ? 'kept'
                : null;
  }
  return {
    cutLine: target === null ? null : Math.round((scoreOf(c, target) + cfg.margin) * 10) / 10,
    next: w === undefined ? null : { tile: w, score: scoreOf(c, w) },
    guard,
  };
}
