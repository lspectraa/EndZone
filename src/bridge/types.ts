import type {
  AddonInfo,
  ChannelView,
  ClipSourceCheck,
  ClipSourceStatus,
  Command,
  CommandResult,
  DetectedKind,
  DisplayMode,
  EntryChange,
  FeedCheck,
  FeedStatusView,
  GameDetail,
  NewsPage,
  NewsQuery,
  RosterTeam,
  FoundStream,
  LinearChannel,
  ManifestRead,
  SaveSourceRequest,
  Settings,
  SourcePreview,
  SourcesState,
  TestVerdict,
  UiSnapshot,
} from '../types';
import type { PadSnapshot } from '../lib/input/gamepad';
import { PREVIEW_CLIP_PRESETS, PREVIEW_CLIP_SOURCES } from '../lib/clipSources';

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
  setSecret(kind: 'youtube', value: string): Promise<Settings>;
  /** "Retry now" on the data status line: poll the data adapter on the next tick. */
  retryData(): Promise<void>;
  listSources(): Promise<SourcesState>;
  /** How many streams are saved, without the list. Asked every few seconds (`countSources`). */
  sourceCount?(): Promise<number>;
  /** What an add-on lists (its manage view shows these, and can save one). */
  readManifest(url: string): Promise<ManifestRead>;
  /** Save one stream from an add-on channel. Adding only saves; nothing goes on a tile. */
  addAddonStream(
    manifestUrl: string,
    channelId: string,
    channelName: string,
    index: number,
    contentType: string,
  ): Promise<SourcesState>;
  /** Settings › Sources paste box / dropped `.m3u`: detect the type and look at the address. */
  detectSource(text: string, fileName?: string | null, kind?: DetectedKind | null): Promise<SourcePreview>;
  /** Save what the preview found. Adding only saves. */
  saveSource(request: SaveSourceRequest): Promise<SourcesState>;
  /** One edit to an entry: pause, rename, move, hide channels, toggle groups or catalogs… */
  editSource(id: string, change: EntryChange): Promise<SourcesState>;
  /** Remove an entry and its channels. `undoRemoveSource` brings it back within ten seconds. */
  removeSourceEntry(id: string): Promise<SourcesState>;
  undoRemoveSource(id: string): Promise<SourcesState>;
  listChannels(id: string): Promise<ChannelView[]>;
  /** Manual check of one entry, or every enabled entry when `id` is null. */
  checkSource(id: string | null): Promise<SourcesState>;
  /** Read a playlist or tuner again from its address ("Refresh now"). */
  refreshSource(id: string): Promise<SourcesState>;
  /** Streams in your sources for a team or game. Never plays anything. */
  findStreams(query: string): Promise<FoundStream[]>;
  /** Check that a stream address answers (saved stream, or an address being edited). */
  testStream(
    target: { sourceId: string } | { url: string; headers: [string, string][] },
  ): Promise<TestVerdict>;
  /** Pin a stream for a game (tried first), or clear it with null. */
  pinStream(gameId: string, sourceId: string | null): Promise<SourcesState>;
  /** What an add-on provides, with catalog toggles and its configure page. */
  addonDetails(id: string): Promise<AddonInfo>;
  /**
   * Remove on a desktop tile: closes the tile with this stream. A game's own stream leaves Sources; a
   * channel stays (ADR-019).
   */
  removeSource(id: string): Promise<SourcesState>;
  /** With `was`, only while the tile still shows that. It rejects with `TILE_CHANGED` when not. */
  assignSource(tile: number, sourceId: string | null, was?: TileWas): Promise<SourcesState>;
  /**
   * Find one stream for this game and put it on a tile. Looks at saved sources
   * first, then one channel in a saved add-on.
   */
  watchGame(gameId: string): Promise<number>;
  /** Linear networks from saved add-ons. Empty when none are saved or none list a channel. */
  listLinearChannels(): Promise<LinearChannel[]>;
  /** Open one linear network on a tile. Commercial detection stays off for it. */
  watchChannel(manifestUrl: string, channelId: string, contentType: string, name: string): Promise<number>;
  /** Swap this tile to another saved stream of the same game. `was` as in `assignSource`. */
  tryMirror(tile: number, was?: TileWas): Promise<SourcesState>;
  /**
   * Search the catalogs again and replace this tile with a stream at a different address. A tile that
   * changes during the search keeps what it has, with or without `was`.
   */
  findAnother(tile: number, was?: TileWas): Promise<number>;
  getNews(query?: NewsQuery): Promise<NewsPage>;
  /** League teams, including ones with no game on this date. */
  teamCatalog(): Promise<RosterTeam[]>;
  getFeeds(): Promise<FeedStatusView[]>;
  checkFeed(url: string): Promise<FeedCheck>;
  /** How each clip channel and playlist was last read. */
  getClipSources(): Promise<ClipSourceStatus[]>;
  /** What a YouTube link, `@name` or id leads to. Nothing is saved. */
  checkClipSource(text: string): Promise<ClipSourceCheck>;
  refreshNews(feedId?: string): Promise<void>;
  openNews(id: string): Promise<void>;
  /** Cached summary for the open stats panel. Null in the demo and until ESPN is acknowledged. */
  gameDetail(gameId: string): Promise<GameDetail | null>;
  openExternal(url: string): Promise<void>;
  openProviderWindow(tile: number, url: string): Promise<void>;
  /** Game Mode detection and the window's fullscreen state (desktop shell; ez-002). */
  displayMode?(): Promise<DisplayMode>;
  /**
   * Controllers the desktop shell reads natively, in the standard layout (the `pads` event).
   * The webview's Gamepad API can miss a pad; the controller input merges both.
   */
  onPads?(cb: (pads: PadSnapshot[]) => void): () => void;
  /**
   * The desktop window was minimized or hidden (true) or shown again (false), the `window-away`
   * event. Not every webview fires `visibilitychange` for a minimized window; picture samples
   * pause on either (ez-006).
   */
  onWindowAway?(cb: (away: boolean) => void): () => void;
  /** Ask the OS to keep the display on, or take that back (desktop shell; ez-055). */
  keepAwake?(on: boolean): Promise<void>;
}

