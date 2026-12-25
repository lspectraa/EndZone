import type { GameView } from '../types';
import { kickoffLabel, matchup } from './format';
import { shortDay } from './matchup';

/**
 * A stream can't be opened before its game's scheduled start (ez-035). The rule here is the same as
 * `Game::before_start` in endzone-core, which the shell checks again. The game page stays open to
 * everyone, and Add at game start opens the stream when the time comes.
 */

/**
 * The scheduled start is still ahead and play has not begun. A game the feed already has in play is
 * never held back. With no start time (TBD) there is nothing to compare, so false.
 */
export function beforeStart(game: GameView, now: number): boolean {
  if (game.startsAt == null || game.startsAt <= now) return false;
  switch (game.status) {
    case 'scheduled':
    case 'postponed':
      return true;
    case 'delayed':
      return game.period === 0;
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'final':
      return false;
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

/** What the controls and the messages say, in words that fit every sport. */
export const BEFORE_START = { starts: 'Starts', then: 'watch it from then' } as const;

/** On a watch control in place of "Watch": "Starts 7:00 PM", "Starts Sat, Dec 26 · 7:00 PM". */
export function startsText(game: GameView, now: number): string {
  return `${BEFORE_START.starts} ${kickoffLabel(game.startsAt, now)}`;
}

/** The start for a small control beside the full one: "7:00 PM" today, "Dec 26" on another day. */
export function startsShort(game: GameView, now: number): string {
  const full = kickoffLabel(game.startsAt, now);
  return game.startsAt != null && full.includes(' · ') ? shortDay(game.startsAt) : full;
}

/** Why a stream did not open, or null when it may: "HOU–PHI starts 7:00 PM · watch it from then". */
export function tooEarly(games: readonly GameView[], gameId: string, now: number): string | null {
  const game = games.find((g) => g.id === gameId);
  if (!game || !beforeStart(game, now)) return null;
  return `${matchup(game)} starts ${kickoffLabel(game.startsAt, now)} · ${BEFORE_START.then}`;
}
