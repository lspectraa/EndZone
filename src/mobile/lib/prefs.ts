import {
  MAX_MOBILE_TILES,
  SENSITIVITY_DEFAULT,
  SENSITIVITY_MAX,
  SENSITIVITY_MIN,
  type Layout,
} from './tileSlots';

/** Phone-only preferences, stored on the phone (localStorage). Nothing here is secret. */
export interface MobilePrefs {
  layout: Layout;
  /** Director sensitivity 1–7: how eagerly a waiting game takes a screen (swap margin). */
  sensitivity: number;
  /** Screens that play on mobile data (Wi-Fi always plays 4). */
  cellularTiles: 1 | 2 | 4;
  /** Cap streams at 720p on mobile data. */
  cellularCap720: boolean;
  /** Keep playing the audio when EndZone is in the background or the screen is off. */
  backgroundAudio: boolean;
  /** Go to picture-in-picture when you leave the app while a game plays. */
  autoPip: boolean;
  /** The one-time "Tap the screen for controls" hint was shown. */
  hintSeen: boolean;
}

export const PREFS_KEY = 'endzone.mobile.prefs';

export const DEFAULT_PREFS: MobilePrefs = {
  layout: 'one_plus_three',
  sensitivity: SENSITIVITY_DEFAULT,
  cellularTiles: 2,
  cellularCap720: true,
  backgroundAudio: true,
  autoPip: true,
  hintSeen: false,
};

/** Validate stored prefs; unknown or bad fields fall back to the defaults. */
export function parsePrefs(raw: string | null): MobilePrefs {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    // Corrupt value: defaults.
  }
  const bool = (k: keyof MobilePrefs) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_PREFS[k]);
  const s =
    typeof o.sensitivity === 'number' && Number.isFinite(o.sensitivity) ? Math.round(o.sensitivity) : null;
  const ct = o.cellularTiles;
  return {
    layout: o.layout === 'grid' || o.layout === 'one_plus_three' ? o.layout : DEFAULT_PREFS.layout,
    sensitivity: s !== null && s >= SENSITIVITY_MIN && s <= SENSITIVITY_MAX ? s : DEFAULT_PREFS.sensitivity,
    cellularTiles: ct === 1 || ct === 2 || ct === 4 ? ct : DEFAULT_PREFS.cellularTiles,
    cellularCap720: bool('cellularCap720') as boolean,
    backgroundAudio: bool('backgroundAudio') as boolean,
    autoPip: bool('autoPip') as boolean,
    hintSeen: bool('hintSeen') as boolean,
  };
}

export function loadPrefs(): MobilePrefs {
  try {
    return parsePrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(p: MobilePrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // Holds for this session.
  }
}

export type NetKind = 'wifi' | 'cellular' | 'unknown';

/** Screens that may play now. */
export function capacityFor(p: MobilePrefs, net: NetKind): number {
  return net === 'cellular' ? p.cellularTiles : MAX_MOBILE_TILES;
}

/** Network Information API (Chrome / Android WebView); unknown elsewhere. */
export function currentNet(): NetKind {
  const c = (navigator as Navigator & { connection?: { type?: string } }).connection;
  if (!c?.type) return 'unknown';
  if (c.type === 'cellular') return 'cellular';
  if (c.type === 'wifi' || c.type === 'ethernet') return 'wifi';
  return 'unknown';
}

export const SENSITIVITY_LABELS: Record<number, string> = {
  1: 'Calm',
  2: 'Steady',
  3: 'Patient',
  4: 'Balanced',
  5: 'Keen',
  6: 'Eager',
  7: 'Twitchy',
};
