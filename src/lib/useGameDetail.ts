import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge/types';
import type { GameDetail } from '../types';

const REFRESH_MS = 60_000;

/**
 * The cached summary for an open stats panel or game page. Refetches when `detailRev` changes. A
 * failed read keeps what is already on screen. `paused` stops asking and keeps the last answer: the
 * shell follows one game's summary at a time, so the hero waits while a game page is open (ez-023).
 */
export function useGameDetail(
  bridge: Bridge | null,
  gameId: string | null,
  detailRev: number,
  paused = false,
): GameDetail | null {
  const [held, setHeld] = useState<{ gameId: string; detail: GameDetail | null } | null>(null);
  useEffect(() => {
    if (!bridge || !gameId || paused) return;
    let live = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      void bridge
        .gameDetail(gameId)
        .then((detail) => {
          if (live) setHeld({ gameId, detail });
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [bridge, gameId, detailRev, paused]);
  // One game's numbers never show under another's name while the next answer is on its way.
  return bridge && held && held.gameId === gameId ? held.detail : null;
}
