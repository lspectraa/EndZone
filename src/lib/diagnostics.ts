import { matchup } from './format';
import { formatKnob } from './settingsControls';
import type {
  BreakState,
  DataStatus,
  EngineMode,
  GameView,
  PictureStatus,
  Removal,
  RemovalReason,
  SourceKind,
  TileBreakView,
  TileSource,
  TileView,
  UiSnapshot,
} from '../types';

/** How many freeze and fallback events the session keeps (ez-064). */
export const DIAG_EVENT_CAP = 32;

/** Copy for the read-only Diagnostics panel and the report it copies. */
export const DIAG_TEXT = {
  title: 'Diagnostics',
  blurb:
    'Read-only stream, delay and commercial-break state for this session. Stream addresses, tokens and keys are never shown.',
  copy: 'Copy report',
  copied: 'Copied',
  copyFailed: "Couldn't copy the report",
  session: 'Session',
  tiles: 'Tiles',
  events: 'Recent events',
  noTiles: 'No tiles are on the board.',
  noEvents: 'No freezes, fallbacks or removed games.',
  idle: 'idle',
  playing: 'playing',
  loading: 'loading',
  frozen: 'frozen',
  error: 'error',
  none: 'none',
  delayManual: 'manual',
  delayPicture: 'learned from picture clock',
  delayHeld: 'held',
  delayLearning: 'learning from picture clock',
  delayDefault: 'default',
  pictureOff: 'Off',
  pictureLearning: 'Learning',
  pictureReading: 'Reading',
  pictureHeld: 'Held',
  freezeReason: 'picture stopped advancing',
  freezeReload: 'reloading the stream at the live edge',
  fallbackTrying: 'trying another source',
  fallbackFound: 'another source is on the tile',
  fallbackNone: 'no other stream for this game',
  opened: 'Opened',
  sources: 'Sources',
  staysInSources: 'stays in Sources',
  reportTitle: 'EndZone diagnostics',
  director: 'Director',
  featured: 'Featured',
  audio: 'Audio',
  data: 'Data',
  stream: 'Stream',
  source: 'Source',
  delay: 'Delay',
  break: 'Break',
  evidence: 'Evidence',
  chip: 'Chip',
  on: 'on',
  off: 'off',
  locked: 'locked',
  picture: 'picture',
  confidence: 'confidence',
  cause: 'cause',
  halftime: 'halftime',
  commercial: 'commercial',
  detectionOff: 'detection off',
  healthy: 'healthy',
  generated: 'Generated',
  mode: 'Mode',
  featuredTile: 'Featured tile',
  audioTile: 'Audio tile',
  tileWord: 'tile',
  tilesWord: 'tiles',
} as const;

const REMOVAL_TEXT: Record<RemovalReason, string> = {
  ended: 'the game ended',
  called_off: 'the game was called off',
  open_too_long: 'open too long',
  off_board: 'the game is off the scoreboard',
  by_user: 'you removed it',
};

export function tileWord(index: number): string {
  return `${DIAG_TEXT.tileWord} ${index + 1}`;
}

export function tilesSummary(count: number): string {
  return `${count} ${DIAG_TEXT.tilesWord}`;
}

export type StreamPlayState = 'playing' | 'loading' | 'frozen' | 'error' | 'idle';

export type DiagEventKind = 'freeze' | 'fallback' | 'removed';

export interface TilePlayback {
  tile: number;
  state: StreamPlayState;
  /** Short player message. Already free of URLs; still redacted before display. */
  detail?: string;
}

export interface DiagEvent {
  at: number;
  kind: DiagEventKind;
  /** Null for a stream that was only in Sources. */
  tile: number | null;
  source: string;
  reason: string;
}

export type DelayOrigin = 'picture' | 'held' | 'manual' | 'learning' | 'default';

export interface DiagTileRow {
  index: number;
  name: string;
  openedAt: number | null;
  stream: StreamPlayState;
  streamDetail: string;
  sourceLabel: string;
  sourceKind: string;
  delayMs: number;
  delayLabel: string;
  delayOrigin: DelayOrigin;
  delayOriginLabel: string;
  picture: PictureStatus;
  pictureLabel: string;
  delayLocked: boolean;
  breakState: BreakState;
  breakConfidence: number;
  breakEvidence: string;
  breakCause: string;
  breakChip: string;
  halftime: boolean;
  commercial: boolean;
  breaksOff: boolean;
}

export interface DiagSession {
  now: number;
  mode: EngineMode;
  directorOn: boolean;
  featured: number | null;
  audioTile: number | null;
  dataTitle: string;
  dataMessage: string;
}

