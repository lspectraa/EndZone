/** Same number as `FinalsConfig::AUTO_CLOSE.default` in `director/config.rs`. */
export const FINAL_AUTO_CLOSE_MS = 300_000;

/** Milliseconds left on a final's countdown. Never negative. */
export function remaining(now: number, closesAt: number): number {
  return Math.max(0, closesAt - now);
}

/** `m:ss` from a millisecond remainder. */
export function countdownLabel(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
