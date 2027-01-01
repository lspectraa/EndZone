import { gameOff } from '../lib/format';
import type {
  Command,
  CommandResult,
  Promotion,
  SlotCandidate,
  SlotGuard,
  SlotPhase,
  SlotsView,
  TileView,
  UiSnapshot,
} from '../types';

/**
 * The phone's screens in the browser preview. The real decisions run in the core
 * (`crates/endzone-core/src/director/slots.rs`) and the recorded demo frames carry their result
 * (`snap.slots`, exported at 4 screens). This file only bends that recording so the preview's
 * controls respond: fewer screens, pins, Keep, swap, add and remove. Approximate on purpose; the
 * Rust tests are the reference for the rules. Refusal texts match `SlotRefusal::message`.
 */

const MAX_SCREENS = 4;
/** Id of the preview's synthetic promotion (`promo=1`); recorded ids are small. */
export const PREVIEW_PROMO_ID = 1_000_000;

export const SLOT_REFUSAL = {
  notShown: "That game isn't on screen",
  alreadyShown: 'Already on screen',
  notPlayable: "That stream doesn't play on the phone",
  pinLimit: 'Screens stay free for the director and the audio tile. Unpin a tile first',
  expired: 'Too late to undo that',
  noRoom: 'Every other screen is pinned',
  off: "The phone's screens are off",
} as const;

export interface SlotOverrides {
  /** Null until the phone sends `set_slots` (the engine's layer is off by default too). */
  capacity: number | null;
  unplayable: Set<number>;
  pins: number[];
  /** Screen order after a user action; the recording's order until then. */
  order: number[] | null;
  /** Tiles that gave their screen to another (Add, Keep). They stay off in the preview, but a cut
   * to one still brings it back (core step 3). */
  off: Set<number>;
  /** Streams that left because the phone can't play them. A cut does not bring them back
   * (core `SlotState::left_unplayable`). */
  unplayableOff: Set<number>;
  /** Tiles the user removed or swapped out. They stay off, and no cut goes to them, until the user
   * asks for one (core `SlotState::removed`). */
  removed: Set<number>;
  /** Promotions the user answered with Keep. */
  kept: Set<number>;
  /** `promo=1`: show one synthetic director promotion. */
  promo: boolean;
  promoAt: number | null;
}

export function initialSlotOverrides(promo = false): SlotOverrides {
  return {
    capacity: null,
    unplayable: new Set(),
    pins: [],
    order: null,
    off: new Set(),
    unplayableOff: new Set(),
    removed: new Set(),
    kept: new Set(),
    promo,
    promoAt: null,
  };
}

function phaseOf(t: TileView, recorded: SlotPhase | undefined): SlotPhase {
  if (t.brk.state === 'live') return recorded === 'returning' ? 'returning' : 'live';
  if (t.brk.state === 'final') return 'live';
  return 'break';
}

/** Candidates for the current frame: recorded scores, current break states, preview tiles. */
function candidatesFor(s: UiSnapshot, rec: SlotsView, o: SlotOverrides): SlotCandidate[] {
  const out: SlotCandidate[] = [];
  for (const t of s.tiles) {
    if (t.source === null || o.unplayable.has(t.index)) continue;
    const r = rec.candidates.find((c) => c.tile === t.index);
    const final = t.brk.state === 'final';
    const kept = !!t.kept;
    // A tile the recording doesn't know (the preview's eighth tile): a middling live score.
    const recorded = r?.score ?? (gameOff(t.brk.state) ? 1 : 50);
    out.push({
      tile: t.index,
      score: final && !kept ? 0 : recorded,
      phase: phaseOf(t, r?.phase),
      since: r?.since ?? s.now,
      keptFinal: final && kept,
    });
  }
  return out;
}

/** Best first; ties go to the lower tile number (core `Ctx::best`). */
function byBest(score: (t: number) => number) {
  return (a: number, b: number) => score(b) - score(a) || a - b;
}

interface Frame {
  cap: number;
  cands: SlotCandidate[];
  score: (t: number) => number;
  has: (t: number) => boolean;
  required: number[];
  listening: number | null;
  program: number | null;
}

function frameOf(s: UiSnapshot, rec: SlotsView, o: SlotOverrides): Frame {
  const cap = Math.max(1, Math.min(MAX_SCREENS, o.capacity ?? MAX_SCREENS));
  const cands = candidatesFor(s, rec, o);
  const score = (t: number) => cands.find((c) => c.tile === t)?.score ?? 0;
  const has = (t: number) => cands.some((c) => c.tile === t);
  const listening = s.audioTile ?? s.featured;
  const program = s.featured;
  const required = [listening, program]
    .filter((t): t is number => t != null && has(t))
    .filter((t, i, xs) => xs.indexOf(t) === i)
    .slice(0, cap);
  return { cap, cands, score, has, required, listening, program };
}

