import { useLayoutEffect, useRef, type RefObject } from 'react';

const PICKED = '[aria-pressed="true"], [aria-current="page"]';

/**
 * Moves a group's `Glider` under its picked button (ez-067). The glider gets its place and width as
 * custom properties, and the stylesheet moves it there with a transform, so no layout is animated and
 * React draws nothing. `data-glide` says the glider is in place; without it (no layout yet, no picked
 * button) the picked button fills itself.
 *
 * `on` is what is picked, plus whatever else can move that button (the buttons before it). The glider
 * moves only when its button's place changes, so a new count or score never starts it again.
 */
export function useGlide<T extends HTMLElement>(on: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const last = useRef<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const at = group.querySelector<HTMLElement>(PICKED);
    const place = (move: boolean) => {
      const glider = group.querySelector<HTMLElement>('.glider');
      const w = at?.offsetWidth ?? 0;
      if (!at || !glider || w === 0) {
        delete group.dataset.glide;
        last.current = null;
        return;
      }
      const x = at.offsetLeft;
      const from = last.current;
      if (from?.x === x && from.w === w) return;
      last.current = { x, w };
      glider.style.setProperty('--gx', `${x}px`);
      glider.style.setProperty('--gw', `${w}px`);
      if (from && move) {
        glider.style.setProperty('--fx', `${from.x - x}px`);
        glider.style.setProperty('--fs', String(from.w / w));
        // Two names for the same keyframes: a new name is what starts an animation again.
        glider.dataset.kick = glider.dataset.kick === 'a' ? 'b' : 'a';
      }
      group.dataset.glide = '';
    };
    place(true);
    if (typeof ResizeObserver === 'undefined') return;
    // The window, a font that has just loaded, a longer count: the glider follows without moving.
    const watch = new ResizeObserver(() => place(false));
    watch.observe(group);
    if (at) watch.observe(at);
    return () => watch.disconnect();
  }, [on]);
  return ref;
}
