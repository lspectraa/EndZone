import { useEffect, type RefObject } from 'react';

/** How far (CSS px) a mouse press travels sideways before it is a drag and not a click. */
export const DRAG_SLOP = 6;

/** Controls a press starts on stay theirs: no drag from a button, link, field or label. */
const OWN_PRESS = 'button, a, input, select, textarea, label';

/**
 * A horizontal card row: the wheel scrolls it sideways, and a mouse drag does too.
 * Touch is left to the browser, so a phone swipe stays native.
 *
 * - The wheel scrolls the row only while the row can still move that way; at either end it
 *   goes on to the page, so the page never gets stuck under the pointer.
 * - A press becomes a drag once it has travelled `DRAG_SLOP` sideways. The click the browser
 *   sends on that release is swallowed, so dragging a card's art never watches or opens it.
 * - The window listeners a press adds go on release, on `pointercancel` and on unmount.
 */
export function useRowScroll(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let endPress: (() => void) | null = null;
    let dropGuard: (() => void) | null = null;

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return;
      const at = el.scrollLeft;
      // At the end the wheel is heading for: the page scrolls instead.
      if (e.deltaY > 0 ? at >= max - 1 : at <= 1) return;
      e.preventDefault();
      // scrollBy carries the direction, so a snapping row moves on instead of snapping back.
      if (typeof el.scrollBy === 'function') el.scrollBy({ left: e.deltaY });
      else el.scrollLeft = Math.max(0, Math.min(max, at + e.deltaY));
    };

    /** Swallow the one click that ends a drag. It comes in the same task as the release. */
    const guardClick = () => {
      dropGuard?.();
      const swallow = (c: MouseEvent) => {
        c.preventDefault();
        c.stopPropagation();
        dropGuard?.();
      };
      const timer = window.setTimeout(() => dropGuard?.(), 0);
      window.addEventListener('click', swallow, true);
      dropGuard = () => {
        window.clearTimeout(timer);
        window.removeEventListener('click', swallow, true);
        dropGuard = null;
      };
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(OWN_PRESS)) return;
      endPress?.();
      const id = e.pointerId;
      const originX = e.clientX;
      const origin = el.scrollLeft;
      let dragging = false;
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const dx = ev.clientX - originX;
        if (!dragging) {
          if (Math.abs(dx) < DRAG_SLOP) return;
          dragging = true;
          el.classList.add('is-dragging');
          window.getSelection?.()?.removeAllRanges();
        }
        el.scrollLeft = origin - dx;
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const dragged = dragging;
        endPress?.();
        if (dragged) guardClick();
      };
      const cancel = (ev: PointerEvent) => {
        if (ev.pointerId === id) endPress?.();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      endPress = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        el.classList.remove('is-dragging');
        endPress = null;
      };
    };

    // A logo image would start the browser's own image drag (and cancel this one).
    const onDragStart = (e: DragEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest('a[href]')) e.preventDefault();
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('dragstart', onDragStart);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('dragstart', onDragStart);
      endPress?.();
      dropGuard?.();
    };
  }, [ref]);
}
