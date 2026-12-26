import { describe, expect, it } from 'vitest';
import { slotsView, tile } from '../../test/fixtures';
import type { TileView } from '../../types';
import {
  batchRoom,
  displayOrder,
  handoffTarget,
  isRequired,
  LAYOUT_CHOICES,
  layoutChoice,
  MAX_MOBILE_TILES,
  nextChoice,
  resolveLayout,
  setSlots,
  slotScores,
  unplayableTiles,
} from './tileSlots';

// The slot rules themselves (selection, margin, protection, break grace, Keep, pins, cuts) run in
// the core and are tested there: crates/endzone-core/src/director/slots/tests.rs. These tests
// cover the UI adapter only.

describe('tileSlots adapter', () => {
  it('1+3 puts the program on the big screen without touching the state', () => {
    const order = [0, 1, 2, 3];
    expect(displayOrder(order, 2, 'one_plus_three')).toEqual([2, 1, 0, 3]);
    expect(displayOrder(order, 0, 'one_plus_three')).toEqual([0, 1, 2, 3]);
    expect(displayOrder(order, 2, 'grid')).toEqual([0, 1, 2, 3]);
    expect(displayOrder(order, 2, 'single')).toEqual([2, 1, 0, 3]);
    expect(displayOrder(order, 7, 'one_plus_three')).toEqual([0, 1, 2, 3]);
    expect(displayOrder(order, null, 'one_plus_three')).toEqual([0, 1, 2, 3]);
    expect(order).toEqual([0, 1, 2, 3]);
  });

  it('auto is one game alone, 1+3 upright, and no empty screen sideways (ez-040)', () => {
    expect(resolveLayout('auto', false, 0)).toBe('single');
    expect(resolveLayout('auto', true, 1)).toBe('single');
    expect(resolveLayout('auto', false, 4)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 4)).toBe('grid');
    expect(resolveLayout('auto', true, 2)).toBe('grid');
    // Three in 2×2 would leave a quarter of the screen black.
    expect(resolveLayout('auto', true, 3)).toBe('one_plus_three');
    expect(resolveLayout('auto', false, 3)).toBe('one_plus_three');
    expect(resolveLayout('single', true, 4)).toBe('single');
    expect(resolveLayout('one_plus_three', true, 4)).toBe('one_plus_three');
    expect(resolveLayout('grid', false, 4)).toBe('grid');
  });

  it('has 1 game only, 1+3, 2×2 and Auto, and the button goes through all of them (ez-040)', () => {
    expect(LAYOUT_CHOICES.map((c) => c.value)).toEqual(['auto', 'single', 'one_plus_three', 'grid']);
    const seen = LAYOUT_CHOICES.map(() => 'auto' as Parameters<typeof nextChoice>[0]);
    for (let i = 1; i < seen.length; i += 1) seen[i] = nextChoice(seen[i - 1]!);
    expect(seen).toEqual(LAYOUT_CHOICES.map((c) => c.value));
    expect(nextChoice(seen.at(-1)!)).toBe('auto');
    // Every one of them can be saved and read back.
    for (const { value } of LAYOUT_CHOICES) expect(layoutChoice(value)).toBe(value);
    expect(layoutChoice('1p3')).toBe('one_plus_three');
    expect(layoutChoice('player')).toBeNull();
  });

  it('reads the slot scores from the core view', () => {
    const view = slotsView([60, 50, 40, 30, 20], [0, 1, 2, 3]);
    expect([...slotScores(view)]).toEqual([
      [0, 60],
      [1, 50],
      [2, 40],
      [3, 30],
      [4, 20],
    ]);
    // The desktop (or a snapshot before `set_slots`) has no view.
    expect(slotScores(null).size).toBe(0);
    expect(slotScores(undefined).size).toBe(0);
  });

  it('lists the tiles with a stream this device cannot play, not the empty ones', () => {
    const tiles: TileView[] = [
      tile(3, 'g3'),
      tile(0, 'g0'),
      tile(1, 'g1', { source: null }),
      tile(2, 'g2', {
        source: {
          label: 'Provider',
          typeLabel: 'Provider window',
          detail: '',
          kind: { kind: 'provider_window', external_url: 'https://example.com' },
        },
      }),
    ];
    const playable = (t: TileView) => t.source?.kind.kind !== 'provider_window' && t.index !== 3;
    expect(unplayableTiles(tiles, playable)).toEqual([2, 3]);
  });

  it('builds set_slots with 1–4 screens', () => {
    expect(setSlots(4, [2])).toEqual({ type: 'set_slots', capacity: 4, unplayable: [2] });
    expect(setSlots(9, [])).toMatchObject({ capacity: MAX_MOBILE_TILES });
    expect(setSlots(0, [])).toMatchObject({ capacity: 1 });
    expect(setSlots(2.4, [])).toMatchObject({ capacity: 2 });
  });
});

