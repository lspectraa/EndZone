import { describe, expect, it } from 'vitest';
import { onArc, ORIGIN } from '../../test/rotary';
import {
  angleAt,
  angleOf,
  cornerFor,
  DISC_R,
  LIFT_PX,
  offsetOf,
  opacityAt,
  restingDetent,
  riseFor,
  selectedAt,
  turnBetween,
  type Box,
  type Corner,
} from './rotary';

// The geometry of the phone's rotary tile menu (ez-072), at 390 × 844 as in the locked frames.

const at = (corner: Corner, deg: number, radius?: number) => {
  const { clientX: x, clientY: y } = onArc(corner, deg, radius);
  return { x, y };
};
const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
const BOTH: Corner[] = ['right', 'left'];

describe('the ring', () => {
  it('wraps both ways', () => {
    expect([0, 10, 11, 12, -1, -11, -12].map((pos) => selectedAt(pos, 11))).toEqual([0, 10, 0, 1, 10, 0, 10]);
    expect(offsetOf(10, 0, 11)).toBe(-1);
    expect(offsetOf(0, 10, 11)).toBe(1);
    expect(offsetOf(1, 23, 11)).toBe(0);
  });

  it('has the slot on the diagonal and 18° between entries, two on each side', () => {
    expect([-2, -1, 0, 1, 2].map(angleAt)).toEqual([9, 27, 45, 63, 81]);
    expect([0, 1, 2, 3, 5].map(opacityAt)).toEqual([1, 1, 0.5, 0, 0]);
    // The rest wait where they come in, so none of them crosses the screen.
    expect(angleAt(5)).toBe(angleAt(3));
    expect(angleAt(-5)).toBe(angleAt(-3));
  });

  it.each(BOTH)('goes with the finger, one detent for 18° (%s corner)', (corner) => {
    const o = ORIGIN[corner];
    expect(angleOf(corner, o, at(corner, 27))).toBeCloseTo(27);
    // Down the arc brings the next entry into the slot, up the arc the one before.
    expect(turnBetween(corner, o, at(corner, 45), at(corner, 27))).toBeCloseTo(1);
    expect(turnBetween(corner, o, at(corner, 45), at(corner, 81))).toBeCloseTo(-2);
    // The angle counts, not the distance to the corner.
    expect(turnBetween(corner, o, at(corner, 45, 200), at(corner, 27, 340))).toBeCloseTo(1);
  });

  it('turns less close to the corner, where a small move is a big angle', () => {
    const o = ORIGIN.right;
    expect(turnBetween('right', o, at('right', 45, 30), at('right', 27, 30))).toBeCloseTo(0.25);
    expect(turnBetween('right', o, o, o)).toBeCloseTo(0);
  });
});

describe('letting go', () => {
  const steady = (to: number, ms: number) => [
    { t: 0, pos: 0 },
    { t: ms, pos: to },
  ];

  it('rests on the nearest detent', () => {
    expect(restingDetent(1.4, steady(1.4, 1_000), 1_200)).toBe(1);
    expect(restingDetent(1.6, steady(1.6, 1_000), 1_200)).toBe(2);
    expect(restingDetent(-0.6, steady(-0.6, 1_000), 1_200)).toBe(-1);
  });

  it('goes on after a flick, two detents at most, either way', () => {
    // 0.4 detents in 60 ms.
    expect(restingDetent(0.4, steady(0.4, 60), 60)).toBe(2);
    expect(restingDetent(1, steady(1, 20), 20)).toBe(3);
    expect(restingDetent(-1, steady(-1, 20), 20)).toBe(-3);
  });

  it('does not take a finger that stopped first for a flick', () => {
    expect(restingDetent(1, steady(1, 20), 400)).toBe(1);
  });

  it('is not upset by a press with no time in it', () => {
    expect(restingDetent(0, [{ t: 5, pos: 0 }], 5)).toBe(0);
    expect(restingDetent(0.2, [], 5)).toBe(0);
  });
});

describe('the corner', () => {
  const upright = box(0, 0, 390, 844);
  const sideways = box(0, 0, 844, 390);

  it('is the right one for a full-width tile', () => {
    expect(cornerFor(box(0, 422, 390, 219), upright)).toBe('right');
    expect(cornerFor(sideways, sideways)).toBe('right');
  });

  it('follows the column of a tile in two columns', () => {
    expect(cornerFor(box(0, 500, 194, 109), upright)).toBe('left');
    expect(cornerFor(box(196, 500, 194, 109), upright)).toBe('right');
    expect(cornerFor(box(0, 80, 421, 237), sideways)).toBe('left');
    expect(cornerFor(box(423, 80, 421, 237), sideways)).toBe('right');
  });

  it('is the right one for a tile in the middle of three', () => {
    expect(cornerFor(box(0, 300, 129, 73), upright)).toBe('left');
    expect(cornerFor(box(130, 300, 129, 73), upright)).toBe('right');
    expect(cornerFor(box(261, 300, 129, 73), upright)).toBe('right');
    // A pixel or two off the middle is still the middle.
    expect(cornerFor(box(127, 300, 129, 73), upright)).toBe('right');
  });

  it('goes by the wall, not by the screen: a cut-out moves the wall', () => {
    const wall = box(60, 0, 784, 390);
    expect(cornerFor(box(60, 0, 784, 390), wall)).toBe('right');
    expect(cornerFor(box(60, 80, 391, 220), wall)).toBe('left');
  });
});

describe('the lift', () => {
  const wall = box(0, 0, 390, 844);
  const o = ORIGIN.right;

  it('is 6 px for a tile the disc does not reach', () => {
    expect(riseFor(box(0, 100, 390, 219), wall, o, 40)).toEqual({ up: LIFT_PX, clear: true, wide: true });
    expect(riseFor(box(0, 300, 194, 109), wall, o, 40)).toEqual({ up: LIFT_PX, clear: true, wide: false });
  });

  it('takes a tile the disc would meet to 12 px above it', () => {
    const tile = box(196, 420, 194, 109);
    const { up, clear } = riseFor(tile, wall, o, 40);
    expect(clear).toBe(true);
    expect(tile.bottom - up).toBe(o.y - DISC_R - 12);
  });

  it('leaves a tile with no room for that under the disc', () => {
    expect(riseFor(box(0, 40, 390, 700), wall, o, 40)).toEqual({ up: 0, clear: false, wide: true });
    expect(riseFor(box(0, 60, 390, 700), wall, o, 40)).toEqual({ up: LIFT_PX, clear: false, wide: true });
  });

  it('never goes over the first line the games may use', () => {
    expect(riseFor(box(0, 43, 390, 219), wall, o, 40).up).toBe(3);
    expect(riseFor(box(0, 30, 390, 219), wall, o, 40).up).toBe(0);
  });
});
