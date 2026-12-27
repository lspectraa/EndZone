import type { FavoriteTeam } from './favorites';
import { isFavoriteGame } from './liveFilters';
import type { Clip, GameView, Team } from '../types';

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

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
}

/** A short abbreviation must appear in the same case, as the news matcher requires. */
function titleHasAbbr(title: string, abbr: string): boolean {
  if (abbr.length > 3) return title.toLowerCase().includes(abbr.toLowerCase());
  return title.split(/[^A-Za-z0-9]+/).includes(abbr);
}

function titleHasName(title: string, name: string): boolean {
  const phrase = words(name);
  if (phrase.length === 0) return false;
  if (phrase.length === 1 && phrase[0]!.length <= 3) return titleHasAbbr(title, name);
  const hay = words(title);
  return hay.some((_, i) => phrase.every((w, j) => hay[i + j] === w));
}

function titleNamesTeam(title: string, team: Pick<Team, 'name' | 'abbr' | 'shortName'>): boolean {
  if (titleHasName(title, team.name)) return true;
  if (team.shortName && titleHasName(title, team.shortName)) return true;
  return titleHasAbbr(title, team.abbr);
}

/** The game a clip names: its linked id, else a title that names one of today's games. */
export function gameOfClip(clip: Clip, games: readonly GameView[]): GameView | undefined {
  if (clip.gameId) {
    const linked = games.find((g) => g.id === clip.gameId);
    if (linked) return linked;
  }
  return games.find(
    (g) => titleNamesTeam(clip.title, g.away) || titleNamesTeam(clip.title, g.home),
  );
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
  if (game) return isFavoriteGame(game, favorites);
  return favorites.some((f) => titleNamesTeam(clip.title, f));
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
