import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import type { GameStatus, GameView, Sport } from '../types';
import { dayListCount, dayLists, dayWindow } from './dayLists';

/** Local time on Wed Dec 23, 2026 (day 23), or the day given. */
const at = (hour: number, minute = 0, day = 23) => new Date(2026, 11, day, hour, minute).getTime();
const NOON = at(12);
const CAP = 6;

const soon = (id: string, startsAt: number | null, over: Partial<GameView> = {}): GameView =>
  game(id, { status: 'scheduled', period: 0, awayScore: 0, homeScore: 0, startsAt, ...over });
const on = (id: string, over: Partial<GameView> = {}): GameView => game(id, { startsAt: at(11), ...over });

/** The lists as `{ window: ids }`, in the order they are shown. */
const ids = (games: GameView[], now = NOON, cap = CAP) =>
  dayLists(games, now, cap).map((l) => [l.id, l.games.map((g) => g.id)]);

describe('dayWindow: which part of the day', () => {
  it.each([
    ['6:00 AM', at(6), 'morning'],
    ['11:59 AM', at(11, 59), 'morning'],
    ['12:00 PM', at(12), 'afternoon'],
    ['4:59 PM', at(16, 59), 'afternoon'],
    ['5:00 PM', at(17), 'evening'],
    ['8:59 PM', at(20, 59), 'evening'],
    ['9:00 PM', at(21), 'late'],
    ['11:59 PM', at(23, 59), 'late'],
    ['12:30 AM, past midnight', at(0, 30, 24), 'late'],
    ['5:59 AM the next day', at(5, 59, 24), 'late'],
  ])('a game at %s', (_, startsAt, want) => {
    expect(dayWindow(soon('g', startsAt), at(6))).toBe(want);
  });

  it('ends the day at 6:00 AM: a game from then on is tomorrow’s', () => {
    expect(dayWindow(soon('g', at(6, 0, 24)), NOON)).toBeNull();
    expect(dayWindow(soon('nfl', at(18, 0, 26), { sport: 'pro_football' }), NOON)).toBeNull();
  });

  it('is still the night before until 6:00 AM', () => {
    const late = soon('late', at(1, 30, 24));
    const noon = soon('noon', at(12, 0, 24));
    expect(dayWindow(late, at(0, 15, 24))).toBe('late');
    expect(dayWindow(noon, at(0, 15, 24))).toBeNull();
    expect(dayWindow(noon, at(5, 59, 24))).toBeNull();
    expect(dayWindow(noon, at(6, 0, 24))).toBe('afternoon');
  });

  it.each<GameStatus>(['in_progress', 'halftime', 'intermission', 'delayed'])('%s is on now', (status) => {
    expect(dayWindow(on('g', { status }), NOON)).toBe('now');
  });

  it('a game still going after midnight is on now', () => {
    expect(dayWindow(on('g', { startsAt: at(21, 30) }), at(0, 40, 24))).toBe('now');
  });

  it('a late start counts in the part of the day it is now', () => {
    const g = soon('g', at(16, 55));
    expect(dayWindow(g, at(16, 50))).toBe('afternoon');
    expect(dayWindow(g, at(17, 5))).toBe('evening');
  });

  it.each<Sport>(['basketball', 'college_basketball', 'hockey', 'baseball', 'soccer'])(
    '%s with no start time has its own part: its board is one day',
    (sport) => {
      expect(dayWindow(soon('g', null, { sport }), NOON)).toBe('tbd');
    },
  );

  it.each<Sport | undefined>(['college_football', 'pro_football', undefined])(
    '%s with no start time is left out: its board is a week, so it may be another day',
    (sport) => {
      expect(dayWindow(soon('g', null, { sport }), NOON)).toBeNull();
      expect(dayWindow(on('g', { startsAt: null, sport }), NOON)).toBe('now');
    },
  );

  it('lists no final, no postponed or canceled game, and none its scoreboard dropped', () => {
    expect(dayWindow(on('g', { status: 'final', topRank: 1 }), NOON)).toBeNull();
    expect(dayWindow(soon('g', at(19), { status: 'postponed' }), NOON)).toBeNull();
    expect(dayWindow(on('g', { offBoard: true, topRank: 1 }), NOON)).toBeNull();
    expect(dayWindow(soon('g', at(19), { offBoard: true }), NOON)).toBeNull();
  });
});

