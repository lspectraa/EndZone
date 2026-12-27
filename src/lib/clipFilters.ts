import { CLIP_TEXT } from './clips';
import type { FavoriteTeam } from './favorites';
import { isFavoriteGame } from './liveFilters';
import type { Clip, GameView } from '../types';

/** Clips section chips (ez-060). */
export type ClipFilter = 'all' | 'mine' | 'wall';

export const CLIP_FILTERS: readonly { id: ClipFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'mine', label: 'My teams' },
  { id: 'wall', label: 'On the wall' },
];

export const CLIP_FILTER_EMPTY = {
  mine: 'No clips for your teams.',
  wall: 'No clips for games on the wall.',
} as const;

export function clipFilterEmpty(filter: ClipFilter): string {
  return filter === 'all' ? CLIP_TEXT.filterEmpty : CLIP_FILTER_EMPTY[filter];
}

/** The game Rust linked this clip to, when that game is still on today's board. */
export function gameOfClip(clip: Clip, games: readonly GameView[]): GameView | undefined {
  if (!clip.gameId) return undefined;
  return games.find((g) => g.id === clip.gameId);
}

export function clipOnWall(clip: Clip, games: readonly GameView[], wallIds: ReadonlySet<string>): boolean {
  const game = gameOfClip(clip, games);
  return game != null && wallIds.has(game.id);
}

export function clipForFavorites(
  clip: Clip,
  games: readonly GameView[],
  favorites: readonly FavoriteTeam[],
): boolean {
  const game = gameOfClip(clip, games);
  return game != null && isFavoriteGame(game, favorites);
}

export function filterClips(
  clips: readonly Clip[],
  filter: ClipFilter,
  games: readonly GameView[],
  favorites: readonly FavoriteTeam[],
  wallIds: ReadonlySet<string>,
): Clip[] {
  switch (filter) {
    case 'all':
      return [...clips];
    case 'mine':
      return clips.filter((c) => clipForFavorites(c, games, favorites));
    case 'wall':
      return clips.filter((c) => clipOnWall(c, games, wallIds));
    default: {
      const never: never = filter;
      return never;
    }
  }
}
