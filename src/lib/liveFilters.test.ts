import { describe, expect, it } from 'vitest';
import { game, ufcCard } from '../test/fixtures';
import type { GameView } from '../types';
import {
  confChips,
  filterGames,
  groupGames,
  heroPool,
  isFavoriteGame,
  matchesGameSearch,
  searchGames,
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

describe('live game search', () => {
  const bowl = game('bowl', {
    status: 'scheduled',
    note: 'Rose Bowl',
    league: 'NCAA Football',
    away: { id: 'cwt', abbr: 'CWT', name: 'Coldwater Tech', color: '#36b3a8', rank: 9, shortName: 'Coldwater' },
  });
  const nfl = game('nfl', { sport: 'pro_football', league: 'NFL', status: 'final' });
  const card = ufcCard('round');

  it('matches team name, school, abbreviation, league, sport, and event words', () => {
    expect(matchesGameSearch(bowl, 'Coldwater')).toBe(true);
    expect(matchesGameSearch(bowl, 'CWT')).toBe(true);
    expect(matchesGameSearch(bowl, 'Ironwood')).toBe(true);
    expect(matchesGameSearch(bowl, 'bowl')).toBe(true);
    expect(matchesGameSearch(nfl, 'NFL')).toBe(true);
    expect(matchesGameSearch(card, 'UFC')).toBe(true);
    expect(matchesGameSearch(bowl, 'hockey')).toBe(false);
  });

  it('keeps live, upcoming, final games and fight cards that match, and drops the rest', () => {
    const slateNow = [bowl, nfl, card, game('live')];
    expect(searchGames(slateNow, 'Coldwater').map((g) => g.id)).toEqual(['bowl', 'nfl', 'live']);
    expect(searchGames(slateNow, 'UFC').map((g) => g.id)).toEqual([card.id]);
    expect(searchGames(slateNow, '  ')).toHaveLength(4);
    expect(searchGames(slateNow, 'zzzz')).toEqual([]);
  });
});
