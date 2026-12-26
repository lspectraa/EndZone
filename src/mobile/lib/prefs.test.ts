import { afterEach, describe, expect, it } from 'vitest';
import { capacityFor, DEFAULT_PREFS, loadPrefs, parsePrefs, PREFS_KEY, savePrefs } from './prefs';
import { MAX_MOBILE_TILES } from './tileSlots';

describe('parsePrefs', () => {
  it('falls back to the defaults for missing, corrupt or non-object values', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[1,2]')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('"grid"')).toEqual(DEFAULT_PREFS);
    for (const layouts of [null, 'grid', 4, []]) {
      expect(parsePrefs(JSON.stringify({ layouts }))).toEqual(DEFAULT_PREFS);
    }
  });

  it('keeps one layout upright and one sideways, each checked on its own (ez-040)', () => {
    const layouts = (v: unknown) => parsePrefs(JSON.stringify({ layouts: v })).layouts;
    expect(layouts({ portrait: 'one_plus_three', landscape: 'single' })).toEqual({
      portrait: 'stack',
      landscape: 'focus',
    });
    expect(layouts({ landscape: 'grid' })).toEqual({ portrait: 'auto', landscape: 'quad' });
    expect(layouts({ portrait: 'nope', landscape: 'grid' })).toEqual({
      portrait: 'auto',
      landscape: 'quad',
    });
    expect(layouts({ portrait: 'stack', landscape: 'side' })).toEqual({
      portrait: 'stack',
      landscape: 'side',
    });
  });

  it('starts on Auto after the one layout an earlier build saved for both (ez-040)', () => {
    const p = parsePrefs(JSON.stringify({ layout: 'grid', scorebug: false }));
    expect(p).toEqual({ ...DEFAULT_PREFS, scorebug: false });
    expect(p).not.toHaveProperty('layout');
  });

  it('keeps valid fields and drops bad ones one by one', () => {
    const p = parsePrefs(
      JSON.stringify({
        layouts: { portrait: 'grid', landscape: 'nope' },
        cellularTiles: 3,
        cellularCap720: false,
        backgroundAudio: 'yes',
        autoPip: false,
        hintSeen: true,
        scorebug: 0,
      }),
    );
    expect(p).toEqual({
      ...DEFAULT_PREFS,
      layouts: { portrait: 'grid', landscape: 'auto' },
      cellularCap720: false,
      autoPip: false,
      hintSeen: true,
    });
  });

  it('drops a sensitivity saved by an earlier build (the dial is gone; the margin is shared)', () => {
    for (const sensitivity of [1, 4, 7, 'NaN']) {
      const p = parsePrefs(JSON.stringify({ cellularTiles: 4, sensitivity }));
      expect(p).toEqual({ ...DEFAULT_PREFS, cellularTiles: 4 });
      expect(p).not.toHaveProperty('sensitivity');
    }
  });

  it('defaults: auto layout both ways, two screens on mobile data with a 720p cap, background audio and PiP on', () => {
    expect(DEFAULT_PREFS).toMatchObject({
      layouts: { portrait: 'auto', landscape: 'auto' },
      cellularTiles: 2,
      cellularCap720: true,
      backgroundAudio: true,
      autoPip: true,
      scorebug: true,
    });
  });
});

describe('capacityFor', () => {
  it('Wi-Fi and unknown networks play four screens; mobile data plays the chosen count', () => {
    expect(capacityFor(DEFAULT_PREFS, 'wifi')).toBe(MAX_MOBILE_TILES);
    expect(capacityFor(DEFAULT_PREFS, 'unknown')).toBe(MAX_MOBILE_TILES);
    expect(capacityFor(DEFAULT_PREFS, 'cellular')).toBe(2);
    expect(capacityFor({ ...DEFAULT_PREFS, cellularTiles: 1 }, 'cellular')).toBe(1);
    expect(capacityFor({ ...DEFAULT_PREFS, cellularTiles: 4 }, 'cellular')).toBe(4);
  });

  it('1 game only plays one stream when it is picked both ways, so a turn never drops a game (ez-040)', () => {
    const held = (portrait: 'auto' | 'single', landscape: 'auto' | 'focus') =>
      capacityFor({ ...DEFAULT_PREFS, layouts: { portrait, landscape } }, 'wifi');
    expect(held('auto', 'focus')).toBe(MAX_MOBILE_TILES);
    expect(held('single', 'auto')).toBe(MAX_MOBILE_TILES);
    expect(held('single', 'focus')).toBe(1);
  });
});

describe('load and save', () => {
  afterEach(() => localStorage.removeItem(PREFS_KEY));

  it('round-trips through localStorage', () => {
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
    const layouts = { portrait: 'grid', landscape: 'focus' } as const;
    savePrefs({ ...DEFAULT_PREFS, layouts, cellularTiles: 1 });
    expect(loadPrefs()).toEqual({ ...DEFAULT_PREFS, layouts, cellularTiles: 1 });
  });
});
