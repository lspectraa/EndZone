import { useEffect, useRef } from 'react';

/**
 * One back handler for every "back" input. Android's back gesture asks `window.__endzoneBack`;
 * on the desktop, Esc and a controller's B call `goBack()` (ez-002). The top open layer closes
 * and nothing else happens; on the root screen there is no layer and back does nothing.
 * Priorities put a sheet above the page under it.
 */
export const BACK = {
  overlay: 100,
  sourceView: 85,
  settingsPage: 75,
  settings: 70,
  /** First-run setup (Blitz ez-007): under Settings, which Menu can open over it. */
  setup: 65,
  /** Desktop: leave game fullscreen, and the app window when this session fullscreened it. */
  fullscreen: 55,
  /** Desktop: Esc on a focused Controls tab tucks it (#19). */
  dockTab: 52,
  /** The phone's one game out of several (ez-040). Desktop: the pinned program. */
  oneGame: 50,
  gameSheet: 40,
  feeds: 35,
  /** The phone's All games, over the board (ez-033). */
  allGames: 20,
  tab: 10,
} as const;

interface Layer {
  id: number;
  priority: number;
  close: () => void;
}

const layers: Layer[] = [];
let seq = 0;

/** Register a layer while `active`. A newer layer at the same priority sits above an older one. */
export function useBackLayer(active: boolean, close: () => void, priority: number): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!active) return;
    const layer: Layer = { id: ++seq, priority, close: () => closeRef.current() };
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active, priority]);
}

/** Close the top layer. False when the phone is on its root screen and the app may exit. */
export function androidBack(): boolean {
  return goBack();
}

/** Whether anything is open that back would close. */
export function hasBackLayer(): boolean {
  return layers.length > 0;
}

/** Close the top layer (Esc, B, Android back). False on the root screen: nothing to close. */
export function goBack(): boolean {
  let top: Layer | null = null;
  for (const layer of layers) {
    if (!top || layer.priority > top.priority || (layer.priority === top.priority && layer.id > top.id)) {
      top = layer;
    }
  }
  if (!top) return false;
  top.close();
  return true;
}
