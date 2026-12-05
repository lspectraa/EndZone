import { afterEach, describe, expect, it } from 'vitest';
import {
  capacityFor,
  DEFAULT_PREFS,
  loadPrefs,
  parsePrefs,
  PREFS_KEY,
  savePrefs,
  SENSITIVITY_LABELS,
} from './prefs';
import { MAX_MOBILE_TILES, SENSITIVITY_MAX, SENSITIVITY_MIN } from './tileSlots';

describe('parsePrefs', () => {
  it('falls back to the defaults for missing, corrupt or non-object values', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[1,2]')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('"grid"')).toEqual(DEFAULT_PREFS);
  });

  it('keeps valid fields and drops bad ones one by one', () => {
    const p = parsePrefs(
      JSON.stringify({
        layout: 'grid',
        sensitivity: 6.4,
        cellularTiles: 3,
        cellularCap720: false,
        backgroundAudio: 'yes',
        autoPip: false,
        hintSeen: true,
      }),
    );
    expect(p).toEqual({
      ...DEFAULT_PREFS,
      layout: 'grid',
      sensitivity: 6,
      cellularCap720: false,
      autoPip: false,
      hintSeen: true,
    });
  });

  it('keeps sensitivity inside 1–7', () => {
    expect(parsePrefs(JSON.stringify({ sensitivity: SENSITIVITY_MIN - 1 })).sensitivity).toBe(
      DEFAULT_PREFS.sensitivity,
    );
    expect(parsePrefs(JSON.stringify({ sensitivity: SENSITIVITY_MAX + 1 })).sensitivity).toBe(
      DEFAULT_PREFS.sensitivity,
    );
    expect(parsePrefs(JSON.stringify({ sensitivity: 'NaN' })).sensitivity).toBe(DEFAULT_PREFS.sensitivity);
    for (let s = SENSITIVITY_MIN; s <= SENSITIVITY_MAX; s++) {
      expect(parsePrefs(JSON.stringify({ sensitivity: s })).sensitivity).toBe(s);
      expect(SENSITIVITY_LABELS[s]).toBeTruthy();
    }
  });

  it('defaults: 1+3, two screens on mobile data with a 720p cap, background audio and PiP on', () => {
    expect(DEFAULT_PREFS).toMatchObject({
      layout: 'one_plus_three',
      cellularTiles: 2,
      cellularCap720: true,
      backgroundAudio: true,
      autoPip: true,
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
    savePrefs({ ...DEFAULT_PREFS, layout: 'grid', sensitivity: 2 });
    expect(loadPrefs()).toEqual({ ...DEFAULT_PREFS, layout: 'grid', sensitivity: 2 });
  });
});
