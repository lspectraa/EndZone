import type { Bridge } from '../bridge';
import type { FoundStream, SourcesState } from '../types';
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
  resetFailedSources,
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
  resetFailedSources,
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

type FallbackBridge = Pick<Bridge, 'tryMirror' | 'findAnother'> &
  Partial<Pick<Bridge, 'listSources' | 'assignSource' | 'findStreams'>>;

function occupiedIds(state: SourcesState, tile: number): Set<string> {
  const ids = new Set<string>();
  for (const row of state.tiles) {
    if (row.index !== tile && row.sourceId) ids.add(row.sourceId);
  }
  return ids;
}

/** Game-fitting source ids, unfailed first and failed last. */
async function rankedFallbackIds(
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
      found = (await bridge.findStreams(gameQuery)).filter((s) => s.gameId === gameId);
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
    if (!ids.includes(row.sourceId)) ids.push(row.sourceId);
  }
  return ids;
}

/**
 * After a stream fails to open: try a saved mirror of the same game, then walk the ranked
 * candidates (unfailed first, failed last), then search the catalogs.
 */
export async function fallbackFailedStream(
  bridge: FallbackBridge,
  tile: number,
  gameId?: string,
  gameQuery?: string,
): Promise<void> {
  try {
    await bridge.tryMirror(tile);
    return;
  } catch {
    // Saved mirrors for this game are gone; walk ranked candidates.
  }
  if (gameId && bridge.assignSource) {
    const ranked = await rankedFallbackIds(bridge, tile, gameId, gameQuery);
    for (const sourceId of ranked) {
      try {
        await bridge.assignSource(tile, sourceId);
        return;
      } catch {
        // This candidate is gone or already on another tile.
      }
    }
  }
  await bridge.findAnother(tile);
}
