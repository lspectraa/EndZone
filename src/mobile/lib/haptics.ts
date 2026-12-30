/** A light tick, and the pause between two of them. */
const TICK_MS = 8;
const GAP_MS = 60;

/**
 * One light tick for each detent the rotary menu passes (ez-072). A platform without vibration does
 * nothing: a desktop browser, or a phone with touch feedback off.
 */
export function tick(count = 1): void {
  if (count < 1 || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  const pattern = Array.from({ length: count * 2 - 1 }, (_, i) => (i % 2 ? GAP_MS : TICK_MS));
  try {
    navigator.vibrate(pattern);
  } catch {
    // Not allowed here. The ring turns all the same.
  }
}
