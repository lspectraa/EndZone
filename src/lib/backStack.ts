import { useEffect, useRef } from 'react';

/**
 * Android's back gesture. The activity asks `window.__endzoneBack`; the top open layer closes
 * and the gesture does not finish the app. Priorities put a sheet above the page under it.
 */
export const BACK = {
  overlay: 100,
  sourceView: 85,
  settingsSection: 80,
  settingsPage: 75,
  settings: 70,
  player: 50,
  gameSheet: 40,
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
  let top: Layer | null = null;
  for (const layer of layers) {
    if (
      !top ||
      layer.priority > top.priority ||
      (layer.priority === top.priority && layer.id > top.id)
    ) {
      top = layer;
    }
  }
  if (!top) return false;
  top.close();
  return true;
}
