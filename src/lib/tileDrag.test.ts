import { describe, expect, it } from 'vitest';
import { tileDragBlocked, tileDragStarted, TILE_DRAG_THRESHOLD_PX } from './tileDrag';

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
});
