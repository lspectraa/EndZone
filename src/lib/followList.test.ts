import { beforeEach, describe, expect, it } from 'vitest';
import { game, liveBrk, slotsView, snapshot, tile } from '../test/fixtures';
import type { GameView, TileView, UiSnapshot } from '../types';
import { freeTiles } from './addAtStart';
import { dayEnd } from './dayLists';
import {
  followList,
  followStatus,
  listChoices,
  listLabel,
  listNow,
  makesRoom,
  nextMove,
  refreshList,
  type FollowedList,
  type ListScope,
  type MoveInput,
} from './followList';
import { loadFollowList, saveFollowList } from './livePrefs';

/** Local wall time on a fixed day, so the parts of the day hold in every time zone. */
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();
const NOW = at(18);
const NOW_LIST: ListScope = { list: 'now', sport: 'all', conf: 'all' };
const EVENING: ListScope = { ...NOW_LIST, list: 'evening' };

const live = (id: string, topRank?: number, over: Partial<GameView> = {}) =>
  game(id, { sport: 'hockey', startsAt: at(17), topRank, ...over });
const later = (id: string, topRank?: number, over: Partial<GameView> = {}) =>
  live(id, topRank, { status: 'scheduled', period: 0, startsAt: at(19), ...over });

function board(games: GameView[], tiles: TileView[] = [], over: Partial<UiSnapshot> = {}): UiSnapshot {
  return { ...snapshot(), mode: 'live', now: NOW, games, tiles, featured: null, audioTile: null, ...over };
}
function followed(over: Partial<FollowedList> = {}): FollowedList {
  return { ...followList(NOW_LIST, [], NOW, null), ...over };
}
function input(over: Partial<MoveInput> & Pick<MoveInput, 'follow' | 'snap'>): MoveInput {
  return {
    free: (s, placed) => freeTiles(s.tiles, placed, 4),
    landed: new Map(),
    dropped: new Set(),
    started: new Set(),
    failed: new Set(),
    marked: () => false,
    cap: 4,
    ...over,
  };
}
const move = (m: MoveInput) => {
  const next = nextMove(m);
  return next && { add: next.add?.id ?? null, drop: next.drop?.gameId ?? null };
};

describe('listNow and listLabel', () => {
  it('is the row the Live page shows, chips included', () => {
    const games = [live('nhl', 2), live('nba', 1, { sport: 'basketball' }), later('tonight', 3)];
    expect(listNow(NOW_LIST, games, [], NOW, 6)?.games.map((g) => g.id)).toEqual(['nba', 'nhl']);
    expect(listNow({ ...NOW_LIST, sport: 'hockey' }, games, [], NOW, 6)?.games.map((g) => g.id)).toEqual([
      'nhl',
    ]);
    expect(listNow(NOW_LIST, games, [], NOW, 1)?.games.map((g) => g.id)).toEqual(['nba']);
    expect(listNow({ ...NOW_LIST, list: 'morning' }, games, [], NOW, 6)).toBeNull();
  });

  it('has a favorite team’s game that the cap would leave out, as the row does (ez-078)', () => {
    const mine = live('mine', 9);
    const games = [live('a', 1), live('b', 2), live('c', 3), mine];
    const favorites = [{ id: mine.home.id, name: mine.home.name, abbr: mine.home.abbr, sport: 'hockey' }];
    const others = games.slice(0, 3).map((g) => ({ ...g, home: { ...g.home, id: `${g.id}-home` } }));
    const list = listNow(NOW_LIST, [...others, mine], favorites, NOW, 2);
    expect(list?.games.map((g) => g.id)).toEqual(['a', 'mine']);
    // With a free tile it opens in its turn, like the rest of the list.
    const follow = followed({ games: list!.games.map((g) => g.id) });
    const snap = board([...others, mine], [tile(0, 'a')]);
    expect(move(input({ follow, snap }))).toEqual({ add: 'mine', drop: null });
  });

  it('names the chips that narrow it', () => {
    expect(listLabel(NOW_LIST)).toBe('On now');
    expect(listLabel({ list: 'evening', sport: 'hockey', conf: 'mine' })).toBe(
      'This evening · NHL · My teams',
    );
    expect(listLabel({ list: 'late', sport: 'cfb', conf: 'top25' })).toBe(
      'Late night · NCAA Football · Top 25',
    );
    expect(listLabel({ list: 'tbd', sport: 'all', conf: 'Atlantic' })).toBe('Time TBD · Atlantic');
  });
});

