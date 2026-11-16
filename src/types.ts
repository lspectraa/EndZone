// TypeScript mirror of the engine's serde types (crates/endzone-core/src/engine.rs and friends).
// Keep in sync with the Rust structs: field names are camelCase, enum values snake_case.

import type { FavoriteTeam } from './lib/favorites';

export type Side = 'home' | 'away';
export type GameStatus = 'scheduled' | 'in_progress' | 'halftime' | 'intermission' | 'final';
export type BreakState = 'live' | 'likely_break' | 'break' | 'halftime' | 'intermission' | 'final';
export type DetectionMode = 'data_and_scorebug' | 'data_only';
export type ReasonId = 'red_zone' | 'wp_swing' | 'close_late' | 'upset' | 'just_scored' | 'pinned';
export type Stoppage =
  | 'kickoff'
  | 'score_pat'
  | 'change_of_possession'
  | 'quarter_end'
  | 'team_timeout'
  | 'two_minute_mark'
  | 'halftime'
  | 'unknown';
export type EngineMode = 'demo' | 'live' | 'replay';
export type ToastKind = 'switch' | 'suggestion' | 'info';

export interface Team {
  id: string;
  abbr: string;
  name: string;
  color: string;
  rank: number | null;
  /** Nickname when it differs from `name`. */
  shortName?: string;
  /** HTTPS logo from the data feed. */
  logo?: string | null;
}

export interface GameView {
  id: string;
  home: Team;
  away: Team;
  homeScore: number;
  awayScore: number;
  status: GameStatus;
  period: number;
  clockSecs: number;
  clockLabel: string;
  situationLabel: string;
  possession: Side | null;
  homeWp: number | null;
  redZone: boolean;
  breakState: BreakState;
  /** Missing on older snapshots; those are college football. */
  sport?: Sport;
}

export type Sport = 'college_football' | 'pro_football' | 'hockey' | 'basketball';

export interface TileBreakView {
  state: BreakState;
  since: number;
  confidence: number;
  cause: Stoppage | null;
  evidence: string;
  chip: string;
  countdown: string | null;
  countdownMs: number | null;
  muted: boolean;
  halftime: boolean;
  mode: DetectionMode;
  backFlash: string | null;
}

export type SourceKind =
  | { kind: 'stream_url'; url: string; headers?: [string, string][] }
  | { kind: 'video_embed'; video_id: string }
  | { kind: 'provider_window'; external_url: string }
  | { kind: 'tuner'; url: string; channel: string; name: string }
  | { kind: 'demo' };

export interface TileSource {
  /** Absent on older snapshots. */
  id?: string;
  label: string;
  typeLabel: string;
  detail: string;
  kind: SourceKind;
}

export interface TileView {
  index: number;
  gameId: string | null;
  featured: boolean;
  audible: boolean;
  pinned: boolean;
  redZone: boolean;
  brk: TileBreakView;
  source: TileSource | null;
  detection: DetectionMode;
  delayMs: number;
  /** The user edited the delay. Absent on older snapshots. */
  delayLocked?: boolean;
  /** What a decoded picture is doing. Absent on older snapshots. */
  picture?: PictureStatus;
  matchedBy: string | null;
  /** Milliseconds until a final stream closes. Absent when it is staying up. */
  closesInMs?: number | null;
}

export type PictureStatus = 'off' | 'learning' | 'reading' | 'held';

export interface Caption {
  reason: ReasonId;
  reasonLabel: string;
  kicker: string;
  headline: string;
  context: string;
}

export interface DwellView {
  remainingMs: number;
  minMs: number;
  progressPermille: number;
  label: string;
}

export interface TileScore {
  tile: number;
  gameId: string;
  matchup: string;
  leverage: number;
  reason: ReasonId;
  excluded: boolean;
  breakState: BreakState;
}

export interface ToastView {
  id: number;
  kind: ToastKind;
  text: string;
  at: number;
}

export interface NewsItem {
  id: string;
  headline: string;
  source: string;
  at: number;
  url: string | null;
}

export interface Clip {
  id: string;
  title: string;
  durationSecs: number;
  gameId: string | null;
  channel: string;
  videoId: string | null;
  url: string | null;
  at: number;
}

/** Data-feed problem or empty-state line (core `health::DataStatus`). Plain words, hosts only. */
export type DataStatusKind =
  'offline' | 'rate_limited' | 'bad_key' | 'adapter_error' | 'no_games' | 'no_adapter';
