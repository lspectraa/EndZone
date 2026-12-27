/**
 * Desktop tile drag (ez-063). A short pointer travel is still a click; past the threshold
 * the tile is dragged onto another to trade places.
 */

/** Pointer travel, in CSS pixels, before a press becomes a drag. */
export const TILE_DRAG_THRESHOLD_PX = 8;

const BLOCK = 'button, a, input, textarea, select, iframe, [role="menu"], [role="dialog"]';

/** True when the press started on a control, overlay, or embed, so the tile must not drag. */
export function tileDragBlocked(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(BLOCK) != null;
}

/** True once the pointer has moved far enough to count as a drag. */
export function tileDragStarted(dx: number, dy: number, threshold = TILE_DRAG_THRESHOLD_PX): boolean {
  return dx * dx + dy * dy >= threshold * threshold;
}

/** The multiview tile under this point, or null. */
export function tileIndexAt(x: number, y: number): number | null {
  const el = document.elementFromPoint(x, y);
  const tile = el instanceof Element ? el.closest('[data-tile]') : null;
  if (!(tile instanceof HTMLElement)) return null;
  const n = Number(tile.dataset.tile);
  return Number.isInteger(n) ? n : null;
}