export const DEFAULT_SETTINGS: Settings = {
  dataAdapter: 'demo',
  espnPersonalUseAck: false,
  directorMargin: 12,
  directorStickiness: 10,
  highlightDiscount: 0.55,
  watermarkConfidence: 0.7,
  directorLookahead: true,
  favoriteMustFeature: false,
  featuredBreakPolicy: 'swap_to_next_best',
  pinMode: 'pause_for_tile',
  newsFeeds: [
    { id: 'espn-ncf', label: 'ESPN College Football', url: '', enabled: true, builtin: true },
    { id: 'yahoo-cfb', label: 'Yahoo Sports College Football', url: '', enabled: true, builtin: true },
    { id: 'espn-pro-football', label: 'ESPN Pro Football', url: '', enabled: true, builtin: true },
    { id: 'yahoo-pro-football', label: 'Yahoo Sports Pro Football', url: '', enabled: true, builtin: true },
    { id: 'espn-ncb', label: 'ESPN College Basketball', url: '', enabled: true, builtin: true },
    { id: 'yahoo-cbb', label: 'Yahoo Sports College Basketball', url: '', enabled: true, builtin: true },
    { id: 'espn-pro-basketball', label: 'ESPN Pro Basketball', url: '', enabled: true, builtin: true },
    {
      id: 'yahoo-pro-basketball',
      label: 'Yahoo Sports Pro Basketball',
      url: '',
      enabled: true,
      builtin: true,
    },
    { id: 'espn-hockey', label: 'ESPN Hockey', url: '', enabled: true, builtin: true },
    { id: 'yahoo-hockey', label: 'Yahoo Sports Hockey', url: '', enabled: true, builtin: true },
    { id: 'espn-soccer', label: 'ESPN Soccer', url: '', enabled: true, builtin: true },
    { id: 'yahoo-soccer', label: 'Yahoo Sports Soccer', url: '', enabled: true, builtin: true },
    { id: 'espn-baseball', label: 'ESPN Baseball', url: '', enabled: true, builtin: true },
    { id: 'yahoo-baseball', label: 'Yahoo Sports Baseball', url: '', enabled: true, builtin: true },
  ],
  newsOnLive: true,
  newsFillTiles: true,
  newsImagesOnMetered: false,
  clipSources: PREVIEW_CLIP_SOURCES,
  clipPresets: PREVIEW_CLIP_PRESETS,
  youtubeKeyHint: 'not set',
  useMpvForTuners: false,
  dynamicBackground: true,
  keepAwake: true,
  savedAddons: [],
  favoriteSports: [],
  favoriteTeams: [],
  sportMultipliers: {},
  teamMultipliers: [],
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
  autoLayoutSettleMs: 8_000,
  autoLayoutFocus: true,
  // The browser preview and the tests start set up; `?setup=1` shows the first run.
  setupDone: true,
};

export class BridgeError extends Error {}

/**
 * What a tile showed when a search for another stream of its game began (ez-075). The shell compares
 * it with the tile in the same step as the change.
 */
export interface TileWas {
  /** Null is a tile that had no game yet, and is not compared. */
  gameId: string | null;
  sourceId: string | null;
}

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
