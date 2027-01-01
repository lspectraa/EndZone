import type { PictureMode } from './picture';
import type { Rect } from './slots';

/**
 * Where a tile's scorebug goes (ez-083). With enough black above or below the picture it is a bar there,
 * right on the picture's edge. Otherwise it stays over the picture, top left.
 *
 * Tiles never move or grow for it. It only takes space that is empty already: the letterbox inside the
 * tile, and the empty stage past the first or the last row. Black at the sides does not count.
 */

/** The least height a bar moves into: the bar (44 and 30 px, `styles/scorebar.css`) and a little air. */
export const BAR_BAND = { desktop: 48, phone: 32 } as const;

/** Layout sums are fractions of a pixel, and a band of exactly the least height counts. */
const EPS = 0.01;

export interface Size {
  w: number;
  h: number;
}

/**
 * Free space straight above and below a tile, outside it. Below zero, something lies over the tile's own
 * edge by that much: the control strip on a game that fills the stage, or the phone's status bar.
 */
export interface Room {
  above: number;
  below: number;
}

export const NO_ROOM: Room = { above: 0, below: 0 };

/**
 * The room around `at`, up to the nearest of `others` or the edge of `zone`, the part of the stage that
 * nothing covers. The gap between two rows is not room.
 */
export function roomAround(at: Rect, others: readonly Rect[], zone: Rect, gap: number): Room {
  let top = zone.y;
  let bottom = zone.y + zone.h;
  for (const o of others) {
    if (o.x + o.w <= at.x + EPS || o.x >= at.x + at.w - EPS) continue;
    if (o.y + o.h <= at.y + EPS) top = Math.max(top, o.y + o.h + gap);
    else if (o.y >= at.y + at.h - EPS) bottom = Math.min(bottom, o.y - gap);
  }
  return { above: at.y - top, below: bottom - (at.y + at.h) };
}

/** Black above the picture inside a tile, and as much below, for a picture of this shape shown whole. */
function letterbox(tile: Size, ratio: number): number {
  return Math.max(0, (tile.h - tile.w / ratio) / 2);
}

/**
 * The shape of the picture in its tile, width over height. Null: it fills the tile, whatever shape that is.
 * `mode` null is a tile without a Picture choice, which shows the whole picture. Until the stream has said
 * how large it is, a whole picture counts as 16:9, as nearly all of them are.
 */
export function pictureShape(stream: Size | null, mode: PictureMode | null): number | null {
  switch (mode) {
    case 'fill':
    case 'stretch':
    case 'zoom':
      return null;
    case '43':
      return 4 / 3;
    case '169':
      return 16 / 9;
    case 'fit':
    case null:
      return stream && stream.w > 0 && stream.h > 0 ? stream.w / stream.h : 16 / 9;
    default: {
      const never: never = mode;
      return never;
    }
  }
}

/**
 * How far the picture's top edge is inside its tile (the bottom edge is as far). Null until the stream has
 * said how large it is: a scorebug does not move for a guess. Black bars that are part of the video are
 * picture.
 */
export function pictureInset(tile: Size, stream: Size | null, mode: PictureMode | null): number | null {
  if (!stream || !(stream.w > 0) || !(stream.h > 0) || !(tile.w > 0) || !(tile.h > 0)) return null;
  const shape = pictureShape(stream, mode);
  return shape == null ? 0 : letterbox(tile, shape);
}

export type BarSide = 'top' | 'bottom';

export interface BarPlace {
  side: BarSide;
  /** From the tile's edge in to the edge the bar sits on. 0: the bar is outside the tile. */
  inset: number;
}

export interface BarSpace {
  /** `pictureInset`. Null keeps the scorebug on the picture. */
  inset: number | null;
  room: Room;
  /** The least height (`BAR_BAND`). */
  band: number;
  /** The controls are open: nothing goes below a picture then. */
  dockOpen: boolean;
  /**
   * Something is drawn over the tile's own black, so only the room outside is free: `all` for the
   * final-score card, `bottom` for what sits along the lower edge (a break, a likely break, a kept final).
   */
  covered?: 'all' | 'bottom' | null;
}

/** Above the picture if the bar fits there, else below it, else null: over the picture, as before. */
export function placeBar({ inset, room, band, dockOpen, covered = null }: BarSpace): BarPlace | null {
  if (inset == null) return null;
  const top = covered === 'all' ? 0 : inset;
  const bottom = covered ? 0 : inset;
  if (top + room.above >= band - EPS) return { side: 'top', inset: top };
  // Owner's choice (2026-12-31): while the controls are open, a bar from below goes to the corner of the
  // picture and not to the top. It comes back when they close.
  if (!dockOpen && bottom + room.below >= band - EPS) return { side: 'bottom', inset: bottom };
  return null;
}
