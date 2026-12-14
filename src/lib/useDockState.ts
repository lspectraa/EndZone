import { useCallback, useEffect, useRef, useState } from 'react';

/** Idle time before the expanded control bar drops to the tab. */
export const DOCK_IDLE_MS = 2600;

/**
 * H on an auto-hidden bar opens it. The bar is not the user's collapsed choice, so
 * the first press must not collapse it. An open bar collapses; a collapsed bar expands.
 */
export function controlBarFromH(collapsed: boolean, up: boolean): 'open' | 'collapse' | 'expand' {
  if (!collapsed && !up) return 'open';
  return collapsed ? 'expand' : 'collapse';
}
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
 * Control bar state: `collapsed` is the user's persisted choice; while expanded the bar
 * auto-hides to a tab after 2.6 s idle, never while a menu is open or the bar is hovered or
 * focused. A press anywhere else hides it at once; the press itself does not count as activity.
 * Moving the pointer or pressing a key does not open the bar. The collapsed tab has its own
 * edge reveal, including when a fullscreen overlay shows this same bar.
 * `autoHide: false` pins it (captures, tests).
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
    const onDown = (e: PointerEvent) => {
      const bar = dockRef.current;
      if (bar && e.target instanceof Node && bar.contains(e.target)) return;
      const s = live.current;
      if (!s.autoHide || s.collapsed || s.menuOpen || s.idle) return;
      s.idle = true;
      clear();
      setIdle(true);
    };
    window.addEventListener('pointerdown', onDown);
    return () => {
      clear();
      window.removeEventListener('pointerdown', onDown);
    };
  }, [poke, autoHide]);

  useEffect(() => {
    if (menuOpen) poke();
  }, [menuOpen, poke]);

  return { collapsed, idle, up: !collapsed && !idle, setCollapsed, poke, dockRef };
}
