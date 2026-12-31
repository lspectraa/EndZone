import type { GameView } from '../types';
import { isFootball, isNfl, showsOnBoard } from './boards';
import type { FavoriteTeam } from './favorites';
import { DAY_WINDOW_STARTS, DAY_WINDOW_TITLES, type DayWindowId } from './liveConfig';
import { isFavoriteGame, statusOf } from './liveFilters';
import { inRankOrder } from './recommend';

/**
 * Recommended today (ez-021): the best games for each part of the day. Inside a part the
 * core's order stands (`topRank`, ADR-017, docs/adrs/017-top-game-ranking.md), with NFL
 * games ahead of every other league (ez-052). This file splits the day and applies that
 * league rule; favorite-team and live-priority places stay as the core ranked them
 * within NFL and within the other leagues. A list has a cap, and a favorite team's game is
 * always one of the games it keeps (ez-078).
 */

/** One part of the day with its best games: NFL first, then the core's order. */
export interface DayList {
  id: DayWindowId;
  title: string;
  games: GameView[];
  /** Games in this part of the day before the cap. */
  total: number;
}

const WINDOWS = Object.keys(DAY_WINDOW_TITLES) as DayWindowId[];

/**
 * When the day `now` is in ends: the next local 06:00 after its evening. Before 06:00 it is still
 * the night before, the same hour the core stops reading last night's boards (ez-024).
 */
export function dayEnd(now: number): number {
  const d = new Date(now);
  const next = d.getHours() < DAY_WINDOW_STARTS.morning ? 0 : 1;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + next, DAY_WINDOW_STARTS.morning).getTime();
}

function partOfDay(ms: number): DayWindowId {
  const hour = new Date(ms).getHours();
  if (hour < DAY_WINDOW_STARTS.morning || hour >= DAY_WINDOW_STARTS.late) return 'late';
  if (hour >= DAY_WINDOW_STARTS.evening) return 'evening';
  if (hour >= DAY_WINDOW_STARTS.afternoon) return 'afternoon';
  return 'morning';
}

/**
 * The part of the day a game is listed under, or null when it is not one to watch now or later
 * today: over, postponed, dropped by its scoreboard, or on another day.
 */
export function dayWindow(game: GameView, now: number): DayWindowId | null {
  if (game.offBoard || !showsOnBoard(game, now)) return null;
  switch (statusOf(game)) {
    case 'live':
      return 'now';
    case 'later':
      // A football board is a week, so with no start time the game may be on another day.
      if (game.startsAt == null) return isFootball(game.sport) ? null : 'tbd';
      if (game.startsAt >= dayEnd(now)) return null;
      // Late to start: it is still to come, so a part of the day that has passed never comes back.
      return partOfDay(Math.max(game.startsAt, now));
    case 'final':
      return null;
  }
}

/** Games with no place keep this order: start time, no start time last, then id. */
function byStart(a: GameView, b: GameView): number {
  const start = (g: GameView) => g.startsAt ?? Number.MAX_SAFE_INTEGER;
  return start(a) - start(b) || a.id.localeCompare(b.id);
}

/**
 * NFL games first, then every other league. Each group keeps the order it already had,
 * so a favorite team's place and the live ranking still decide among NFL games and
 * among the rest (ez-052).
 */
export function nflFirst(games: readonly GameView[]): GameView[] {
  const nfl: GameView[] = [];
  const rest: GameView[] = [];
  for (const game of games) {
    if (isNfl(game.sport)) nfl.push(game);
    else rest.push(game);
  }
  return [...nfl, ...rest];
}

/** NFL first, then `topRank`. Lower is better. A missing place sorts last. */
export function recommendedOrder(a: GameView, b: GameView): number {
  const league = Number(!isNfl(a.sport)) - Number(!isNfl(b.sport));
  if (league !== 0) return league;
  return (a.topRank ?? Number.MAX_SAFE_INTEGER) - (b.topRank ?? Number.MAX_SAFE_INTEGER);
}

/** True when `a` should open or stay ahead of `b` on a Recommended list (ez-052). */
export function ranksAhead(a: GameView, b: GameView): boolean {
  return recommendedOrder(a, b) < 0;
}

/**
 * The games of a ranked list that fit under `cap`, still in that order. A favorite team's game is
 * always in (ez-078): it takes the place of the last games that are not, and only more favorites
 * than `cap` make the list longer.
 */
function withinCap(ranked: readonly GameView[], cap: number, favorites: readonly FavoriteTeam[]): GameView[] {
  if (ranked.length <= cap) return [...ranked];
  const starred = new Set(ranked.filter((g) => isFavoriteGame(g, favorites)));
  let room = cap - starred.size;
  return ranked.filter((g) => starred.has(g) || room-- > 0);
}

/**
 * The day's lists in time order, each capped at `cap`. A part of the day with no game is left out.
 * The feed's game id is the same on every board, so a repeated id is one game. NFL games
 * lead each list, then the cap keeps the first `cap` (ez-052) and every game of a favorite team
 * (`withinCap`).
 */
export function dayLists(
  games: readonly GameView[],
  now: number,
  cap: number,
  favorites: readonly FavoriteTeam[] = [],
): DayList[] {
  const byWindow = new Map<DayWindowId, GameView[]>();
  const seen = new Set<string>();
  for (const game of inRankOrder([...games].sort(byStart))) {
    const id = dayWindow(game, now);
    if (!id || seen.has(game.id)) continue;
    seen.add(game.id);
    const list = byWindow.get(id);
    if (list) list.push(game);
    else byWindow.set(id, [game]);
  }
  return WINDOWS.flatMap((id) => {
    const list = byWindow.get(id);
    if (!list) return [];
    const ranked = nflFirst(list);
    return [
      {
        id,
        title: DAY_WINDOW_TITLES[id],
        games: withinCap(ranked, cap, favorites),
        total: ranked.length,
      },
    ];
  });
}

/** Beside a list's title: "5 games", or "6 of 8 games" when the cap leaves some out. */
export function dayListCount(list: DayList): string {
  const shown = list.games.length < list.total ? `${list.games.length} of ` : '';
  return `${shown}${list.total} ${list.total === 1 ? 'game' : 'games'}`;
}
