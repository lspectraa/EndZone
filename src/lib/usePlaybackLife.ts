import { useEffect, useState } from 'react';
import { STALE_HIDDEN_MS, sleptBetween } from './deck';

/** How often the sleep check looks at the wall clock. */
const TICK_MS = 5_000;

/**
 * Page visibility and stream reconnects on a Steam Deck in Game Mode (ez-002).
 *
 * - `pageHidden`: the app isn't on screen (`document.visibilitychange`), so the stage can stop
 *   the tiles nobody sees (`deck.tileSuspended`).
 * - `epoch` goes up when streams should be reconnected: after the machine slept (a wall-clock
 *   jump, as when a Steam Deck suspends), after a long time hidden, or when the network comes
 *   back. Tiles rebuild their player on a new epoch, which lands them on the live edge.
 *
 * With `enabled` off (not in Game Mode) the epoch never moves, so the desktop behaves as before.
 */
export function usePlaybackLife(enabled: boolean): { pageHidden: boolean; epoch: number } {
  const [pageHidden, setPageHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
    const reconnect = () => {
      if (enabled) setEpoch((e) => e + 1);
    };
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      setPageHidden(hidden);
      if (hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt != null && Date.now() - hiddenAt > STALE_HIDDEN_MS) reconnect();
      hiddenAt = null;
    };
    let last = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      if (sleptBetween(last, now, TICK_MS)) reconnect();
      last = now;
    }, TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', reconnect);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', reconnect);
    };
  }, [enabled]);
  return { pageHidden, epoch };
}