export interface DiagReportInput {
  snap: Pick<
    UiSnapshot,
    'now' | 'mode' | 'directorOn' | 'featured' | 'audioTile' | 'dataStatus' | 'tiles' | 'games' | 'removals'
  >;
  playback: Readonly<Record<number, TilePlayback>>;
  events: readonly DiagEvent[];
}

const URI_RE = /\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/\S+/g;
const PCT_URI_RE = /\b[a-zA-Z][a-zA-Z0-9+.-]*%3A%2F%2F\S+/gi;
const SCHEMELESS_RE = /(^|[\s("'=])\/\/[^\s"'<>]+/g;
const USERINFO_RE = /\b[^\s:@]+:[^\s@]+@[^\s/]+(?:\/[^\s"'<>]*)?/g;
const BARE_HOST_PATH_RE = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?\/[^\s"'<>]*/gi;
const LOCAL_ADDR_RE = /\b(?:localhost|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:\/[^\s"'<>]*)?/gi;
const AUTH_HEADER_RE = /\b(?:Authorization|Cookie)\s*:\s*.+$/gim;
const BEARER_RE = /\b(?:Bearer|Basic)\s+\S+/gi;
const SECRET_KEY =
  'sig|signature|key|api[_-]?key|apikey|pass|password|passwd|pwd|token|access[_-]?token|refresh[_-]?token|auth|secret|session|authorization|credential';
const SECRET_ASSIGN_RE = new RegExp(
  `\\b(?:${SECRET_KEY})s?\\s*(?:=|:|%3D)\\s*(?:"[^"]*"|'[^']*'|[^\\s"'&,;]+)`,
  'gi',
);
const QUERY_RE = /\?[^\s"'<>]*/g;

/** Strip URLs, query strings, tokens, passwords and keys. Hosts may remain, as in `health.rs`. */
export function redactDiagText(value: string): string {
  return value
    .replace(AUTH_HEADER_RE, (m) => `${m.split(':')[0]}: [redacted]`)
    .replace(URI_RE, '[redacted]')
    .replace(PCT_URI_RE, '[redacted]')
    .replace(SCHEMELESS_RE, '$1[redacted]')
    .replace(USERINFO_RE, '[redacted]')
    .replace(LOCAL_ADDR_RE, '[redacted]')
    .replace(BARE_HOST_PATH_RE, '[redacted]')
    .replace(BEARER_RE, (m) => `${m.split(/\s+/)[0]} [redacted]`)
    .replace(SECRET_ASSIGN_RE, (m) => `${m.split(/(?:=|:|%3D)/i)[0]!.trim()}: [redacted]`)
    .replace(QUERY_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Copy text to the clipboard. Uses the async clipboard API when it works, then a
 * temporary off-screen textarea and `document.execCommand('copy')`.
 */
export async function copyDiagText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // WebView and non-secure contexts reject the async clipboard; try the fallback.
  }
  return copyDiagTextFallback(text);
}

function copyDiagTextFallback(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  area.style.top = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export function sourceKindLabel(kind: SourceKind | undefined): string {
  if (!kind) return DIAG_TEXT.none;
  switch (kind.kind) {
    case 'stream_url':
      return 'stream';
    case 'video_embed':
      return 'video embed';
    case 'provider_window':
      return 'provider window';
    case 'tuner':
      return 'tuner';
    case 'demo':
      return 'demo';
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** Label and kind only. Never the address, headers, video id or query. */
export function redactSource(source: TileSource | null): { label: string; kind: string; typeLabel: string } {
  if (!source) return { label: DIAG_TEXT.none, kind: DIAG_TEXT.none, typeLabel: DIAG_TEXT.none };
  const label = redactDiagText(source.label) || redactDiagText(source.typeLabel) || DIAG_TEXT.none;
  return {
    label,
    kind: sourceKindLabel(source.kind),
    typeLabel: redactDiagText(source.typeLabel) || sourceKindLabel(source.kind),
  };
}

export function pictureStatusLabel(status: PictureStatus | undefined): string {
  const pic = status ?? 'off';
  switch (pic) {
    case 'off':
      return DIAG_TEXT.pictureOff;
    case 'learning':
      return DIAG_TEXT.pictureLearning;
    case 'reading':
      return DIAG_TEXT.pictureReading;
    case 'held':
      return DIAG_TEXT.pictureHeld;
    default: {
      const never: never = pic;
      return never;
    }
  }
}

export function delayOrigin(tile: Pick<TileView, 'delayLocked' | 'picture'>): DelayOrigin {
  if (tile.delayLocked) return 'manual';
  const pic = tile.picture ?? 'off';
  switch (pic) {
    case 'reading':
      return 'picture';
    case 'held':
      return 'held';
    case 'learning':
      return 'learning';
    case 'off':
      return 'default';
    default: {
      const never: never = pic;
      return never;
    }
  }
}

export function delayOriginLabel(origin: DelayOrigin): string {
  switch (origin) {
    case 'picture':
      return DIAG_TEXT.delayPicture;
    case 'held':
      return DIAG_TEXT.delayHeld;
    case 'manual':
      return DIAG_TEXT.delayManual;
    case 'learning':
      return DIAG_TEXT.delayLearning;
    case 'default':
      return DIAG_TEXT.delayDefault;
    default: {
      const never: never = origin;
      return never;
    }
  }
}

export function streamStateLabel(state: StreamPlayState): string {
  switch (state) {
    case 'playing':
      return DIAG_TEXT.playing;
    case 'loading':
      return DIAG_TEXT.loading;
    case 'frozen':
      return DIAG_TEXT.frozen;
    case 'error':
      return DIAG_TEXT.error;
    case 'idle':
      return DIAG_TEXT.idle;
    default: {
      const never: never = state;
      return never;
    }
  }
}

/** Player flags from a tile's freeze poll, mapped to the diagnostics stream state. */
export function playbackFromFlags(flags: {
  hasSource: boolean;
  error: string | null;
  switching: boolean;
  frozen: boolean;
  readyState: number | null;
  stopped?: boolean;
}): { state: StreamPlayState; detail: string } {
  if (!flags.hasSource || flags.stopped) return { state: 'idle', detail: '' };
  if (flags.error) return { state: 'error', detail: redactDiagText(flags.error) };
  if (flags.frozen) return { state: 'frozen', detail: '' };
  if (flags.switching || flags.readyState == null || flags.readyState < 2) {
    return { state: 'loading', detail: '' };
  }
  return { state: 'playing', detail: '' };
}

export function inferStreamState(
  tile: TileView,
  playback: TilePlayback | undefined,
): { state: StreamPlayState; detail: string } {
  if (!tile.source) return { state: 'idle', detail: '' };
  if (playback) {
    return { state: playback.state, detail: redactDiagText(playback.detail ?? '') };
  }
  const kind = tile.source.kind.kind;
  if (kind === 'demo' || kind === 'video_embed' || kind === 'provider_window') {
    return { state: 'playing', detail: '' };
  }
  return { state: 'loading', detail: '' };
}

function breakCauseLabel(cause: TileBreakView['cause']): string {
  return cause ?? DIAG_TEXT.none;
}

function tileName(tile: TileView, games: readonly GameView[]): string {
  const g = games.find((x) => x.id === tile.gameId);
  if (g) return redactDiagText(matchup(g));
  return redactSource(tile.source).label;
}

export function diagTileRow(
  tile: TileView,
  games: readonly GameView[],
  playback: TilePlayback | undefined,
): DiagTileRow {
  const src = redactSource(tile.source);
  const stream = inferStreamState(tile, playback);
  const origin = delayOrigin(tile);
  const brk = tile.brk;
  return {
    index: tile.index,
    name: tileName(tile, games),
    openedAt: tile.openedAt ?? null,
    stream: stream.state,
    streamDetail: stream.detail,
    sourceLabel: src.label,
    sourceKind: src.kind,
    delayMs: tile.delayMs,
    delayLabel: formatKnob(tile.delayMs),
    delayOrigin: origin,
    delayOriginLabel: delayOriginLabel(origin),
    picture: tile.picture ?? 'off',
    pictureLabel: pictureStatusLabel(tile.picture),
    delayLocked: tile.delayLocked === true,
    breakState: brk.state,
    breakConfidence: brk.confidence,
    breakEvidence: redactDiagText(brk.evidence),
    breakCause: breakCauseLabel(brk.cause),
    breakChip: redactDiagText(brk.chip),
    halftime: brk.halftime,
    commercial: brk.state === 'break' && !brk.halftime,
    breaksOff: tile.breaksOff === true,
  };
}

export function diagSession(snap: DiagReportInput['snap']): DiagSession {
  const data: DataStatus | null | undefined = snap.dataStatus;
  return {
    now: snap.now,
    mode: snap.mode,
    directorOn: snap.directorOn,
    featured: snap.featured,
    audioTile: snap.audioTile,
    dataTitle: data ? redactDiagText(data.title) : DIAG_TEXT.healthy,
    dataMessage: data ? redactDiagText(data.message) : '',
  };
}

function stamp(at: number): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  return d.toISOString();
}

/** The time, with its date when that is not today. */
export function diagTime(at: number, now = Date.now()): string {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? d.toLocaleTimeString() : d.toLocaleString();
}

function removalEvent(r: Removal): DiagEvent {
  const opened =
    r.openedAt == null ? [] : [`${DIAG_TEXT.opened.toLowerCase()} ${diagTime(r.openedAt, r.at)}`];
  const stays = r.sourceRemoved ? [] : [DIAG_TEXT.staysInSources];
  return {
    at: r.at,
    kind: 'removed',
    tile: r.tile,
    source: redactDiagText(r.name) || DIAG_TEXT.none,
    reason: [REMOVAL_TEXT[r.reason], ...opened, ...stays].join(' · '),
  };
}

/**
 * The log, oldest first: what the player noted in this session, and the games the app removed, which
 * the shell keeps and limits. A run of freezes does not push those out (ez-087).
 */
export function diagEvents(events: readonly DiagEvent[], removals: readonly Removal[] = []): DiagEvent[] {
  return [...events, ...removals.map(removalEvent)].sort((a, b) => a.at - b.at);
}

/** Where an event was. */
export function eventPlace(ev: DiagEvent): string {
  return ev.tile == null ? DIAG_TEXT.sources : tileWord(ev.tile);
}

function tileHeading(row: DiagTileRow): string {
  return `${tileWord(row.index)} · ${row.name}`;
}

/** Plain-text / markdown report. URLs and secrets are stripped even if a caller forgot. */
export function formatDiagnosticsReport(input: DiagReportInput): string {
  const session = diagSession(input.snap);
  const rows = input.snap.tiles.map((t) => diagTileRow(t, input.snap.games, input.playback[t.index]));
  const lines: string[] = [
    `# ${DIAG_TEXT.reportTitle}`,
    `${DIAG_TEXT.generated}: ${stamp(Date.now())}`,
    '',
    `## ${DIAG_TEXT.session}`,
    `${DIAG_TEXT.mode}: ${session.mode}`,
    `${DIAG_TEXT.director}: ${session.directorOn ? DIAG_TEXT.on : DIAG_TEXT.off}`,
    `${DIAG_TEXT.featuredTile}: ${session.featured == null ? DIAG_TEXT.none : session.featured + 1}`,
    `${DIAG_TEXT.audioTile}: ${session.audioTile == null ? DIAG_TEXT.none : session.audioTile + 1}`,
    `${DIAG_TEXT.data}: ${session.dataTitle}${session.dataMessage ? ` — ${session.dataMessage}` : ''}`,
    '',
    `## ${DIAG_TEXT.tiles}`,
  ];
  if (rows.length === 0) {
    lines.push(DIAG_TEXT.noTiles);
  } else {
    for (const row of rows) {
      lines.push(`### ${tileHeading(row)}`);
      lines.push(
        `${DIAG_TEXT.stream}: ${streamStateLabel(row.stream)}${row.streamDetail ? ` (${row.streamDetail})` : ''}`,
      );
      lines.push(`${DIAG_TEXT.source}: ${row.sourceLabel} · ${row.sourceKind}`);
      if (row.openedAt != null) lines.push(`${DIAG_TEXT.opened}: ${stamp(row.openedAt)}`);
      lines.push(
        `${DIAG_TEXT.delay}: ${row.delayLabel} · ${row.delayOriginLabel} · ${DIAG_TEXT.picture} ${row.pictureLabel}${
          row.delayLocked ? ` · ${DIAG_TEXT.locked}` : ''
        }`,
      );
      lines.push(
        `${DIAG_TEXT.break}: ${row.breakState} · ${DIAG_TEXT.confidence} ${row.breakConfidence.toFixed(2)} · ${DIAG_TEXT.cause} ${row.breakCause}` +
          `${row.halftime ? ` · ${DIAG_TEXT.halftime}` : ''}${row.commercial ? ` · ${DIAG_TEXT.commercial}` : ''}` +
          `${row.breaksOff ? ` · ${DIAG_TEXT.detectionOff}` : ''}`,
      );
      if (row.breakEvidence) lines.push(`${DIAG_TEXT.evidence}: ${row.breakEvidence}`);
      if (row.breakChip) lines.push(`${DIAG_TEXT.chip}: ${row.breakChip}`);
      lines.push('');
    }
  }
  lines.push(`## ${DIAG_TEXT.events}`);
  const events = diagEvents(input.events, input.snap.removals);
  if (events.length === 0) {
    lines.push(DIAG_TEXT.noEvents);
  } else {
    for (const ev of events) {
      lines.push(
        `- ${stamp(ev.at)} · ${ev.kind} · ${eventPlace(ev)} · ${redactDiagText(ev.source)} · ${redactDiagText(ev.reason)}`,
      );
    }
  }
  return redactDiagTextKeepNewlines(lines.join('\n'));
}

/** Same redaction as {@link redactDiagText}, keeping line breaks for the report. */
export function redactDiagTextKeepNewlines(value: string): string {
  return value
    .split('\n')
    .map((line) => redactDiagText(line))
    .join('\n');
}

export function eventSourceName(tile: TileView | undefined): string {
  if (!tile) return DIAG_TEXT.none;
  return redactSource(tile.source).label;
}
