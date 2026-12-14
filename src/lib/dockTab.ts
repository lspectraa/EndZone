import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The collapsed control tab (the "Controls" strip). It lives on the bottom edge.
 * A fine pointer tucks it away until the cursor is in that edge's band. Keyboard
 * and controller focus use the same path: focusing the tab shows it and holds it
 * up, and leaving focus starts the hide delay. Nothing here looks at a mouse
 * button or a pointer type to decide focus.
 *
 * The Android phone UI does not use this. Its controls already hide on a timer
 * and the first tap only brings them back.
 */

/** How close to the bottom edge counts as approaching the tab. */
export const TAB_NEAR_PX = 96;

/**
 * After the pointer leaves the band, or focus leaves the tab, wait before hiding
 * so a small movement across the boundary does not flicker. Reduced motion skips
 * the slide; it does not skip this wait.
 */
export const TAB_HIDE_MS = 400;

export interface TabSignals {
  /** The expanded bar is up, so the tab is not the control on screen. */
  barUp: boolean;
  /** A finger is the primary pointer. There is no hover, so the tab stays on screen. */
  coarse: boolean;
  /** The pointer is inside the bottom-edge band. */
  near: boolean;
  /** Keyboard or controller focus is inside the tab. */
  held: boolean;
}

export type TabDecision =
  | { action: 'show' }
  | { action: 'hide-now' }
  | { action: 'hide-after'; delayMs: number }
  | { action: 'stay' };

/** The pointer is in the bottom band. A missing or off-window reading is not near. */
export function pointerNearTab(
  clientY: number | null,
  viewportHeight: number,
  nearPx = TAB_NEAR_PX,
): boolean {
  if (clientY == null || viewportHeight <= 0) return false;
  const fromBottom = viewportHeight - clientY;
  return fromBottom >= -8 && fromBottom <= nearPx;
}

/**
 * What to do with the tab. The expanded bar replaces it at once. Showing is
 * immediate. Hiding waits, unless the bar took the tab's place.
 */
export function tabDecision(visible: boolean, s: TabSignals, hideMs = TAB_HIDE_MS): TabDecision {
  const want = !s.barUp && (s.coarse || s.near || s.held);
  if (want) return visible ? { action: 'stay' } : { action: 'show' };
  if (s.barUp) return visible ? { action: 'hide-now' } : { action: 'stay' };
  if (visible) return { action: 'hide-after', delayMs: hideMs };
  return { action: 'stay' };
}

function coarsePointer(): boolean {
  if (typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * Show and hide the collapsed tab. `away` is true when the tab should sit off
 * the edge. `reveal` moves focus onto it (H, the collapse handle); focus then
 * holds it open.
 */
export function useDockTab(
  { barUp, hideMs = TAB_HIDE_MS }: { barUp: boolean; hideMs?: number } = { barUp: false },
) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const signals = useRef<TabSignals>({ barUp, coarse: false, near: false, held: false });
  const timer = useRef<number | null>(null);
  const wantFocus = useRef(false);
  const hideRef = useRef(hideMs);
  hideRef.current = hideMs;
  const barRef = useRef(barUp);
  barRef.current = barUp;

  const clearTimer = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const apply = useCallback((next: TabSignals) => {
    signals.current = next;
    const decision = tabDecision(visibleRef.current, next, hideRef.current);
    if (decision.action !== 'hide-after') clearTimer();
    if (decision.action === 'show') {
      visibleRef.current = true;
      setVisible(true);
      return;
    }
    if (decision.action === 'hide-now') {
      visibleRef.current = false;
      setVisible(false);
      return;
    }
    if (decision.action === 'hide-after' && timer.current == null) {
      timer.current = window.setTimeout(() => {
        timer.current = null;
        const still = tabDecision(true, signals.current, hideRef.current);
        if (still.action === 'hide-after' || still.action === 'hide-now') {
          visibleRef.current = false;
          setVisible(false);
        }
      }, decision.delayMs);
    }
  }, []);

  const focusTab = useCallback(() => {
    const btn = stripRef.current?.querySelector<HTMLElement>('button');
    if (!btn || barRef.current) return false;
    wantFocus.current = false;
    btn.focus({ preventScroll: true });
    if (document.activeElement !== btn) return false;
    apply({ ...signals.current, barUp: barRef.current, held: true });
    return true;
  }, [apply]);

  const reveal = useCallback(() => {
    wantFocus.current = true;
    focusTab();
  }, [focusTab]);

  useEffect(() => {
    if (!barUp && wantFocus.current) focusTab();
  }, [barUp, focusTab]);

  useEffect(() => {
    const readHeld = () => {
      const el = document.activeElement;
      return el != null && !!stripRef.current?.contains(el);
    };
    const sync = (patch: Partial<TabSignals>) => {
      apply({ ...signals.current, barUp: barRef.current, ...patch, held: readHeld() });
    };
    sync({ coarse: coarsePointer() });

    const onPointer = (e: PointerEvent) => {
      if (signals.current.coarse) return;
      apply({
        ...signals.current,
        barUp: barRef.current,
        near: pointerNearTab(e.clientY, window.innerHeight),
        held: readHeld(),
      });
    };
    const onLeave = (e: PointerEvent) => {
      if (e.relatedTarget != null) return;
      apply({ ...signals.current, barUp: barRef.current, near: false, held: readHeld() });
    };
    const onFocus = () => {
      queueMicrotask(() => {
        apply({ ...signals.current, barUp: barRef.current, held: readHeld() });
      });
    };
    let coarseMedia: MediaQueryList | null = null;
    const onCoarse = () => sync({ coarse: coarsePointer() });
    if (typeof window.matchMedia === 'function') {
      try {
        coarseMedia = window.matchMedia('(pointer: coarse)');
        coarseMedia.addEventListener?.('change', onCoarse);
      } catch {
        coarseMedia = null;
      }
    }
    window.addEventListener('pointermove', onPointer);
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('pointerout', onLeave);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    return () => {
      clearTimer();
      coarseMedia?.removeEventListener?.('change', onCoarse);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('pointerout', onLeave);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocus);
    };
  }, [apply]);

  useEffect(() => {
    apply({ ...signals.current, barUp });
  }, [apply, barUp]);

  return {
    /** The tab is the control on screen and is tucked off the bottom edge. */
    away: !barUp && !visible,
    stripRef,
    reveal,
  };
}