export type DataRecovery = 'retry_now' | 'open_settings';

export interface DataStatus {
  kind: DataStatusKind;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  /** Milliseconds until the next automatic try; null waits for the user. */
  retryInMs: number | null;
  /** Age of the newest data on screen; null when nothing has loaded yet. */
  dataAgeMs: number | null;
  actions: DataRecovery[];
}

export interface UiSnapshot {
  now: number;
  mode: EngineMode;
  games: GameView[];
  tiles: TileView[];
  featured: number | null;
  pinned: number | null;
  directorOn: boolean;
  audioFollow: boolean;
  audioTile: number | null;
  caption: Caption | null;
  dwell: DwellView | null;
  lockOn: boolean;
  leverage: TileScore[];
  toasts: ToastView[];
  news: NewsItem[];
  clips: Clip[];
  /** Absent when the data feed is healthy (and always in demo mode). */
  dataStatus?: DataStatus | null;
}

export type Command =
  | { type: 'toggle_pin'; tile: number }
  | { type: 'feature'; tile: number }
  | { type: 'unpin' }
  | { type: 'its_back'; tile: number }
  | { type: 'not_a_break'; tile: number }
  | { type: 'set_director'; on: boolean }
  | { type: 'set_audio_follow'; on: boolean }
  | { type: 'set_audio_tile'; tile: number }
  | { type: 'clear_audio' }
  | { type: 'keep_stream'; tile: number }
  | { type: 'nudge_delay'; tile: number; delta_ms: number }
  | { type: 'set_delay_follow'; tile: number; on: boolean }
  | { type: 'observe_frame'; tile: number; width: number; height: number; gray: string }
  | { type: 'map_tile'; tile: number; game_id: string | null };

export interface CommandResult {
  ok: boolean;
  message: string | null;
}

// ---- settings & sources (src-tauri/src/settings.rs, sources commands) ----

export type BreakPresentation = 'dim' | 'collapse';
export type DataAdapterId = 'demo' | 'cfbd' | 'espn';

export interface Settings {
  dataAdapter: DataAdapterId;
  /** Never the key itself: "not set" / "set (…7f2a)". */
  cfbdKeyHint: string;
  /** User acknowledged the personal-use-only notice for the ESPN adapter. */
  espnPersonalUseAck: boolean;
  sensitivity: number;
  minDwellS: number;
  redZoneLock: boolean;
  breakPresentation: BreakPresentation;
  featuredBreakPolicy: 'swap_to_next_best' | 'hold_slate';
  pinMode: 'pause_for_tile' | 'turn_director_off';
  spoilerFree: boolean;
  audioFollow: boolean;
  newsFeeds: { label: string; url: string }[];
  /** Video-platform playlist ids for the clip strip (user-supplied; none bundled). */
  clipPlaylists: string[];
  youtubeKeyHint: string;
  useMpvForTuners: boolean;
  /** Add-on manifests the user saved. Empty until they save one. */
  savedAddons: { name: string; url: string }[];
  /** Favorite-sport ids. Stored for a later bias; not applied yet. */
  favoriteSports: string[];
  /** Teams the user starred. Stored for a later bias; not applied yet. */
  favoriteTeams: FavoriteTeam[];
}

export interface UserSource {
  id: string;
  label: string;
  kind: SourceKind;
  broadcastHint: string | null;
  /** Stream title and other text used to match a game. */
  matchText?: string;
  origin: string;
}

export interface TileAssignment {
  index: number;
  sourceId: string | null;
  gameId: string | null;
  matchedBy: string | null;
  delayMs: number;
  detection: DetectionMode;
}

export interface SourcesState {
  sources: UserSource[];
  tiles: TileAssignment[];
}

export interface HandlingLine {
  text: string;
  supported: boolean;
}

export interface ListedChannel {
  id: string;
  type: string;
  name: string;
  description?: string | null;
  catalog: string;
}

export interface ManifestRead {
  name: string;
  version: string;
  supportsLive: boolean;
  hasStreams: boolean;
  catalogs: { type: string; id: string; name: string | null }[];
  handling: HandlingLine[];
  channels: ListedChannel[];
}

export interface StreamTriage {
  accepted: { label: string; kind: SourceKind; notWebReady: boolean; handledAs: string }[];
  ignored: [string, string][];
}

export interface TunerChannel {
  number: string | null;
  name: string;
  url: string;
  hd: boolean;
  drm: boolean;
  group: string | null;
  headers: [string, string][];
}
