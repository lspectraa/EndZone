import type { GameView, TileView } from '../types';
import { matchup } from './format';
import { inRankOrder } from './recommend';

/**
 * Add at game start (ez-020): a game marked before it starts goes on a free tile when it starts,
 * for every sport. These are the pure rules; `useAddAtStart` runs them on each snapshot.
 */

/**
 * `waiting`: not started. `due`: its start time passed, play has not begun. `on`: in play.
 * `over`: it will not be on (final, postponed or canceled, or its scoreboard dropped it).
 */
export type StartPhase = 'waiting' | 'due' | 'on' | 'over';

/**
 * Where a marked game stands. The status and the start time come from the snapshot, so a start the
 * feed moves is followed. A delay before the first period is still waiting: nothing is on yet.
 */
export function startPhase(game: GameView, now: number): StartPhase {
  if (game.offBoard) return 'over';
  switch (game.status) {
    case 'scheduled':
      return game.startsAt != null && game.startsAt <= now ? 'due' : 'waiting';
    case 'delayed':
      return game.period > 0 ? 'on' : 'waiting';
    case 'in_progress':
    case 'halftime':
    case 'intermission':
      return 'on';
    case 'final':
    case 'postponed':
      return 'over';
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

/** The option is for a game that has not started and is not on a tile already. */
export function canAddAtStart(game: GameView, open: boolean): boolean {
  return !open && game.status === 'scheduled' && !game.offBoard;
}

export function isOpen(tiles: readonly TileView[], gameId: string): boolean {
  return tiles.some((t) => t.gameId === gameId && t.source != null);
}

/**
 * Marked games to add now, best first in the core's order (tiles can run out).
 * `tried`: games whose search at the start time found nothing. They wait until play begins.
 */
export function gamesToAdd(
  marks: readonly string[],
  tried: ReadonlySet<string>,
  games: readonly GameView[],
  tiles: readonly TileView[],
  now: number,
): GameView[] {
  const ready = games.filter((g) => {
    if (!marks.includes(g.id) || isOpen(tiles, g.id)) return false;
    const phase = startPhase(g, now);
    return phase === 'on' || (phase === 'due' && !tried.has(g.id));
  });
  return inRankOrder(ready);
}

/** Tiles this run filled that the snapshot does not show with a stream yet. */
export function notShownYet(placed: ReadonlySet<number>, tiles: readonly TileView[]): number {
  return [...placed].filter((i) => !tiles.some((t) => t.index === i && t.source != null)).length;
}

/** Free tiles on the desktop: `most` is the picked layout's tile count, or the board's with Auto. */
export function freeTiles(tiles: readonly TileView[], placed: ReadonlySet<number>, most: number): number {
  const used = tiles.filter((t) => t.source != null).length + notShownYet(placed, tiles);
  return Math.max(0, most - used);
}

/** What the option says, in words that fit every sport. */
export const ADD_AT_START = {
  label: 'Add at game start',
  undo: 'Don’t add at game start',
  /** On a card or row once chosen. */
  tag: 'Adds at start',
  off: 'Opens in a free tile when the game starts.',
  on: 'On. It opens in a free tile when the game starts. Press again to undo.',
} as const;

export function addedText(game: GameView, tile: number): string {
  return `${matchup(game)} added · tile ${tile + 1}`;
}

export function busyText(games: readonly GameView[]): string {
  const first = games[0];
  if (!first) return '';
  const more = games.length > 1 ? ` and ${games.length - 1} more` : '';
  return `${matchup(first)}${more} started · every tile is busy`;
}

/** `again`: play has not begun, so one more search follows when it does. */
export function notAddedText(game: GameView, why: string, again: boolean): string {
  const reason = why.replace(/\.$/, '');
  return `${matchup(game)} not added · ${reason}${again ? ' · one more try when play begins' : ''}`;
}
