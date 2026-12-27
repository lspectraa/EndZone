/**
 * Session memo for a generated thumbnail. The same inputs rebuild the same art; the key
 * changes when a colour, a logo, the look or the size changes, so a feed update refreshes it.
 * Logos themselves stay in the shell's disk cache.
 */

const memo = new Map<string, unknown>();

export interface ThumbKeyInput {
  kind: 'game' | 'news';
  sport: string;
  /** Game id, or the news item id (stored as `news:{id}`). */
  id: string;
  awayId: string;
  homeId: string;
  state: string;
  look: number;
  width: number;
  height: number;
  /** FNV of the colours and logo URLs, so an ESPN change misses the memo. */
  colorLogo: string;
  /** What else the art shows (ez-053): the championship, the starred sides, a billboard's seam. */
  extra?: string;
}

export function thumbCacheKey(input: ThumbKeyInput): string {
  const id = input.kind === 'news' ? `news:${input.id}` : input.id;
  return [
    'thumb:v1',
    input.sport,
    id,
    input.awayId,
    input.homeId,
    input.state,
    String(input.look),
    `${input.width}x${input.height}`,
    input.colorLogo,
    ...(input.extra ? [input.extra] : []),
  ].join(':');
}

/**
 * At most this many thumbnails are remembered. A long session meets many games, states, looks
 * and sizes; the least recently used goes first. A page of cards needs far fewer, and a miss
 * only rebuilds the (cheap) paint.
 */
export const THUMB_MEMO_MAX = 1000;

/** Return the memoised value for `key`, building it once while it stays in the memo. */
export function memoThumb<T>(key: string, build: () => T): T {
  const hit = memo.get(key);
  if (hit !== undefined) {
    // Map order is the use order: the most recent goes last.
    memo.delete(key);
    memo.set(key, hit);
    return hit as T;
  }
  const value = build();
  memo.set(key, value);
  for (const oldest of memo.keys()) {
    if (memo.size <= THUMB_MEMO_MAX) break;
    memo.delete(oldest);
  }
  return value;
}

/** How many thumbnails the memo holds (tests). */
export function thumbMemoSize(): number {
  return memo.size;
}

/** Tests reset the session memo. */
export function clearThumbMemo(): void {
  memo.clear();
}
