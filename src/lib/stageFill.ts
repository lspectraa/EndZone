import type { Rect } from './slots';
import type { NewsCard } from '../types';

export interface FillPrefs {
  newsFillTiles: boolean;
}

export interface SpareFiller {
  kind: 'filler';
  rect: Rect;
  /** This filler's own cards. Disjoint from every other filler. */
  cards: NewsCard[];
  /** Index of `cards[0]` in the full headline list. */
  offset: number;
  total: number;
}

export interface SpareEmpty {
  kind: 'empty';
  rect: Rect;
}

export type Spare = SpareFiller | SpareEmpty;

export interface CardShare {
  /** This filler's own cards. */
  cards: NewsCard[];
  /** Index of `cards[0]` in the full headline list. */
  offset: number;
}

/**
 * Split the headline list into `n` disjoint, equal-sized runs in rank order, so no two fillers
 * show the same story. A run can be empty when there are fewer stories than fillers.
 */
export function splitCards(cards: readonly NewsCard[], n: number): CardShare[] {
  if (n < 1) return [];
  const size = Math.ceil(cards.length / n);
  return Array.from({ length: n }, (_, index) => ({
    cards: cards.slice(index * size, index * size + size),
    offset: index * size,
  }));
}

/**
 * What to draw in the rectangles after the visible tiles.
 * Slot 0 and any live tile stay games. Headlines fill a spare rectangle only when a game is
 * already on and the preference is on. Commercials are already in `visibleCount` when Auto
 * gave them a slot, so they win over a filler.
 */
export function planSpareRects(
  rects: readonly Rect[],
  visibleCount: number,
  onCount: number,
  cards: readonly NewsCard[],
  prefs: FillPrefs,
): Spare[] {
  if (visibleCount < 1) return [];
  const spare = rects.slice(visibleCount);
  const fill = prefs.newsFillTiles && onCount > 0 && cards.length > 0;
  if (!fill) return spare.map((rect) => ({ kind: 'empty', rect }));
  const shares = splitCards(cards, spare.length);
  return spare.map((rect, index) => {
    const { cards: owned, offset } = shares[index] ?? { cards: [], offset: 0 };
    if (owned.length === 0) return { kind: 'empty' as const, rect };
    return { kind: 'filler' as const, rect, cards: owned, offset, total: cards.length };
  });
}
