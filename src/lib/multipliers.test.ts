import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge/types';
import type { FeatureBreakdown, Settings } from '../types';
import { scoreFactors } from './directorScore';
import {
  cleanSports,
  cleanTeams,
  formatMultiplier,
  MAX_TEAM_MULTIPLIERS,
  MULTIPLIER_SPORTS,
  multiplierSummary,
  stepMultiplier,
  withSport,
} from './multipliers';
import { clampSettings } from './settingsControls';

const team = (id: string, sport = 'hockey', multiplier: unknown = 2) => ({
  id,
  name: `Team ${id}`,
  abbr: id.toUpperCase(),
  sport,
  multiplier,
});

describe('score multipliers (ez-085)', () => {
  it('there is one for each sport the director scores', () => {
    expect(MULTIPLIER_SPORTS.map((s) => s.id)).toEqual([
      'college_football',
      'pro_football',
      'college_basketball',
      'pro_basketball',
      'hockey',
      'baseball',
      'soccer',
      'mma',
    ]);
  });

  it('steps by a quarter between 0x and 3x, and puts an odd value on its marks', () => {
    expect(stepMultiplier(1, 0.25)).toBe(1.25);
    expect(stepMultiplier(1, -0.25)).toBe(0.75);
    expect(stepMultiplier(0, -0.25)).toBe(0);
    expect(stepMultiplier(2.5, 1)).toBe(3);
    expect(stepMultiplier(1.1, 0.25)).toBe(1.25);
    expect(stepMultiplier(1.1, -0.25)).toBe(1);
    expect([0, 0.5, 1.25, 3].map(formatMultiplier)).toEqual(['0×', '0.5×', '1.25×', '3×']);
  });

  it('a sport at 1x has no entry', () => {
    const two = withSport({ hockey: 1.5 }, 'baseball', 0);
    expect(two).toEqual({ hockey: 1.5, baseball: 0 });
    expect(withSport(two, 'hockey', 1)).toEqual({ baseball: 0 });
  });

  it('settings from before the multipliers, and damaged ones, are at 1x', () => {
    const old = { ...DEFAULT_SETTINGS } as Partial<Settings>;
    delete old.sportMultipliers;
    delete old.teamMultipliers;
    const now = clampSettings(old as Settings);
    expect(now.sportMultipliers).toEqual({});
    expect(now.teamMultipliers).toEqual([]);
    for (const raw of [null, 3, 'x', [1]]) expect(cleanSports(raw)).toEqual({});
    for (const raw of [null, 3, 'x', { a: 1 }]) expect(cleanTeams(raw)).toEqual([]);
  });

  it('clamps stored numbers and drops what it can’t use, like the core', () => {
    expect(
      cleanSports({ hockey: 9, baseball: -2, soccer: 1, mma: '2', softball: 2, pro_football: Number.NaN }),
    ).toEqual({ hockey: 3, baseball: 0 });
    const rows = cleanTeams([
      team('a'),
      team('a', 'hockey', 0.5),
      team('a', 'baseball', 12),
      team('b', 'softball'),
      team('c', 'hockey', 'x'),
      team(' '),
      null,
      { ...team('d', 'soccer', 1), name: '' },
    ]);
    expect(rows.map((t) => [t.sport, t.id, t.name, t.multiplier])).toEqual([
      ['hockey', 'a', 'Team a', 2],
      ['baseball', 'a', 'Team a', 3],
      ['soccer', 'd', 'D', 1],
    ]);
    const many = Array.from({ length: 60 }, (_, i) => team(`t${i}`));
    expect(cleanTeams(many)).toHaveLength(MAX_TEAM_MULTIPLIERS);
  });

  it('the menu says how many numbers are set', () => {
    expect(multiplierSummary({ sports: {}, teams: [] })).toBe('all 1×');
    expect(
      multiplierSummary({ sports: { hockey: 2 }, teams: cleanTeams([team('a'), team('b', 'hockey', 1)]) }),
    ).toBe('2 set');
  });

  it('the game sheet names it with the other reasons, and never at 1x', () => {
    const b = {
      sportWeight: 1,
      playoff: 1,
      liveness: 1,
      content: 1,
    } as FeatureBreakdown;
    expect(scoreFactors(b)).toEqual({ raises: [], lowers: [] });
    expect(scoreFactors({ ...b, userMultiplier: 1.5 }).raises).toEqual(['Your multiplier']);
    expect(scoreFactors({ ...b, userMultiplier: 0 }).lowers).toEqual(['Your multiplier']);
  });
});
