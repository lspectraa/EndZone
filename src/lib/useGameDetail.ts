import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge/types';
import type { GameDetail } from '../types';

const REFRESH_MS = 60_000;

/** The cached summary for an open stats panel. Refetches when `detailRev` changes. */
export function useGameDetail(
  bridge: Bridge | null,
  gameId: string | null,
  detailRev: number,
): GameDetail | null {
  const [detail, setDetail] = useState<GameDetail | null>(null);
  useEffect(() => {
    if (!bridge || !gameId) {
      setDetail(null);
      return;
    }
    let live = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      void bridge
        .gameDetail(gameId)
        .then((next) => {
          if (live) setDetail(next);
        })
        .catch(() => {
          if (live) setDetail(null);
        });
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
  }, [bridge, gameId, detailRev]);
  return detail;
}
