import { useRef } from 'react';
import { ageClock, pageClock } from '../../lib/pageClock';
import { shallowEqual } from '../../lib/useStable';
import type { UiSnapshot } from '../../types';
import { isCommercial } from './view';

/** Headlines under the games on Live. */
export const LIVE_HEADLINES = 3;

/**
 * The time Live is drawn with: when something it shows from the time last changed (ez-039). A
 * commercial has a running clock on the page, so during one it is the time itself.
 */
export function boardClock({
  games,
  tiles,
  news,
  clips,
  now,
}: Pick<UiSnapshot, 'games' | 'tiles' | 'news' | 'clips' | 'now'>): number {
  if (tiles.some(isCommercial)) return now;
  return Math.max(pageClock(games, now), ageClock(news.slice(0, LIVE_HEADLINES), now), ageClock(clips, now));
}

/**
 * The snapshot for the pages. A new one comes every second, and most differ in the time alone: this is
 * the same object until something on Live would look different. The phone draws no dwell bar, which
 * counts down every second.
 */
export function useBoardSnap(snap: UiSnapshot | null): UiSnapshot | null {
  const last = useRef<UiSnapshot | null>(null);
  const next = snap && { ...snap, now: boardClock(snap), dwell: null };
  if (!next || !last.current || !shallowEqual(last.current, next)) last.current = next;
  return last.current;
}
