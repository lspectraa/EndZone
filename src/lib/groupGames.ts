import type { GameView } from '../types';
import { boardFor, showsOnBoard } from './boards';
import type { FavoriteTeam } from './favorites';
import { dayLabel, kickoffLabel, localDay } from './format';
import { isFavoriteGame, statusOf } from './liveFilters';
import { LEAGUE_ORDER, leagueName, leagueSub, tabFor, type LeagueTab, type SportTab } from './sportTabs';

export type GroupMode = 'league' | 'status' | 'conf' | 'day' | 'time';

export interface GameGroup {
  key: string;
  title: string;
  games: GameView[];
  /** League groups: the league name, when the title is a different nickname from the feed. */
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

/**
 * The local day a game belongs to (`localDay`). A game that is on belongs to today, also when it started
 * before midnight. With no start time in the feed, a final is today's, as on the board (`showsOnBoard`), and
 * a game still to come has no day: null.
 */
function dayOf(g: GameView, now: number): number | null {
  const status = statusOf(g);
  if (status === 'live') return localDay(Math.max(g.startsAt ?? now, now));
  if (g.startsAt != null) return localDay(g.startsAt);
  return status === 'final' ? localDay(now) : null;
}

/** The board has games on more than one local day, so grouping by day says something (ez-070). */
export function hasManyDays(games: readonly GameView[], now: number): boolean {
  const days = new Set<number>();
  for (const g of games) {
    const day = showsOnBoard(g, now) ? dayOf(g, now) : null;
    if (day != null) days.add(day);
    if (days.size > 1) return true;
  }
  return false;
}

/**
 * The grouping to show for the one that was picked. Without conferences in the games, that choice would only
 * repeat League. With one day on the board, Day would be a single group, so its start times are shown.
 */
export function shownGroup(games: readonly GameView[], picked: GroupMode, manyDays: boolean): GroupMode {
  if (picked === 'conf' && groupControlLabel(games) !== 'Conference') return 'league';
  if (picked === 'day' && !manyDays) return 'time';
  return picked;
}

const DAY_ORDER = { live: 0, later: 1, final: 2 } as const;

/** Inside a day: the games that are on, then the ones to come by start time, then the finals. */
function byTimeOfDay(a: GameView, b: GameView): number {
  const status = statusOf(a);
  const order = DAY_ORDER[status] - DAY_ORDER[statusOf(b)];
  return order !== 0 || status !== 'later' ? order : (a.startsAt ?? 0) - (b.startsAt ?? 0);
}

/** Today, Tomorrow and the days after, then games with no start time, then the days before today. */
function dayGroups(games: readonly GameView[], now: number): GameGroup[] {
  const today = localDay(now);
  const days = new Map<number, GameView[]>();
  const undated: GameView[] = [];
  for (const g of games) {
    const day = dayOf(g, now);
    const same = day == null ? undated : days.get(day);
    if (same) same.push(g);
    else if (day != null) days.set(day, [g]);
  }
  const group = (day: number): GameGroup => ({
    key: `day-${day}`,
    title: dayLabel(day, now),
    games: (days.get(day) ?? []).sort(byTimeOfDay),
  });
  const order = [...days.keys()].sort((a, b) => a - b);
  return [
    ...order.filter((day) => day >= today).map(group),
    ...(undated.length ? [{ key: 'day-tbd', title: kickoffLabel(null), games: undated }] : []),
    ...order
      .filter((day) => day < today)
      .reverse()
      .map(group),
  ];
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

  if (mode === 'day') {
    groups.push(...dayGroups(rest, opts.now ?? Date.now()));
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
