import type { Bridge, TileWas } from '../bridge';
import type { FoundStream, SourcesState, TileView } from '../types';
import {
  bindSourceEntries,
  clearFailedForGame,
  clearFailedForSource,
  clearFailedPlayback,
  failedForGame,
  noteGameSource,
  notedSourcesForGame,
  pruneFailedSlate,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources as resetFailedSourceMap,
} from './failedSources';

export {
  bindSourceEntries,
  clearFailedForGame,
  clearFailedForSource,
  clearFailedPlayback,
  failedForGame,
  noteGameSource,
  notedSourcesForGame,
  pruneFailedSlate,
  rankFailedLast,
  rememberFailedSource,
};

/** Sources for a game with ones that already failed ranked last, so they are still tried. */
export function orderSourcesForGame<T>(
  gameId: string,
  items: readonly T[],
  idOf: (item: T) => string,
  addressOf: (item: T) => string = () => '',
): T[] {
  return rankFailedLast(gameId, items, idOf, addressOf);
}

/** Query Find streams with both sides of the game. */
export function gameFindQuery(game: {
  away: { name: string; shortName?: string };
  home: { name: string; shortName?: string };
}): string {
  const away = game.away.shortName || game.away.name;
  const home = game.home.shortName || game.home.name;
  return `${away} ${home}`.trim();
}

/**
 * How many automatic source switches one stream-open may make after playback fails.
 * Matches the catalog search's own cap (`find_another_stream` tries at most 8).
 */
export const STREAM_FALLBACK_CAP = 8;

/** Copy while a failed stream is being replaced, and when nothing else is left. */
export const STREAM_FALLBACK_TEXT = {
  switching: 'Finding another stream',
  none: 'No other stream for this game',
} as const;

/**
 * Why a search left a tile alone: it shows another game or stream than when the search began
 * (ez-075). The shell's own words (`TILE_CHANGED` in `src-tauri/src/runtime.rs`).
 */
export const TILE_CHANGED = 'This tile changed, so its stream was left alone';

/** The search is over because the tile moved on. The viewer sees that, so it needs no message. */
export function isTileChanged(e: unknown): boolean {
  return e instanceof Error && e.message === TILE_CHANGED;
}

/** What a tile of this snapshot shows, to compare after a search. Undefined once the tile is gone. */
export function tileShown(
  snap: { tiles: readonly Pick<TileView, 'index' | 'gameId' | 'source'>[] } | null,
  tile: number,
): TileWas | undefined {
  const t = snap?.tiles.find((x) => x.index === tile);
  return t && { gameId: t.gameId ?? null, sourceId: t.source?.id ?? null };
}

function sameTile(was: TileWas, now: TileWas | undefined): boolean {
  return now?.sourceId === was.sourceId && (was.gameId == null || now.gameId === was.gameId);
}

type FallbackBridge = Pick<Bridge, 'tryMirror' | 'findAnother'> &
  Partial<Pick<Bridge, 'listSources' | 'assignSource' | 'findStreams'>>;

/** Sources already tried on this tile during the current open attempt. */
const fallbackTried = new Map<number, Set<string>>();

function triedKey(tile: number): number {
  return tile;
}

/** Remember a source this tile already tried for the current open. */
export function noteFallbackTried(tile: number, sourceId: string): void {
  if (!sourceId) return;
  const set = fallbackTried.get(triedKey(tile)) ?? new Set<string>();
  set.add(sourceId);
  fallbackTried.set(triedKey(tile), set);
}

/** True when this tile already tried that source in the current open. */
export function fallbackWasTried(tile: number, sourceId: string): boolean {
  return !!sourceId && (fallbackTried.get(triedKey(tile))?.has(sourceId) ?? false);
}

/** Forget tried sources for one tile, or for every tile in tests. */
export function resetFallbackTried(tile?: number): void {
  if (tile == null) fallbackTried.clear();
  else fallbackTried.delete(triedKey(tile));
}

/** Tests: empty the session failure map and the per-tile tried set. */
export function resetFailedSources(): void {
  resetFailedSourceMap();
  resetFallbackTried();
}

function occupiedIds(state: SourcesState, tile: number): Set<string> {
  const ids = new Set<string>();
  for (const row of state.tiles) {
    if (row.index !== tile && row.sourceId) ids.add(row.sourceId);
  }
  return ids;
}

/** Game-fitting source ids, unfailed first and failed last. Paused entries are left out. */
export async function rankedFallbackIds(
  bridge: FallbackBridge,
  tile: number,
  gameId: string,
  gameQuery?: string,
): Promise<string[]> {
  let current: string | null = null;
  let occupied = new Set<string>();
  if (bridge.listSources) {
    try {
      const state = await bridge.listSources();
      current = state.tiles.find((t) => t.index === tile)?.sourceId ?? null;
      occupied = occupiedIds(state, tile);
    } catch {
      // Ranking still runs on Find streams when the source list is unavailable.
    }
  }
  let found: FoundStream[] = [];
  if (bridge.findStreams && gameQuery) {
    try {
      found = (await bridge.findStreams(gameQuery)).filter((s) => s.gameId === gameId && s.entryEnabled);
    } catch {
      found = [];
    }
  }
  const ranked = orderSourcesForGame(
    gameId,
    found,
    (s) => s.sourceId,
    () => '',
  );
  const ids: string[] = [];
  for (const row of ranked) {
    if (!row.sourceId || row.sourceId === current || occupied.has(row.sourceId)) continue;
    if (fallbackWasTried(tile, row.sourceId)) continue;
    if (!ids.includes(row.sourceId)) ids.push(row.sourceId);
  }
  return ids;
}

/**
 * After a stream fails to open: try a saved mirror of the same game, then walk the ranked
 * candidates (unfailed first, failed last), then search the catalogs.
 *
 * All of it is for the game and the stream the tile has now. `shown` reads them, and reads them again
 * after each wait. The shell compares them once more as it makes a change. When they differ the search
 * stops and rejects with `TILE_CHANGED`: its stream would be the wrong game's (ez-075).
 */
export async function fallbackFailedStream(
  bridge: FallbackBridge,
  tile: number,
  shown: () => TileWas | undefined,
  gameQuery?: string,
): Promise<void> {
  const was = shown();
  if (!was) throw new Error(TILE_CHANGED);
  const check = () => {
    if (!sameTile(was, shown())) throw new Error(TILE_CHANGED);
  };
  try {
    await bridge.tryMirror(tile, was);
    return;
  } catch (e) {
    if (isTileChanged(e)) throw e;
    // Saved mirrors for this game are gone; walk ranked candidates.
  }
  if (was.gameId && bridge.assignSource) {
    const ranked = await rankedFallbackIds(bridge, tile, was.gameId, gameQuery);
    for (const sourceId of ranked) {
      if (fallbackWasTried(tile, sourceId)) continue;
      check();
      try {
        await bridge.assignSource(tile, sourceId, was);
        return;
      } catch (e) {
        if (isTileChanged(e)) throw e;
        // This candidate is gone or already on another tile.
        noteFallbackTried(tile, sourceId);
      }
    }
  }
  check();
  await bridge.findAnother(tile, was);
}