describe('refreshList', () => {
  it('On now is the row as shown', () => {
    const f = followed({ games: ['a', 'b'] });
    const next = refreshList(f, board([live('b'), live('c')]), [live('b'), live('c')], new Set());
    expect(next.games).toEqual(['b', 'c']);
  });

  it('a later part of the day keeps its games once they start, and drops the ones that move away', () => {
    const f = followed({ ...EVENING, games: ['started', 'late', 'moved', 'off', 'unlisted'] });
    const games = [
      live('started'),
      later('late', undefined, { startsAt: at(17, 50) }),
      later('moved', undefined, { startsAt: at(22) }),
      live('off', undefined, { status: 'postponed' }),
      later('new'),
    ];
    const next = refreshList(f, board(games), [games[4]!], new Set());
    expect(next.games).toEqual(['new', 'started', 'late', 'unlisted']);
  });

  it('a pinned or kept tile becomes the user’s', () => {
    const f = followed({ games: ['a', 'b', 'c', 'd'], opened: ['a', 'b', 'c', 'd'] });
    const games = ['a', 'b', 'c', 'd'].map((id) => live(id));
    const s = board(
      games,
      [tile(0, 'a', { pinned: true }), tile(1, 'b', { kept: true }), tile(2, 'c'), tile(3, 'd')],
      { slots: slotsView([4, 3, 2, 1], [0, 1, 2, 3], { pins: [2] }) },
    );
    expect(refreshList(f, s, games, new Set()).opened).toEqual(['d']);
  });

  it('a game that left its tile while on was closed by the user; a final was not', () => {
    const f = followed({ games: ['a', 'mine'], opened: ['a', 'b'] });
    const games = [live('a'), live('mine'), live('b', undefined, { status: 'final' })];
    const next = refreshList(f, board(games), games.slice(0, 2), new Set(['a', 'b', 'mine']));
    expect(next.opened).toEqual([]);
    expect(next.off).toEqual(['a', 'mine']);
  });

  it('after a reload, a game not on a tile yet is still the list’s', () => {
    const f = followed({ games: ['a'], opened: ['a'] });
    expect(refreshList(f, board([live('a')]), [live('a')], new Set())).toBe(f);
  });

  it('after a switch, a game on both lists carries over', () => {
    const before = followed({ games: ['a', 'b'], opened: ['a', 'b'] });
    const f = followList({ ...NOW_LIST, sport: 'hockey' }, [live('b')], NOW, before);
    expect(f.left).toEqual(['a', 'b']);
    const s = board([live('a'), live('b')], [tile(0, 'a'), tile(1, 'b')]);
    expect(refreshList(f, s, [live('b')], new Set())).toMatchObject({ opened: ['b'], left: ['a'] });
  });
});