describe('taking the listening or program tile off screen', () => {
  const finalBrk = { ...tile(0, 'g').brk, state: 'final' as const, muted: true };

  it('hands off to the best other tile on screen, never a final first', () => {
    const view = slotsView([50, 70, 90, 30, 99], [0, 1, 2, 3]);
    const tiles = [0, 1, 2, 3, 4].map((i) => tile(i, `g${i}`, i === 2 ? { brk: finalBrk } : {}));
    expect(handoffTarget(view, tiles, 0)).toBe(1);
    expect(handoffTarget(view, tiles, 1)).toBe(0);
  });

  it('falls back to the best game off screen, and to null when there is none', () => {
    const tiles = [0, 1, 2].map((i) => tile(i, `g${i}`));
    expect(handoffTarget(slotsView([50, 20, 40], [0]), tiles, 0)).toBe(2);
    expect(handoffTarget(slotsView([50], [0]), tiles.slice(0, 1), 0)).toBeNull();
    expect(handoffTarget(null, tiles, 0)).toBeNull();
  });

  it('knows which tiles the core keeps on screen', () => {
    expect(isRequired(2, 1, 2)).toBe(true);
    expect(isRequired(2, 1, 1)).toBe(true);
    expect(isRequired(null, 1, 1)).toBe(true);
    expect(isRequired(2, 1, 0)).toBe(false);
  });

  it('counts the screens a batch add can fill without replacing its own picks (2026-12-12 E3)', () => {
    const s = [80, 70, 60, 50, 40, 30];
    // Four screens, audio on 0 and program on 1: two picks fit.
    expect(batchRoom(slotsView(s, [0, 1, 2, 3]), 0, 1)).toBe(2);
    // The program has the audio: three.
    expect(batchRoom(slotsView(s, [0, 1, 2, 3]), null, 0)).toBe(3);
    // A pin holds its screen too; free screens count as room.
    expect(batchRoom(slotsView(s, [0, 1, 2, 3], { pins: [3] }), 0, 1)).toBe(1);
    expect(batchRoom(slotsView(s, [0, 1], { capacity: 4 }), 0, 1)).toBe(2);
    expect(batchRoom(slotsView(s, [0], { capacity: 4 }), null, 0)).toBe(3);
    // Mobile data caps the screens; Single leaves none beside the program.
    expect(batchRoom(slotsView(s, [0, 1], { capacity: 2 }), 0, 1)).toBe(0);
    expect(batchRoom(slotsView(s, [0], { capacity: 1 }), null, 0)).toBe(0);
    expect(batchRoom(null, 0, 1)).toBe(MAX_MOBILE_TILES);
  });
});

describe('the director sensitivity dial is gone (E2)', () => {
  // The swap margin is the shared `directorMargin` setting; no second scale may come back.
  const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

  it('no UI source mentions a sensitivity scale', () => {
    const files = Object.entries(sources).filter(
      ([path]) => !path.endsWith('.test.ts') && !path.endsWith('.test.tsx'),
    );
    expect(files.length).toBeGreaterThan(50);
    const hits = files
      .filter(([, text]) => /sensitivity|SENSITIVITY_|marginForSensitivity/.test(String(text)))
      .map(([path]) => path);
    expect(hits).toEqual([]);
  });
});
