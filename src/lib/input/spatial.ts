/**
 * Spatial navigation geometry (ez-002): which box is "next" in a direction. Pure; the DOM side
 * (`focusNav.ts`) measures focusable elements and moves real focus to the winner.
 */
import type { Direction } from './gamepad';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Overlap allowed between neighbours (borders, outlines, a 1 px rounding). */
const EDGE_TOLERANCE = 4;
/** Sideways distance costs more than distance along the move, so a neighbour in the same row or
 * column beats a nearer one off to the side. */
const SIDEWAYS_WEIGHT = 3;

const horizontal = (dir: Direction) => dir === 'left' || dir === 'right';

/** Distance between two ranges (0 when they overlap). */
function gap(a0: number, a1: number, b0: number, b1: number): number {
  if (a1 <= b0) return b0 - a1;
  if (b1 <= a0) return a0 - b1;
  return 0;
}

/** How far `c` lies beyond `from` in the direction (negative: not beyond). */
function ahead(from: Box, c: Box, dir: Direction): number {
  switch (dir) {
    case 'right':
      return c.left - from.right;
    case 'left':
      return from.left - c.right;
    case 'down':
      return c.top - from.bottom;
    case 'up':
      return from.top - c.bottom;
  }
}

const centre = (b: Box) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });

/** `c`'s centre lies past `from`'s centre in the direction. */
function centreAhead(from: Box, c: Box, dir: Direction): boolean {
  const f = centre(from);
  const k = centre(c);
  switch (dir) {
    case 'right':
      return k.x > f.x + 1;
    case 'left':
      return k.x < f.x - 1;
    case 'down':
      return k.y > f.y + 1;
    case 'up':
      return k.y < f.y - 1;
  }
}

/** Lower is better. Along-axis gap plus weighted sideways gap; centre offset breaks ties. */
export function navScore(from: Box, c: Box, dir: Direction): number {
  const along = Math.max(0, ahead(from, c, dir));
  const side = horizontal(dir)
    ? gap(from.top, from.bottom, c.top, c.bottom)
    : gap(from.left, from.right, c.left, c.right);
  const f = centre(from);
  const k = centre(c);
  const offset = horizontal(dir) ? Math.abs(k.y - f.y) : Math.abs(k.x - f.x);
  return along + side * SIDEWAYS_WEIGHT + offset * 0.01;
}

function usable(b: Box): boolean {
  return (
    [b.left, b.top, b.right, b.bottom].every(Number.isFinite) && b.right - b.left > 0 && b.bottom - b.top > 0
  );
}

/**
 * The index of the best candidate in the direction, or -1. Candidates wholly beyond `from`'s
 * edge come first; only when there are none does a candidate whose centre is merely past
 * `from`'s centre count (overlapping boxes, a control inside a large card).
 */
export type RowKind = 'cards' | 'strip';

export interface FocusRow {
  kind: RowKind;
  length: number;
}

export type RowStep =
  | { kind: 'move'; row: number; col: number }
  | { kind: 'stay' }
  | { kind: 'leave' };

/**
 * Arrow movement inside marquee rows. Left and right stay in the row and do not wrap.
 * Up and down keep the column, clamped to the destination row. A strip is one stop.
 * Leaving the row set is the caller's spatial navigation.
 */
export function rowStep(rows: readonly FocusRow[], row: number, col: number, dir: Direction): RowStep {
  const here = rows[row];
  if (!here) return { kind: 'leave' };
  if (dir === 'left' || dir === 'right') {
    if (here.kind === 'strip') return { kind: 'stay' };
    const next = col + (dir === 'right' ? 1 : -1);
    if (next < 0 || next >= here.length) return { kind: 'stay' };
    return { kind: 'move', row, col: next };
  }
  const destIndex = row + (dir === 'down' ? 1 : -1);
  const dest = rows[destIndex];
  if (!dest) return { kind: 'leave' };
  if (dest.kind === 'strip') return { kind: 'move', row: destIndex, col: 0 };
  return { kind: 'move', row: destIndex, col: Math.min(Math.max(col, 0), Math.max(dest.length - 1, 0)) };
}

export function nearestInDirection(from: Box, candidates: readonly Box[], dir: Direction): number {
  const pick = (ok: (c: Box) => boolean) => {
    let best = -1;
    let bestScore = Infinity;
    candidates.forEach((c, i) => {
      if (!usable(c) || !ok(c)) return;
      const s = navScore(from, c, dir);
      if (s < bestScore) {
        best = i;
        bestScore = s;
      }
    });
    return best;
  };
  const strict = pick((c) => ahead(from, c, dir) >= -EDGE_TOLERANCE && centreAhead(from, c, dir));
  return strict >= 0 ? strict : pick((c) => centreAhead(from, c, dir));
}

/** The axis a key moves along, for composite widgets that own one axis. */
export function axisOf(dir: Direction): 'x' | 'y' {
  return horizontal(dir) ? 'x' : 'y';
}

/**
 * Which axis a row of items runs along: `x` when they share a line, `y` when they share a
 * column, `both` for a grid (or one item).
 */
export function itemsAxis(items: readonly Box[]): 'x' | 'y' | 'both' {
  const boxes = items.filter(usable);
  if (boxes.length < 2) return 'both';
  const cs = boxes.map(centre);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  const dx = spread(cs.map((c) => c.x));
  const dy = spread(cs.map((c) => c.y));
  const sameRow = dy <= 4;
  const sameCol = dx <= 4;
  if (sameRow && !sameCol) return 'x';
  if (sameCol && !sameRow) return 'y';
  return 'both';
}
