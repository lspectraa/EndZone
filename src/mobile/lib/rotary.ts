/**
 * The numbers and the geometry of the phone's rotary tile menu (ez-072, R3 Corner Radial). Pure: the
 * component (`RotaryMenu.tsx`) draws with it, and `useRotaryPlace.ts` measures the page for it.
 *
 * The ring is a list of entries on an arc around a bottom corner of the screen. `pos` is where the ring
 * stands: 0 has entry 0 in the selected slot, 1.5 is halfway between entries 1 and 2. It may be any
 * number, because the ring wraps. An angle is measured at the corner, from the bottom edge up, so the
 * left corner is the mirror image of the right one and needs no rules of its own.
 */

/** The bottom corner the disc grows from. */
export type Corner = 'left' | 'right';

export const DISC_R = 372;
export const ARC_R = 300;
export const DETENT_DEG = 18;
/** The selected slot is on the diagonal. */
export const SLOT_DEG = 45;
/** Under this many px a press is a tap. From here on it is a drag, and runs nothing. */
export const TAP_SLOP_PX = 8;
/** A flick goes on for this many detents at most. */
export const MAX_CARRY = 2;
export const HOLD_REMOVE_MS = 600;
export const FLASH_MS = 140;
export const CLOSE_MS = 140;
/** Reduced motion: every move is a crossfade of this long. */
export const STILL_MS = 120;
/** How far the source tile lifts, and how far above the disc it stays. */
export const LIFT_PX = 6;
export const CLEAR_PX = 12;

/** Speed is read from the last stretch of a drag; the ring goes on for about this long. */
const FLICK_WINDOW_MS = 100;
const FLICK_CARRY_MS = 180;
/** This close to the corner a small move is a big angle, so it turns the ring less. */
const NEAR_CORNER_PX = 120;
/** Two entries on each side show at rest. Further ones wait, unseen, at the ends of the arc. */
const SEEN = 2.3;
const FAR = 1.6;
const PARKED = 2.5;

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Which of `count` entries is nearest the slot. */
export function selectedAt(pos: number, count: number): number {
  return ((Math.round(pos) % count) + count) % count;
}

/** How many detents entry `i` is from the slot, the short way round. Positive is the next one. */
export function offsetOf(i: number, pos: number, count: number): number {
  const ahead = (((i - pos) % count) + count) % count;
  return ahead > count / 2 ? ahead - count : ahead;
}

/** Where an entry that is `offset` detents from the slot is drawn on the arc. */
export function angleAt(offset: number): number {
  return SLOT_DEG + DETENT_DEG * clamp(offset, -PARKED, PARKED);
}

export function opacityAt(offset: number): number {
  const far = Math.abs(offset);
  if (far > SEEN) return 0;
  return far > FAR ? 0.5 : 1;
}

/** The angle of `p` at the corner, in degrees: 0 along the bottom edge, 90 straight up. */
export function angleOf(corner: Corner, origin: Point, p: Point): number {
  const inward = corner === 'right' ? origin.x - p.x : p.x - origin.x;
  return (Math.atan2(origin.y - p.y, inward) * 180) / Math.PI;
}

/** How far the ring turns, in detents, when the finger goes from one point to another: 1:1 on the arc. */
export function turnBetween(corner: Corner, origin: Point, from: Point, to: Point): number {
  let deg = angleOf(corner, origin, to) - angleOf(corner, origin, from);
  if (deg > 180) deg -= 360;
  else if (deg < -180) deg += 360;
  const near = Math.min(1, Math.hypot(to.x - origin.x, to.y - origin.y) / NEAR_CORNER_PX);
  // The entries go with the finger, so the slot meets the ones before them.
  return (-deg / DETENT_DEG) * near;
}

/** Where the ring stood, and when. */
export interface Sample {
  t: number;
  pos: number;
}

/** The detent a released ring comes to rest on: the nearest, or up to two more after a flick. */
export function restingDetent(pos: number, samples: readonly Sample[], now: number): number {
  const first = samples.find((s) => now - s.t <= FLICK_WINDOW_MS);
  const speed = first && now > first.t ? (pos - first.pos) / (now - first.t) : 0;
  const nearest = Math.round(pos);
  return nearest + clamp(Math.round(pos + speed * FLICK_CARRY_MS) - nearest, -MAX_CARRY, MAX_CARRY);
}

/**
 * Left-column tiles open the disc at the bottom left. Full-width, centre and right-column tiles open it
 * at the bottom right. The same upright and sideways. In a row of three the outer tiles are a third of
 * the wall from its middle, so a twelfth is room enough for one that is in the middle.
 */
export function cornerFor(tile: Box, wall: Box): Corner {
  const off = (tile.left + tile.right) / 2 - (wall.left + wall.right) / 2;
  return off < -(wall.right - wall.left) / 12 ? 'left' : 'right';
}

/** How the source tile lifts while its menu is open. */
export interface Rise {
  up: number;
  /**
   * The tile is clear of the disc, and stands over the menu. Otherwise it is too tall to go above the
   * disc, and stays under it, so it never covers an entry.
   */
  clear: boolean;
  /** As wide as the wall: its sides are the screen's, so its outline is drawn inside. */
  wide: boolean;
}

function meetsDisc(tile: Box, origin: Point): boolean {
  const x = clamp(origin.x, tile.left, tile.right);
  const y = clamp(origin.y, tile.top, tile.bottom);
  return Math.hypot(origin.x - x, origin.y - y) < DISC_R;
}

/**
 * 6 px up; or, for a tile the disc would meet, up until it ends 12 px above the disc. It never goes over
 * `top`, the first line the games may use. A tile with no room for that keeps the plain lift.
 */
export function riseFor(tile: Box, wall: Box, origin: Point, top: number): Rise {
  const room = Math.max(0, tile.top - top);
  const wide = tile.right - tile.left >= wall.right - wall.left - 1;
  const up = Math.min(LIFT_PX, room);
  if (!meetsDisc({ ...tile, top: tile.top - up, bottom: tile.bottom - up }, origin))
    return { up, clear: true, wide };
  const over = tile.bottom - (origin.y - DISC_R - CLEAR_PX);
  return over <= room ? { up: over, clear: true, wide } : { up, clear: false, wide };
}
