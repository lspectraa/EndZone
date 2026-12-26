import { describe, expect, it } from 'vitest';
import { game, pflCard, ufcCard } from '../test/fixtures';
import type { RosterTeam } from '../types';
import { teamsForFavorites, teamsFromGames, visibleFavoriteTeams, type FavoriteTeam } from './favorites';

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

  it('offers every fighter on the cards under MMA, and no one who is not announced', () => {
    const [mma, ...rest] = teamsFromGames([ufcCard('round'), pflCard()]);
    expect(rest).toEqual([]);
    expect([mma!.sportId, mma!.teams.length]).toEqual(['mma', 27]);
    expect(mma!.teams[0]).toMatchObject({
      id: 'ash-whitlock',
      name: 'Ash Whitlock',
      abbr: 'Whitlock',
      sport: 'mma',
    });
    expect(mma!.teams.some((t) => t.name === 'TBD')).toBe(false);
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

  it('finds Miami and Ohio schools when the search adds a state tag', () => {
    const teams: FavoriteTeam[] = [
      { id: 'mia', name: 'Miami Hurricanes', abbr: 'MIA', sport: 'college_football' },
      { id: 'moh', name: 'Miami (OH) RedHawks', abbr: 'M-OH', sport: 'college_football' },
      { id: 'ohio', name: 'Ohio Bobcats', abbr: 'OHIO', sport: 'college_football' },
      { id: 'osu', name: 'Ohio State Buckeyes', abbr: 'OSU', sport: 'college_football' },
    ];
    const onSlate = new Set<string>();
    const saved: FavoriteTeam[] = [];
    expect(visibleFavoriteTeams(teams, saved, onSlate, 'miami fl').map((t) => t.id)).toEqual(['mia']);
    expect(visibleFavoriteTeams(teams, saved, onSlate, 'miami (fl)').map((t) => t.id)).toEqual(['mia']);
    expect(visibleFavoriteTeams(teams, saved, onSlate, 'miami oh').map((t) => t.id)).toEqual(['moh']);
    expect(visibleFavoriteTeams(teams, saved, onSlate, 'ohio').map((t) => t.id)).toEqual([
      'moh',
      'ohio',
      'osu',
    ]);
    const withPros: FavoriteTeam[] = [
      ...teams,
      { id: 'mia-nfl', name: 'Miami Dolphins', abbr: 'MIA', sport: 'pro_football' },
    ];
    expect(visibleFavoriteTeams(withPros, saved, onSlate, 'miami fl').map((t) => t.id)).toEqual(['mia']);
  });
});
