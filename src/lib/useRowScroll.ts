import { useEffect, type RefObject } from 'react';

/**
 * A horizontal card row: the wheel scrolls it sideways, and a mouse drag does too.
 * Touch is left to the browser, so a phone swipe stays native.
 */
export function useRowScroll(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('button, a, input, label')) return;
      const originX = e.clientX;
      const origin = el.scrollLeft;
      const move = (ev: PointerEvent) => {
        el.scrollLeft = origin - (ev.clientX - originX);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onPointerDown);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onPointerDown);
    };
  }, [ref]);
}