describe('nextMove', () => {
  const four = ['a', 'b', 'c', 'd'].map((id, i) => live(id, i + 1));
  const onTiles = four.map((g, i) => tile(i, g.id, { featured: i === 0 }));

  it('opens the games that are on, best first, and not the ones to come', () => {
    const f = followed({ games: ['later', 'b', 'a'] });
    const s = board([later('later', 1), live('b', 3), live('a', 2)]);
    expect(move(input({ follow: f, snap: s }))).toEqual({ add: 'a', drop: null });
    expect(move(input({ follow: f, snap: s, landed: new Map([['a', 0]]) }))).toEqual({
      add: 'b',
      drop: null,
    });
    expect(move(input({ follow: f, snap: s, failed: new Set(['a']) }))).toEqual({ add: 'b', drop: null });
  });

  it('opens an NFL game ahead of a higher-ranked game from another league', () => {
    const f = followed({ games: ['nba', 'nfl'] });
    const s = board([live('nba', 1, { sport: 'basketball' }), live('nfl', 4, { sport: 'pro_football' })]);
    expect(move(input({ follow: f, snap: s }))).toEqual({ add: 'nfl', drop: null });
    expect(move(input({ follow: f, snap: s, landed: new Map([['nfl', 0]]) }))).toEqual({
      add: 'nba',
      drop: null,
    });
  });

  it('leaves out games already on a tile, closed by the user, or not on the list', () => {
    const f = followed({ games: ['a', 'b'], off: ['b'] });
    const s = board([live('a', 1), live('b', 2), live('c', 3)], [tile(0, 'a')]);
    expect(nextMove(input({ follow: f, snap: s }))).toBeNull();
  });

  it('waits until the screens are known', () => {
    const f = followed({ games: ['a'] });
    expect(nextMove(input({ follow: f, snap: board([live('a')]), free: () => null }))).toBeNull();
  });

  it('fills as many tiles as the row shows; a game that starts may use another free tile', () => {
    const f = followed({ games: ['a', 'b', 'c'], opened: ['a', 'b'] });
    const s = board(four, onTiles.slice(0, 2));
    expect(nextMove(input({ follow: f, snap: s, cap: 2 }))).toBeNull();
    expect(move(input({ follow: f, snap: s, cap: 2, started: new Set(['c']) }))).toEqual({
      add: 'c',
      drop: null,
    });
  });

  describe('with every tile in use', () => {
    const f = followed({ games: ['a', 'b', 'c', 'd', 'new'], opened: ['a', 'b', 'c', 'd'] });
    const started = new Set(['new']);
    const full = (rank: number, tiles = onTiles, over: Partial<UiSnapshot> = {}) =>
      board([...four, live('new', rank)], tiles, { featured: 0, audioTile: 0, ...over });

    it('a game that starts takes the lowest-ranked list tile it outranks', () => {
      expect(move(input({ follow: f, snap: full(2.5), started }))).toEqual({ add: 'new', drop: 'd' });
      expect(nextMove(input({ follow: f, snap: full(9), started }))).toBeNull();
    });

    it('a newly started NFL game bumps a non-NFL game even with a worse topRank', () => {
      const tiles = [
        tile(0, 'nfl-on', { featured: true }),
        tile(1, 'nba-a'),
        tile(2, 'nba-b'),
        tile(3, 'nba-c'),
      ];
      const games = [
        live('nfl-on', 2, { sport: 'pro_football' }),
        live('nba-a', 1, { sport: 'basketball' }),
        live('nba-b', 3, { sport: 'basketball' }),
        live('nba-c', 4, { sport: 'basketball' }),
        live('nfl-new', 9, { sport: 'pro_football' }),
      ];
      const follow = followed({
        games: ['nfl-on', 'nba-a', 'nba-b', 'nba-c', 'nfl-new'],
        opened: ['nfl-on', 'nba-a', 'nba-b', 'nba-c'],
      });
      const s = board(games, tiles, { featured: 0, audioTile: 0 });
      expect(move(input({ follow, snap: s, started: new Set(['nfl-new']) }))).toEqual({
        add: 'nfl-new',
        drop: 'nba-c',
      });
    });

    it('a newly started non-NFL game does not bump an NFL game with a worse topRank', () => {
      const tiles = [
        tile(0, 'nba-on', { featured: true }),
        tile(1, 'nfl-a'),
        tile(2, 'nfl-b'),
        tile(3, 'nfl-c'),
      ];
      const games = [
        live('nba-on', 1, { sport: 'basketball' }),
        live('nfl-a', 5, { sport: 'pro_football' }),
        live('nfl-b', 6, { sport: 'pro_football' }),
        live('nfl-c', 7, { sport: 'pro_football' }),
        live('nba-new', 2, { sport: 'basketball' }),
      ];
      const follow = followed({
        games: ['nba-on', 'nfl-a', 'nfl-b', 'nfl-c', 'nba-new'],
        opened: ['nba-on', 'nfl-a', 'nfl-b', 'nfl-c'],
      });
      const s = board(games, tiles, { featured: 0, audioTile: 0 });
      expect(nextMove(input({ follow, snap: s, started: new Set(['nba-new']) }))).toBeNull();
    });

    it('a change of rank alone never closes a game', () => {
      expect(nextMove(input({ follow: f, snap: full(0) }))).toBeNull();
    });

    it('never the main game, the one being heard, a final, or a tile the list did not open', () => {
      const s = full(0, onTiles, { featured: 3, audioTile: 2 });
      expect(move(input({ follow: f, snap: s, started }))).toEqual({ add: 'new', drop: 'b' });
      const ended = onTiles.map((t) =>
        t.index === 1 ? { ...t, brk: { ...liveBrk, state: 'final' as const } } : t,
      );
      expect(
        move(input({ follow: f, snap: full(0, ended, { featured: 3, audioTile: 2 }), started })),
      ).toEqual({ add: 'new', drop: 'a' });
      expect(nextMove(input({ follow: { ...f, opened: [] }, snap: s, started }))).toBeNull();
    });

    it('a postponed game gives up its tile to any list game', () => {
      const games = four.map((g) => (g.id === 'b' ? { ...g, status: 'postponed' as const } : g));
      const s = board([...games, live('new', 9)], onTiles, { featured: 0, audioTile: 0 });
      expect(move(input({ follow: f, snap: s }))).toEqual({ add: 'new', drop: 'b' });
    });

    it('after a switch, tiles of the list before go to any game of the new one', () => {
      const next = followed({ games: ['new'], left: ['b', 'c'] });
      expect(move(input({ follow: next, snap: full(9) }))).toEqual({ add: 'new', drop: 'c' });
    });

    it('a tile that would leave the layout full anyway stays', () => {
      const s = full(1);
      const free: MoveInput['free'] = (x, placed) => freeTiles(x.tiles, placed, 3);
      expect(nextMove(input({ follow: f, snap: s, started, free }))).toBeNull();
    });

    it('with more games on than the layout has tiles, those of the list before go until there is room', () => {
      const free: MoveInput['free'] = (x, placed) => freeTiles(x.tiles, placed, 3);
      const next = followed({ games: ['new'], left: ['b', 'c', 'd'] });
      expect(move(input({ follow: next, snap: full(9), free }))).toEqual({ add: null, drop: 'd' });
      // Then the board is just full, and the new game takes a tile as usual.
      const then = input({ follow: next, snap: full(9), free, dropped: new Set(['d']) });
      expect(move(then)).toEqual({ add: 'new', drop: 'c' });
      // Not when that would free nothing, nor with no game to open.
      expect(nextMove(input({ follow: { ...next, left: ['d'] }, snap: full(9), free }))).toBeNull();
      expect(nextMove(input({ follow: { ...next, games: [] }, snap: full(9), free }))).toBeNull();
    });
  });

  describe('beside Add at game start (ez-020)', () => {
    const marked = (g: GameView) => g.id === 'mark';
    const due = later('mark', 9, { startsAt: at(17, 59) });

    it('leaves a marked game to it, and keeps a tile free once it is due', () => {
      const f = followed({ games: ['a', 'b', 'c', 'd', 'mark'], opened: ['a', 'b', 'c'] });
      const s = board([...four, due], onTiles.slice(0, 3));
      expect(nextMove(input({ follow: f, snap: s, marked }))).toBeNull();
      expect(move(input({ follow: f, snap: s }))).toEqual({ add: 'd', drop: null });
    });

    it('gives up a list tile for it when every tile is in use, and says so', () => {
      const f = followed({ games: ['a', 'b', 'c', 'd'], opened: ['b', 'c'] });
      const m = input({ follow: f, snap: board([...four, due], onTiles), marked });
      expect(move(m)).toEqual({ add: null, drop: 'c' });
      expect(makesRoom(m)).toBe(true);
      const dropped = { ...m, follow: { ...f, opened: ['b'] }, dropped: new Set(['c']) };
      expect(nextMove(dropped)).toBeNull();
      expect(makesRoom(dropped)).toBe(true);
      expect(makesRoom({ ...m, follow: { ...f, opened: [] } })).toBe(false);
      expect(makesRoom({ ...m, marked: () => false })).toBe(false);
    });
  });
});

