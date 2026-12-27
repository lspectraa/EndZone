import {
  DIAG_EVENT_CAP,
  redactDiagText,
  type DiagEvent,
  type DiagEventKind,
  type StreamPlayState,
  type TilePlayback,
} from './diagnostics';

export interface DiagStoreSnapshot {
  events: readonly DiagEvent[];
  playback: Readonly<Record<number, TilePlayback>>;
  rev: number;
}

type Listener = () => void;

let events: DiagEvent[] = [];
let playback: Record<number, TilePlayback> = {};
let rev = 0;
let snapshot: DiagStoreSnapshot = { events, playback, rev };
const listeners = new Set<Listener>();

function emit() {
  rev += 1;
  snapshot = { events: events.slice(), playback: { ...playback }, rev };
  for (const listener of listeners) listener();
}

export function getDiagSnapshot(): DiagStoreSnapshot {
  return snapshot;
}

export function subscribeDiag(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keep the newest {@link DIAG_EVENT_CAP} events. Source and reason are redacted on the way in. */
export function recordDiagEvent(input: {
  kind: DiagEventKind;
  tile: number;
  source: string;
  reason: string;
  at?: number;
}): DiagEvent {
  const event: DiagEvent = {
    at: input.at ?? Date.now(),
    kind: input.kind,
    tile: input.tile,
    source: redactDiagText(input.source) || 'none',
    reason: redactDiagText(input.reason) || input.kind,
  };
  events = [...events, event].slice(-DIAG_EVENT_CAP);
  emit();
  return event;
}

export function reportTilePlayback(tile: number, state: StreamPlayState, detail?: string): void {
  const next: TilePlayback = {
    tile,
    state,
    detail: detail ? redactDiagText(detail) : undefined,
  };
  const prev = playback[tile];
  if (prev && prev.state === next.state && prev.detail === next.detail) return;
  playback = { ...playback, [tile]: next };
  emit();
}

export function clearTilePlayback(tile: number): void {
  if (!(tile in playback)) return;
  const next = { ...playback };
  delete next[tile];
  playback = next;
  emit();
}

/** Tests start from an empty session. */
export function resetDiagStore(): void {
  events = [];
  playback = {};
  emit();
}
