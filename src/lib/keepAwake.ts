import { useEffect, useRef, useState } from 'react';
import type { TileView } from '../types';
import { getDiagSnapshot, type DiagStoreSnapshot } from './diagnosticsStore';
import { useStable } from './useStable';

/**
 * Keep the screen on while games play on the multiview (ez-055). The page decides, the desktop
 * shell (`keep_awake`) or the phone (`set_keep_awake`) asks the system.
 */
export const KEEP_AWAKE_TEXT = {
  setting: 'Keep the screen on',
  note: 'While a stream plays on Multiview, the display doesn’t dim, sleep or lock',
  phoneNote: 'While a stream plays on Multiview, the phone doesn’t dim or lock.',
} as const;

/** The screen stays on this long after the last stream stops: a reload or a cut is not the end. */
export const KEEP_AWAKE_LINGER_MS = 30_000;
export const KEEP_AWAKE_CHECK_MS = 5_000;
/** A stream that froze this recently is not playing, whatever its player says in between. */
export const KEEP_AWAKE_FROZEN_MS = 15_000;

/**
 * True while a stream the app decodes is moving on some tile. A provider window and a video embed
 * keep the screen on themselves, and the demo's drawn games don't.
 */
export function streamPlaying(
  tiles: readonly TileView[],
  diag: DiagStoreSnapshot,
  now: number,
  mpvForTuners = false,
): boolean {
  return tiles.some((t) => {
    const kind = t.source?.kind.kind;
    if (kind !== 'stream_url' && !(kind === 'tuner' && !mpvForTuners)) return false;
    if (diag.playback[t.index]?.state !== 'playing') return false;
    return !diag.events.some(
      (e) => e.kind === 'freeze' && e.tile === t.index && now - e.at < KEEP_AWAKE_FROZEN_MS,
    );
  });
}

/** Asks for the screen to stay on while a stream plays in front of the user, and takes it back. */
export function useKeepAwake(o: {
  /** The setting. */
  enabled: boolean;
  /** The multiview is on screen. */
  visible: boolean;
  tiles: readonly TileView[];
  mpvForTuners?: boolean;
  /** False until the system side can be asked. */
  ready?: boolean;
  hold: (on: boolean) => void;
}): void {
  const [held, setHeld] = useState(false);
  const active = o.enabled && o.visible;
  const live = useRef(o);
  live.current = o;
  useEffect(() => {
    if (!active) {
      setHeld(false);
      return;
    }
    let last: number | null = null;
    const check = () => {
      const now = Date.now();
      const { tiles, mpvForTuners } = live.current;
      if (streamPlaying(tiles, getDiagSnapshot(), now, mpvForTuners)) last = now;
      setHeld(last != null && now - last <= KEEP_AWAKE_LINGER_MS);
    };
    check();
    const id = window.setInterval(check, KEEP_AWAKE_CHECK_MS);
    return () => window.clearInterval(id);
  }, [active]);
  const hold = useStable(o.hold);
  const ready = o.ready !== false;
  // Said once when the page starts too, so a request left by a page that was reloaded is dropped.
  useEffect(() => {
    if (ready) hold(held);
  }, [ready, held, hold]);
  useEffect(() => () => hold(false), [hold]);
}
