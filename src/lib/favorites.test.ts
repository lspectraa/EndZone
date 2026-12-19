import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import type { RosterTeam } from '../types';
import { teamsForFavorites, visibleFavoriteTeams, type FavoriteTeam } from './favorites';

const redMesa: RosterTeam = {
  id: 'rmc',
  name: 'Red Mesa',
  abbr: 'RMC',
  sport: 'college_football',
  color: '#8d3b2f',
};

describe('favorites roster', () => {
  it('keeps a team that has no game on the slate', () => {
    const groups = teamsForFavorites([game('g1')], [redMesa]);
    const college = groups.find((g) => g.sportId === 'college_football');
    expect(college?.teams.map((t) => t.id)).toEqual(['cwt', 'iws', 'rmc']);
  });

  it('does not list the same team twice when they are also playing', () => {
    const groups = teamsForFavorites(
      [game('g1', { away: { id: 'rmc', abbr: 'RMC', name: 'Red Mesa', color: '#8d3b2f', rank: null } })],
      [redMesa],
    );
    const college = groups.find((g) => g.sportId === 'college_football');
    expect(college?.teams.filter((t) => t.id === 'rmc')).toHaveLength(1);
  });

  it('hides off-day teams in a long list until a search', () => {
    const teams: FavoriteTeam[] = Array.from({ length: 50 }, (_, i) => ({
      id: `t${i}`,
      name: `School ${i}`,
      abbr: `S${i}`,
      sport: 'college_football',
    }));
    teams.push({ id: 'rmc', name: 'Red Mesa', abbr: 'RMC', sport: 'college_football' });
    const onSlate = new Set(['college_football:t0']);
    const saved: FavoriteTeam[] = [];
    const idle = visibleFavoriteTeams(teams, saved, onSlate, '');
    expect(idle.map((t) => t.id)).toEqual(['t0']);
    const found = visibleFavoriteTeams(teams, saved, onSlate, 'mesa');
    expect(found.map((t) => t.id)).toEqual(['rmc']);
  });
});
