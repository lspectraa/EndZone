/**
 * Steam Deck playback life (ez-002): when a tile's stream is paused or reconnected in SteamOS
 * Game Mode. There is no separate TV mode; Game Mode is a fact the shell reports
 * (`get_display_mode`). It fullscreens the OS window at startup (app fullscreen) and pauses
 * tiles nobody sees. Game fullscreen fullscreens a windowed app with it, and leaves a window
 * that Game Mode already fullscreened alone. Pure.
 */

/**
 * Whether a tile's stream should be stopped. In Game Mode a tile that is off-screen (past the
 * layout) is stopped, and while the app is hidden every tile but the one you hear is stopped,
 * so the Deck isn't decoding pictures nobody sees. Elsewhere nothing changes: hidden tiles stay
 * warm for a quick switch, and a minimised desktop keeps playing.
 */
export function tileSuspended(o: { deck: boolean; offscreen: boolean; pageHidden: boolean; audible: boolean }) {
  if (!o.deck) return false;
  if (o.offscreen) return true;
  return o.pageHidden && !o.audible;
}

/**
 * A wall-clock jump much longer than the timer's own interval means the machine slept
 * (a Deck suspends with the power button). Streams are reconnected after it.
 */
export const RESUME_GAP_MS = 15_000;

export function sleptBetween(prevWallMs: number, nowWallMs: number, intervalMs: number): boolean {
  return nowWallMs - prevWallMs > intervalMs + RESUME_GAP_MS;
}

/** The app was hidden long enough that its live streams are stale; reconnect on return. */
export const STALE_HIDDEN_MS = 30_000;
