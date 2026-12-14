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
 * Show and hide the collapsed tab. `away` is true when the tab should sit tucked
 * on the bottom edge. Its border box stays inside the stage: Tab does not scroll,
 * and a later spatial nav can use that rect. `reveal` moves focus onto it (H, the
 * collapse handle); focus then holds it open. `dismiss` drops that hold.
 *
 * Listeners attach only while `enabled` (the multiview page). Entering fullscreen
 * (`data-fullscreen="1"` on `.app`) releases a focus hold so the tab does not stay
 * up over the picture.
 */
export function useDockTab(
  { barUp, hideMs = TAB_HIDE_MS, enabled = true }: { barUp: boolean; hideMs?: number; enabled?: boolean } = {
    barUp: false,
  },
) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const signals = useRef<TabSignals>({ barUp, coarse: false, near: false, held: false });
  const timer = useRef<number | null>(null);
  const wantFocus = useRef(false);
  const lastY = useRef<number | null>(null);
  const hideRef = useRef(hideMs);
  hideRef.current = hideMs;
  const barRef = useRef(barUp);
  barRef.current = barUp;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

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
        if (!enabledRef.current) return;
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

  const dismiss = useCallback(() => {
    const strip = stripRef.current;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !strip?.contains(active)) return false;
    active.blur();
    apply({ ...signals.current, barUp: barRef.current, held: false });
    return true;
  }, [apply]);

  useEffect(() => {
    if (!barUp && wantFocus.current) focusTab();
  }, [barUp, focusTab]);

  useEffect(() => {
    if (!enabled) {
      clearTimer();
      lastY.current = null;
      wantFocus.current = false;
      signals.current = { ...signals.current, near: false, held: false };
      if (visibleRef.current) {
        visibleRef.current = false;
        setVisible(false);
      }
      return;
    }

    let alive = true;
    const readHeld = () => {
      const el = document.activeElement;
      return el != null && !!stripRef.current?.contains(el);
    };
    const nearNow = () =>
      signals.current.coarse ? false : pointerNearTab(lastY.current, window.innerHeight);
    const sync = (patch: Partial<TabSignals>) => {
      apply({ ...signals.current, barUp: barRef.current, ...patch, held: readHeld() });
    };

    // Fullscreen is a mode change, not a flicker. A focus hold must not keep the tab
    // painted over the picture; the pointer band is measured again for the new height.
    const onFullscreen = () => {
      if (!alive) return;
      const app = document.querySelector('.app');
      if (app?.getAttribute('data-fullscreen') !== '1') {
        sync({ near: nearNow() });
        return;
      }
      const active = document.activeElement;
      if (active instanceof HTMLElement && stripRef.current?.contains(active)) active.blur();
      const near = nearNow();
      const next: TabSignals = { ...signals.current, barUp: barRef.current, near, held: false };
      if (!next.coarse && !near) {
        signals.current = next;
        clearTimer();
        visibleRef.current = false;
        setVisible(false);
        return;
      }
      apply(next);
    };

    sync({ coarse: coarsePointer(), near: nearNow() });
    onFullscreen();

    const onPointer = (e: PointerEvent) => {
      if (signals.current.coarse) return;
      lastY.current = e.clientY;
      apply({
        ...signals.current,
        barUp: barRef.current,
        near: pointerNearTab(e.clientY, window.innerHeight),
        held: readHeld(),
      });
    };
    const onLeave = (e: PointerEvent) => {
      // Leaving one element for another still bubbles. Only a real exit clears the band.
      if (e.relatedTarget != null) return;
      lastY.current = null;
      apply({ ...signals.current, barUp: barRef.current, near: false, held: readHeld() });
    };
    const onResize = () => {
      if (signals.current.coarse) return;
      apply({
        ...signals.current,
        barUp: barRef.current,
        near: pointerNearTab(lastY.current, window.innerHeight),
        held: readHeld(),
      });
    };
    const onFocus = () => {
      queueMicrotask(() => {
        if (!alive) return;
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
    const app = document.querySelector('.app');
    const fullscreenWatch = new MutationObserver(onFullscreen);
    if (app) fullscreenWatch.observe(app, { attributes: true, attributeFilter: ['data-fullscreen'] });
    window.addEventListener('pointermove', onPointer);
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('pointerout', onLeave);
    window.addEventListener('resize', onResize);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    return () => {
      alive = false;
      clearTimer();
      fullscreenWatch.disconnect();
      coarseMedia?.removeEventListener?.('change', onCoarse);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('pointerout', onLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocus);
    };
  }, [apply, enabled]);

  useEffect(() => {
    if (!enabledRef.current) return;
    apply({ ...signals.current, barUp });
  }, [apply, barUp]);

  return {
    /** The tab is the control on screen and is tucked on the bottom edge. */
    away: !barUp && !visible,
    stripRef,
    reveal,
    dismiss,
  };
}
