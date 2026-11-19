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
 * open or the bar is hovered or focused. `autoHide: false` pins it (captures, tests).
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
  const live = useRef({ autoHide, menuOpen, collapsed, idleMs });
  live.current = { autoHide, menuOpen, collapsed, idleMs };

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
    const onMove = () => poke();
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'h') poke();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('keydown', onKey);
    return () => {
      clear();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('keydown', onKey);
    };
  }, [poke, autoHide]);

  useEffect(() => {
    if (menuOpen) poke();
  }, [menuOpen, poke]);

  return { collapsed, idle, up: !collapsed && !idle, setCollapsed, poke, dockRef };
}
