import { describe, expect, it } from 'vitest';
import { liveBrk, slotsView, tile } from '../../test/fixtures';
import type { TileView } from '../../types';
import {
  autoShown,
  batchRoom,
  displayOrder,
  handoffTarget,
  isRequired,
  LANDSCAPE_CHOICES,
  layoutChoice,
  MAX_MOBILE_TILES,
  nextChoice,
  phoneAutoStyle,
  PORTRAIT_CHOICES,
  pinnedGameHoldsLayout,
  resolveLayout,
  type LayoutChoice,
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

  it('auto prefers a vertical stack upright, and the desktop shape sideways', () => {
    expect(resolveLayout('auto', false, 0)).toBe('single');
    expect(resolveLayout('auto', true, 1)).toBe('single');
    expect(resolveLayout('auto', false, 4)).toBe('stack');
    expect(resolveLayout('auto', false, 2)).toBe('stack');
    expect(resolveLayout('auto', true, 4)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 4, 'grid')).toBe('grid');
    // Two games are side by side, as on the desktop (ez-083), but for a live pin and the core's focus.
    expect(resolveLayout('auto', true, 2)).toBe('side');
    expect(resolveLayout('auto', true, 2, 'grid')).toBe('side');
    expect(resolveLayout('auto', true, 2, 'focus')).toBe('single');
    expect(resolveLayout('main3', true, 2)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 2, 'grid', true)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 3, 'grid', true)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 4, 'grid', true)).toBe('one_plus_three');
    expect(resolveLayout('auto', true, 4, 'grid', false)).toBe('grid');
    expect(resolveLayout('quad', true, 4, 'grid', true)).toBe('grid');
    const livePin = tile(0, 'g0', { pinned: true });
    const adPin = tile(0, 'g0', {
      pinned: true,
      brk: { ...liveBrk, state: 'break', muted: true },
    });
    const halfPin = tile(0, 'g0', {
      pinned: true,
      brk: { ...liveBrk, state: 'intermission', halftime: false },
    });
    expect(pinnedGameHoldsLayout({ tiles: [livePin, tile(1, 'g1')] })).toBe(true);
    expect(pinnedGameHoldsLayout({ tiles: [adPin, tile(1, 'g1')] })).toBe(false);
    expect(pinnedGameHoldsLayout({ tiles: [halfPin, tile(1, 'g1')] })).toBe(false);
    expect(resolveLayout('auto', true, 4, 'grid', pinnedGameHoldsLayout({ tiles: [adPin] }))).toBe('grid');
    expect(resolveLayout('stack', false, 4)).toBe('stack');
    expect(resolveLayout('grid', false, 4)).toBe('grid');
    expect(resolveLayout('focus', true, 4)).toBe('single');
    expect(resolveLayout('side', true, 4)).toBe('side');
    expect(resolveLayout('side', true, 2)).toBe('side');
    expect(resolveLayout('main2', true, 4)).toBe('main2');
    expect(resolveLayout('main3', true, 4)).toBe('one_plus_three');
    expect(resolveLayout('quad', true, 4)).toBe('grid');
  });

  it('Auto shows the program alone sideways while the core says focus (ez-080)', () => {
    expect(resolveLayout('auto', true, 4, 'focus')).toBe('single');
    expect(resolveLayout('auto', true, 2, 'focus')).toBe('single');
    // Upright a game is as wide as the phone already, so the stack stays.
    expect(resolveLayout('auto', false, 4, 'focus')).toBe('stack');
    // A live pin keeps 1+3 (ez-050), and a chosen layout is not Auto's to change.
    expect(resolveLayout('auto', true, 4, 'focus', true)).toBe('one_plus_three');
    for (const [choice, layout] of [
      ['quad', 'grid'],
      ['side', 'side'],
      ['main2', 'main2'],
      ['main3', 'one_plus_three'],
    ] as const) {
      expect(resolveLayout(choice, true, 4, 'focus')).toBe(layout);
    }
    // The core's Focus is about the program. Off this phone's screens, it is 1+3 here.
    expect(phoneAutoStyle('focus', 2, [0, 1, 2])).toBe('focus');
    expect(phoneAutoStyle('focus', 5, [0, 1, 2])).toBe('main_plus');
    expect(phoneAutoStyle('focus', null, [0, 1, 2])).toBe('main_plus');
    expect(phoneAutoStyle('grid', 5, [0, 1, 2])).toBe('grid');
    expect(phoneAutoStyle(undefined, 0, [0])).toBeUndefined();
  });

  it('Auto hides commercials when a live game is still on, and keeps them when every game is in one', () => {
    const ad = (n: number) => tile(n, `g${n}`, { brk: { ...liveBrk, state: 'break', muted: true } });
    const on = (n: number) => tile(n, `g${n}`);
    const four = [on(0), on(1), on(2), ad(3)];
    expect(autoShown([0, 1, 2, 3], four, true)).toEqual([0, 1, 2]);
    expect(resolveLayout('auto', false, autoShown([0, 1, 2, 3], four, true).length)).toBe('stack');
    expect(resolveLayout('auto', true, autoShown([0, 1, 2, 3], four, true).length)).toBe('one_plus_three');
    const two = [on(0), ad(1)];
    expect(autoShown([0, 1], two, true)).toEqual([0]);
    expect(resolveLayout('auto', false, 1)).toBe('single');
    expect(autoShown([0, 1], [ad(0), ad(1)], true)).toEqual([0, 1]);
    expect(autoShown([0, 1, 2, 3], four, false)).toEqual([0, 1, 2, 3]);
    expect(autoShown([0, 1], [on(0), on(1)], true)).toEqual([0, 1]);
  });

  it('offers portrait 1×N and 2×2, and 2×1 plus the desktop modes sideways', () => {
    expect(PORTRAIT_CHOICES.map((c) => c.value)).toEqual(['auto', 'stack', 'grid']);
    expect(LANDSCAPE_CHOICES.map((c) => c.value)).toEqual([
      'auto',
      'focus',
      'side',
      'main2',
      'main3',
      'quad',
    ]);
    expect(LANDSCAPE_CHOICES.find((c) => c.value === 'side')?.label).toBe('2×1');
    let portrait: LayoutChoice = 'auto';
    const seenP: LayoutChoice[] = [];
    for (let i = 0; i < PORTRAIT_CHOICES.length; i += 1) {
      seenP.push(portrait);
      portrait = nextChoice(portrait, 'portrait');
    }
    expect(seenP).toEqual(['auto', 'stack', 'grid']);
    expect(portrait).toBe('auto');
    let landscape: LayoutChoice = 'auto';
    const seenL: LayoutChoice[] = [];
    for (let i = 0; i < LANDSCAPE_CHOICES.length; i += 1) {
      seenL.push(landscape);
      landscape = nextChoice(landscape, 'landscape');
    }
    expect(seenL).toEqual(['auto', 'focus', 'side', 'main2', 'main3', 'quad']);
    expect(landscape).toBe('auto');
    expect(layoutChoice('1p3', 'portrait')).toBe('stack');
    expect(layoutChoice('1p3', 'landscape')).toBe('main3');
    expect(layoutChoice('grid', 'landscape')).toBe('quad');
    expect(layoutChoice('2x1', 'landscape')).toBe('side');
    expect(layoutChoice('2x1', 'portrait')).toBe('stack');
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
