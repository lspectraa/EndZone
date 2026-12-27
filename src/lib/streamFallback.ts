import type { Bridge } from '../bridge';
import {
  clearFailedForGame,
  clearFailedForSource,
  failedForGame,
  pruneFailedSlate,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources,
} from './failedSources';

export {
  clearFailedForGame,
  clearFailedForSource,
  failedForGame,
  pruneFailedSlate,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources,
};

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
  bridge: Pick<Bridge, 'tryMirror' | 'findAnother'>,
  tile: number,
): Promise<void> {
  try {
    await bridge.tryMirror(tile);
    return;
  } catch {
    // Saved mirrors for this game are gone; look in the catalogs.
  }
  await bridge.findAnother(tile);
}