describe('dayLists', () => {
  it('lists the parts of the day in time order and leaves out the empty ones', () => {
    const games = [
      soon('tbd', null, { sport: 'soccer' }),
      soon('late', at(22)),
      soon('evening', at(19)),
      on('live'),
      soon('morning', at(11)),
      soon('afternoon', at(14)),
    ];
    expect(ids(games, at(10))).toEqual([
      ['now', ['live']],
      ['morning', ['morning']],
      ['afternoon', ['afternoon']],
      ['evening', ['evening']],
      ['late', ['late']],
      ['tbd', ['tbd']],
    ]);
    expect(ids([soon('late', at(22)), on('live')])).toEqual([
      ['now', ['live']],
      ['late', ['late']],
    ]);
  });

  it('is empty with no games, and when everything is over', () => {
    expect(dayLists([], NOON, CAP)).toEqual([]);
    expect(ids([on('a', { status: 'final', topRank: 1 }), on('b', { status: 'postponed' })])).toEqual([]);
  });

  it('keeps the core’s order in each list, whatever the start time or the score', () => {
    const games = [
      soon('e3', at(17), { topRank: 9 }),
      soon('e1', at(20), { topRank: 2 }),
      on('rout', { topRank: 1, awayScore: 45, homeScore: 0 }),
      on('close', { topRank: 4, awayScore: 20, homeScore: 20 }),
      soon('e2', at(19), { topRank: 5 }),
    ];
    expect(ids(games)).toEqual([
      ['now', ['rout', 'close']],
      ['evening', ['e1', 'e2', 'e3']],
    ]);
  });

  it('puts games with no place after the placed ones, by start time and then id', () => {
    const games = [
      soon('z', at(18)),
      soon('late-start', at(20)),
      soon('a', at(18)),
      soon('placed', at(20, 30), { topRank: 50 }),
      soon('null-place', at(17), { topRank: null }),
    ];
    const want = [['evening', ['placed', 'null-place', 'a', 'z', 'late-start']]];
    expect(ids(games)).toEqual(want);
    expect(ids([...games].reverse())).toEqual(want);
  });

  it('with no places at all (the browser preview) the order is start time, then id', () => {
    const games = [on('c', { startsAt: null }), on('b'), on('a'), on('first', { startsAt: at(10) })];
    expect(ids(games)).toEqual([['now', ['first', 'a', 'b', 'c']]]);
  });

  it('caps each list and says how many there were', () => {
    const games = Array.from({ length: 5 }, (_, i) => soon(`g${i}`, at(19), { topRank: 5 - i }));
    const [evening] = dayLists(games, NOON, 3);
    expect(evening!.games.map((g) => g.id)).toEqual(['g4', 'g3', 'g2']);
    expect(dayListCount(evening!)).toBe('3 of 5 games');
    expect(dayListCount(dayLists(games, NOON, 5)[0]!)).toBe('5 games');
    expect(dayListCount(dayLists(games.slice(0, 1), NOON, 5)[0]!)).toBe('1 game');
  });

  it('lists a repeated game once, in the best place it has', () => {
    const games = [
      soon('g', at(19)),
      soon('other', at(19), { topRank: 2 }),
      soon('g', at(19), { topRank: 1 }),
    ];
    expect(ids(games)).toEqual([['evening', ['g', 'other']]]);
  });

  it('mixes every sport in one list', () => {
    const sports: Sport[] = [
      'soccer',
      'hockey',
      'pro_football',
      'baseball',
      'college_basketball',
      'basketball',
      'college_football',
    ];
    const games = sports.map((sport, i) => soon(sport, at(19), { sport, topRank: i + 1 }));
    expect(ids(games, NOON, 7)).toEqual([
      [
        'evening',
        [
          'pro_football',
          'soccer',
          'hockey',
          'baseball',
          'college_basketball',
          'basketball',
          'college_football',
        ],
      ],
    ]);
  });

  it('puts NFL games ahead of other leagues and keeps each group’s order', () => {
    const games = [
      soon('nba', at(19), { sport: 'basketball', topRank: 1 }),
      soon('nfl-b', at(19), { sport: 'pro_football', topRank: 3 }),
      soon('cfb', at(19), { sport: 'college_football', topRank: 2 }),
      soon('nfl-a', at(19), { sport: 'pro_football', topRank: 4 }),
      soon('nhl', at(19), { sport: 'hockey', topRank: 5 }),
    ];
    expect(ids(games)).toEqual([['evening', ['nfl-b', 'nfl-a', 'nba', 'cfb', 'nhl']]]);
  });

  it('keeps a starred team’s place among games of the same league group', () => {
    const games = [
      soon('nba-star', at(19), { sport: 'basketball', topRank: 1 }),
      soon('nfl-plain', at(19), { sport: 'pro_football', topRank: 4 }),
      soon('nba-plain', at(19), { sport: 'basketball', topRank: 2 }),
      soon('nfl-star', at(19), { sport: 'pro_football', topRank: 3 }),
    ];
    expect(ids(games)).toEqual([['evening', ['nfl-star', 'nfl-plain', 'nba-star', 'nba-plain']]]);
  });

  it('trims more than 8 candidates to 8, with NFL filling the list first', () => {
    const nfl = Array.from({ length: 5 }, (_, i) =>
      soon(`nfl${i}`, at(19), { sport: 'pro_football', topRank: 10 + i }),
    );
    const other = Array.from({ length: 6 }, (_, i) =>
      soon(`nba${i}`, at(19), { sport: 'basketball', topRank: i + 1 }),
    );
    const [evening] = dayLists([...other, ...nfl], NOON, 8);
    expect(evening!.games.map((g) => g.id)).toEqual([
      'nfl0',
      'nfl1',
      'nfl2',
      'nfl3',
      'nfl4',
      'nba0',
      'nba1',
      'nba2',
    ]);
    expect(evening!.games).toHaveLength(8);
    expect(evening!.total).toBe(11);
    expect(dayListCount(evening!)).toBe('8 of 11 games');
  });

  describe('a favorite team’s game (ez-078)', () => {
    const star = (id: string, sport = 'pro_basketball') => ({ id, name: id, abbr: id, sport });
    /** A game the starred team `team` plays away. */
    const theirs = (id: string, team: string, over: Partial<GameView> = {}) => {
      const g = soon(id, at(19), { sport: 'basketball', ...over });
      return { ...g, away: { ...g.away, id: team } };
    };
    const nfl = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        soon(`nfl${i}`, at(19), { sport: 'pro_football', topRank: 10 + i }),
      );

    it('stays on a full list, in the place of the last game that is not one', () => {
      // The core ranks it first, but NFL games lead the list and would fill it.
      const games = [
        ...nfl(5),
        theirs('mine', 'gulls', { topRank: 1 }),
        soon('other', at(19), { topRank: 2 }),
      ];
      const [evening] = dayLists(games, NOON, 4, [star('gulls')]);
      expect(evening!.games.map((g) => g.id)).toEqual(['nfl0', 'nfl1', 'nfl2', 'mine']);
      expect(evening!.total).toBe(7);
      expect(dayListCount(evening!)).toBe('4 of 7 games');
      expect(dayLists(games, NOON, 4)[0]!.games.map((g) => g.id)).toEqual(['nfl0', 'nfl1', 'nfl2', 'nfl3']);
    });

    it('is ordered like any other game: ranked last, or with no place at all, it is still last', () => {
      const games = [
        theirs('unplaced', 'wolves'),
        theirs('low', 'gulls', { topRank: 90 }),
        soon('a', at(19), { sport: 'basketball', topRank: 1 }),
        soon('b', at(19), { sport: 'basketball', topRank: 2 }),
        soon('c', at(19), { sport: 'basketball', topRank: 3 }),
      ];
      const [evening] = dayLists(games, NOON, 3, [star('gulls'), star('wolves')]);
      expect(evening!.games.map((g) => g.id)).toEqual(['a', 'low', 'unplaced']);
    });

    it('changes nothing when it already has a place, and is listed once', () => {
      const games = [theirs('mine', 'gulls', { topRank: 1 }), ...nfl(2), theirs('mine', 'gulls')];
      const plain = dayLists(games, NOON, 3);
      expect(plain[0]!.games.map((g) => g.id)).toEqual(['nfl0', 'nfl1', 'mine']);
      expect(dayLists(games, NOON, 3, [star('gulls')])).toEqual(plain);
    });

    it('makes the list longer only when there are more of them than it holds', () => {
      const mine = ['gulls', 'wolves', 'aces'].map((team, i) => theirs(team, team, { topRank: i + 1 }));
      const [evening] = dayLists(
        [...nfl(4), ...mine],
        NOON,
        2,
        ['gulls', 'wolves', 'aces'].map((id) => star(id)),
      );
      expect(evening!.games.map((g) => g.id)).toEqual(['gulls', 'wolves', 'aces']);
      expect(dayListCount(evening!)).toBe('3 of 7 games');
    });

    it('is still a game of today that is on or to come, of that team and not another league’s', () => {
      const games = [
        ...nfl(3),
        theirs('sunday', 'gulls', { startsAt: at(19, 0, 27) }),
        theirs('over', 'gulls', { status: 'final' }),
        theirs('dropped', 'gulls', { offBoard: true }),
        theirs('namesake', 'gulls', { sport: 'hockey', topRank: 1 }),
      ];
      const [evening, ...more] = dayLists(games, NOON, 2, [star('gulls')]);
      expect(evening!.games.map((g) => g.id)).toEqual(['nfl0', 'nfl1']);
      expect(more).toEqual([]);
    });
  });

  it('moves a game along as the day goes on, one list at a time', () => {
    const g = (over: Partial<GameView>) => [soon('g', at(16, 30), over)];
    expect(ids(g({}))).toEqual([['afternoon', ['g']]]);
    expect(ids(g({ status: 'in_progress', period: 1 }), at(16, 35))).toEqual([['now', ['g']]]);
    expect(ids(g({ status: 'halftime', period: 2 }), at(17, 45))).toEqual([['now', ['g']]]);
    expect(ids(g({ status: 'final', topRank: 1 }), at(19, 30))).toEqual([]);
  });

  it('does not change the list it is given', () => {
    const games = [soon('b', at(19), { topRank: 2 }), soon('a', at(19), { topRank: 1 })];
    dayLists(games, NOON, 1);
    expect(games.map((g) => g.id)).toEqual(['b', 'a']);
  });
});
