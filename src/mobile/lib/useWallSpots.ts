import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { NO_ROOM, roomAround, type Room, type Size } from '../../lib/scorebar';
import type { Rect } from '../../lib/slots';
import { useStable } from '../../lib/useStable';

/** Where a tile's scorebug may be a bar above or below its picture (ez-083). */
export interface WallSpot {
  /** The layer over the tiles that the bar is drawn in, and the tile's place in it. */
  layer: HTMLElement;
  at: Rect;
  /** The tile's own size. `at` is narrower where the tile runs under the camera. */
  tile: Size;
  /** The free space above and below the tile. */
  room: Room;
}

const NO_SPOTS: ReadonlyMap<number, WallSpot> = new Map();

function sameSpot(a: WallSpot, b: WallSpot): boolean {
  return (
    a.layer === b.layer &&
    a.at.x === b.at.x &&
    a.at.y === b.at.y &&
    a.at.w === b.at.w &&
    a.at.h === b.at.h &&
    a.tile.w === b.tile.w &&
    a.room.above === b.room.above &&
    a.room.below === b.room.below
  );
}

/**
 * Measures the wall for the scorebugs: the phone's tiles are placed by CSS. `layer` is `.m-bars`, which
 * covers the part of the stage that no bar, camera or error lies over, and so is also the zone the free
 * space ends at. `key` is new when a tile comes, goes or trades places; any change of size is seen here.
 */
export function useWallSpots(wall: RefObject<HTMLElement | null>, layer: HTMLElement | null, key: string) {
  const [spots, setSpots] = useState(NO_SPOTS);
  const latest = useRef(spots);
  const measure = useStable(() => {
    const el = wall.current;
    if (!el || !layer) return;
    const zone = layer.getBoundingClientRect();
    const rects = new Map<number, Rect>();
    const lifted = new Set<number>();
    for (const tile of el.querySelectorAll<HTMLElement>('.m-tile:is(.r-main, .r-bench, .r-grid)')) {
      const index = Number(tile.dataset.tile);
      const r = tile.getBoundingClientRect();
      if (!(r.width > 0) || !(r.height > 0)) continue;
      // Its menu is open: it is not in its place (ez-072).
      if (tile.dataset.rise) lifted.add(index);
      rects.set(index, { x: r.left - zone.left, y: r.top - zone.top, w: r.width, h: r.height });
    }
    const stage = el.parentElement;
    // A stack that is taller than the screen scrolls. There is nothing free around it.
    const scrolls = stage != null && stage.scrollHeight > stage.clientHeight + 1;
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
    const all = [...rects.values()];
    const next = new Map<number, WallSpot>();
    for (const [index, rect] of rects) {
      const was = latest.current.get(index);
      if (lifted.has(index)) {
        if (was) next.set(index, was);
        continue;
      }
      const x = Math.max(0, rect.x);
      const w = Math.min(zone.width, rect.x + rect.w) - x;
      const spot: WallSpot = {
        layer,
        at: { x, y: rect.y, w, h: rect.h },
        tile: { w: rect.w, h: rect.h },
        room: scrolls ? NO_ROOM : roomAround(rect, all, { x: 0, y: 0, w: zone.width, h: zone.height }, gap),
      };
      next.set(index, was && sameSpot(was, spot) ? was : spot);
    }
    const before = latest.current;
    if (next.size === before.size && [...next].every(([index, spot]) => before.get(index) === spot)) return;
    latest.current = next;
    setSpots(next);
  });
  useLayoutEffect(measure, [measure, layer, key]);
  useEffect(() => {
    const el = wall.current;
    if (!el || !layer || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    for (const part of [layer, el, ...el.querySelectorAll('.m-tile')]) ro.observe(part);
    return () => ro.disconnect();
  }, [measure, wall, layer, key]);
  return spots;
}
