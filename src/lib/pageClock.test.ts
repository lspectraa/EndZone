import { game } from '../test/fixtures';
import type { GameView } from '../types';
import { beforeStart, startsShort, startsText } from './beforeStart';
import { dayLists } from './dayLists';
import { slate } from './liveFilters';
import { ageFrom } from './newsFormat';
import { ageClock, cardClock, pageClock } from './pageClock';
import { cardLine, dayPill } from './thumb/copy';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOON = new Date(2026, 10, 14, 12, 0, 0).getTime();

const upcoming = (id: string, startsAt: number | null, more: Partial<GameView> = {}): GameView =>
  game(id, { status: 'scheduled', startsAt, ...more });

/** Every second around the moments something changes, and some in between. */
function moments(changes: readonly number[]): number[] {
  return changes.flatMap((at) => [-61_000, -1000, -1, 0, 1, 999, 1000, 30_000, 61_000].map((d) => at + d));
}

describe('cardClock', () => {
  const words = (g: GameView, now: number) => [
    beforeStart(g, now),
    startsText(g, now),
    startsShort(g, now),
    dayPill(g.startsAt, now),
    cardLine(g, now),
  ];
  const midnight = new Date(NOON).setHours(24, 0, 0, 0);
  const starts = [
    null,
    NOON,
    NOON + 1500,
    midnight,
    midnight - 1,
    midnight + HOUR,
    NOON - DAY,
    NOON + 3 * DAY,
  ];

  it('makes a card say what it says at the real time', () => {
    for (const startsAt of starts) {
      const g = upcoming('g', startsAt);
      for (const now of moments([NOON, midnight, ...(startsAt == null ? [] : [startsAt])]))
        expect(words(g, cardClock(g, now))).toEqual(words(g, now));
    }
  });

  it('stands still between the start and midnight', () => {
    const g = upcoming('g', NOON);
    const at = (now: number) => cardClock(g, now);
    expect(at(NOON - HOUR)).toBe(at(NOON - 1));
    expect(at(NOON)).not.toBe(at(NOON - 1));
    expect(at(NOON)).toBe(at(midnight - 1));
    expect(at(midnight)).not.toBe(at(midnight - 1));
    expect(cardClock(upcoming('g', null), NOON)).toBe(cardClock(upcoming('g', null), NOON + 9 * DAY));
  });
});

describe('pageClock', () => {
  it('moves once a minute, and at a start that is not on a full minute', () => {
    const games = [upcoming('a', NOON + 90_500), upcoming('b', null)];
    const seen = new Set<number>();
    for (let now = NOON; now < NOON + 3 * MINUTE; now += 500) seen.add(pageClock(games, now));
    expect([...seen]).toEqual([NOON, NOON + MINUTE, NOON + 90_500, NOON + 2 * MINUTE]);
  });

  it('gives the page the board and the day’s lists of the real time', () => {
    const six = new Date(2026, 10, 15, 6, 0, 0).getTime();
    const evening = new Date(2026, 10, 14, 17, 0, 0).getTime();
    const games = [
      upcoming('afternoon', NOON + HOUR, { sport: 'basketball' }),
      upcoming('late start', NOON - HOUR, { sport: 'basketball' }),
      upcoming('tomorrow', NOON + 20 * HOUR, { sport: 'hockey' }),
      upcoming('odd second', NOON + 12_345, { sport: 'hockey' }),
      game('on', { startsAt: NOON - 2 * HOUR }),
    ];
    const page = (now: number) => ({
      board: slate(games, { sport: 'all', status: 'all', conf: 'all' }, [], now).map((g) => g.id),
      lists: dayLists(games, now, 12).map((l) => [l.id, l.games.map((g) => g.id)]),
      early: games.map((g) => beforeStart(g, now)),
    });
    for (const now of moments([NOON, NOON + HOUR, evening, six]))
      expect(page(pageClock(games, now))).toEqual(page(now));
  });
});

describe('ageClock', () => {
  it('gives every age on the list the words of the real time', () => {
    const items = [0, 59_999, MINUTE, 61_234, 59 * MINUTE, HOUR + 5, 23 * HOUR + 7, DAY, 3 * DAY + 11].map(
      (age) => ({ at: NOON - age }),
    );
    for (let step = 0; step < 4000; step++) {
      const now = NOON + step * 997;
      const clock = ageClock(items, now);
      expect(clock).toBeLessThanOrEqual(now);
      expect(items.map(({ at }) => ageFrom(clock, at))).toEqual(items.map(({ at }) => ageFrom(now, at)));
    }
  });

  it('moves only when an age does', () => {
    const items = [{ at: NOON }, { at: NOON - 5 * HOUR }];
    const seen = new Set<number>();
    for (let now = NOON; now < NOON + 5 * MINUTE; now += 1000) seen.add(ageClock(items, now));
    expect(seen.size).toBe(5);
  });

  it('does not mind a story from the future, or none', () => {
    expect(ageFrom(ageClock([{ at: NOON + HOUR }], NOON), NOON + HOUR)).toBe('just now');
    expect(ageClock([], NOON)).toBe(0);
  });
});
