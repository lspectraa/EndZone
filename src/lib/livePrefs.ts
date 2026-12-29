import type { FollowedList } from './followList';
import { DAY_WINDOW_TITLES, type LiveSectionId } from './liveConfig';
import type { SportTab } from './sportTabs';

/** Persisted Live-page choices. Same try/catch pattern as the desktop view prefs. */
const KEYS = {
  collapsed: 'endzone.live.collapsed',
  view: 'endzone.live.view',
  pinned: 'endzone.channels.pinned',
  addAtStart: 'endzone.live.addAtStart',
  followList: 'endzone.live.followList',
} as const;

export type Density = 'cards' | 'rows';
export type GroupByMode = 'league' | 'status' | 'conf' | 'day' | 'time';

export interface LiveViewPrefs {
  group: GroupByMode;
  density: Density;
  mineFirst: boolean;
  sport: SportTab;
  status: 'all' | 'live' | 'later' | 'final';
  conf: string;
}

const SPORTS: SportTab[] = ['all', 'cfb', 'pfb', 'cbb', 'pbb', 'hockey', 'soccer', 'baseball', 'mma'];
const STATUSES: LiveViewPrefs['status'][] = ['all', 'live', 'later', 'final'];

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The choice still holds for this session.
  }
}

function parseJson<T>(raw: string | null): T | null {
  if (raw == null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function loadCollapsed(): Partial<Record<string, boolean>> {
  const v = parseJson<Partial<Record<string, boolean>>>(read(KEYS.collapsed));
  return v && typeof v === 'object' ? v : {};
}

export function saveCollapsed(section: LiveSectionId | string, collapsed: boolean) {
  const cur = loadCollapsed();
  cur[section] = collapsed;
  write(KEYS.collapsed, JSON.stringify(cur));
}

const GROUPS: GroupByMode[] = ['league', 'status', 'conf', 'day', 'time'];
const DENSITIES: Density[] = ['cards', 'rows'];

/** Desktop Home: grouped by league, ★ Your teams first (Blitz ez-009). */
export const DESKTOP_VIEW_DEFAULTS = { group: 'league', mineFirst: true } as const;
/** The phone's Live page keeps its own defaults. */
export const PHONE_VIEW_DEFAULTS = { group: 'status', mineFirst: false } as const;

/**
 * `density`: the default before the user picks one. Desktop and phone both start on cards.
 * `defaults`: the grouping and Your-teams-first before the user picks one. A saved pick wins.
 */
export function loadLiveView(
  density: Density = 'cards',
  defaults: { group: GroupByMode; mineFirst: boolean } = DESKTOP_VIEW_DEFAULTS,
): LiveViewPrefs {
  const v = parseJson<Partial<LiveViewPrefs>>(read(KEYS.view));
  return {
    group: v && GROUPS.includes(v.group as GroupByMode) ? (v.group as GroupByMode) : defaults.group,
    density: v && DENSITIES.includes(v.density as Density) ? (v.density as Density) : density,
    mineFirst: typeof v?.mineFirst === 'boolean' ? v.mineFirst : defaults.mineFirst,
    sport: v && SPORTS.includes(v.sport as SportTab) ? (v.sport as SportTab) : 'all',
    status:
      v && STATUSES.includes(v.status as LiveViewPrefs['status'])
        ? (v.status as LiveViewPrefs['status'])
        : 'all',
    conf: typeof v?.conf === 'string' && v.conf !== '' ? v.conf : 'all',
  };
}

export function saveLiveView(prefs: LiveViewPrefs) {
  write(KEYS.view, JSON.stringify(prefs));
}

export function loadPinned(): string[] {
  const v = parseJson<string[]>(read(KEYS.pinned));
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

export function savePinned(ids: readonly string[]) {
  write(KEYS.pinned, JSON.stringify([...ids]));
}

/** Unique, non-empty strings; anything else in a saved list is dropped. */
function idList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))];
}

/** Ids of the games marked Add at game start (ez-020). */
export function loadAddAtStart(): readonly string[] {
  return idList(parseJson<unknown>(read(KEYS.addAtStart)));
}

export function saveAddAtStart(ids: readonly string[]) {
  write(KEYS.addAtStart, ids.length > 0 ? JSON.stringify(ids) : null);
}

/** The Recommended today list the multiview follows (ez-027), or null. */
export function loadFollowList(): FollowedList | null {
  const v = parseJson<Partial<FollowedList>>(read(KEYS.followList));
  if (!v || typeof v !== 'object') return null;
  if (!v.list || !Object.hasOwn(DAY_WINDOW_TITLES, v.list)) return null;
  if (!v.sport || !SPORTS.includes(v.sport) || typeof v.until !== 'number') return null;
  return {
    list: v.list,
    sport: v.sport,
    conf: typeof v.conf === 'string' && v.conf !== '' ? v.conf : 'all',
    until: v.until,
    games: idList(v.games),
    opened: idList(v.opened),
    left: idList(v.left),
    off: idList(v.off),
  };
}

export function saveFollowList(followed: FollowedList | null) {
  write(KEYS.followList, followed && JSON.stringify(followed));
}
