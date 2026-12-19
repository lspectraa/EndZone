import { describe, expect, it } from 'vitest';
import { axisOf, itemsAxis, navScore, nearestInDirection, rowStep, type Box } from './spatial';

const box = (left: number, top: number, w = 100, h = 50): Box => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

/** A 2×2 multiview grid of 640×400 tiles, as on a 1280×800 Deck screen. */
const grid = [box(0, 0, 640, 400), box(640, 0, 640, 400), box(0, 400, 640, 400), box(640, 400, 640, 400)];

describe('nearestInDirection', () => {
  it('walks a 2×2 tile grid', () => {
    expect(nearestInDirection(grid[0]!, grid, 'right')).toBe(1);
    expect(nearestInDirection(grid[0]!, grid, 'down')).toBe(2);
    expect(nearestInDirection(grid[3]!, grid, 'left')).toBe(2);
    expect(nearestInDirection(grid[3]!, grid, 'up')).toBe(1);
  });

  it('returns -1 when nothing lies that way', () => {
    expect(nearestInDirection(grid[0]!, grid, 'left')).toBe(-1);
    expect(nearestInDirection(grid[0]!, grid, 'up')).toBe(-1);
    expect(nearestInDirection(box(0, 0), [], 'down')).toBe(-1);
  });

  it('prefers the neighbour in the same row over a nearer one off to the side', () => {
    const from = box(0, 100);
    const sameRow = box(300, 100);
    const diagonal = box(120, 260);
    expect(nearestInDirection(from, [diagonal, sameRow], 'right')).toBe(1);
    // A neighbour only a few pixels off the row still counts as next.
    expect(nearestInDirection(from, [box(120, 160), sameRow], 'right')).toBe(0);
  });

  it('prefers the closer of two in the same column', () => {
    const from = box(0, 0);
    expect(nearestInDirection(from, [box(0, 300), box(0, 80)], 'down')).toBe(1);
  });

  it('breaks a tie on centre offset (main tile + a column of small ones)', () => {
    const main = box(0, 0, 960, 540);
    const side = [box(960, 0, 320, 180), box(960, 180, 320, 180), box(960, 360, 320, 180)];
    // All three touch the main tile's right edge; the middle one is level with its centre.
    expect(nearestInDirection(main, side, 'right')).toBe(1);
    expect(nearestInDirection(side[2]!, [main, ...side], 'left')).toBe(0);
  });

  it('tolerates a few pixels of overlap between neighbours', () => {
    expect(nearestInDirection(box(0, 0, 100, 50), [box(97, 0, 100, 50)], 'right')).toBe(0);
  });

  it('falls back to a centre-ahead candidate when nothing is wholly beyond (a control in a card)', () => {
    const card = box(0, 0, 400, 300);
    const buttonInside = box(250, 120, 100, 40);
    expect(nearestInDirection(card, [buttonInside], 'right')).toBe(0);
    expect(nearestInDirection(card, [buttonInside], 'left')).toBe(-1);
  });

  it('skips boxes with no size or broken numbers (hidden elements)', () => {
    const from = box(0, 0);
    const empty = { left: 200, top: 0, right: 200, bottom: 0 };
    const broken = { left: Number.NaN, top: 0, right: 300, bottom: 50 };
    expect(nearestInDirection(from, [empty, broken, box(400, 0)], 'right')).toBe(2);
  });
});

describe('navScore', () => {
  it('is lower for nearer boxes along the move', () => {
    const from = box(0, 0);
    expect(navScore(from, box(150, 0), 'right')).toBeLessThan(navScore(from, box(400, 0), 'right'));
  });

  it('weights sideways distance more than distance along the move', () => {
    const from = box(0, 0);
    // 200 px along, level vs 50 px along, 80 px below the row.
    expect(navScore(from, box(300, 0), 'right')).toBeLessThan(navScore(from, box(150, 130), 'right'));
  });
});

describe('rowStep', () => {
  const rows = [
    { kind: 'cards' as const, length: 3 },
    { kind: 'strip' as const, length: 0 },
    { kind: 'cards' as const, length: 2 },
  ];

  it('stays at the ends of a row and does not wrap', () => {
    expect(rowStep(rows, 0, 0, 'left')).toEqual({ kind: 'stay' });
    expect(rowStep(rows, 0, 2, 'right')).toEqual({ kind: 'stay' });
    expect(rowStep(rows, 0, 1, 'right')).toEqual({ kind: 'move', row: 0, col: 2 });
  });

  it('clamps the column onto the row above or below, and a strip is one stop', () => {
    expect(rowStep(rows, 0, 2, 'down')).toEqual({ kind: 'move', row: 1, col: 0 });
    expect(rowStep(rows, 1, 0, 'down')).toEqual({ kind: 'move', row: 2, col: 0 });
    expect(rowStep(rows, 2, 1, 'up')).toEqual({ kind: 'move', row: 1, col: 0 });
    expect(rowStep(rows, 0, 0, 'up')).toEqual({ kind: 'leave' });
    expect(rowStep(rows, 1, 0, 'left')).toEqual({ kind: 'stay' });
    expect(rowStep(rows, 1, 0, 'right')).toEqual({ kind: 'stay' });
  });
});

describe('axes', () => {
  it('names the axis of a direction', () => {
    expect(axisOf('left')).toBe('x');
    expect(axisOf('right')).toBe('x');
    expect(axisOf('up')).toBe('y');
    expect(axisOf('down')).toBe('y');
  });

  it('finds whether items form a row, a column or a grid', () => {
    expect(itemsAxis([box(0, 0), box(110, 0), box(220, 2)])).toBe('x');
    expect(itemsAxis([box(0, 0), box(0, 60), box(3, 120)])).toBe('y');
    expect(itemsAxis([box(0, 0), box(110, 0), box(0, 60), box(110, 60)])).toBe('both');
    expect(itemsAxis([box(0, 0)])).toBe('both');
    expect(itemsAxis([])).toBe('both');
  });
});
