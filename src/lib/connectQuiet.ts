import { useCallback, useEffect, useState } from 'react';

/** How long Retry now keeps the "can't connect" notice off the screen. */
export const CONNECT_QUIET_MS = 30_000;

/** The ESPN (and any feed) connection failure. Other notices stay. */
export function isConnectFailure(kind: string | undefined): boolean {
  return kind === 'offline';
}

/**
 * True while a connection failure should stay dismissed. `quietUntil` is the clock time Retry
 * now set; after it, the notice can return.
 */
export function connectNoticeHidden(kind: string | undefined, now: number, quietUntil: number): boolean {
  return isConnectFailure(kind) && now < quietUntil;
}

/** Dismiss the can't-connect notice for {@link CONNECT_QUIET_MS}, then let it return. */
export function useConnectQuiet(): {
  dismiss: () => void;
  hidden: (kind: string | undefined) => boolean;
} {
  const [until, setUntil] = useState(0);
  const [, render] = useState(0);
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const id = window.setTimeout(() => render((n) => n + 1), left);
    return () => window.clearTimeout(id);
  }, [until]);
  const dismiss = useCallback(() => setUntil(Date.now() + CONNECT_QUIET_MS), []);
  const hidden = useCallback(
    (kind: string | undefined) => connectNoticeHidden(kind, Date.now(), until),
    [until],
  );
  return { dismiss, hidden };
}
