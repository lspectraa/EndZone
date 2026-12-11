import { describe, expect, it } from 'vitest';
import { multiviewState } from './multiviewState';

const on = (index: number) => ({ index, source: {}, brk: { state: 'live' as const, halftime: false } });
const ad = (index: number) => ({ index, source: {}, brk: { state: 'break' as const, halftime: false } });
const half = (index: number) => ({
  index,
  source: {},
  brk: { state: 'halftime' as const, halftime: true },
});
const kept = (index: number) => ({
  index,
  source: {},
  kept: true,
  brk: { state: 'final' as const, halftime: false },
});

describe('multiviewState', () => {
  it('games / breaksOnly / noGames / parked / firstRun', () => {
    expect(multiviewState([on(0), ad(1)], 2).kind).toBe('games');
    expect(multiviewState([kept(0)], 1).kind).toBe('games');
    expect(multiviewState([ad(0), ad(1)], 2).kind).toBe('breaksOnly');
    const empty = multiviewState([half(0), half(1)], 1);
    expect(empty.kind).toBe('noGames');
    expect(empty.parked).toBe(2);
    expect(empty.firstRun).toBe(false);
    expect(multiviewState([], 0)).toEqual({ kind: 'noGames', parked: 0, firstRun: true });
  });
});
