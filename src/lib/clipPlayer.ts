/**
 * Talks to the YouTube embed (ez-022). The page may not load YouTube's own script (the content
 * policy is `script-src 'self'`), so this uses the messages that script sends: "listening" once
 * the frame has loaded, then the player reports its state and errors and takes commands.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { EMBED_ORIGIN, type ClipFailure } from './clips';

/** With no word from the player for this long, it didn't load (blocked, or no network). */
export const PLAYER_WAIT_MS = 20_000;
/** The player only answers once its page is up, so ask again until it does. */
const ASK_EVERY_MS = 1_000;

const PLAYING = 1;
const BUFFERING = 3;

const LINK = { id: 'endzone-clip', channel: 'widget' } as const;
const LISTENING = JSON.stringify({ event: 'listening', ...LINK });

export function playerCommand(func: string, args: readonly unknown[] = []): string {
  return JSON.stringify({ event: 'command', func, args, ...LINK });
}

export type PlayerEvent =
  /** The player answered. */
  | { kind: 'alive' }
  /** It takes commands now. */
  | { kind: 'ready' }
  | { kind: 'state'; playing: boolean }
  | { kind: 'error'; failure: ClipFailure };

/** YouTube's error codes (the IFrame API's `onError`) in the app's terms. */
export function failureOf(code: number): ClipFailure {
  switch (code) {
    case 100:
      return 'gone';
    case 101:
    case 150:
      return 'not_allowed';
    case 153:
      return 'refused';
    default:
      return 'error';
  }
}

/** One message from the player, or null when it isn't one. */
export function readPlayerMessage(data: unknown): PlayerEvent | null {
  if (typeof data !== 'string') return null;
  let m: { event?: unknown; info?: unknown } | null;
  try {
    m = JSON.parse(data) as typeof m;
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || typeof m.event !== 'string') return null;
  const state =
    m.event === 'onStateChange'
      ? m.info
      : m.info && typeof m.info === 'object'
        ? (m.info as { playerState?: unknown }).playerState
        : undefined;
  if (m.event === 'onError') return { kind: 'error', failure: failureOf(Number(m.info)) };
  if (typeof state === 'number') return { kind: 'state', playing: state === PLAYING || state === BUFFERING };
  return { kind: m.event === 'onReady' ? 'ready' : 'alive' };
}

function onConnection(fn: () => void): () => void {
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  return () => {
    window.removeEventListener('online', fn);
    window.removeEventListener('offline', fn);
  };
}

/** False only when the system says there is no connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    onConnection,
    () => navigator.onLine !== false,
    () => true,
  );
}

export interface PlayerReport {
  /** The player answered, so a lost connection no longer counts as "couldn't start". */
  alive: boolean;
  ready: boolean;
  playing: boolean;
  failure: ClipFailure | null;
}

const WAITING: PlayerReport = { alive: false, ready: false, playing: false, failure: null };

/**
 * One embed's state. `playKey` names one try of one clip: a new key starts from nothing.
 * The player follows the app's volume and mute.
 */
export function useClipPlayer({
  playKey,
  active,
  volume,
  muted,
  pauseWhenHidden,
}: {
  playKey: string;
  /** An embed is on screen. */
  active: boolean;
  volume: number;
  muted: boolean;
  /** The phone: no clip sound from the background. Fixed for as long as the player is up. */
  pauseWhenHidden: boolean;
}): {
  frame: RefObject<HTMLIFrameElement | null>;
  report: PlayerReport;
  onLoad: () => void;
  toggle: () => void;
} {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [held, setHeld] = useState<{ key: string; report: PlayerReport }>({ key: playKey, report: WAITING });
  const report = held.key === playKey ? held.report : WAITING;

  const send = useCallback((message: string) => {
    if (loaded.current) frame.current?.contentWindow?.postMessage(message, EMBED_ORIGIN);
  }, []);
  const onLoad = useCallback(() => {
    loaded.current = true;
    send(LISTENING);
  }, [send]);

  // A layout effect: it has to be listening before the frame can load.
  useLayoutEffect(() => {
    if (!active) return;
    loaded.current = false;
    const update = (patch: Partial<PlayerReport>) =>
      setHeld((cur) => {
        const was = cur.key === playKey ? cur.report : WAITING;
        const next = { ...was, ...patch };
        const same =
          cur.key === playKey &&
          (Object.keys(patch) as (keyof PlayerReport)[]).every((k) => was[k] === next[k]);
        return same ? cur : { key: playKey, report: next };
      });
    const ask = window.setInterval(() => send(LISTENING), ASK_EVERY_MS);
    const wait = window.setTimeout(() => {
      window.clearInterval(ask);
      update({ failure: 'timeout' });
    }, PLAYER_WAIT_MS);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== EMBED_ORIGIN || !e.source || e.source !== frame.current?.contentWindow) return;
      const event = readPlayerMessage(e.data);
      if (!event) return;
      window.clearInterval(ask);
      window.clearTimeout(wait);
      if (event.kind === 'error') update({ alive: true, playing: false, failure: event.failure });
      else if (event.kind === 'state') update({ alive: true, ready: true, playing: event.playing });
      else update(event.kind === 'ready' ? { alive: true, ready: true } : { alive: true });
      // Hidden before the player could take a pause: it would start by itself in the background.
      // Every such report gets a pause, because one sent this early may not hold.
      const starting = event.kind === 'ready' || (event.kind === 'state' && event.playing);
      if (starting && pauseWhenHidden && document.hidden) send(playerCommand('pauseVideo'));
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.clearInterval(ask);
      window.clearTimeout(wait);
      window.removeEventListener('message', onMessage);
    };
  }, [active, playKey, pauseWhenHidden, send]);

  useEffect(() => {
    if (!report.ready) return;
    send(playerCommand('setVolume', [volume]));
    send(playerCommand(muted ? 'mute' : 'unMute'));
  }, [report.ready, playKey, volume, muted, send]);

  useEffect(() => {
    if (!active || !pauseWhenHidden) return;
    const onVisibility = () => {
      if (document.hidden) send(playerCommand('pauseVideo'));
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [active, pauseWhenHidden, send]);

  const toggle = useCallback(
    () => send(playerCommand(report.playing ? 'pauseVideo' : 'playVideo')),
    [report.playing, send],
  );
  return { frame, report, onLoad, toggle };
}
