import type {
  Command,
  CommandResult,
  LinearChannel,
  ManifestRead,
  Settings,
  SourcesState,
  StreamTriage,
  TunerChannel,
  UiSnapshot,
} from '../types';

/** Everything the UI needs from the shell. Tauri implements it for real; the browser fallback
 * plays an engine-exported demo timeline so `npm run dev` and tests work without Rust. */
export interface Bridge {
  readonly kind: 'tauri' | 'browser' | 'static';
  /** Subscribe to engine snapshots. Returns an unsubscribe function. */
  subscribe(onSnapshot: (s: UiSnapshot) => void): () => void;
  command(cmd: Command): Promise<CommandResult>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Store a secret (API key) in the local settings file. The UI never reads it back. */
  setSecret(kind: 'cfbd' | 'youtube', value: string): Promise<Settings>;
  /** "Retry now" on the data status line: poll the data adapter on the next tick. */
  retryData(): Promise<void>;
  listSources(): Promise<SourcesState>;
  addStreamUrl(url: string, hint: string | null): Promise<SourcesState>;
  readManifest(url: string): Promise<ManifestRead>;
  readChannelStreams(manifestUrl: string, channelId: string, contentType: string): Promise<StreamTriage>;
  addAddonStream(
    manifestUrl: string,
    channelId: string,
    channelName: string,
    index: number,
    contentType: string,
  ): Promise<SourcesState>;
  readTuner(host: string): Promise<TunerChannel[]>;
  importM3u(text: string): Promise<TunerChannel[]>;
  addChannel(channel: TunerChannel): Promise<SourcesState>;
  removeSource(id: string): Promise<SourcesState>;
  assignSource(tile: number, sourceId: string | null): Promise<SourcesState>;
  /**
   * Find one stream for this game and put it on a tile. Looks at saved sources
   * first, then one channel in a saved add-on.
   */
  watchGame(gameId: string): Promise<number>;
  /** Linear networks from saved add-ons. Empty when none are saved or none list a channel. */
  listLinearChannels(): Promise<LinearChannel[]>;
  /** Open one linear network on a tile. Commercial detection stays off for it. */
  watchChannel(manifestUrl: string, channelId: string, contentType: string, name: string): Promise<number>;
  /** Swap this tile to another saved stream of the same game. */
  tryMirror(tile: number): Promise<SourcesState>;
  /** Search the catalogs again and replace this tile with a stream at a different address. */
  findAnother(tile: number): Promise<number>;
  openExternal(url: string): Promise<void>;
  openProviderWindow(tile: number, url: string): Promise<void>;
}

export const DEFAULT_SETTINGS: Settings = {
  dataAdapter: 'demo',
  cfbdKeyHint: 'not set',
  espnPersonalUseAck: false,
  directorMargin: 12,
  directorStickiness: 10,
  highlightDiscount: 0.55,
  watermarkConfidence: 0.7,
  directorLookahead: true,
  favoriteMustFeature: false,
  featuredBreakPolicy: 'swap_to_next_best',
  pinMode: 'pause_for_tile',
  spoilerFree: false,
  newsFeeds: [],
  clipPlaylists: [],
  youtubeKeyHint: 'not set',
  useMpvForTuners: false,
  savedAddons: [],
  favoriteSports: [],
  favoriteTeams: [],
  baseballNoHitWatch: true,
  baseballPitchingChangeBreaks: true,
  espnSportPaths: [],
  masterVolume: 100,
  masterMuted: false,
  breakCheckMs: 1_000,
  scoreboardPollMs: 15_000,
  playsPollMs: 15_000,
  bigMomentHoldMs: 15_000,
  defaultStreamDelayMs: 0,
};

export class BridgeError extends Error {}

/** Client-side mirror of the core's http(s) URL check (the shell re-validates). */
export function validateHttpUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return 'Enter a URL';
  if (/\s/.test(s)) return "URLs can't contain spaces";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return 'That is not a valid URL';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    return 'Only http:// and https:// URLs are supported here';
  if (!u.hostname) return 'The URL is missing a host';
  return null;
}

/**
 * Client-side mirror of the core's scoreboard path check (`sanitize_sport_path`; the core
 * re-validates). Returns the cleaned path, or an error in plain words.
 */
export function cleanSportPath(input: string): { path: string } | { error: string } {
  const p = input.trim().replace(/^\/+|\/+$/g, '');
  if (!p) return { error: 'Enter a scoreboard path' };
  if (p.includes('://')) return { error: 'Enter the path only, not a full web address' };
  if (p.split('/').some((seg) => seg === '' || seg === '.' || seg === '..'))
    return { error: 'Path segments can’t be empty, “.” or “..”' };
  if (!/^[A-Za-z0-9/_-]+$/.test(p)) return { error: 'Use letters, digits, “/”, “-” and “_” only' };
  return { path: p };
}

export function validateManifestUrl(input: string): string | null {
  const e = validateHttpUrl(input);
  if (e) return e;
  const u = new URL(input.trim());
  if (!u.pathname.endsWith('/manifest.json')) return 'Add-on manifest URLs end in /manifest.json';
  return null;
}
