import { describe, expect, it } from 'vitest';
import { RESUME_GAP_MS, sleptBetween, tileSuspended } from './deck';

describe('tileSuspended', () => {
  const base = { deck: true, offscreen: false, pageHidden: false, audible: false };

  it('never stops a stream outside Game Mode', () => {
    expect(tileSuspended({ ...base, deck: false, offscreen: true, pageHidden: true })).toBe(false);
  });

  it('stops tiles past the layout in Game Mode', () => {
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