describe('followStatus', () => {
  const status = (f: FollowedList, s: UiSnapshot, noStream: string[] = [], opening = false) =>
    followStatus(f, s, noStream, opening, NOW).replace(/\u202f/g, ' ');
  const seven = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
    .format(at(19))
    .replace(/\u202f/g, ' ');

  it('counts the games that are on, and says why one is not', () => {
    const f = followed({ games: ['a', 'b', 'c', 'x'], off: ['x'] });
    const s = board([live('a'), live('b'), live('c'), live('x')], [tile(0, 'a')]);
    expect(status(f, s, ['b'])).toBe('1 of 3 games on · no stream for 1 · 1 waiting for a tile');
    expect(status(f, s, [], true)).toBe('1 of 3 games on · 2 opening');
    const all = board([live('a'), later('b')], [tile(0, 'a')]);
    expect(status(followed({ ...EVENING, games: ['a', 'b'] }), all)).toBe(`1 game on · next ${seven}`);
  });

  it('says when nothing is on', () => {
    expect(status(followed({ ...EVENING, games: ['b'] }), board([later('b')]))).toBe(
      `None on yet · next ${seven}`,
    );
    expect(status(followed(), board([]))).toBe('None on right now · new games open as they start');
    expect(status(followed(EVENING), board([]))).toBe('No games left on this list');
    const tbd = later('b', undefined, { startsAt: null });
    expect(status(followed({ list: 'tbd', games: ['b'] }), board([tbd]))).toBe(
      'None on yet · start times to be set',
    );
  });
});

