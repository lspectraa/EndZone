import { describe, expect, it } from 'vitest';
import { game, ufcCard } from '../test/fixtures';
import type { GameView } from '../types';
import {
  confChips,
  filterGames,
  groupGames,
  heroPool,
  isFavoriteGame,
  slate,
  statusCounts,
  withStatus,
} from './liveFilters';

const NOW = Date.parse('2026-12-06T18:00:00Z');

function conf(g: GameView, name: string): GameView {
  return { ...g, away: { ...g.away, conference: name }, home: { ...g.home, conference: name } };
}

const games = [
  game('a'),
  game('b', { status: 'halftime' }),
  game('c', { status: 'scheduled' }),
  game('d', { status: 'final' }),
  game('e', { status: 'postponed' }),
  game('f', { status: 'delayed' }),
];

describe('games lists', () => {
  it('groups live, paused, later and final in feed order', () => {
    const g = groupGames(games);
    expect(g.live.map((x) => x.id)).toEqual(['a']);
    expect(g.paused.map((x) => x.id)).toEqual(['b', 'f']);
    expect(g.later.map((x) => x.id)).toEqual(['c']);
    expect(g.final.map((x) => x.id)).toEqual(['d', 'e']);
  });

  it('filters by chip', () => {
    const ids = (f: Parameters<typeof filterGames>[1]) =>
      filterGames(games, f, (g) => g.id === 'c').map((x) => x.id);
    expect(ids('all')).toHaveLength(6);
    expect(ids('live')).toEqual(['a', 'b', 'f']);
    expect(ids('later')).toEqual(['c']);
    expect(ids('final')).toEqual(['d', 'e']);
    expect(ids('fav')).toEqual(['c']);
  });

  it('favorites match the board id like the desktop, plus teams saved without a sport', () => {
    const cfb = game('x');
    const pro = game('y', { sport: 'pro_football' });
    const fav = (sport: string) => [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport }];
    expect(isFavoriteGame(cfb, fav('college_football'))).toBe(true);
    expect(isFavoriteGame(cfb, fav(''))).toBe(true);
    expect(isFavoriteGame(cfb, fav('pro_football'))).toBe(false);
    expect(isFavoriteGame(pro, fav('pro_football'))).toBe(true);
    expect(isFavoriteGame(pro, [{ id: 'nope', name: 'Nope', abbr: 'NOP', sport: '' }])).toBe(false);
  });

  it('a card is a starred fighter’s wherever on it they are', () => {
    const star = (id: string, sport = 'mma') => [{ id, name: id, abbr: id, sport }];
    expect(isFavoriteGame(ufcCard('round'), star('rio-alder'))).toBe(true);
    expect(isFavoriteGame(ufcCard('round'), star('owen-radcliffe'))).toBe(true);
    expect(isFavoriteGame(ufcCard('round'), star('owen-radcliffe', 'hockey'))).toBe(false);
    expect(isFavoriteGame(ufcCard('round'), star('dorian-vance'))).toBe(false);
  });
});

describe('live slate', () => {
  const fav = [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }];
  const board = [
    conf(game('lakes'), 'Lakes'),
    conf(game('ridge', { status: 'final' }), 'Ridge'),
    game('ranked', { away: { ...game('z').away, id: 'oth', rank: 3 } }),
    game('pro', { sport: 'pro_football' }),
    game('mine'),
  ];

  it('hero ignores status when the flag is off, and sport and conference still apply', () => {
    const filters = { sport: 'cfb' as const, status: 'live' as const, conf: 'all' };
    const pool = heroPool(board, filters, fav, NOW).map((g) => g.id);
    expect(pool).toEqual(['lakes', 'ridge', 'ranked', 'mine']);
    expect(heroPool(board, { ...filters, conf: 'Lakes' }, fav, NOW).map((g) => g.id)).toEqual(['lakes']);
  });

  it('hero, channels and games share one slate', () => {
    const base = slate(board, { sport: 'all', status: 'final', conf: 'all' }, fav, NOW);
    expect(base.map((g) => g.id)).toEqual(['lakes', 'ridge', 'ranked', 'pro', 'mine']);
    expect(withStatus(base, 'final').map((g) => g.id)).toEqual(['ridge']);
    expect(statusCounts(base)).toMatchObject({ all: 5, live: 4, final: 1 });
  });

  it('conference chips follow the feed, with All, Top 25 and Mine', () => {
    expect(confChips(board, 'all')).toEqual(['all', 'top25', 'Lakes', 'Ridge', 'mine']);
    expect(confChips([game('plain')], 'cfb')).toEqual(['all', 'top25', 'mine']);
  });
});
