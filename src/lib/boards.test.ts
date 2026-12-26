import { baseballGame, game } from '../test/fixtures';
import { boardFor, showsOnBoard, showsOnHome, sportSections } from './boards';

describe('boards', () => {
  it('puts baseball in its own section after the other sports', () => {
    expect(boardFor('baseball')).toEqual({
      sport: 'Baseball',
      league: 'MLB',
      favoriteId: 'baseball',
      order: 4,
    });
    const sections = sportSections([baseballGame('b1'), game('h1', { sport: 'hockey' }), game('c1')]);
    expect(sections.map((s) => s.sport)).toEqual(['Football', 'Hockey', 'Baseball']);
  });

  it('keeps a delayed game on and puts a postponed one with the finals', () => {
    const [section] = sportSections([
      baseballGame('live'),
      baseballGame('wet', { status: 'delayed', clockLabel: 'DELAY' }),
      baseballGame('ppd', { status: 'postponed', clockLabel: 'PPD' }),
      baseballGame('later', { status: 'scheduled', clockLabel: '7:05 PM' }),
    ]);
    const group = section!.leagues[0]!;
    expect(group.on.map((g) => g.id)).toEqual(['live', 'wet']);
    expect(group.finals.map((g) => g.id)).toEqual(['ppd']);
    expect(group.soon.map((g) => g.id)).toEqual(['later']);
  });

  it('orders upcoming games by start time, with an unknown time last', () => {
    const early = new Date(2026, 10, 16, 12, 0, 0).getTime();
    const late = new Date(2026, 10, 16, 19, 30, 0).getTime();
    const [section] = sportSections([
      game('late', { status: 'scheduled', startsAt: late }),
      game('tbd', { status: 'scheduled' }),
      game('early', { status: 'scheduled', startsAt: early }),
    ]);
    expect(section!.leagues[0]!.soon.map((g) => g.id)).toEqual(['early', 'late', 'tbd']);
  });

  it('keeps a game that is on today and drops one from another day', () => {
    const now = new Date(2026, 10, 16, 18, 0, 0).getTime();
    const today = new Date(2026, 10, 16, 12, 0, 0).getTime();
    const saturday = new Date(2026, 10, 14, 15, 0, 0).getTime();
    const late = new Date(2026, 10, 15, 22, 0, 0).getTime();
    const afterMidnight = new Date(2026, 10, 16, 1, 0, 0).getTime();
    expect(showsOnHome(game('live', { startsAt: today }), now)).toBe(true);
    expect(showsOnHome(game('old', { startsAt: saturday }), now)).toBe(false);
    expect(showsOnHome(game('done', { status: 'final', startsAt: today }), now)).toBe(false);
    expect(showsOnBoard(game('done', { status: 'final', startsAt: today }), now)).toBe(true);
    expect(showsOnBoard(game('old-final', { status: 'final', startsAt: saturday }), now)).toBe(false);
    expect(showsOnBoard(game('ppd', { status: 'postponed', startsAt: today }), now)).toBe(false);
    expect(showsOnHome(game('soon', { status: 'scheduled', startsAt: today }), now)).toBe(false);
    expect(showsOnBoard(game('soon', { status: 'scheduled', startsAt: today }), now)).toBe(true);
    expect(showsOnBoard(game('nodate-soon', { status: 'scheduled' }), now)).toBe(true);
    const nextWeek = new Date(2026, 10, 21, 19, 0, 0).getTime();
    expect(showsOnBoard(game('next', { status: 'scheduled', startsAt: nextWeek }), now)).toBe(true);
    expect(showsOnBoard(game('old-soon', { status: 'scheduled', startsAt: saturday }), now)).toBe(false);
    const weekOut = now + 7 * 24 * 60 * 60 * 1000;
    const pastWeek = weekOut + 60_000;
    expect(
      showsOnBoard(
        game('fb-week', { sport: 'college_football', status: 'scheduled', startsAt: weekOut }),
        now,
      ),
    ).toBe(true);
    expect(
      showsOnBoard(game('fb-far', { sport: 'pro_football', status: 'scheduled', startsAt: pastWeek }), now),
    ).toBe(false);
    expect(
      showsOnBoard(game('nba-far', { sport: 'basketball', status: 'scheduled', startsAt: pastWeek }), now),
    ).toBe(true);
    expect(showsOnBoard(game('fb-nodate', { sport: 'college_football', status: 'scheduled' }), now)).toBe(
      true,
    );
    expect(showsOnHome(game('nodate'), now)).toBe(true);
    expect(showsOnHome(game('late', { startsAt: late }), afterMidnight)).toBe(true);
  });

  it('puts college basketball before the pro game and soccer after hockey', () => {
    expect(boardFor('college_basketball')).toMatchObject({
      sport: 'Basketball',
      league: "NCAA Men's Basketball",
      favoriteId: 'college_basketball',
    });
    expect(boardFor('soccer')).toMatchObject({ sport: 'Soccer', favoriteId: 'soccer' });
    const sections = sportSections([
      baseballGame('b1'),
      game('s1', { sport: 'soccer' }),
      game('p1', { sport: 'basketball' }),
      game('c1', { sport: 'college_basketball' }),
      game('h1', { sport: 'hockey' }),
    ]);
    expect(sections.map((s) => s.sport)).toEqual(['Basketball', 'Hockey', 'Soccer', 'Baseball']);
    expect(sections[0]!.leagues.map((l) => l.board.league)).toEqual(["NCAA Men's Basketball", 'NBA']);
  });
});
