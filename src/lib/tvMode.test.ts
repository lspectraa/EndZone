import { describe, expect, it } from 'vitest';
import { NAMED_LAYOUTS } from './slots';
import {
  RESUME_GAP_MS,
  TV_TILE_CAPS,
  TV_TILE_CAP_DEFAULT,
  capLayout,
  layoutAllowed,
  sleptBetween,
  tileCap,
  tileSuspended,
  tvActive,
  zoomFor,
} from './tvMode';

describe('tvActive', () => {
  it('follows Game Mode detection on Auto, and the switch otherwise', () => {
    expect(tvActive('auto', true)).toBe(true);
    expect(tvActive('auto', false)).toBe(false);
    expect(tvActive(undefined, true)).toBe(true);
    expect(tvActive('on', false)).toBe(true);
    expect(tvActive('off', true)).toBe(false);
  });
});

describe('tileCap', () => {
  it('defaults to four tiles (a 2×2 grid of 640×400 on a 1280×800 Deck)', () => {
    expect(TV_TILE_CAP_DEFAULT).toBe(4);
    expect(tileCap(undefined)).toBe(4);
    expect(tileCap(Number.NaN)).toBe(4);
  });

  it('snaps a stored value down to a layout size, at least one', () => {
    expect([...TV_TILE_CAPS]).toEqual([1, 4, 6, 8]);
    expect(tileCap(1)).toBe(1);
    expect(tileCap(5)).toBe(4);
    expect(tileCap(7)).toBe(6);
    expect(tileCap(8)).toBe(8);
    expect(tileCap(99)).toBe(8);
    expect(tileCap(0)).toBe(1);
    expect(tileCap(-3)).toBe(1);
  });
});

describe('capLayout', () => {
  it('leaves a layout alone without a cap or when it fits', () => {
    for (const l of NAMED_LAYOUTS) expect(capLayout(l.id, null)).toBe(l.id);
    expect(capLayout('quad', 4)).toBe('quad');
    expect(capLayout('main5', 6)).toBe('main5');
  });

  it('keeps the shape with fewer tiles', () => {
    expect(capLayout('grid8', 4)).toBe('quad');
    expect(capLayout('grid6', 4)).toBe('quad');
    expect(capLayout('main7', 4)).toBe('main3');
    expect(capLayout('main7', 6)).toBe('main5');
    expect(capLayout('grid8', 6)).toBe('grid6');
  });

  it('falls back to Focus under a cap of one', () => {
    expect(capLayout('grid8', 1)).toBe('focus');
    expect(capLayout('main3', 1)).toBe('focus');
  });

  it('offers only layouts that fit in the menu', () => {
    expect(NAMED_LAYOUTS.filter((l) => layoutAllowed(l.id, 4)).map((l) => l.id)).toEqual([
      'focus',
      'main3',
      'quad',
    ]);
    expect(NAMED_LAYOUTS.every((l) => layoutAllowed(l.id, null))).toBe(true);
  });
});

describe('zoomFor (text size)', () => {
  it('matches the shell: 100 / 110 / 120 %, and Auto is larger only in TV mode', () => {
    expect(zoomFor('standard', true)).toBe(1);
    expect(zoomFor('large', false)).toBe(1.1);
    expect(zoomFor('larger', false)).toBe(1.2);
    expect(zoomFor('auto', false)).toBe(1);
    expect(zoomFor('auto', true)).toBe(1.1);
    expect(zoomFor(undefined, true)).toBe(1.1);
  });
});

describe('tileSuspended', () => {
  const base = { tv: true, offscreen: false, pageHidden: false, audible: false };

  it('never stops a stream off TV mode', () => {
    expect(tileSuspended({ ...base, tv: false, offscreen: true, pageHidden: true })).toBe(false);
  });

  it('stops tiles past the layout in TV mode', () => {
    expect(tileSuspended({ ...base, offscreen: true })).toBe(true);
    expect(tileSuspended({ ...base, offscreen: true, audible: true })).toBe(true);
  });

  it('keeps only the tile you hear while the app is hidden', () => {
    expect(tileSuspended({ ...base, pageHidden: true })).toBe(true);
    expect(tileSuspended({ ...base, pageHidden: true, audible: true })).toBe(false);
    expect(tileSuspended(base)).toBe(false);
  });
});

describe('sleptBetween', () => {
  it('reads a long wall-clock jump as a suspend', () => {
    expect(sleptBetween(0, 5_000, 5_000)).toBe(false);
    expect(sleptBetween(0, 5_000 + RESUME_GAP_MS, 5_000)).toBe(false);
    expect(sleptBetween(0, 5_001 + RESUME_GAP_MS, 5_000)).toBe(true);
    expect(sleptBetween(0, 3_600_000, 5_000)).toBe(true);
  });
});
