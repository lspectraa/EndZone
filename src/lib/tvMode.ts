/**
 * TV mode (Steam Deck Game Mode, ez-002): the switch, the live-tile cap and when a tile's
 * stream is paused or reconnected. Mirrors `endzone-core/src/display.rs` where the shell decides
 * the same things (startup fullscreen, zoom). Pure.
 */
import type { TextSizePref, TvModePref } from '../types';
import { NAMED_LAYOUTS, layoutInfo, type NamedLayout } from './slots';

/** TV mode is on: the switch, or Game Mode detection when the switch is Auto. */
export function tvActive(pref: TvModePref | undefined, detected: boolean): boolean {
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return detected;
}

/** Live-tile caps in TV mode: the multiview layouts hold 1, 4, 6 or 8 tiles. */
export const TV_TILE_CAPS = [1, 4, 6, 8] as const;
export const TV_TILE_CAP_DEFAULT = 4;

/** The cap a stored value means: the largest allowed cap not above it (at least one). */
export function tileCap(stored: number | undefined): number {
  const n = Number.isFinite(stored) ? Number(stored) : TV_TILE_CAP_DEFAULT;
  let cap: number = TV_TILE_CAPS[0];
  for (const c of TV_TILE_CAPS) if (c <= n) cap = c;
  return cap;
}

/**
 * The layout to draw when at most `cap` tiles may play: the same shape (equal grid or main +
 * rest) with fewer tiles. With no cap the layout is unchanged.
 */
export function capLayout(layout: NamedLayout, cap: number | null): NamedLayout {
  if (cap == null || layoutInfo(layout).tiles <= cap) return layout;
  const equal = layoutInfo(layout).equal;
  const fits = NAMED_LAYOUTS.filter((l) => l.tiles <= cap);
  const same = fits.filter((l) => l.equal === equal || l.tiles === 1);
  const pool = same.length ? same : fits;
  return pool.reduce((a, b) => (b.tiles > a.tiles ? b : a), pool[0] ?? NAMED_LAYOUTS[0]!).id;
}

/** Layouts the menu offers under a cap (all of them without one). */
export function layoutAllowed(layout: NamedLayout, cap: number | null): boolean {
  return cap == null || layoutInfo(layout).tiles <= cap;
}

/** The text size's zoom, as the shell applies it (`display::zoom`). Shown in Settings. */
export function zoomFor(size: TextSizePref | undefined, tv: boolean): number {
  switch (size) {
    case 'standard':
      return 1;
    case 'large':
      return 1.1;
    case 'larger':
      return 1.2;
    default:
      return tv ? 1.1 : 1;
  }
}

/**
 * Whether a tile's stream should be stopped. In TV mode a tile that is off-screen (past the
 * layout) is stopped, and while the app is hidden every tile but the one you hear is stopped,
 * so the Deck isn't decoding pictures nobody sees. Off TV mode nothing changes: hidden tiles
 * stay warm for a quick switch, and a minimised desktop keeps playing.
 */
export function tileSuspended(o: { tv: boolean; offscreen: boolean; pageHidden: boolean; audible: boolean }) {
  if (!o.tv) return false;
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
