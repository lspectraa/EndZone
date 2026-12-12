import { useCallback, useEffect, useRef, useState } from 'react';

/** Idle time before the expanded control bar drops to the slim strip. */
export const DOCK_IDLE_MS = 2600;
const KEY = 'endzone.dock';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(KEY) === 'collapsed';
  } catch {
    return false;
  }
}

export interface DockState {
  /** The user collapsed the bar to the strip (H, the handle, the strip's Controls button). */
  collapsed: boolean;
  /** The expanded bar went idle and dropped to the strip. */
  idle: boolean;
  /** The full bar is showing (else the strip). */
  up: boolean;
  setCollapsed: (c: boolean) => void;
  /** Activity: bring an idle bar back and restart the idle timer. */
  poke: () => void;
  /** Attach to the bar: it never idles while hovered or focused. */
  dockRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Control bar state (NOTES "Components": `useDockState()`): `collapsed` is the user's persisted
 * choice; while expanded the bar auto-hides to the strip after 2.6 s idle, never while a menu is
 * open or the bar is hovered or focused. A press anywhere else hides it at once; the press
 * itself does not count as activity. `autoHide: false` pins it (captures, tests).
 */
export function useDockState({
  autoHide = true,
  menuOpen = false,
  idleMs = DOCK_IDLE_MS,
}: { autoHide?: boolean; menuOpen?: boolean; idleMs?: number } = {}): DockState {
  const [collapsed, setCollapsedState] = useState(loadCollapsed);
  const [idle, setIdle] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);
  /** A press outside the bar hides it; moves from that same press must not bring it back. */
  const suppressMove = useRef(false);
  const live = useRef({ autoHide, menuOpen, collapsed, idle, idleMs });
  live.current = { autoHide, menuOpen, collapsed, idle, idleMs };

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const poke = useCallback(() => {
    clear();
    setIdle(false);
    const { autoHide: on, collapsed: c, idleMs: ms } = live.current;
    if (!on || c) return;
    const arm = () => {
      timer.current = window.setTimeout(() => {
        const el = dockRef.current;
        const busy =
          live.current.menuOpen ||
          (el != null && (el.matches(':hover') || el.contains(document.activeElement)));
        if (busy) arm();
        else setIdle(true);
      }, ms);
    };
    arm();
  }, []);

  const setCollapsed = useCallback(
    (c: boolean) => {
      setCollapsedState(c);
      live.current.collapsed = c;
      try {
        localStorage.setItem(KEY, c ? 'collapsed' : 'expanded');
      } catch {
        // The bar still follows the toggle for this session.
      }
      if (c) {
        clear();
        setIdle(false);
      } else poke();
    },
    [poke],
  );

  useEffect(() => {
    poke();
    const onMove = () => {
      if (suppressMove.current) return;
      poke();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'h') poke();
    };
    let press = 0;
    let release = 0;
    const onDown = (e: PointerEvent) => {
      press += 1;
      const bar = dockRef.current;
      if (bar && e.target instanceof Node && bar.contains(e.target)) {
        suppressMove.current = false;
        return;
      }
      const s = live.current;
      if (!s.autoHide || s.collapsed || s.menuOpen || s.idle) return;
      suppressMove.current = true;
      s.idle = true;
      clear();
      setIdle(true);
    };
    const onUp = () => {
      const n = press;
      // The press's own movement must not count as the activity that brings the bar back.
      window.clearTimeout(release);
      release = window.setTimeout(() => {
        if (press === n) suppressMove.current = false;
      }, 0);
    };
    // A press that ends outside the window, or a touch scroll that cancels it, sends no
    // pointerup here: without this the bar would stay down until the next click or key.
    const onLost = () => {
      window.clearTimeout(release);
      suppressMove.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onLost);
    return () => {
      clear();
      window.clearTimeout(release);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onLost);
    };
  }, [poke, autoHide]);

  useEffect(() => {
    if (menuOpen) poke();
  }, [menuOpen, poke]);

  return { collapsed, idle, up: !collapsed && !idle, setCollapsed, poke, dockRef };
}
