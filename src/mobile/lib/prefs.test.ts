import { afterEach, describe, expect, it } from 'vitest';
import { capacityFor, DEFAULT_PREFS, loadPrefs, parsePrefs, PREFS_KEY, savePrefs } from './prefs';
import { MAX_MOBILE_TILES } from './tileSlots';

describe('parsePrefs', () => {
  it('falls back to the defaults for missing, corrupt or non-object values', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[1,2]')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('"grid"')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ layout: 'single' })).layout).toBe('single');
    expect(parsePrefs(JSON.stringify({ layout: 'nope' })).layout).toBe('auto');
  });

  it('keeps valid fields and drops bad ones one by one', () => {
    const p = parsePrefs(
      JSON.stringify({
        layout: 'grid',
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
      layout: 'grid',
      cellularCap720: false,
      autoPip: false,
      hintSeen: true,
    });
  });

  it('drops a sensitivity saved by an earlier build (the dial is gone; the margin is shared)', () => {
    for (const sensitivity of [1, 4, 7, 'NaN']) {
      const p = parsePrefs(JSON.stringify({ layout: 'grid', sensitivity }));
      expect(p).toEqual({ ...DEFAULT_PREFS, layout: 'grid' });
      expect(p).not.toHaveProperty('sensitivity');
    }
  });

  it('defaults: auto layout, two screens on mobile data with a 720p cap, background audio and PiP on', () => {
    expect(DEFAULT_PREFS).toMatchObject({
      layout: 'auto',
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
});

describe('load and save', () => {
  afterEach(() => localStorage.removeItem(PREFS_KEY));

  it('round-trips through localStorage', () => {
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
    savePrefs({ ...DEFAULT_PREFS, layout: 'grid', cellularTiles: 1 });
    expect(loadPrefs()).toEqual({ ...DEFAULT_PREFS, layout: 'grid', cellularTiles: 1 });
  });
});
