import { useLayoutEffect, useRef, useState } from 'react';
import { cornerFor, riseFor, type Box, type Corner, type Rise } from './rotary';

export interface RotaryPlace {
  corner: Corner;
  /** Null while the tile is not drawn. */
  rise: Rise | null;
}

const START: RotaryPlace = { corner: 'right', rise: null };

/** How far up the tile is now, with the lift it may be in the middle of. */
function lifted(el: HTMLElement): number {
  const y = parseFloat(getComputedStyle(el).translate?.split(' ')[1] ?? '');
  return Number.isFinite(y) ? -y : 0;
}

function same(a: RotaryPlace, b: RotaryPlace): boolean {
  return (
    a.corner === b.corner &&
    a.rise?.up === b.rise?.up &&
    a.rise?.clear === b.rise?.clear &&
    a.rise?.wide === b.rise?.wide
  );
}

/**
 * Where the rotary menu of a tile goes (ez-072): its corner, and how the tile lifts out of the disc's
 * way. The corner is picked when the menu opens and again when the screen changes size, not when the
 * director moves the games: the disc must not jump away from the thumb.
 *
 * `menu` is the open menu, or null. `arrangement` changes when the games may have moved.
 */
export function useRotaryPlace(menu: { id: number; tile: number } | null, arrangement: string): RotaryPlace {
  const [place, setPlace] = useState(START);
  const picked = useRef<{ key: string; corner: Corner } | null>(null);
  const id = menu?.id ?? null;
  const tile = menu?.tile ?? null;
  useLayoutEffect(() => {
    if (id == null || tile == null) {
      setPlace(START);
      return;
    }
    const read = () => {
      const el = document.querySelector<HTMLElement>(`.m-tile[data-tile="${tile}"]:not(.r-hidden)`);
      const wallEl = el?.closest('.m-wall');
      const key = `${id}:${window.innerWidth}x${window.innerHeight}`;
      let next: RotaryPlace;
      if (!el || !wallEl) {
        next = { corner: picked.current?.key === key ? picked.current.corner : 'right', rise: null };
      } else {
        const r = el.getBoundingClientRect();
        const up = lifted(el);
        const box: Box = { left: r.left, right: r.right, top: r.top + up, bottom: r.bottom + up };
        const wall = wallEl.getBoundingClientRect();
        const corner = picked.current?.key === key ? picked.current.corner : cornerFor(box, wall);
        picked.current = { key, corner };
        // The disc's own box is a point: the corner, inside the system bars.
        const disc = document.querySelector('.m-rot-disc')?.getBoundingClientRect();
        const origin = {
          x: corner === 'right' ? wall.right : wall.left,
          y: disc ? disc.top : window.innerHeight,
        };
        const stage = el.closest<HTMLElement>('.m-stage');
        const top = stage
          ? stage.getBoundingClientRect().top + (parseFloat(getComputedStyle(stage).paddingTop) || 0)
          : 0;
        next = { corner, rise: riseFor(box, wall, origin, top) };
      }
      setPlace((cur) => (same(cur, next) ? cur : next));
    };
    read();
    let frame = 0;
    // Once the new size is laid out.
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, [id, tile, arrangement]);
  return menu ? place : START;
}
