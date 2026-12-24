import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { markFor, newsArtFrom, teamsFor, teamText } from './newsArtStore';

describe('news art store', () => {
  const board = {
    games: [
      game('g1', {
        sport: 'hockey',
        home: {
          id: '7',
          abbr: 'LKS',
          name: 'Lakeshire',
          color: '#123456',
          rank: null,
          alternateColor: '#abcdef',
        },
        away: { id: '8', abbr: 'EMB', name: 'Ember', color: '#654321', rank: null },
      }),
    ],
    newsTeams: [
      { id: '7', name: 'Lakeshire', abbr: 'LKS', sport: 'hockey' as const, color: '#000000' },
      { id: '7', name: 'Red Mesa', abbr: 'RMC', sport: 'college_football' as const, color: '#8d3b2f' },
    ],
    leagueMarks: [
      { sport: 'hockey' as const, label: 'ICL', name: 'Ice Club League', logo: null, logoDark: null },
    ],
  };

  it('finds teams by sport and id, the board ahead of the starred lists', () => {
    const data = newsArtFrom(board);
    const [hockey] = teamsFor(data, ['7'], 'hockey');
    expect(hockey?.abbr).toBe('LKS');
    expect(hockey?.alternateColor).toBe('#abcdef');
    const [college] = teamsFor(data, ['7'], 'college_football');
    expect(college?.abbr).toBe('RMC');
    expect(teamsFor(data, ['8', '7'], 'hockey').map((t) => t.abbr)).toEqual(['EMB', 'LKS']);
  });

  it('leaves out a team it cannot find, and never borrows another sport’s team', () => {
    const data = newsArtFrom(board);
    expect(teamsFor(data, ['8'], 'baseball')).toEqual([]);
    expect(teamsFor(data, ['nope'], 'hockey')).toEqual([]);
    // A story with no sport takes the first team seen with that id.
    expect(teamsFor(data, ['8'], null).map((t) => t.abbr)).toEqual(['EMB']);
  });

  it('names a team by its abbreviation; a number it cannot find has no name (ez-025)', () => {
    const data = newsArtFrom(board);
    expect(teamText(data, '7', 'hockey')).toBe('LKS');
    expect(teamText(data, '7', 'college_football')).toBe('RMC');
    expect(teamText(data, '7', 'baseball')).toBeNull();
    expect(teamText(data, 'Cedar', 'baseball')).toBe('Cedar');
  });

  it('gives each sport its league mark', () => {
    const data = newsArtFrom(board);
    expect(markFor(data, 'hockey')?.label).toBe('ICL');
    expect(markFor(data, 'baseball')).toBeNull();
    expect(markFor(data, null)).toBeNull();
  });

  it('keeps the same lookup while nothing it uses changes', () => {
    const empty = newsArtFrom(null);
    expect(empty.byId.size).toBe(0);
    expect(newsArtFrom({ games: [] }).sig).toBe('');
  });
});
