import { describe, expect, it } from 'vitest';
import type { TileScore, TileView } from '../../types';
import {
  addTile,
  DEFAULT_SLOT_CONFIG,
  displayOrder,
  initialSlots,
  keepPromotion,
  marginForSensitivity,
  removeTile,
  slotInput,
  slotInsight,
  slotScore,
  stepSlots,
  swapTile,
  togglePin,
  type SlotConfig,
  type SlotInput,
  type SlotState,
} from './tileSlots';

const CFG = DEFAULT_SLOT_CONFIG;

interface Opts {
  listening?: number | null;
  program?: number | null;
  /** tile → engine time its commercial began */
  breaks?: Record<number, number>;
  kept?: number[];
}

/** Candidates from a tile → score map. */
function inp(now: number, scores: Record<number, number>, o: Opts = {}): SlotInput {
  return {
    now,
    candidates: Object.entries(scores).map(([t, score]) => ({
      tile: Number(t),
      score,
      commercialSince: o.breaks?.[Number(t)] ?? null,
      keptFinal: o.kept?.includes(Number(t)) ?? false,
    })),
    listening: o.listening === undefined ? null : o.listening,
    program: o.program === undefined ? null : o.program,
  };
}

const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const run = (s: SlotState, i: SlotInput, cfg: SlotConfig = CFG) => stepSlots(s, i, cfg);

/** Steady state: shown {0,1,2,3} with these scores, protection over (t = 100 s). */
function settled(scores: Record<number, number>, o: Opts = {}): { s: SlotState; t: number } {
  let s = run(initialSlots(), inp(0, scores, o));
  s = run(s, inp(100_000, scores, o));
  return { s, t: 100_000 };
}

describe('selection and fill', () => {
  it('shows the best four, ties to the lower tile', () => {
    const s = run(initialSlots(), inp(0, { 0: 10, 1: 50, 2: 40, 3: 40, 4: 40, 5: 5, 6: 70, 7: 20 }));
    expect(s.order).toEqual([6, 1, 2, 3]);
    expect(s.last).toBeNull();
  });

  it('always includes the listening and program tiles, even when weak', () => {
    const s = run(
      initialSlots(),
      inp(0, { 0: 90, 1: 80, 2: 70, 3: 60, 4: 50, 5: 1, 6: 2 }, { listening: 5, program: 6 }),
    );
    expect(s.order.slice(0, 2)).toEqual([5, 6]);
    expect(sorted(s.order)).toEqual([0, 1, 5, 6]);
  });

  it('never shows more than four, even with a higher capacity', () => {
    const s = run(initialSlots(), inp(0, { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6 }), { ...CFG, capacity: 8 });
    expect(s.order).toHaveLength(4);
  });

  it('fills a free screen when a shown tile loses its stream', () => {
    const { s, t } = settled({ 0: 50, 1: 40, 2: 30, 3: 20, 4: 10 });
    expect(s.order).toEqual([0, 1, 2, 3]);
    const next = run(s, inp(t + 1000, { 0: 50, 2: 30, 3: 20, 4: 10 }));
    expect(next.order).toEqual([0, 2, 3, 4]);
    expect(next.last).toBeNull(); // a fill is silent
  });

  it('is deterministic and returns the same state object when nothing changes', () => {
    const scores = { 0: 50, 1: 40, 2: 30, 3: 20, 4: 15 };
    const a = run(initialSlots(), inp(0, scores));
    const b = run(initialSlots(), inp(0, scores));
    expect(a).toEqual(b);
    expect(run(a, inp(5_000, scores))).toBe(a);
  });
});

