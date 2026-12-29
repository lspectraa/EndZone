import { useEffect, type RefObject } from 'react';

/** How far (CSS px) a mouse press travels sideways before it is a drag and not a click. */
export const DRAG_SLOP = 6;

/** Controls a press starts on stay theirs: no drag from a button, link, field or label. */
const OWN_PRESS = 'button, a, input, select, textarea, label';

/**
 * A horizontal card row a mouse can drag. Touch and the wheel stay with the browser, so a
 * phone swipe stays native, a sideways gesture or the row's scrollbar moves the cards, and a
 * vertical wheel scrolls the page.
 *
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
      // A press on the row's own scrollbar, under its content box, belongs to the scrollbar.
      if (
        target === el &&
        el.offsetHeight > el.clientHeight &&
        e.clientY - el.getBoundingClientRect().top >= el.clientTop + el.clientHeight
      )
        return;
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

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('dragstart', onDragStart);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('dragstart', onDragStart);
      endPress?.();
      dropGuard?.();
    };
  }, [ref]);
}