function pinsFit(f: Frame, pins: number[]): boolean {
  const unpinnedRequired = f.required.filter((t) => !pins.includes(t)).length;
  return pins.length < f.cap && pins.length + unpinnedRequired <= f.cap;
}

/** The slot view for this frame, or the snapshot without one while the layer is off. */
export function applySlots(s: UiSnapshot, o: SlotOverrides): UiSnapshot {
  const rec = s.slots;
  if (o.capacity == null || !rec) {
    const { slots: _off, ...rest } = s;
    return rest;
  }
  const f = frameOf(s, rec, o);
  const pins = o.pins.filter(f.has).filter((t, i, xs) => xs.indexOf(t) === i);
  while (pins.length && !pinsFit(f, pins)) pins.pop();
  const base = o.order ?? rec.order;
  const pick: number[] = [];
  const push = (t: number) => {
    if (pick.length < f.cap && f.has(t) && !pick.includes(t)) pick.push(t);
  };
  const staysOff = (t: number) => o.unplayableOff.has(t) || o.removed.has(t);
  f.required.filter((t) => !staysOff(t)).forEach(push);
  pins.forEach(push);
  const free = (t: number) => !o.off.has(t) && !staysOff(t);
  base.filter(free).forEach(push);
  rec.order.filter(free).forEach(push);
  f.cands
    .map((c) => c.tile)
    .filter(free)
    .sort(byBest(f.score))
    .forEach(push);
  // Keep screen positions where the tiles were.
  const order = [...base.filter((t) => pick.includes(t)), ...pick.filter((t) => !base.includes(t))];

  const guards: Partial<Record<number, SlotGuard>> = {};
  for (const t of order) {
    const recorded = rec.guards[t];
    const timed = recorded && !['pinned', 'listening', 'program'].includes(recorded) ? recorded : undefined;
    const g: SlotGuard | undefined = pins.includes(t)
      ? 'pinned'
      : t === f.listening
        ? 'listening'
        : t === f.program
          ? 'program'
          : timed;
    if (g) guards[t] = g;
  }

  let last: Promotion | null = rec.last;
  if (o.promo && !o.kept.has(PREVIEW_PROMO_ID)) {
    const incoming = order.find((t) => !f.required.includes(t) && !pins.includes(t));
    const outgoing = f.cands
      .map((c) => c.tile)
      .filter((t) => !order.includes(t))
      .sort(byBest(f.score))[0];
    if (incoming != null && outgoing != null) {
      last = { id: PREVIEW_PROMO_ID, at: o.promoAt ?? s.now, kind: 'margin', incoming, outgoing };
    }
  }
  if (last && (o.kept.has(last.id) || !order.includes(last.incoming) || order.includes(last.outgoing))) {
    last = null;
  }

  const replaceable = order.filter((t) => guards[t] == null).sort(byBest(f.score));
  const target = replaceable[replaceable.length - 1];
  const waiting = f.cands
    .map((c) => c.tile)
    .filter((t) => !order.includes(t) && free(t))
    .sort(byBest(f.score));
  const round1 = (x: number) => Math.round(x * 10) / 10;
  return {
    ...s,
    slots: {
      ...rec,
      capacity: f.cap,
      order,
      pins,
      last,
      candidates: f.cands,
      cutLine: target == null ? null : round1(f.score(target) + rec.margin),
      next: waiting[0] == null ? null : { tile: waiting[0], score: f.score(waiting[0]) },
      guards,
    },
  };
}

/**
 * Which tile takes over from one the user removed: on screen first, a final last, then the best score
 * (core `SlotLayer::next_best`). `cur` is the snapshot the user saw. Null when there is no other.
 */
export function nextBest(cur: UiSnapshot, o: SlotOverrides): number | null {
  const view = cur.slots;
  if (!view) return null;
  const final = (t: number) => cur.tiles.find((x) => x.index === t)?.brk.state === 'final';
  const waits = (t: number) => !view.order.includes(t);
  const best = view.candidates
    .filter((c) => !o.removed.has(c.tile) && !o.unplayableOff.has(c.tile))
    .sort(
      (a, b) =>
        Number(final(a.tile)) - Number(final(b.tile)) ||
        Number(waits(a.tile)) - Number(waits(b.tile)) ||
        b.score - a.score ||
        a.tile - b.tile,
    );
  return best[0]?.tile ?? null;
}

type SlotCommand = Extract<
  Command,
  { type: 'set_slots' | 'keep_slot' | 'pin_slot' | 'swap_slot' | 'trade_slots' | 'add_slot' | 'remove_slot' }
>;

export function isSlotCommand(cmd: Command): cmd is SlotCommand {
  return [
    'set_slots',
    'keep_slot',
    'pin_slot',
    'swap_slot',
    'trade_slots',
    'add_slot',
    'remove_slot',
  ].includes(cmd.type);
}