describe('margin promotion', () => {
  const base = { 0: 60, 1: 50, 2: 40, 3: 30 };

  it('does not promote below the margin (7.9 over the weakest)', () => {
    const { s, t } = settled({ ...base, 4: 20 });
    const next = run(s, inp(t + 1000, { ...base, 4: 37.9 }));
    expect(next.order).toEqual([0, 1, 2, 3]);
  });

  it('promotes at exactly the margin, into the weakest tile’s screen', () => {
    const { s, t } = settled({ ...base, 4: 20 });
    const next = run(s, inp(t + 1000, { ...base, 4: 38 }));
    expect(next.order).toEqual([0, 1, 2, 4]);
    expect(next.last).toMatchObject({ kind: 'margin', incoming: 4, outgoing: 3, at: t + 1000 });
  });

  it('makes at most one promotion per step', () => {
    const { s, t } = settled({ ...base, 4: 1, 5: 1 });
    const hot = { ...base, 4: 95, 5: 90 };
    const one = run(s, inp(t + 1000, hot));
    expect(one.order).toEqual([0, 1, 2, 4]);
    const two = run(one, inp(t + 2000, hot));
    expect(two.order).toEqual([0, 1, 5, 4]);
    expect(two.last).toMatchObject({ incoming: 5, outgoing: 2 });
  });

  it('follows the sensitivity margin', () => {
    const { s, t } = settled({ ...base, 4: 20 });
    const calm = { ...CFG, margin: marginForSensitivity(1) }; // 14
    expect(run(s, inp(t + 1000, { ...base, 4: 43 }), calm).order).toEqual([0, 1, 2, 3]);
    expect(run(s, inp(t + 1000, { ...base, 4: 44 }), calm).order).toEqual([0, 1, 2, 4]);
  });
});

describe('protection and grace', () => {
  it('protects a newly promoted tile for 20 s', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 20, 5: 10 });
    const promoted = run(s, inp(t, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 45, 5: 10 }));
    expect(promoted.order).toEqual([0, 1, 2, 4]);
    // Tile 4 cools off right away and 5 heats up: 4 stays until its 20 s are up.
    const cool = { 0: 60, 1: 50, 2: 40, 3: 20, 4: 5, 5: 30 };
    expect(run(promoted, inp(t + 19_999, cool)).order).toEqual([0, 1, 2, 4]);
    expect(run(promoted, inp(t + 20_000, cool)).order).toEqual([0, 1, 2, 5]);
  });

  it('protects every tile for 20 s after the first fill', () => {
    const s = run(initialSlots(), inp(0, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 }));
    expect(run(s, inp(10_000, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 99 })).order).toEqual([0, 1, 2, 3]);
  });

  it('gives a tile in a commercial its break grace, then lets it go', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 });
    const scores = { 0: 60, 1: 50, 2: 40, 3: 10, 4: 49 };
    const breaks = { 3: t };
    // Tile 3 is weakest and in a commercial: the challenger takes the next weakest instead.
    const during = run(s, inp(t + 60_000, scores, { breaks }));
    expect(during.order).toEqual([0, 1, 4, 3]);
    expect(during.last).toMatchObject({ incoming: 4, outgoing: 2 });
    // With nothing else replaceable, the grace still holds until 180 s.
    const tight = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 }, {}).s;
    const all = { 0: t, 1: t, 2: t, 3: t };
    expect(run(tight, inp(t + 179_999, scores, { breaks: all })).order).toEqual([0, 1, 2, 3]);
    expect(run(tight, inp(t + 180_000, scores, { breaks: all })).order).toEqual([0, 1, 2, 4]);
  });

  it('gives halftime no grace (slotInput only marks commercials)', () => {
    const tile = (index: number, state: TileView['brk']['state'], halftime: boolean) =>
      ({
        index,
        source: { kind: { kind: 'demo' } },
        kept: false,
        brk: { state, halftime, since: 5 },
      }) as unknown as TileView;
    const input = slotInput({
      now: 10,
      tiles: [
        tile(0, 'break', false),
        tile(1, 'break', true),
        tile(2, 'halftime', true),
        tile(3, 'live', false),
      ],
      scores: [],
      audioTile: null,
      featured: null,
    });
    expect(input.candidates.map((c) => c.commercialSince)).toEqual([5, null, null, null]);
  });

  it('keeps a final the user chose to keep watching', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 0 }, { kept: [3] });
    const next = run(s, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 0, 4: 49 }, { kept: [3] }));
    expect(next.order).toEqual([0, 1, 4, 3]);
  });

  it('replaces an unkept final with any game that clears the margin', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 0 });
    expect(run(s, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 0, 4: 8 })).order).toEqual([0, 1, 2, 4]);
  });
});

