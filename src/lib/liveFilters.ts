import type { GameView } from '../types';
import { showsOnBoard, boardFor } from './boards';
import type { FavoriteTeam } from './favorites';
import { starTeams } from './fightCard';
import { STATUS_CHIP_FILTERS_HERO } from './liveConfig';
import { gameLeagueName, sportTabName, tabFor, type SportTab } from './sportTabs';

export type GameFilter = 'all' | 'live' | 'later' | 'final' | 'fav';

export interface GameGroups {
  live: GameView[];
  paused: GameView[];
  later: GameView[];
  final: GameView[];
}

/** Live now, half & delayed, later, final (feed order inside each). */
export function groupGames(games: readonly GameView[]): GameGroups {
  const out: GameGroups = { live: [], paused: [], later: [], final: [] };
  for (const g of games) {
    if (g.status === 'in_progress') out.live.push(g);
    else if (g.status === 'halftime' || g.status === 'intermission' || g.status === 'delayed')
      out.paused.push(g);
    else if (g.status === 'scheduled') out.later.push(g);
    else out.final.push(g);
  }
  return out;
}

/**
 * Same match as the desktop Home: the team's board id, plus teams saved before sports existed
 * (sport ""). A card is a favorite's when they are in any of its bouts.
 */
export function isFavoriteGame(g: GameView, favorites: readonly FavoriteTeam[]): boolean {
  const sport = boardFor(g.sport).favoriteId;
  const ids = new Set(starTeams(g).map((t) => t.id));
  return favorites.some((f) => ids.has(f.id) && (f.sport === sport || f.sport === ''));
}

export function filterGames(
  games: readonly GameView[],
  f: GameFilter,
  isFav: (g: GameView) => boolean,
): GameView[] {
  switch (f) {
    case 'live':
      return games.filter((g) => ['in_progress', 'halftime', 'intermission', 'delayed'].includes(g.status));
    case 'later':
      return games.filter((g) => g.status === 'scheduled');
    case 'final':
      return games.filter((g) => g.status === 'final' || g.status === 'postponed');
    case 'fav':
      return games.filter(isFav);
    case 'all':
      return [...games];
    default: {
      const never: never = f;
      return never;
    }
  }
}

export interface LiveFilters {
  sport: SportTab;
  status: 'all' | 'live' | 'later' | 'final';
  conf: string;
}

export function statusOf(g: GameView): 'live' | 'later' | 'final' {
  switch (g.status) {
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'live';
    case 'scheduled':
      return 'later';
    case 'final':
    case 'postponed':
      return 'final';
    default: {
      const never: never = g.status;
      return never;
    }
  }
}

function conferenceOf(g: GameView): string | null {
  return g.away.conference || g.home.conference || null;
}

function matchesConf(g: GameView, conf: string, favorites: readonly FavoriteTeam[]): boolean {
  if (conf === 'all') return true;
  if (conf === 'top25') return g.away.rank != null || g.home.rank != null;
  if (conf === 'mine') return isFavoriteGame(g, favorites);
  return g.away.conference === conf || g.home.conference === conf;
}

/** Board + sport + conference. Status is not applied; the hero, channels and games share this list. */
export function slate(
  games: readonly GameView[],
  f: LiveFilters,
  favorites: readonly FavoriteTeam[],
  now: number,
): GameView[] {
  return games.filter((g) => {
    if (!showsOnBoard(g, now)) return false;
    if (f.sport !== 'all' && tabFor(g) !== f.sport) return false;
    return matchesConf(g, f.conf, favorites);
  });
}

export function withStatus(list: readonly GameView[], status: LiveFilters['status']): GameView[] {
  if (status === 'all') return [...list];
  return list.filter((g) => statusOf(g) === status);
}

export function statusCounts(list: readonly GameView[]): {
  all: number;
  live: number;
  later: number;
  final: number;
} {
  const c = { all: list.length, live: 0, later: 0, final: 0 };
  for (const g of list) c[statusOf(g)] += 1;
  return c;
}

/** `all`, `top25`, conferences in feed order, then `mine`. No conference names when the feed has none. */
export function confChips(games: readonly GameView[], sport: SportTab): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const g of games) {
    if (sport !== 'all' && tabFor(g) !== sport) continue;
    for (const c of [g.away.conference, g.home.conference]) {
      if (!c || seen.has(c)) continue;
      seen.add(c);
      names.push(c);
    }
  }
  return ['all', 'top25', ...names, 'mine'];
}

/** Sport and conference always apply. Status applies only when `STATUS_CHIP_FILTERS_HERO` is on. */
export function heroPool(
  games: readonly GameView[],
  f: LiveFilters,
  favorites: readonly FavoriteTeam[],
  now: number,
): GameView[] {
  const base = slate(games, f, favorites, now);
  return STATUS_CHIP_FILTERS_HERO ? withStatus(base, f.status) : base;
}

export function hasConference(g: GameView): boolean {
  return conferenceOf(g) != null;
}

/** Live search copy (ez-062). */
export const LIVE_SEARCH = {
  label: 'Search games',
  placeholder: 'Team, league, or event',
  empty: 'No games match that search.',
  clear: 'Clear search',
} as const;

function searchHaystack(g: GameView): string {
  const parts: string[] = [
    g.away.name,
    g.home.name,
    g.away.abbr,
    g.home.abbr,
    g.away.shortName ?? '',
    g.home.shortName ?? '',
    g.league ?? '',
    gameLeagueName(g),
    sportTabName(tabFor(g)),
    g.sport ?? '',
    g.note ?? '',
    ...(g.broadcasts ?? []),
  ];
  if (g.fightCard) {
    parts.push(g.fightCard.name, g.fightCard.shortName, g.fightCard.promotion, g.fightCard.venue ?? '');
    for (const bout of g.fightCard.bouts) {
      for (const fighter of bout.fighters) {
        parts.push(fighter.name, fighter.lastName);
      }
    }
  } else {
    for (const team of starTeams(g)) parts.push(team.name, team.abbr);
  }
  return parts.join(' ').toLowerCase();
}

/** Every word of the query appears in the game's names, league, sport, or event note. */
export function matchesGameSearch(g: GameView, query: string): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const hay = searchHaystack(g);
  return tokens.every((token) => hay.includes(token));
}

export function searchGames(games: readonly GameView[], query: string): GameView[] {
  if (!query.trim()) return [...games];
  return games.filter((g) => matchesGameSearch(g, query));
}