describe('listChoices', () => {
  it('offers the day’s lists over every sport, and a followed list that is not one of them', () => {
    const games = [live('a'), later('b')];
    const labels = (followedScope: ListScope | null) =>
      listChoices(games, NOW, 6, followedScope).map((c) => c.label);
    expect(labels(null)).toEqual(['On now', 'This evening']);
    expect(labels(EVENING)).toEqual(['On now', 'This evening']);
    expect(labels({ ...NOW_LIST, sport: 'hockey' })).toEqual(['On now · NHL', 'On now', 'This evening']);
  });

  it('counts a list as the row does when it holds more favorites than the cap (ez-078)', () => {
    const games = ['a', 'b', 'c', 'd'].map((id) => {
      const g = live(id);
      return { ...g, away: { ...g.away, id } };
    });
    const favorites = ['a', 'c', 'd'].map((id) => ({ id, name: id, abbr: id, sport: 'hockey' }));
    expect(listChoices(games, NOW, 2, null).map((c) => c.detail)).toEqual(['2 of 4 games']);
    expect(listChoices(games, NOW, 2, null, favorites).map((c) => c.detail)).toEqual(['3 of 4 games']);
  });
});

describe('the saved list', () => {
  beforeEach(() => localStorage.clear());

  it('comes back after a reload', () => {
    const f = followed({ games: ['a', 'b'], opened: ['a'], off: ['b'] });
    expect(f.until).toBe(dayEnd(NOW));
    saveFollowList(f);
    expect(loadFollowList()).toEqual(f);
    saveFollowList(null);
    expect(localStorage.getItem('endzone.live.followList')).toBeNull();
    expect(loadFollowList()).toBeNull();
  });

  it.each([
    'nope',
    '[]',
    '{"list":"brunch","sport":"all","until":1}',
    '{"list":"now","sport":"curling","until":1}',
    '{"list":"now","sport":"all"}',
  ])('ignores a damaged value: %s', (raw) => {
    localStorage.setItem('endzone.live.followList', raw);
    expect(loadFollowList()).toBeNull();
  });

  it('drops damaged parts', () => {
    localStorage.setItem(
      'endzone.live.followList',
      '{"list":"now","sport":"all","until":5,"games":["a",3,"a"],"off":7}',
    );
    expect(loadFollowList()).toEqual({
      list: 'now',
      sport: 'all',
      conf: 'all',
      until: 5,
      games: ['a'],
      opened: [],
      left: [],
      off: [],
    });
  });
});