describe('pins and the listening tile', () => {
  it('never demotes a pinned tile', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 10, 4: 1 });
    const pinned = togglePin(s, CFG, 3).state;
    expect(pinned.pins).toEqual([3]);
    const next = run(pinned, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 10, 4: 90 }));
    expect(next.order).toEqual([0, 1, 4, 3]);
    expect(next.pins).toEqual([3]);
  });

  it('allows at most capacity − 1 pins, and unpins', () => {
    const { s } = settled({ 0: 60, 1: 50, 2: 40, 3: 10 });
    let p = s;
    for (const t of [0, 1, 2]) p = togglePin(p, CFG, t).state;
    expect(p.pins).toEqual([0, 1, 2]);
    expect(togglePin(p, CFG, 3)).toMatchObject({ refused: 'pin_limit' });
    expect(togglePin(p, CFG, 1).state.pins).toEqual([0, 2]);
    expect(togglePin(s, CFG, 7)).toMatchObject({ refused: 'not_shown' });
  });

  it('never demotes the listening tile, however weak', () => {
    const o = { listening: 3 };
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 1, 4: 1 }, o);
    const next = run(s, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 1, 4: 99 }, o));
    expect(next.order).toContain(3);
    expect(next.last).toMatchObject({ incoming: 4, outgoing: 2 });
  });

  it('leaves the program alone when every other screen is pinned', () => {
    const o = { listening: 0, program: 0 };
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 }, o);
    let p = s;
    for (const x of [1, 2, 3]) p = togglePin(p, CFG, x).state;
    // Audio stays on 0 while the director features 4: pins outrank the program.
    const next = run(p, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 99 }, { listening: 0, program: 4 }));
    expect(next.order).toEqual([0, 1, 2, 3]);
  });
});

describe('director cuts (forced promotions)', () => {
  it('brings a big-moment cut in at once, past margin and protection', () => {
    const scores = { 0: 60, 1: 50, 2: 40, 3: 30, 4: 5 };
    const s = run(initialSlots(), inp(0, scores, { listening: 0, program: 0 }));
    // 2 s later (every tile still protected) the engine cuts to tile 4 before the stream shows it.
    const cut = run(s, inp(2_000, scores, { listening: 4, program: 4 }));
    expect(cut.order).toEqual([0, 1, 2, 4]);
    expect(cut.last).toMatchObject({ kind: 'program', incoming: 4, outgoing: 3 });
    expect(cut.promotedAt[4]).toBe(2_000);
  });

  it('prefers a replaceable victim for a cut', () => {
    const o = { listening: 0, program: 0 };
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 1, 5: 1 }, o);
    const promoted = run(s, inp(t, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 45, 5: 1 }, o)); // 4 in (protected), 3 out
    expect(promoted.order).toEqual([0, 1, 2, 4]);
    const cut = run(
      promoted,
      inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 45, 5: 1 }, { listening: 5, program: 5 }),
    );
    // 4 is the weakest shown but protected; 2 is the weakest replaceable.
    expect(cut.order).toEqual([0, 1, 5, 4]);
    expect(cut.last).toMatchObject({ kind: 'program', outgoing: 2 });
  });

  it('labels an audio move to an off-screen game as a listening promotion', () => {
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 }, { listening: 0, program: 0 });
    const next = run(s, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 }, { listening: 4, program: 0 }));
    expect(next.last).toMatchObject({ kind: 'listening', incoming: 4, outgoing: 3 });
  });

  it('ignores a suppression for a cut', () => {
    const scores = { 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 };
    const { s, t } = settled(scores, { listening: 0, program: 0 });
    const removed = removeTile(s, inp(t, scores, { listening: 0, program: 0 }), CFG, 3).state;
    expect(removed.suppressed[3]).toBe(t + CFG.removeMs);
    const filled = run(removed, inp(t, scores, { listening: 0, program: 0 }));
    expect(filled.order).toEqual([0, 1, 2, 4]);
    const cut = run(filled, inp(t + 1000, scores, { listening: 3, program: 3 }));
    expect(cut.order).toContain(3);
  });
});

