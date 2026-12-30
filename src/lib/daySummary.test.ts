import { describe, expect, it } from 'vitest';
import { dayResult, daySummary } from '../test/fixtures';
import type { DayResult } from '../types';
import { resultNames, resultNote, summaryNote, summaryParts } from './daySummary';

describe('the end-of-day summary (ez-065)', () => {
  it('has only the parts with something in them, in one order', () => {
    const favorites = [dayResult('g2')];
    expect(summaryParts(daySummary({ favorites })).map((p) => p.title)).toEqual([
      'Biggest swings',
      'Upsets',
      'Your teams',
    ]);
    expect(summaryParts(daySummary({ swings: [] })).map((p) => p.id)).toEqual(['upsets']);
  });

  it('counts the finals and names the day, also the morning after', () => {
    const at = new Date(2026, 10, 14, 20).getTime();
    expect(summaryNote(daySummary({ at }), at + 60_000)).toBe('12 finals · Today');
    const morning = new Date(2026, 10, 15, 9).getTime();
    expect(summaryNote(daySummary({ at, finals: 1 }), morning)).toMatch(/^1 final · (?!Today)/);
  });

  it('says how far behind the winner was, with a chance only when the feed had one', () => {
    const swing = (low: DayResult['low']) => resultNote('swings', dayResult('g', { low }));
    expect(swing({ down: 14, clock: 'Q3 2:00', winPct: 6 })).toBe('Down 14 at Q3 2:00 · 6% chance');
    expect(swing({ down: 1, clock: 'P3 6:30' })).toBe('Down 1 at P3 6:30');
    expect(swing({ down: 3 })).toBe('Down 3');
    expect(swing(undefined)).toBe('');
  });

  it('says why it was an upset', () => {
    expect(resultNote('upsets', dayResult('g', { pregamePct: 22 }))).toBe(
      'Beat No. 9 · 22% chance before the game',
    );
    expect(resultNote('upsets', dayResult('g'))).toBe('Beat No. 9');
    const ranked = dayResult('g', { pregamePct: 30 });
    ranked.sides[0].rank = 25;
    expect(resultNote('upsets', ranked)).toBe('30% chance before the game');
  });

  it('names your team in its result', () => {
    const mine = (won: boolean, first: boolean, second: boolean, over: Partial<DayResult> = {}) => {
      const row = dayResult('g', { won, ...over });
      row.sides[0].favorite = first;
      row.sides[1].favorite = second;
      return resultNote('favorites', row);
    };
    expect(mine(true, true, false)).toBe('Ironwood State won');
    expect(mine(true, false, true)).toBe('Coldwater Tech lost');
    expect(mine(true, true, true)).toBe('Both are your teams');
    expect(mine(false, true, false)).toBe('Draw');
    const bout = { sport: 'mma', how: 'by submission · R1 3:07' } as const;
    expect(mine(true, true, false, bout)).toBe('Ironwood State won by submission · R1 3:07');
    expect(mine(false, true, false, { sport: 'mma' })).toBe('No winner');
    expect(resultNames(dayResult('g'))).toBe('Ironwood State, Coldwater Tech');
  });
});
