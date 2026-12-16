import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const AUTO_HIDE_MS = 4_000;

interface Options {
  /** Off: the controls stay up (other screens, frozen captures). */
  enabled: boolean;
  /** A sheet, menu or popup is open: don't hide. */
  holdOpen: boolean;
  /**
   * Hidden until the first tap when `enabled` turns on, and again when this turns on while the
   * hook is already enabled (the single-tile player back to multiview). Blitz D6.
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
 * `startHidden` they are already away when the screen opens, and again when `startHidden` turns
 * on while the hook stays enabled (the single-tile player back to multiview). The first tap
 * brings them up.
 */
export function useAutoHide({
  enabled,
  holdOpen,
  startHidden = false,
  delayMs = AUTO_HIDE_MS,
}: Options): AutoHide {
  const [up, setUp] = useState(!(enabled && startHidden));
  const upRef = useRef(up);
  const timer = useRef<number | null>(null);
  const live = enabled && !holdOpen;
  // Previous enabled / startHidden. State, not a ref written during render: a discarded
  // StrictMode render must not skip the hide. `upRef` is copied on commit, below.
  const [seen, setSeen] = useState({ enabled, startHidden });
  if (enabled !== seen.enabled || startHidden !== seen.startHidden) {
    setSeen({ enabled, startHidden });
    // First open of the multiview, or back from the single-tile player (enabled stays on).
    const enteredHidden = enabled && startHidden && !holdOpen && up && (!seen.enabled || !seen.startHidden);
    if (enteredHidden) setUp(false);
  }

  useLayoutEffect(() => {
    upRef.current = up;
  }, [up]);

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
