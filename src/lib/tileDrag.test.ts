import { describe, expect, it } from 'vitest';
import {
  tileDragBlocked,
  tileDragStarted,
  tileIndexAt,
  tileSkipClickActive,
  TILE_DRAG_THRESHOLD_PX,
  TILE_SKIP_CLICK_MS,
} from './tileDrag';

describe('tile drag (ez-063)', () => {
  it('treats a short press as a click and a longer travel as a drag', () => {
    expect(tileDragStarted(2, 2)).toBe(false);
    expect(tileDragStarted(TILE_DRAG_THRESHOLD_PX, 0)).toBe(true);
  });

  it('does not start a drag from a tile control or a menu', () => {
    const tile = document.createElement('div');
    const pin = document.createElement('button');
    tile.append(pin);
    document.body.append(tile);
    expect(tileDragBlocked(pin)).toBe(true);
    expect(tileDragBlocked(tile)).toBe(false);
    tile.remove();
  });

  it('ignores a click only inside the short window after a drag', () => {
    const until = 1_000 + TILE_SKIP_CLICK_MS;
    expect(tileSkipClickActive(until, 1_000)).toBe(true);
    expect(tileSkipClickActive(until, until)).toBe(false);
    expect(tileSkipClickActive(0, 1_000)).toBe(false);
  });

  it('returns no tile when the environment has no elementFromPoint', () => {
    const original = document.elementFromPoint;
    // jsdom leaves this unimplemented.
    // @ts-expect-error -- testing the missing-API guard
    document.elementFromPoint = undefined;
    expect(tileIndexAt(10, 10)).toBeNull();
    document.elementFromPoint = original;
  });
});
