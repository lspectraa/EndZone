import type { Bridge } from '../bridge';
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

function sourceAddress(kind: { kind: string; url?: string }): string {
  return kind.kind === 'stream_url' || kind.kind === 'tuner' ? (kind.url ?? '') : '';
}

/** Saved sources for a game, failed ones last. A fully failed slate still keeps every source. */
export function rankedSavedSources<T extends { id: string; kind: { kind: string; url?: string } }>(
  gameId: string,
  sources: readonly T[],
): T[] {
  return orderSourcesForGame(gameId, sources, (s) => s.id, (s) => sourceAddress(s.kind));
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
 * After a stream fails to open: try a saved mirror of the same game, then search the catalogs
 * the way the tile menu's "Find another stream" does.
 */
export async function fallbackFailedStream(
  bridge: Pick<Bridge, 'tryMirror' | 'findAnother'> & Partial<Pick<Bridge, 'listSources'>>,
  tile: number,
  gameId?: string,
): Promise<void> {
  try {
    await bridge.tryMirror(tile);
    return;
  } catch {
    // Saved mirrors for this game are gone; look in the catalogs.
  }
  // Rank failed sources last when we can see the catalog, so a fully failed slate still tries them.
  if (gameId && bridge.listSources) {
    try {
      const state = await bridge.listSources();
      const ranked = rankedSavedSources(gameId, state.sources);
      // Failed sources stay in `ranked` at the end, so a fully failed slate still searches.
      if (ranked.length === 0) {
        await bridge.findAnother(tile);
        return;
      }
    } catch {
      // Ranking is advisory; the catalog search still runs.
    }
  }
  await bridge.findAnother(tile);
}
