import { useCallback, useEffect, useRef, useState } from 'react';

export const AUTO_HIDE_MS = 4_000;

interface Options {
  /** Off: the controls stay up (other screens, frozen captures). */
  enabled: boolean;
  /** A sheet, menu or popup is open: don't hide. */
  holdOpen: boolean;
  /**
   * Coming in (enabled turns on) leaves the controls hidden until the first tap, instead of
   * showing them for one timeout (the multiview, Blitz D6).
   */
  startHidden?: boolean;
  delayMs?: number;
}

export interface AutoHide {
  up: boolean;
  /**
   * A touch on the screen. Returns true when the controls were hidden: that touch only reveals
   * them and must not do anything else (video-player style). Otherwise restarts the timer.
   */
  touch: () => boolean;
  /** Restart the timer without the reveal rule (keys, wheel, sheet buttons). */
  poke: () => void;
  /** Hide now. Returns false when the controls are pinned (another screen, a sheet, a capture). */
  hide: () => boolean;
}

/**
 * Multiview controls (nav, dock, layout toggle) slide away ~4 s after the last touch. With
 * `startHidden` they are already away when the screen opens and the first tap brings them up.
 */
export function useAutoHide({
  enabled,
  holdOpen,
  startHidden = false,
  delayMs = AUTO_HIDE_MS,
}: Options): AutoHide {
  const [up, setUp] = useState(!(enabled && startHidden));
  const upRef = useRef(!(enabled && startHidden));
  const timer = useRef<number | null>(null);
  const wasEnabled = useRef(enabled);
  const live = enabled && !holdOpen;

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const set = (v: boolean) => {
    upRef.current = v;
    setUp(v);
  };
  const arm = useCallback(() => {
    clear();
    if (!live) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      set(false);
    }, delayMs);
  }, [live, delayMs]);

  // Coming in with startHidden: the controls wait for a tap. Render-time, so they never flash up.
  if (enabled !== wasEnabled.current) {
    wasEnabled.current = enabled;
    if (enabled && startHidden && !holdOpen && upRef.current) set(false);
  }

  // Disabled or held open: show, and restart the countdown when that ends.
  useEffect(() => {
    if (!live) {
      clear();
      set(true);
      return;
    }
    if (upRef.current) arm();
    return clear;
  }, [live, arm]);

  const touch = useCallback(() => {
    if (!enabled) return false;
    const wasHidden = !upRef.current;
    if (wasHidden) set(true);
    arm();
    return wasHidden;
  }, [enabled, arm]);

  const poke = useCallback(() => {
    if (!upRef.current) set(true);
    arm();
  }, [arm]);

  const hide = useCallback(() => {
    if (!live) return false;
    clear();
    set(false);
    return true;
  }, [live]);

  return { up: enabled ? up : true, touch, poke, hide };
}
