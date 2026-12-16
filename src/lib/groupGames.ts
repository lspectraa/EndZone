import type { GameView } from '../types';
import { boardFor } from './boards';
import type { FavoriteTeam } from './favorites';
import { kickoffLabel } from './format';
import { isFavoriteGame, statusOf } from './liveFilters';
import { LEAGUE_ORDER, leagueName, leagueSub, tabFor, type LeagueTab, type SportTab } from './sportTabs';

export type GroupMode = 'league' | 'status' | 'conf' | 'time';

export interface GameGroup {
  key: string;
  title: string;
  games: GameView[];
  /** League groups: the generic sport name ("Pro football"), when it differs from the title. */
  sub?: string;
  /** League groups: a followed league with no games today (shown as a collapsed strip). */
  off?: boolean;
}

export interface GroupOpts {
  mineFirst: boolean;
  sport: SportTab;
  favorites: readonly FavoriteTeam[];
  now?: number;
  /** League mode: followed leagues with no games today, placed in league order as strips. */
  offSeason?: readonly LeagueTab[];
}

function conferenceName(g: GameView): string | null {
  return g.away.conference || g.home.conference || null;
}

function confTitle(g: GameView, sport: SportTab): string {
  const name = conferenceName(g);
  if (name) return sport === 'all' ? `${boardFor(g.sport).sport} · ${name}` : name;
  return boardFor(g.sport).league;
}

/** "Conference" when any game carries one, otherwise "League". Hockey's "Division" is just the feed's text. */
export function groupControlLabel(games: readonly GameView[]): 'Conference' | 'League' {
  return games.some((g) => conferenceName(g)) ? 'Conference' : 'League';
}

function push(map: Map<string, GameGroup>, key: string, title: string, g: GameView) {
  const cur = map.get(key);
  if (cur) cur.games.push(g);
  else map.set(key, { key, title, games: [g] });
}

/**
 * Group a slate. With `mineFirst`, starred games form "★ Your teams" and leave the other groups.
 */
export function groupBy(list: readonly GameView[], mode: GroupMode, opts: GroupOpts): GameGroup[] {
  const mine = opts.mineFirst ? list.filter((g) => isFavoriteGame(g, opts.favorites)) : [];
  const rest = opts.mineFirst ? list.filter((g) => !isFavoriteGame(g, opts.favorites)) : [...list];
  const groups: GameGroup[] = [];
  if (mine.length) groups.push({ key: 'mine', title: '★ Your teams', games: mine });

  if (mode === 'league') {
    for (const tab of LEAGUE_ORDER) {
      const games = rest.filter((g) => tabFor(g) === tab);
      const title = leagueName(tab, games);
      const sub = leagueSub(tab, title);
      if (games.length) groups.push({ key: `league-${tab}`, title, sub, games });
      else if (opts.offSeason?.includes(tab) && !mine.some((g) => tabFor(g) === tab)) {
        groups.push({ key: `off-${tab}`, title, sub, games: [], off: true });
      }
    }
    return groups;
  }

  if (mode === 'status') {
    const order: { key: string; title: string; status: 'live' | 'later' | 'final' }[] = [
      { key: 'live', title: 'Live now', status: 'live' },
      { key: 'later', title: 'Later', status: 'later' },
      { key: 'final', title: 'Final', status: 'final' },
    ];
    for (const row of order) {
      const games = rest.filter((g) => statusOf(g) === row.status);
      if (games.length) groups.push({ key: row.key, title: row.title, games });
    }
    return groups;
  }

  if (mode === 'conf') {
    const map = new Map<string, GameGroup>();
    for (const g of rest) {
      const title = confTitle(g, opts.sport);
      push(map, title, title, g);
    }
    groups.push(...map.values());
    return groups;
  }

  const started = rest.filter((g) => statusOf(g) === 'live');
  const later = rest.filter((g) => statusOf(g) === 'later');
  const finals = rest.filter((g) => statusOf(g) === 'final');
  if (started.length) groups.push({ key: 'started', title: 'Already started', games: started });
  const slots = new Map<string, GameGroup>();
  for (const g of later) {
    const title = kickoffLabel(g.startsAt, opts.now);
    push(slots, title, title, g);
  }
  groups.push(...slots.values());
  if (finals.length) groups.push({ key: 'final', title: 'Final', games: finals });
  return groups;
}

/** Show the first `cap` games unless the group is expanded. `rest` is how many "Show N more" covers. */
export function capGroup(
  games: readonly GameView[],
  cap: number,
  expanded: boolean,
): { shown: GameView[]; rest: number } {
  if (expanded || games.length <= cap) return { shown: [...games], rest: 0 };
  return { shown: games.slice(0, cap), rest: games.length - cap };
}