describe('Keep', () => {
  const before = { 0: 60, 1: 50, 2: 40, 3: 30, 4: 1 };
  const hot = { 0: 60, 1: 50, 2: 40, 3: 30, 4: 45 };

  it('reverts a margin promotion and keeps the incoming game off for the protection window', () => {
    const { s, t } = settled(before);
    const promoted = run(s, inp(t, hot));
    const id = promoted.last!.id;
    const kept = keepPromotion(promoted, inp(t + 3000, hot), CFG, id);
    expect(kept.refused).toBeUndefined();
    expect(kept.state.order).toEqual([0, 1, 2, 3]);
    expect(kept.state.last).toBeNull();
    expect(kept.state.suppressed[4]).toBe(t + 3000 + CFG.protectMs);
    // The swap does not recur during the window…
    expect(run(kept.state, inp(t + 3000 + 19_999, hot)).order).toEqual([0, 1, 2, 3]);
    // …and may once it ends (the kept tile's own protection ends at the same moment).
    const later = run(kept.state, inp(t + 3000 + 20_000, hot));
    expect(later.order).toEqual([0, 1, 2, 4]);
    expect(later.last!.id).toBeGreaterThan(id);
  });

  it('after a cut, keeps the program and makes room with the weakest unpinned tile', () => {
    const { s, t } = settled(before, { listening: 0, program: 0 });
    const cut = run(s, inp(t, before, { listening: 4, program: 4 }));
    expect(cut.order).toEqual([0, 1, 2, 4]);
    const o = { listening: 4, program: 4 };
    const pinned = togglePin(cut, CFG, 2).state;
    const kept = keepPromotion(pinned, inp(t + 1000, before, o), CFG, cut.last!.id);
    expect(kept.state.order).toEqual([0, 3, 2, 4]);
    expect(kept.state.suppressed[1]).toBe(t + 1000 + CFG.protectMs);
  });

  it('refuses a stale Keep', () => {
    const { s, t } = settled(before);
    const promoted = run(s, inp(t, hot));
    const id = promoted.last!.id;
    expect(keepPromotion(promoted, inp(t + 1000, hot), CFG, id + 1)).toMatchObject({ refused: 'expired' });
    expect(keepPromotion(promoted, inp(t + 20_001, hot), CFG, id)).toMatchObject({ refused: 'expired' });
    const gone = run(promoted, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 4: 45 }));
    expect(keepPromotion(gone, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 4: 45 }), CFG, id)).toMatchObject({
      refused: 'expired',
    });
  });

  it('has no room when the only other screens are pinned', () => {
    const { s, t } = settled(before, { listening: 0, program: 0 });
    let p = s;
    for (const x of [1, 2]) p = togglePin(p, CFG, x).state;
    const cut = run(p, inp(t, before, { listening: 4, program: 4 }));
    expect(cut.order).toEqual([0, 1, 2, 4]); // 3 was the only unpinned tile besides the audio tile
    // 4 now holds the audio and the program, so it stays; with 0 pinned too, nothing can make room.
    const pinnedAll = togglePin(cut, CFG, 0).state;
    expect(
      keepPromotion(pinnedAll, inp(t + 1, before, { listening: 4, program: 4 }), CFG, cut.last!.id),
    ).toMatchObject({
      refused: 'no_room',
    });
  });
});

