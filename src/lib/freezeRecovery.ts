import { useEffect, useMemo, useRef } from 'react';
import { FREEZE_STALL_GAP_MS } from '../players/freeze';
import type { TileView } from '../types';
import { DIAG_TEXT, eventSourceName, type DiagEventKind } from './diagnostics';
import { recordDiagEvent } from './diagnosticsStore';
import { rememberFailedSource } from './failedSources';
import { FREEZE_SWITCH_COOLDOWN_MS } from './freezeSwitch';
import { isTileChanged, noteFallbackTried, STREAM_FALLBACK_CAP } from './streamFallback';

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
  /**
   * The stream failed for good. True while the search for another one decides what the tile does next:
   * the error card (`show`) then waits, and comes up only when the search finds nothing (ez-075).
   */
  failedInSearch: (show: () => void) => boolean;
}

/** One stay of a stream on the tile. The same stream back after another one is a new stay. */
interface Stay {
  streamKey: string;
}

/** The last search for another stream, and the stream it is to replace. */
interface Search {
  stay: Stay;
  /** It found one. The tile has it with the next snapshot. */
  found: boolean;
  /** The error card of a stream that failed in the meantime. */
  show: (() => void) | null;
}

const streamKeyOf = (t: TileView): string => (t.source ? JSON.stringify(t.source.kind) : 'none');

/** Freeze recovery for one tile. The desktop and the phone tile share it. */
export function useFreezeRecovery(io: FreezeRecoveryIo): FreezeRecovery {
  const live = useRef(io);
  live.current = io;
  const stay = useRef<Stay>({ streamKey: streamKeyOf(io.tile) });
  if (stay.current.streamKey !== streamKeyOf(io.tile)) stay.current = { streamKey: streamKeyOf(io.tile) };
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
    let searching: Search | null = null;

    const note = (tile: TileView, kind: DiagEventKind, reason: string) =>
      recordDiagEvent({ kind, tile: tile.index, source: eventSourceName(tile), reason });

    const search = async (video: { currentTime: number }) => {
      const start = live.current.tile;
      const mine: Search = { stay: stay.current, found: false, show: null };
      searching = mine;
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
      let left = false;
      try {
        const pending = live.current.findStream(start.index);
        if (pending) {
          await pending;
          mine.found = true;
        }
      } catch (e) {
        // No other stream for this game, or the tile shows something else by now.
        left = isTileChanged(e);
      }
      if (!mounted.current) return;
      if (!left) note(start, 'fallback', mine.found ? DIAG_TEXT.fallbackFound : DIAG_TEXT.fallbackNone);
      // Another stream is on the tile. Its player took the note down, and decides what comes next.
      if (stay.current !== mine.stay) return;
      live.current.setSwitching(false);
      if (mine.found) return;
      searching = null;
      const now = Date.now();
      // The same stream can be on another game by now. That game has not frozen yet.
      if (left || live.current.tile.gameId !== start.gameId) trail = null;
      // A stream that failed as well has nothing left, however long the search took.
      else if (trail) trail = { ...trail, at: mine.show ? now : trail.at, emptyAt: now };
      // The card asks for another game itself (`outOfStreams`).
      if (mine.show) mine.show();
      // The picture may have come back during the search. Only a stuck stream loses its game.
      else if (trail && live.current.watching && Math.abs(video.currentTime - stuckAt) <= STILL_STUCK_S)
        frozen(video);
    };

    const frozen = (video: { currentTime: number }) => {
      // A player that was started again (after a suspend) can freeze while the search still runs.
      if (searching?.stay === stay.current && !searching.found) return;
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
      failedInSearch: (show) => {
        if (searching?.stay !== stay.current) return false;
        searching.show = show;
        return true;
      },
    };
  }, []);
}