/**
 * Apply a slot command to the overrides. `cur` is the snapshot the user saw (with `applySlots`
 * already applied). Mutates `o` only when the command succeeds.
 */
export function slotCommand(cur: UiSnapshot | null, o: SlotOverrides, cmd: SlotCommand): CommandResult {
  const no = (message: string): CommandResult => ({ ok: false, message });
  if (cmd.type === 'set_slots') {
    if (cmd.capacity === 0) {
      Object.assign(o, initialSlotOverrides(o.promo));
    } else {
      o.capacity = Math.min(MAX_SCREENS, cmd.capacity);
      o.unplayable = new Set(cmd.unplayable);
      // A stream the phone can't play leaves and stays off, the same as Remove.
      if (cur?.slots) {
        for (const t of cur.slots.order) {
          if (o.unplayable.has(t)) o.unplayableOff.add(t);
        }
      }
      if (o.promo && o.promoAt == null && cur) o.promoAt = cur.now;
    }
    return { ok: true, message: null };
  }
  const view = cur?.slots;
  if (!cur || !view || o.capacity == null) return no(SLOT_REFUSAL.off);
  const f = frameOf(cur, view, o);
  const order = view.order;
  const weakestOf = (tiles: number[]) => tiles.sort(byBest(f.score))[tiles.length - 1];
  switch (cmd.type) {
    case 'keep_slot': {
      const p = view.last;
      if (!p || p.id !== cmd.id || p.kind === 'manual' || !f.has(p.outgoing)) return no(SLOT_REFUSAL.expired);
      const gives = f.required.includes(p.incoming)
        ? weakestOf(
            order.filter((t) => t !== p.incoming && !f.required.includes(t) && !view.pins.includes(t)),
          )
        : p.incoming;
      if (gives == null) return no(SLOT_REFUSAL.noRoom);
      o.order = order.map((t) => (t === gives ? p.outgoing : t));
      o.off.add(gives);
      o.off.delete(p.outgoing);
      o.removed.delete(p.outgoing);
      o.kept.add(p.id);
      break;
    }
    case 'pin_slot': {
      if (view.pins.includes(cmd.tile)) {
        o.pins = view.pins.filter((t) => t !== cmd.tile);
        break;
      }
      if (!order.includes(cmd.tile)) return no(SLOT_REFUSAL.notShown);
      const next = [...view.pins, cmd.tile];
      if (!pinsFit(f, next)) return no(SLOT_REFUSAL.pinLimit);
      o.pins = next;
      break;
    }
    case 'swap_slot': {
      if (!order.includes(cmd.outgoing)) return no(SLOT_REFUSAL.notShown);
      if (order.includes(cmd.incoming)) return no(SLOT_REFUSAL.alreadyShown);
      if (!f.has(cmd.incoming)) return no(SLOT_REFUSAL.notPlayable);
      o.order = order.map((t) => (t === cmd.outgoing ? cmd.incoming : t));
      o.pins = view.pins.filter((t) => t !== cmd.outgoing);
      o.removed.add(cmd.outgoing);
      o.off.delete(cmd.incoming);
      o.unplayableOff.delete(cmd.incoming);
      o.removed.delete(cmd.incoming);
      break;
    }
    case 'trade_slots': {
      const a = order.indexOf(cmd.a);
      const b = order.indexOf(cmd.b);
      if (a < 0 || b < 0) return no(SLOT_REFUSAL.notShown);
      if (a === b) return no(SLOT_REFUSAL.alreadyShown);
      const next = order.slice();
      next[a] = cmd.b;
      next[b] = cmd.a;
      o.order = next;
      break;
    }
    case 'add_slot': {
      if (order.includes(cmd.tile)) return no(SLOT_REFUSAL.alreadyShown);
      if (!f.has(cmd.tile)) return no(SLOT_REFUSAL.notPlayable);
      if (order.length < f.cap) {
        o.order = [...order, cmd.tile];
      } else {
        const others = order.filter((t) => !f.required.includes(t) && !view.pins.includes(t));
        const victim = weakestOf(others.filter((t) => view.guards[t] == null)) ?? weakestOf(others);
        if (victim == null) return no(SLOT_REFUSAL.noRoom);
        o.order = order.map((t) => (t === victim ? cmd.tile : t));
        o.off.add(victim);
      }
      o.off.delete(cmd.tile);
      o.unplayableOff.delete(cmd.tile);
      o.removed.delete(cmd.tile);
      break;
    }
    case 'remove_slot': {
      if (!order.includes(cmd.tile)) return no(SLOT_REFUSAL.notShown);
      o.order = order.filter((t) => t !== cmd.tile);
      o.pins = view.pins.filter((t) => t !== cmd.tile);
      o.removed.add(cmd.tile);
      break;
    }
  }
  return { ok: true, message: null };
}
