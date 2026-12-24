import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import type { GameView } from '../types';
import { beforeStart, startsShort, startsText, tooEarly } from './beforeStart';

const NOW = new Date(2026, 11, 24, 12).getTime();
const TONIGHT = new Date(2026, 11, 24, 19).getTime();
const SATURDAY = new Date(2026, 11, 26, 19).getTime();
const soon = (over: Partial<GameView> = {}) =>
  game('g', { status: 'scheduled', period: 0, startsAt: TONIGHT, ...over });

describe('before the scheduled start (ez-035)', () => {
  it.each(['scheduled', 'postponed', 'delayed'] as const)('%s: held until the start, not after', (status) => {
    const g = soon({ status });
    expect(beforeStart(g, NOW)).toBe(true);
    expect(beforeStart(g, TONIGHT - 1)).toBe(true);
    expect(beforeStart(g, TONIGHT)).toBe(false);
    expect(beforeStart(g, TONIGHT + 1)).toBe(false);
  });

  it.each(['in_progress', 'halftime', 'intermission', 'delayed', 'final'] as const)(
    '%s: never held once play began, even ahead of the listed time',
    (status) => {
      expect(beforeStart(soon({ status, period: 1 }), NOW)).toBe(false);
    },
  );

  it('has nothing to compare without a start time', () => {
    expect(beforeStart(soon({ startsAt: null }), NOW)).toBe(false);
    expect(beforeStart(soon({ startsAt: undefined }), NOW)).toBe(false);
  });

  it('says when, with the day when it is not today', () => {
    expect(startsText(soon(), NOW)).toMatch(/^Starts 7:00\sPM$/);
    expect(startsShort(soon(), NOW)).toMatch(/^7:00\sPM$/);
    const later = soon({ startsAt: SATURDAY });
    expect(startsText(later, NOW)).toMatch(/^Starts Sat, Dec 26 · 7:00\sPM$/);
    expect(startsShort(later, NOW)).toBe('Dec 26');
  });

  it('tells why a game did not open, and nothing about one that may', () => {
    const games = [soon(), game('on')];
    expect(tooEarly(games, 'g', NOW)).toMatch(/^CWT–IWS starts 7:00\sPM · watch it from then$/);
    expect(tooEarly(games, 'g', TONIGHT)).toBeNull();
    expect(tooEarly(games, 'on', NOW)).toBeNull();
    expect(tooEarly(games, 'gone', NOW)).toBeNull();
  });
});
