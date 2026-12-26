/** Stay this close to the live edge; a smaller gap is left alone. */
export const LIVE_EDGE_SLACK_S = 1.5;
/** Farther behind than this, or outside the seekable window: reload the live stream. */
export const LIVE_RELOAD_BEHIND_S = 12;

export interface LiveEdgeInput {
  currentTime: number;
  liveSyncPosition: number | null;
  seekableStart: number | null;
  seekableEnd: number | null;
  readyState: number;
  paused: boolean;
  ended: boolean;
}

export type LiveCatchUp =
  | { action: 'none' }
  | { action: 'seek'; target: number }
  | { action: 'reload' };

/** The live point: hls.js `liveSyncPosition`, else the end of the seekable window. */
export function liveEdgeTarget(liveSyncPosition: number | null, seekableEnd: number | null): number | null {
  if (liveSyncPosition != null && Number.isFinite(liveSyncPosition) && liveSyncPosition > 0) {
    return liveSyncPosition;
  }
  if (seekableEnd != null && Number.isFinite(seekableEnd) && seekableEnd > 0) return seekableEnd;
  return null;
}

/**
 * After the app comes back from the background, decide whether a live stream should jump to
 * the live edge, reload, or keep playing.
 */
export function liveCatchUpPlan(input: LiveEdgeInput): LiveCatchUp {
  const target = liveEdgeTarget(input.liveSyncPosition, input.seekableEnd);
  if (target == null) {
    if (input.readyState < 2 || input.paused || input.ended) return { action: 'reload' };
    return { action: 'none' };
  }
  const behind = target - input.currentTime;
  const outside =
    (input.seekableStart != null && input.currentTime + 0.05 < input.seekableStart) ||
    (input.seekableEnd != null && input.currentTime > input.seekableEnd + 0.05);
  if (outside || behind > LIVE_RELOAD_BEHIND_S || input.ended || input.readyState < 1) {
    return { action: 'reload' };
  }
  if (behind > LIVE_EDGE_SLACK_S || input.paused) {
    return { action: 'seek', target };
  }
  return { action: 'none' };
}

/** Burst of visibility / pageshow / focus / resume after one return counts as one catch-up. */
export const FOREGROUND_CATCHUP_COOLDOWN_MS = 500;

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Events that mean the app is on screen again (desktop, Android WebView, bfcache).
 * Catch-up runs only after a real hide, pagehide or Android pause, never on a plain
 * desktop window focus while the page stayed visible. A short cooldown collapses the
 * burst of foreground events into one call.
 */
export function onAppForeground(run: () => void): () => void {
  let backgrounded = pageHidden();
  let lastRun = 0;

  const markHidden = () => {
    backgrounded = true;
  };

  const maybeRun = () => {
    if (pageHidden() || !backgrounded) return;
    backgrounded = false;
    const now = Date.now();
    if (now - lastRun < FOREGROUND_CATCHUP_COOLDOWN_MS) return;
    lastRun = now;
    run();
  };

  const onVis = () => {
    if (pageHidden()) markHidden();
    else maybeRun();
  };

  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', markHidden);
  document.addEventListener('pause', markHidden);
  window.addEventListener('pageshow', maybeRun);
  window.addEventListener('focus', maybeRun);
  document.addEventListener('resume', maybeRun);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', markHidden);
    document.removeEventListener('pause', markHidden);
    window.removeEventListener('pageshow', maybeRun);
    window.removeEventListener('focus', maybeRun);
    document.removeEventListener('resume', maybeRun);
  };
}