describe('capacity', () => {
  it('drops to the listening tile, pins and the best when capacity shrinks', () => {
    const o = { listening: 3, program: 3 };
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30 }, o);
    const pinned = togglePin(s, CFG, 2).state;
    const two = run(pinned, inp(t + 1000, { 0: 60, 1: 50, 2: 40, 3: 30 }, o), { ...CFG, capacity: 2 });
    expect(two.order).toEqual([3, 2]); // screen order kept (3 came first as the audio tile)
    expect(two.pins).toEqual([2]);
    const one = run(two, inp(t + 2000, { 0: 60, 1: 50, 2: 40, 3: 30 }, o), { ...CFG, capacity: 1 });
    expect(one.order).toEqual([3]);
    expect(one.pins).toEqual([]);
  });

  it('refills when capacity grows', () => {
    const one = run(initialSlots(), inp(0, { 0: 60, 1: 50, 2: 40 }), { ...CFG, capacity: 1 });
    expect(one.order).toEqual([0]);
    expect(run(one, inp(1000, { 0: 60, 1: 50, 2: 40 })).order).toEqual([0, 1, 2]);
  });
});

describe('user actions', () => {
  const scores = { 0: 60, 1: 50, 2: 40, 3: 30, 4: 20, 5: 10 };
  const o = { listening: 0, program: 0 };

  it('remove: refuses the audio tile, refills, and keeps the removed game off', () => {
    const { s, t } = settled(scores, o);
    expect(removeTile(s, inp(t, scores, o), CFG, 0)).toMatchObject({ refused: 'holds_audio' });
    expect(removeTile(s, inp(t, scores, { listening: 1, program: 0 }), CFG, 0)).toMatchObject({
      refused: 'is_program',
    });
    const removed = removeTile(s, inp(t, scores, o), CFG, 1).state;
    const filled = run(removed, inp(t, scores, o));
    expect(filled.order).toEqual([0, 2, 3, 4]);
    const hotter = { ...scores, 1: 99 };
    expect(run(filled, inp(t + 100_000, hotter, o)).order).not.toContain(1);
    expect(run(filled, inp(t + CFG.removeMs + 1, hotter, o)).order).toContain(1);
  });

  it('swap: puts the game in that screen, protects it and keeps the old one off', () => {
    const { s, t } = settled(scores, o);
    expect(swapTile(s, inp(t, scores, o), CFG, 0, 5)).toMatchObject({ refused: 'holds_audio' });
    expect(swapTile(s, inp(t, scores, o), CFG, 1, 2)).toMatchObject({ refused: 'already_shown' });
    expect(swapTile(s, inp(t, scores, o), CFG, 1, 9)).toMatchObject({ refused: 'not_playable' });
    const sw = swapTile(s, inp(t, scores, o), CFG, 1, 5).state;
    expect(sw.order).toEqual([0, 5, 2, 3]);
    expect(sw.last).toMatchObject({ kind: 'manual', incoming: 5, outgoing: 1 });
    expect(sw.promotedAt[5]).toBe(t);
    expect(sw.suppressed[1]).toBe(t + CFG.protectMs);
    // 5 is weakest but protected; 1 is hot but suppressed.
    expect(run(sw, inp(t + 10_000, { ...scores, 1: 99 }, o)).order).toEqual([0, 5, 2, 3]);
  });

  it('add: takes a free screen, else the weakest unpinned tile even if it is new', () => {
    const fresh = run(initialSlots(), inp(0, { 0: 60, 1: 50, 2: 40 }, o));
    expect(addTile(fresh, inp(10, { 0: 60, 1: 50, 2: 40, 4: 1 }, o), CFG, 4).state.order).toEqual([
      0, 1, 2, 4,
    ]);
    const full = run(initialSlots(), inp(0, scores, o)); // all protected
    const pinned = togglePin(full, CFG, 3).state;
    const added = addTile(pinned, inp(10, scores, o), CFG, 5);
    expect(added.state.order).toEqual([0, 1, 5, 3]);
    expect(added.state.suppressed[2]).toBe(10 + CFG.protectMs);
    expect(addTile(full, inp(10, scores, o), CFG, 2)).toMatchObject({ refused: 'already_shown' });
  });
});

