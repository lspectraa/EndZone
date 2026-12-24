import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { hasNumbers, hasPregame } from '../lib/matchup';
import type { Sport } from '../types';
import { fictionalDetail } from './demoDetail';

const SPORTS: Sport[] = [
  'college_football',
  'pro_football',
  'basketball',
  'college_basketball',
  'hockey',
  'soccer',
  'baseball',
];
const NOW = 1_700_000_000_000;

describe.each(SPORTS)('the preview’s made-up page for %s', (sport) => {
  it('is a matchup before the start, with no score of its own', () => {
    const d = fictionalDetail(game('g', { sport, status: 'scheduled', awayScore: 0, homeScore: 0 }), NOW);
    expect(hasNumbers(d)).toBe(false);
    expect(hasPregame(d.matchup)).toBe(true);
    expect(d.matchup?.line?.source).toBe('Example Sportsbook');
    d.matchup?.form.forEach((results, i) => {
      const lost = Number(d.matchup?.records[i]?.overall.split('-').at(-1));
      expect(results.filter((f) => f.result === 'L').length).toBeLessThanOrEqual(lost);
    });
  });

  it('adds up once it is on', () => {
    const g = game('g', { sport, status: 'final', awayScore: 31, homeScore: 24 });
    const d = fictionalDetail(g, NOW);
    expect(hasNumbers(d)).toBe(true);
    expect(d.linescore.map((row) => row.periods.reduce((n, x) => n + Number(x), 0))).toEqual([31, 24]);
    const last =
      d.timeline.kind === 'goals'
        ? d.timeline.goals.at(-1)
        : d.timeline.kind === 'scoringPlays'
          ? d.timeline.plays.at(-1)
          : null;
    if (last) expect([last.away, last.home]).toEqual([31, 24]);
  });

  it('is the same each time', () => {
    const g = game('g', { sport });
    expect(fictionalDetail(g, NOW)).toEqual(fictionalDetail(g, NOW));
  });
});
