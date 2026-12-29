import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { dayLabel, kickoffLabel } from './format';
import { capGroup, groupBy, groupControlLabel, hasManyDays, shownGroup } from './groupGames';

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
    expect(conf.map((g) => g.title)).toEqual(['Lakes', 'NCAA Football']);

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

  it('groups by league in league order, with the sport name under each and off-season strips', () => {
    const slate = [
      game('cfb'),
      game('pro', { sport: 'pro_football', league: 'GPL' }),
      game('ice', { sport: 'hockey' }),
      game('fav', { status: 'scheduled', startsAt: laterAt }),
    ];
    const groups = groupBy(slate, 'league', {
      mineFirst: true,
      sport: 'all',
      favorites: [{ id: 'iws', name: 'Ironwood State', abbr: 'IWS', sport: 'college_football' }],
      now: NOW,
      offSeason: ['baseball', 'cfb'],
    });
    // Your teams first, then the pro league (named by its feed), the off-season baseball strip
    // and hockey. College football is followed but every game is in Your teams: no strip for it.
    expect(groups.map((g) => [g.key, g.title, g.sub ?? null, g.games.length, g.off ?? false])).toEqual([
      ['mine', '★ Your teams', null, 2, false],
      ['league-pfb', 'GPL', 'NFL', 1, false],
      ['off-baseball', 'MLB', null, 0, true],
      ['league-hockey', 'NHL', null, 1, false],
    ]);
    const plain = groupBy(slate, 'league', {
      mineFirst: false,
      sport: 'all',
      favorites: [],
      now: NOW,
      offSeason: ['baseball'],
    });
    expect(plain.map((g) => [g.title, g.sub ?? null, g.games.length])).toEqual([
      ['GPL', 'NFL', 1],
      ['MLB', null, 0],
      ['NHL', null, 1],
      ['NCAA Football', null, 2],
    ]);
  });

  describe('by day (ez-070)', () => {
    // Local times, so the day boundaries are the viewer's in every time zone the suite runs in.
    const at = (date: number, hour: number, minute = 0) => new Date(2026, 11, date, hour, minute).getTime();
    const now = at(29, 13);
    const next = (id: string, startsAt: number | null) => game(id, { status: 'scheduled', startsAt });
    const byDay = (list: ReturnType<typeof game>[], when = now) =>
      groupBy(list, 'day', { mineFirst: false, sport: 'all', favorites: [], now: when }).map((g) => [
        g.title,
        g.games.map((x) => x.id),
      ]);

    it('goes Today, Tomorrow, then each later day by weekday and date', () => {
      const thursday = at(31, 11);
      const groups = byDay([
        next('thu-late', at(31, 18)),
        next('tomorrow', at(30, 19)),
        next('thu-early', thursday),
        next('tonight', at(29, 20)),
        next('new-year', new Date(2027, 0, 1, 12).getTime()),
      ]);
      expect(groups).toEqual([
        ['Today', ['tonight']],
        ['Tomorrow', ['tomorrow']],
        [dayLabel(thursday, now), ['thu-early', 'thu-late']],
        [dayLabel(new Date(2027, 0, 1).getTime(), now), ['new-year']],
      ]);
      const words = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
      expect(dayLabel(thursday, now)).toBe(words.format(thursday));
    });

    it('splits days at local midnight', () => {
      expect(byDay([next('last', at(29, 23, 59)), next('first', at(30, 0, 0))])).toEqual([
        ['Today', ['last']],
        ['Tomorrow', ['first']],
      ]);
      // The same games a few hours later: what was tomorrow is today.
      expect(byDay([next('first', at(30, 0, 30))], at(30, 0, 5))).toEqual([['Today', ['first']]]);
    });

    it('puts games with no start time under Time TBD, after the dated days ahead', () => {
      const groups = byDay([
        next('tbd', null),
        next('tomorrow', at(30, 19)),
        game('over', { status: 'final', startsAt: null }),
        next('tonight', at(29, 20)),
      ]);
      // A final has been played, so it is not "TBD": it is on today's board.
      expect(groups).toEqual([
        ['Today', ['tonight', 'over']],
        ['Tomorrow', ['tomorrow']],
        [kickoffLabel(null), ['tbd']],
      ]);
    });

    it('keeps a game that is on under Today, also after midnight or with no start time', () => {
      const early = at(30, 0, 40);
      const groups = byDay(
        [
          next('tonight', at(30, 20)),
          game('past-midnight', { startsAt: at(29, 21) }),
          game('no-start', { startsAt: null }),
          game('done', { status: 'final', startsAt: at(29, 18) }),
        ],
        early,
      );
      // The games that are on lead their day. Last night's final is on its own day, after the days ahead.
      expect(groups).toEqual([
        ['Today', ['past-midnight', 'no-start', 'tonight']],
        [dayLabel(at(29, 18), early), ['done']],
      ]);
    });

    it('orders a day by what is on, then the start time, then the finals', () => {
      const groups = byDay([
        game('final', { status: 'final', startsAt: at(29, 9) }),
        next('late', at(29, 20)),
        next('soon', at(29, 14)),
        game('on', { startsAt: at(29, 12) }),
      ]);
      expect(groups).toEqual([['Today', ['on', 'soon', 'late', 'final']]]);
    });

    it('keeps Your teams first and out of the days', () => {
      const other = next('other', at(30, 12));
      other.away = { ...other.away, id: 'oth' };
      const groups = groupBy([next('star', at(30, 10)), other], 'day', {
        mineFirst: true,
        sport: 'all',
        favorites: fav,
        now,
      });
      expect(groups.map((g) => [g.title, g.games.map((x) => x.id)])).toEqual([
        ['★ Your teams', ['star']],
        ['Tomorrow', ['other']],
      ]);
    });

    it('is offered only when the board has games on more than one day', () => {
      const today = [game('on', { startsAt: at(29, 12) }), next('tonight', at(29, 20)), next('tbd', null)];
      expect(hasManyDays(today, now)).toBe(false);
      expect(hasManyDays([...today, next('tomorrow', at(30, 0))], now)).toBe(true);
      // Not on the board: a postponed game, and a football game more than a week away.
      const off = [
        game('ppd', { status: 'postponed', startsAt: at(30, 12) }),
        next('far', new Date(2027, 0, 9, 12).getTime()),
      ];
      expect(hasManyDays([...today, ...off], now)).toBe(false);
    });

    it('falls back to Start time on a one-day board, and leaves the other choices alone', () => {
      const list = [game('a')];
      expect(shownGroup(list, 'day', true)).toBe('day');
      expect(shownGroup(list, 'day', false)).toBe('time');
      expect(shownGroup(list, 'conf', true)).toBe('league');
      for (const picked of ['league', 'status', 'time'] as const) {
        expect(shownGroup(list, picked, false)).toBe(picked);
      }
    });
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
