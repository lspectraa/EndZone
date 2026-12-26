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

/** Events that mean the app is on screen again (desktop, Android WebView, bfcache). */
export function onAppForeground(run: () => void): () => void {
  const visible = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    run();
  };
  const onVis = () => {
    if (document.visibilityState === 'visible') run();
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pageshow', visible);
  window.addEventListener('focus', visible);
  document.addEventListener('resume', visible);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pageshow', visible);
    window.removeEventListener('focus', visible);
    document.removeEventListener('resume', visible);
  };
}
