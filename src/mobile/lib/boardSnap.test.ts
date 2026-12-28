import { renderHook } from '@testing-library/react';
import { snapshot, game, tile } from '../../test/fixtures';
import type { UiSnapshot } from '../../types';
import { boardClock, useBoardSnap } from './boardSnap';

const MINUTE = 60_000;
/** A full minute, whatever the time zone. */
const NOON = new Date(2026, 10, 14, 12, 0).getTime();

const snap = (over: Partial<UiSnapshot> = {}): UiSnapshot => ({
  ...snapshot(),
  games: [game('g1', { startsAt: NOON - 90 * MINUTE })],
  tiles: [tile(0, 'g1')],
  news: [],
  clips: [],
  now: NOON + 10_000,
  ...over,
});

describe('boardClock (ez-039)', () => {
  it('is the last full minute while nothing else is due', () => {
    expect(boardClock(snap())).toBe(NOON);
    expect(boardClock(snap({ now: NOON + 59_999 }))).toBe(NOON);
    expect(boardClock(snap({ now: NOON + MINUTE }))).toBe(NOON + MINUTE);
  });

  it('is a start time that has just passed, or an age that has just changed', () => {
    const games = [game('g2', { startsAt: NOON + 7000 })];
    expect(boardClock(snap({ games }))).toBe(NOON + 7000);
    const [card] = snapshot().news;
    const news = [{ ...card!, at: NOON - 5 * MINUTE + 4000 }];
    expect(boardClock(snap({ news }))).toBe(NOON + 4000);
  });

  it('does not count a headline that is not on the page', () => {
    const [card] = snapshot().news;
    const at = (ms: number, id: string) => ({ ...card!, id, at: ms });
    const old = NOON - 5 * MINUTE;
    const news = [at(old, 'a'), at(old, 'b'), at(old, 'c'), at(old + 4000, 'd')];
    expect(boardClock(snap({ news }))).toBe(NOON);
  });

  it('runs during a commercial, whose time is on the page', () => {
    const t = tile(0, 'g1');
    const tiles = [{ ...t, brk: { ...t.brk, state: 'break' as const, halftime: false } }];
    expect(boardClock(snap({ tiles }))).toBe(NOON + 10_000);
  });
});

describe('useBoardSnap (ez-039)', () => {
  it('is the same object until something on the page changes', () => {
    const first = snap();
    const { result, rerender } = renderHook(({ s }) => useBoardSnap(s), {
      initialProps: { s: first as UiSnapshot | null },
    });
    const kept = result.current;
    expect(kept).toEqual({ ...first, now: NOON, dwell: null });
    rerender({ s: { ...first, now: first.now + 1000, dwell: snapshot().dwell } });
    expect(result.current).toBe(kept);
    const games = [...first.games];
    rerender({ s: { ...first, games } });
    expect(result.current).not.toBe(kept);
    expect(result.current?.games).toBe(games);
    rerender({ s: null });
    expect(result.current).toBeNull();
  });
});
