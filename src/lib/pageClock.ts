import type { GameView } from '../types';

/**
 * Clocks that stand still while nothing on screen would change (ez-039). The app renders once a second.
 * What it draws from the time changes far less often, so a page gets the time of the last change and
 * has the same props until the next one.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The time a game card needs. It asks two things: whether the start has passed (`beforeStart`) and
 * whether the start is today (`kickoffLabel`, `dayPill`). Both have the same answer at this time.
 */
export function cardClock(game: Pick<GameView, 'startsAt'>, now: number): number {
  if (game.startsAt == null) return 0;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return game.startsAt <= now ? Math.max(game.startsAt, midnight) : midnight;
}

/**
 * The time a page of games needs: the last full minute, or the last start after it. The parts of the
 * day and the board's own limits (18 hours on, a week ahead) are looked at once a minute.
 */
export function pageClock(games: readonly Pick<GameView, 'startsAt'>[], now: number): number {
  let at = now - (now % MINUTE);
  for (const { startsAt } of games) if (startsAt != null && startsAt <= now && startsAt > at) at = startsAt;
  return at;
}

/** The time a list of stories or clips needs: when an age (`ageFrom`) on it last changed. */
export function ageClock(items: readonly { at: number }[], now: number): number {
  let last = 0;
  for (const { at } of items) {
    const age = now - at;
    if (age < 0) continue;
    const step = age < HOUR ? MINUTE : age < DAY ? HOUR : DAY;
    last = Math.max(last, now - (age % step));
  }
  return last;
}
