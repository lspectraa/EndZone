import { describe, expect, it } from 'vitest';
import { game, moment } from '../test/fixtures';
import { canShow, latestMoments, momentPlace, momentsNote, momentTime } from './moments';

describe('the Moments timeline (ez-056)', () => {
  it('is newest first, also when a feed was late with one', () => {
    const list = [moment(1, { at: 50 }), moment(2, { at: 90 }), moment(3, { at: 70 })];
    expect(latestMoments(list).map((m) => m.id)).toEqual([2, 3, 1]);
    expect(latestMoments(list, 2).map((m) => m.id)).toEqual([2, 3]);
    // Two at once: the one that came to light last is first. The core's own list is left alone.
    expect(latestMoments([moment(1, { at: 5 }), moment(2, { at: 5 })]).map((m) => m.id)).toEqual([2, 1]);
    expect(list.map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('says where and when, with only what is known', () => {
    expect(momentPlace(moment(1))).toBe('CWT–IWS · Q4 2:30 · 17–20');
    expect(momentPlace(moment(1, { clock: undefined, score: undefined }))).toBe('CWT–IWS');
    expect(momentTime(moment(1, { at: new Date(2026, 8, 26, 20, 41).getTime() }))).toMatch(/^8:41\sPM$/);
  });

  it('counts them and names the day they are from', () => {
    const now = new Date(2026, 8, 27, 9).getTime();
    const last = new Date(2026, 8, 26, 23, 50).getTime();
    expect(momentsNote([], now)).toBe('');
    expect(momentsNote([moment(1, { at: now })], now)).toBe('1 moment · Today');
    const note = momentsNote([moment(1, { at: last - 60_000 }), moment(2, { at: last })], now);
    expect(note).toMatch(/^2 moments · /);
    expect(note).not.toContain('Today');
  });

  it('offers to show a game that is on, or that has a tile', () => {
    for (const status of ['in_progress', 'halftime', 'intermission', 'delayed'] as const)
      expect(canShow(game('g', { status }), false)).toBe(true);
    for (const status of ['final', 'scheduled', 'postponed'] as const) {
      expect(canShow(game('g', { status }), false)).toBe(false);
      expect(canShow(game('g', { status }), true)).toBe(true);
    }
  });
});
