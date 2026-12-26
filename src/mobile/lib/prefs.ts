import { layoutChoice, MAX_MOBILE_TILES, type Layouts } from './tileSlots';

/**
 * Phone-only preferences, stored on the phone (localStorage). Nothing here is secret. The swap
 * margin is not here: the phone uses the director's shared switch margin (`directorMargin`).
 */
export interface MobilePrefs {
  /**
   * The multiview's layout, upright and sideways, each on its own (ez-040). Earlier builds saved one
   * `layout` for both; it is not carried over, so both start on Auto.
   */
  layouts: Layouts;
  /** Screens that play on mobile data (Wi-Fi always plays 4). */
  cellularTiles: 1 | 2 | 4;
  /** Cap streams at 720p on mobile data. */
  cellularCap720: boolean;
  /** Keep playing the audio when EndZone is in the background or the screen is off. */
  backgroundAudio: boolean;
  /** Go to picture-in-picture when you leave the app while a game plays. */
  autoPip: boolean;
  /** The score and the clock over the games (ez-033). */
  scorebug: boolean;
  /** The one-time "Tap the screen for controls" hint was shown. */
  hintSeen: boolean;
}

export const PREFS_KEY = 'endzone.mobile.prefs';

export const DEFAULT_PREFS: MobilePrefs = {
  layouts: { portrait: 'auto', landscape: 'auto' },
  cellularTiles: 2,
  cellularCap720: true,
  backgroundAudio: true,
  autoPip: true,
  scorebug: true,
  hintSeen: false,
};

/**
 * Validate stored prefs; unknown or bad fields fall back to the defaults. The director dial an
 * earlier build saved is an unknown key now and is dropped: the phone's swap margin is the shared
 * `directorMargin` setting (ADR-012).
 */
export function parsePrefs(raw: string | null): MobilePrefs {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    // Corrupt value: defaults.
  }
  const bool = (k: keyof MobilePrefs) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_PREFS[k]);
  const ct = o.cellularTiles;
  const saved = (o.layouts && typeof o.layouts === 'object' ? o.layouts : {}) as Record<string, unknown>;
  const layoutFor = <K extends keyof Layouts>(k: K): Layouts[K] =>
    (layoutChoice(typeof saved[k] === 'string' ? saved[k] : null, k) ?? DEFAULT_PREFS.layouts[k]) as Layouts[K];
  return {
    layouts: { portrait: layoutFor('portrait'), landscape: layoutFor('landscape') },
    cellularTiles: ct === 1 || ct === 2 || ct === 4 ? ct : DEFAULT_PREFS.cellularTiles,
    cellularCap720: bool('cellularCap720') as boolean,
    backgroundAudio: bool('backgroundAudio') as boolean,
    autoPip: bool('autoPip') as boolean,
    scorebug: bool('scorebug') as boolean,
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

/**
 * Screens that may play now. "1 game only" both ways plays one stream. Picked for one way only, the
 * other games keep playing unseen, or a turn of the phone would drop them and load others.
 */
export function capacityFor(p: MobilePrefs, net: NetKind): number {
  const portraitOne = p.layouts.portrait === 'single';
  const landscapeOne = p.layouts.landscape === 'single' || p.layouts.landscape === 'focus';
  if (portraitOne && landscapeOne) return 1;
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
