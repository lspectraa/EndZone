import type { LiveSectionId } from './liveConfig';
import type { SportTab } from './sportTabs';

/** Persisted Live-page choices. Same try/catch pattern as the desktop view prefs. */
const KEYS = {
  collapsed: 'endzone.live.collapsed',
  view: 'endzone.live.view',
  pinned: 'endzone.channels.pinned',
  watchLater: 'endzone.watchLater',
  alertRules: 'endzone.alertRules',
  lastSeen: 'endzone.live.lastSeen',
} as const;

export type Density = 'cards' | 'rows';
export type GroupByMode = 'status' | 'conf' | 'time';

export interface LiveViewPrefs {
  group: GroupByMode;
  density: Density;
  mineFirst: boolean;
  sport: SportTab;
  status: 'all' | 'live' | 'later' | 'final';
  conf: string;
}

const SPORTS: SportTab[] = ['all', 'cfb', 'pfb', 'cbb', 'pbb', 'hockey', 'soccer', 'baseball'];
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

const GROUPS: GroupByMode[] = ['status', 'conf', 'time'];
const DENSITIES: Density[] = ['cards', 'rows'];

export function loadLiveView(): LiveViewPrefs {
  const v = parseJson<Partial<LiveViewPrefs>>(read(KEYS.view));
  return {
    group: v && GROUPS.includes(v.group as GroupByMode) ? (v.group as GroupByMode) : 'status',
    density: v && DENSITIES.includes(v.density as Density) ? (v.density as Density) : 'cards',
    mineFirst: v?.mineFirst === true,
    sport: v && SPORTS.includes(v.sport as SportTab) ? (v.sport as SportTab) : 'all',
    status: v && STATUSES.includes(v.status as LiveViewPrefs['status']) ? (v.status as LiveViewPrefs['status']) : 'all',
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

export function loadWatchLater(): Record<string, 'remind' | 'auto'> {
  const v = parseJson<Record<string, string>>(read(KEYS.watchLater));
  if (!v || typeof v !== 'object') return {};
  const out: Record<string, 'remind' | 'auto'> = {};
  for (const [id, mode] of Object.entries(v)) {
    if (mode === 'remind' || mode === 'auto') out[id] = mode;
  }
  return out;
}

export function saveWatchLater(map: Record<string, 'remind' | 'auto'>) {
  write(KEYS.watchLater, JSON.stringify(map));
}

export function loadAlertRules(): Record<string, boolean> | null {
  const v = parseJson<Record<string, boolean>>(read(KEYS.alertRules));
  return v && typeof v === 'object' ? v : null;
}

export function saveAlertRules(rules: Record<string, boolean>) {
  write(KEYS.alertRules, JSON.stringify(rules));
}

export function loadLastSeen(): number | null {
  const n = Number(read(KEYS.lastSeen));
  return Number.isFinite(n) ? n : null;
}

export function saveLastSeen(now: number) {
  write(KEYS.lastSeen, String(now));
}
