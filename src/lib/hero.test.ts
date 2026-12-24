import { game } from '../test/fixtures';
import { fieldSpot, liveSummary, pickHero, redZoneSpan, upcomingHero } from './hero';

const cwt = { id: 'c', abbr: 'CWT', name: 'Coldwater Tech', color: '#36b3a8', rank: 9 };
const iws = { id: 'i', abbr: 'IWS', name: 'Ironwood State', color: '#c9473f', rank: null };

describe('pickHero', () => {
  const a = game('a', { status: 'in_progress' });
  const b = game('b', { status: 'in_progress' });
  const fin = game('f', { status: 'final' });

  it('leads with the game on the program tile', () => {
    const pick = pickHero([a, b], [{ index: 2, gameId: 'b', featured: true }], [a]);
    expect(pick).toEqual({ game: b, tile: 3, program: true });
  });

  it('falls back to the top recommendation, then the first live game', () => {
    expect(pickHero([a, b], [], [b])?.game.id).toBe('b');
    expect(pickHero([a, b], [{ index: 0, gameId: 'a' }], [])).toEqual({ game: a, tile: 1, program: false });
  });

  it('leads with a game its boards dropped only from the program tile', () => {
    const stuck = game('stuck', { status: 'in_progress', offBoard: true });
    expect(pickHero([stuck], [], [])).toBeNull();
    expect(pickHero([stuck, a], [], [])?.game.id).toBe('a');
    expect(pickHero([stuck, a], [{ index: 0, gameId: 'stuck', featured: true }], [a])?.game.id).toBe('stuck');
  });

  it('never leads with a final, and is empty when nothing is on', () => {
    expect(pickHero([fin], [{ index: 0, gameId: 'f', featured: true }], [fin])).toBeNull();
    expect(pickHero([fin, a], [{ index: 0, gameId: 'f', featured: true }], [])?.game.id).toBe('a');
  });
});

describe('fieldSpot', () => {
  it('reads the spot from the situation label, measured from the away goal line', () => {
    expect(fieldSpot(game('x', { away: cwt, home: iws, situationLabel: '4th & Goal · CWT 5' }))).toBe(5);
    expect(fieldSpot(game('x', { away: cwt, home: iws, situationLabel: '3rd & 2 · IWS 9' }))).toBe(91);
    expect(fieldSpot(game('x', { away: cwt, home: iws, situationLabel: '1st & 10 · 50' }))).toBe(50);
  });

  it('is null without a spot, for an unknown team or for other sports', () => {
    expect(fieldSpot(game('x', { away: cwt, home: iws, situationLabel: '' }))).toBeNull();
    expect(fieldSpot(game('x', { away: cwt, home: iws, situationLabel: 'Kickoff · LKS 35' }))).toBeNull();
    expect(fieldSpot(game('x', { sport: 'hockey', situationLabel: 'Power play · CWT 5' }))).toBeNull();
  });
});

describe('redZoneSpan', () => {
  it('points at the end zone the offence attacks', () => {
    expect(redZoneSpan(game('x', { redZone: true, possession: 'away' }))).toEqual([80, 100]);
    expect(redZoneSpan(game('x', { redZone: true, possession: 'home' }))).toEqual([0, 20]);
    expect(redZoneSpan(game('x', { redZone: false, possession: 'home' }))).toBeNull();
  });
});

describe('liveSummary', () => {
  it('counts games on and says how many are paused or final', () => {
    const s = liveSummary([
      game('1', { status: 'in_progress' }),
      game('2', { status: 'halftime' }),
      game('3', { status: 'delayed' }),
      game('4', { status: 'final' }),
    ]);
    expect(s).toEqual({ live: 3, line1: 'games live', line2: '1 at half · 1 delayed · 1 final' });
    expect(liveSummary([game('4', { status: 'final' })])).toEqual({
      live: 0,
      line1: 'None live',
      line2: '1 final',
    });
  });
});

describe('upcomingHero', () => {
  const tonight = new Date(2026, 11, 23, 19).getTime();
  const DAY = 24 * 60 * 60 * 1000;
  const soon = (id: string, startsAt: number | null, over = {}) =>
    game(id, { status: 'scheduled', startsAt, ...over });

  it('is the first game in the given order on the next day with games', () => {
    const [big, late, early] = [
      soon('big', tonight + 3 * DAY),
      soon('late', tonight + 3600_000),
      soon('early', tonight),
    ];
    expect(upcomingHero([big, late, early], [])?.game.id).toBe('late');
    expect(upcomingHero([big], [])?.game.id).toBe('big');
  });

  it('takes a game with no start time only when none has one', () => {
    expect(upcomingHero([soon('when', null), soon('early', tonight)], [])?.game.id).toBe('early');
    expect(upcomingHero([soon('when', null)], [])?.game.id).toBe('when');
  });

  it('is never a game that is on, over, postponed or off its board', () => {
    const board = [
      game('on'),
      game('over', { status: 'final' }),
      game('off', { status: 'postponed' }),
      soon('stuck', tonight, { offBoard: true }),
    ];
    expect(upcomingHero(board, [])).toBeNull();
  });

  it('knows the tile it waits on', () => {
    const pick = upcomingHero([soon('a', tonight)], [{ index: 1, gameId: 'a', featured: true }]);
    expect(pick).toMatchObject({ tile: 2, program: true });
  });
});
