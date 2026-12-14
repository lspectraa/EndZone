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
  /** Hide the bar now. Does not change the collapsed preference. */
  quiet: () => void;
  /** Restore idle after fullscreen. Does not change the collapsed preference. */
  settle: (idle: boolean) => void;
  /** Show or hide the fullscreen overlay without writing the collapsed preference. */
  toggleOverlay: () => void;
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
 * `overlay` is multiview fullscreen: the bar can show even when the user had collapsed it,
 * and idle hides it completely. The collapsed preference is left untouched.
 */
export function useDockState({
  autoHide = true,
  menuOpen = false,
  idleMs = DOCK_IDLE_MS,
  overlay = false,
}: { autoHide?: boolean; menuOpen?: boolean; idleMs?: number; overlay?: boolean } = {}): DockState {
  const [collapsed, setCollapsedState] = useState(loadCollapsed);
  const [idle, setIdle] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);
  const live = useRef({ autoHide, menuOpen, collapsed, idle, idleMs, overlay });
  live.current = { autoHide, menuOpen, collapsed, idle, idleMs, overlay };

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const poke = useCallback(() => {
    clear();
    setIdle(false);
    const { autoHide: on, collapsed: c, idleMs: ms, overlay: over } = live.current;
    if (!on || (c && !over)) return;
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

  const quiet = useCallback(() => {
    clear();
    live.current.idle = true;
    setIdle(true);
  }, []);

  const settle = useCallback((next: boolean) => {
    clear();
    live.current.idle = next;
    setIdle(next);
  }, []);

  const toggleOverlay = useCallback(() => {
    if (live.current.idle) poke();
    else quiet();
  }, [poke, quiet]);

  useEffect(() => {
    poke();
    const onDown = (e: PointerEvent) => {
      const bar = dockRef.current;
      if (bar && e.target instanceof Node && bar.contains(e.target)) return;
      const s = live.current;
      if (!s.autoHide || (s.collapsed && !s.overlay) || s.menuOpen || s.idle) return;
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
    // A dock menu brings the bar back. Swap and the shortcuts sheet also set
    // menuOpen, and in fullscreen the bar is already hidden: opening them must
    // not paint it over the picture. While the bar is up, menuOpen still holds it.
    if (!menuOpen) return;
    if (live.current.overlay && live.current.idle) return;
    poke();
  }, [menuOpen, poke]);

  return {
    collapsed,
    idle,
    up: overlay ? !idle : !collapsed && !idle,
    setCollapsed,
    poke,
    quiet,
    settle,
    toggleOverlay,
    dockRef,
  };
}