describe('reading the state', () => {
  it('1+3 puts the program on the big screen without touching the state', () => {
    expect(displayOrder([0, 1, 2, 3], 2, 'one_plus_three')).toEqual([2, 1, 0, 3]);
    expect(displayOrder([0, 1, 2, 3], 0, 'one_plus_three')).toEqual([0, 1, 2, 3]);
    expect(displayOrder([0, 1, 2, 3], 2, 'grid')).toEqual([0, 1, 2, 3]);
    expect(displayOrder([0, 1, 2, 3], 7, 'one_plus_three')).toEqual([0, 1, 2, 3]);
  });

  it('reports the cut line, the next game and why tiles are safe', () => {
    const o = { listening: 0, program: 1 };
    const { s, t } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 20 }, o);
    const p = togglePin(s, CFG, 2).state;
    const info = slotInsight(p, inp(t, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 20 }, { ...o, breaks: {} }));
    expect(info.cutLine).toBe(38);
    expect(info.next).toEqual({ tile: 4, score: 20 });
    expect(info.guard).toEqual({ 0: 'listening', 1: 'program', 2: 'pinned', 3: null });
  });

  it('forgets times from an engine run that restarted its clock', () => {
    const { s } = settled({ 0: 60, 1: 50, 2: 40, 3: 30, 4: 20 });
    const restarted = run(s, inp(500, { 0: 60, 1: 50, 2: 40, 3: 30, 4: 20 }));
    expect(Object.values(restarted.promotedAt).every((at) => at <= 500)).toBe(true);
  });
});

describe('scores', () => {
  const row = (over: Partial<TileScore>): TileScore =>
    ({
      tile: 0,
      gameId: 'g',
      matchup: 'A–B',
      score: 45,
      reason: 'close_late',
      reasonText: '',
      content: 'live_gameplay',
      anticipation: false,
      garbage: false,
      excluded: false,
      breakState: 'live',
      breakdown: {
        situation: 60,
        sportWeight: 1,
        playoff: 1,
        liveness: 1,
        content: 0.75,
        userTeam: 0,
        userSport: 0,
        anticipation: 0,
        swing: 0,
        upsetRanked: 0,
        highImplication: 0,
        imminent: 0,
        total: 45,
      },
      ...over,
    }) as TileScore;

  it('counts unknown content as live, keeps other discounts and zeroes excluded rows', () => {
    expect(slotScore(row({ content: 'unknown' }))).toBe(60);
    expect(slotScore(row({ content: 'highlight_or_replay', score: 27 }))).toBe(27);
    expect(slotScore(row({ excluded: true }))).toBe(0);
    expect(slotScore(undefined)).toBe(0);
  });

  it('maps sensitivity to the margin (4 → 8 points)', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(marginForSensitivity)).toEqual([14, 12, 10, 8, 6, 4, 2]);
    expect(marginForSensitivity(0)).toBe(14);
    expect(marginForSensitivity(99)).toBe(2);
    expect(marginForSensitivity(Number.NaN)).toBe(8);
  });

  it('builds the input from a snapshot: playable tiles, listening = audio else featured', () => {
    const tile = (index: number, hasSource: boolean) =>
      ({
        index,
        source: hasSource ? { kind: { kind: 'demo' } } : null,
        kept: false,
        brk: { state: 'live', halftime: false, since: 0 },
      }) as unknown as TileView;
    const snap = {
      now: 42,
      tiles: [tile(0, true), tile(1, false), tile(2, true)],
      scores: [row({ tile: 2, score: 33 })],
      audioTile: null,
      featured: 2,
    };
    const i = slotInput(snap);
    expect(i.candidates.map((c) => [c.tile, c.score])).toEqual([
      [0, 0],
      [2, 33],
    ]);
    expect([i.listening, i.program, i.now]).toEqual([2, 2, 42]);
    expect(slotInput({ ...snap, audioTile: 0 }).listening).toBe(0);
  });
});
