import { useEffect, useMemo, useRef } from 'react';
import { FREEZE_STALL_GAP_MS } from '../players/freeze';
import type { TileView } from '../types';
import { DIAG_TEXT, eventSourceName, type DiagEventKind } from './diagnostics';
import { recordDiagEvent } from './diagnosticsStore';
import { rememberFailedSource } from './failedSources';
import { FREEZE_SWITCH_COOLDOWN_MS } from './freezeSwitch';
import { noteFallbackTried, STREAM_FALLBACK_CAP } from './streamFallback';

/**
 * What a frozen tile does, in order (ez-054): reload the same stream at the live edge, then put
 * another stream of the same game on the tile, and give the tile to another game only when this
 * game has no stream left. A frozen stream is usually a bad feed, not a bad game.
 */
export type FreezeStep = 'reload' | 'source' | 'game';

/** A tile that has not frozen for this long starts over with a reload the next time. */
export const FREEZE_QUIET_MS = 120_000;
/** A reload with no picture after this long counts as another freeze, like a first open. */
export const FREEZE_RELOAD_WAIT_MS = 20_000;
/** A media clock that moved less than this since the freeze is still stuck. */
const STILL_STUCK_S = 0.05;

/** What has been tried on one tile since its trouble began. */
export interface FreezeTrail {
  gameId: string | null;
  /** The stream the reload below belongs to. */
  streamKey: string;
  /** The last freeze. */
  at: number;
  reloadedAt: number | null;
  /** Searches for another stream of this game. */
  searches: number;
  /** When a search last found nothing. */
  emptyAt: number | null;
  /** Another game was asked for since the last reload. */
  askedGame: boolean;
}

interface Frozen {
  gameId: string | null;
  streamKey: string;
  now: number;
}

const recent = (trail: FreezeTrail | null, f: Pick<Frozen, 'gameId' | 'now'>): trail is FreezeTrail =>
  trail != null && trail.gameId === f.gameId && f.now - trail.at <= FREEZE_QUIET_MS;

/** The next step for a tile that just froze, and the trail to keep for the one after it. */
export function nextFreezeStep(
  prev: FreezeTrail | null,
  f: Frozen,
): { step: FreezeStep; trail: FreezeTrail; fresh: boolean } {
  const fresh = !recent(prev, f);
  let trail: FreezeTrail;
  if (!recent(prev, f)) {
    trail = {
      gameId: f.gameId,
      streamKey: f.streamKey,
      at: f.now,
      reloadedAt: null,
      searches: 0,
      emptyAt: null,
      askedGame: false,
    };
  } else if (prev.streamKey !== f.streamKey) {
    // A different stream of the same game: it gets its own reload. The searches still count.
    trail = { ...prev, streamKey: f.streamKey, at: f.now, reloadedAt: null, emptyAt: null, askedGame: false };
  } else {
    trail = { ...prev, at: f.now };
  }
  if (trail.reloadedAt == null) {
    return { step: 'reload', trail: { ...trail, reloadedAt: f.now }, fresh };
  }
  const nothingLeft =
    trail.searches >= STREAM_FALLBACK_CAP ||
    (trail.emptyAt != null && f.now - trail.emptyAt < FREEZE_QUIET_MS);
  if (!nothingLeft) {
    return { step: 'source', trail: { ...trail, searches: trail.searches + 1 }, fresh };
  }
  // No other game could take the tile either, so this stream is worth another reload now and then.
  if (trail.askedGame && f.now - trail.reloadedAt >= FREEZE_SWITCH_COOLDOWN_MS) {
    return { step: 'reload', trail: { ...trail, reloadedAt: f.now, askedGame: false }, fresh };
  }
  return { step: 'game', trail: { ...trail, askedGame: true }, fresh };
}

export interface FreezeRecoveryIo {
  tile: TileView;
  /** The tile is drawn and its stream runs. A tile that left the screen keeps its game. */
  watching: boolean;
  /** Load the stream again at the live edge. False when this player cannot. */
  reload: () => boolean;
  /** Put another stream of the same game on the tile. Rejects, or is undefined, when none is left. */
  findStream: (tile: number) => void | Promise<void> | undefined;
  /** Hand the tile to another game. */
  switchGame: (tile: number) => void;
  /** The "Finding another stream" note. */
  setSwitching: (on: boolean) => void;
  /** New trouble after a quiet spell: every stream of the game may be tried again. */
  onFresh: () => void;
}

