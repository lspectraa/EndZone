import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { kickoffLabel } from './format';
import { capGroup, groupBy, groupControlLabel } from './groupGames';

const NOW = Date.parse('2026-12-06T18:00:00Z');
const laterAt = NOW + 2 * 60 * 60 * 1000;

describe('groupBy', () => {
  const fav = [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }];
  const list = [
    game('live'),
    game('later', { status: 'scheduled', startsAt: laterAt }),
    game('done', { status: 'final' }),
    game('star', { status: 'scheduled', startsAt: laterAt }),
  ];

  it('groups by status, conference and start time', () => {
    const status = groupBy(list, 'status', { mineFirst: false, sport: 'all', favorites: [], now: NOW });
    expect(status.map((g) => g.title)).toEqual(['Live now', 'Later', 'Final']);

    const lakes = {
      ...list[0]!,
      away: { ...list[0]!.away, conference: 'Lakes' },
      home: { ...list[0]!.home, conference: 'Lakes' },
    };
    const conf = groupBy([lakes, list[1]!], 'conf', {
      mineFirst: false,
      sport: 'cfb',
      favorites: [],
      now: NOW,
    });
    expect(conf.map((g) => g.title)).toEqual(['Lakes', 'College']);

    const byTime = groupBy(list, 'time', { mineFirst: false, sport: 'all', favorites: [], now: NOW });
    expect(byTime.map((g) => g.title)).toEqual(['Already started', kickoffLabel(laterAt, NOW), 'Final']);
  });

  it('lifts favorites into Your teams and out of the other groups', () => {
    const other = game('other', {
      away: { id: 'oth', abbr: 'OTH', name: 'Other', color: '#111', rank: null },
      home: { id: 'ot2', abbr: 'OT2', name: 'Other 2', color: '#222', rank: null },
    });
    const groups = groupBy([game('live'), other], 'status', {
      mineFirst: true,
      sport: 'all',
      favorites: fav,
      now: NOW,
    });
    expect(groups.map((g) => [g.title, g.games.map((x) => x.id)])).toEqual([
      ['★ Your teams', ['live']],
      ['Live now', ['other']],
    ]);
  });

  it('caps a group until it is expanded', () => {
    const many = Array.from({ length: 10 }, (_, i) => game(`g${i}`));
    expect(capGroup(many, 8, false).rest).toBe(2);
    expect(capGroup(many, 8, false).shown).toHaveLength(8);
    expect(capGroup(many, 8, true).rest).toBe(0);
  });

  it('calls the control Conference only when a conference is present', () => {
    expect(groupControlLabel([game('a')])).toBe('League');
    const named = game('b');
    named.home = { ...named.home, conference: 'Lakes' };
    expect(groupControlLabel([named])).toBe('Conference');
  });
});
