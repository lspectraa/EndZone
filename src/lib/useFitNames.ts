import { useLayoutEffect, type RefObject } from 'react';

/** Sizes after the first, smallest last (`[data-fit]` in channels.css). */
const STEPS = ['1', '2'] as const;
/** A line's rounding, not a hidden line. */
const SLACK = 2;

/**
 * Names clamped to two lines step their type down before they lose words (ez-030, the phone's
 * channel cards). Every `[data-fit]` in the list is measured together, a step at a time, so a long
 * list costs a few layouts and not a few for each card. `names` changes when the list does.
 */
export function useFitNames(list: RefObject<HTMLElement | null>, names: string): void {
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    let stop = false;
    const fit = () => {
      if (stop) return;
      let over = [...el.querySelectorAll<HTMLElement>('[data-fit]')];
      for (const name of over) name.dataset.fit = '0';
      for (const step of STEPS) {
        over = over.filter((name) => name.scrollHeight > name.clientHeight + SLACK);
        for (const name of over) name.dataset.fit = step;
      }
    };
    fit();
    // The display face is wider or narrower than the fallback it replaces.
    void document.fonts?.ready.then(fit);
    if (typeof ResizeObserver === 'undefined') return () => void (stop = true);
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    watch.observe(el);
    return () => {
      stop = true;
      watch.disconnect();
    };
  }, [list, names]);
}