export interface FreezeRecovery {
  /** The stream froze: take the next step. */
  frozen: (video: { currentTime: number }) => void;
  /** One poll. True once a reload has gone too long without a picture. */
  reloadStuck: (s: { now: number; readyState: number; hidden: boolean; idle: boolean }) => boolean;
  /** This game's streams all failed to load. During freeze recovery the tile goes to another game. */
  outOfStreams: () => void;
}

const streamKeyOf = (t: TileView): string => (t.source ? JSON.stringify(t.source.kind) : 'none');

/** Freeze recovery for one tile. The desktop and the phone tile share it. */
export function useFreezeRecovery(io: FreezeRecoveryIo): FreezeRecovery {
  const live = useRef(io);
  live.current = io;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMemo(() => {
    let trail: FreezeTrail | null = null;
    /** A reload was asked for and no frame has come back yet. */
    let waiting: { streamKey: string; since: number; polledAt: number } | null = null;

    const note = (tile: TileView, kind: DiagEventKind, reason: string) =>
      recordDiagEvent({ kind, tile: tile.index, source: eventSourceName(tile), reason });

    const search = async (video: { currentTime: number }) => {
      const start = live.current.tile;
      const streamKey = streamKeyOf(start);
      const stuckAt = video.currentTime;
      const source = start.source;
      if (source) {
        const kind = source.kind;
        const address = kind.kind === 'stream_url' || kind.kind === 'tuner' ? kind.url : '';
        const sourceId = source.id ?? '';
        if (start.gameId) rememberFailedSource(start.gameId, sourceId, address);
        noteFallbackTried(start.index, sourceId);
      }
      note(start, 'fallback', `${DIAG_TEXT.fallbackTrying}: ${DIAG_TEXT.freezeReason}`);
      live.current.setSwitching(true);
      let found = false;
      try {
        const pending = live.current.findStream(start.index);
        if (pending) {
          await pending;
          found = true;
        }
      } catch {
        // No other stream for this game.
      }
      if (!mounted.current) return;
      note(start, 'fallback', found ? DIAG_TEXT.fallbackFound : DIAG_TEXT.fallbackNone);
      const now = live.current.tile;
      // The tile moved on during the search. Its own stream decides what the tile shows now.
      if (streamKeyOf(now) !== streamKey || now.gameId !== start.gameId) return;
      live.current.setSwitching(false);
      if (found) return;
      if (trail) trail = { ...trail, emptyAt: Date.now() };
      // The picture may have come back during the search. Only a stuck stream loses its game.
      if (live.current.watching && Math.abs(video.currentTime - stuckAt) <= STILL_STUCK_S) frozen(video);
    };

    const frozen = (video: { currentTime: number }) => {
      const { tile } = live.current;
      const now = Date.now();
      const f: Frozen = { gameId: tile.gameId ?? null, streamKey: streamKeyOf(tile), now };
      let next = nextFreezeStep(trail, f);
      trail = next.trail;
      if (next.fresh) live.current.onFresh();
      if (next.step === 'reload') {
        if (live.current.reload()) {
          waiting = { streamKey: f.streamKey, since: now, polledAt: now };
          note(tile, 'freeze', DIAG_TEXT.freezeReload);
          return;
        }
        next = nextFreezeStep(trail, f);
        trail = next.trail;
      }
      if (next.step === 'source') void search(video);
      else if (next.step === 'game') live.current.switchGame(tile.index);
    };

    return {
      frozen,
      reloadStuck: ({ now, readyState, hidden, idle }) => {
        if (!waiting) return false;
        if (idle || readyState >= 2 || waiting.streamKey !== streamKeyOf(live.current.tile)) {
          waiting = null;
          return false;
        }
        // A hidden page and a machine that slept load nothing. The wait starts over after them.
        if (hidden || now - waiting.polledAt > FREEZE_STALL_GAP_MS) waiting.since = now;
        waiting.polledAt = now;
        if (now - waiting.since <= FREEZE_RELOAD_WAIT_MS) return false;
        waiting = null;
        return true;
      },
      outOfStreams: () => {
        const { tile, watching } = live.current;
        if (!watching || !recent(trail, { gameId: tile.gameId ?? null, now: Date.now() })) return;
        live.current.switchGame(tile.index);
      },
    };
  }, []);
}
