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

/** The last minute, when one polite line is read (plan §5 accessibility). */
export const LAST_MINUTE_MS = 60_000;

/**
 * The countdown's accessible label, rounded up to 30 s so it changes twice a minute, not every
 * second. The visible `m:ss` is hidden from screen readers.
 */
export function spokenCountdown(ms: number): string {
  return countdownLabel(Math.ceil(Math.max(0, ms) / 30_000) * 30_000);
}

/** The one polite line for the last minute, or empty before it and once the time is up. */
export function lastMinuteLine(tile: number, ms: number | null): string {
  return ms != null && ms > 0 && ms <= LAST_MINUTE_MS
    ? `Tile ${tile + 1} final closes in under a minute unless you keep watching.`
    : '';
}
