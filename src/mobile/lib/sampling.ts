import type { TileRole } from '../MobileTile';

/** A tile that is playing with no picture on the screen is looked at no more often than this. */
export const HIDDEN_SAMPLE_MS = 3000;

/**
 * How often a tile's picture is read for its scorebug, or null for never. A tile on the screen
 * keeps the PC's rate: the engine's own for the tile (`engineMs`; its lower-scoring half samples at
 * half rate), else the commercial check setting. The phone used to hold every tile but the program
 * at 2 s or slower, so a commercial, and the way back from one, came later than on a PC (ez-040).
 */
export function sampleEveryMs(
  role: TileRole,
  engineMs: number | null | undefined,
  checkMs: number,
  docHidden: boolean,
): number | null {
  if (docHidden) return null;
  const every = Math.max(engineMs || checkMs, checkMs);
  return role === 'hidden' ? Math.max(every, HIDDEN_SAMPLE_MS) : every;
}
