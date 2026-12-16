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
  ].join(':');
}

/** Return the memoised value for `key`, building it once per session. */
export function memoThumb<T>(key: string, build: () => T): T {
  const hit = memo.get(key);
  if (hit !== undefined) return hit as T;
  const value = build();
  memo.set(key, value);
  return value;
}

/** Tests reset the session memo. */
export function clearThumbMemo(): void {
  memo.clear();
}
