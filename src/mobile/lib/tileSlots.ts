import type { Command, Promotion, SlotGuard, SlotsView, TileView } from '../../types';

/**
 * The phone's screens, seen from the UI. The decisions (which four tiles play, protection, break
 * grace, Keep, pins, the swap margin) live in the core: `crates/endzone-core/src/director/slots.rs`,
 * run by the engine on every tick once the phone sends `set_slots`. The snapshot carries the result
 * (`snap.slots`); user actions are engine commands. This file only adapts that view for the screens.
 */

export type { Promotion, SlotGuard, SlotsView };

/** What the user saved. `auto` picks a screen arrangement as the phone moves. */
export type LayoutChoice = 'auto' | 'single' | 'one_plus_three' | 'grid';

/** The arrangement actually drawn. */
export type Layout = 'single' | 'one_plus_three' | 'grid';

/** `?layout=` and a stored preference. Unknown values are not a choice. */
export function layoutChoice(raw: string | null | undefined): LayoutChoice | null {
  switch (raw) {
    case 'auto':
    case 'single':
    case 'one_plus_three':
    case 'grid':
      return raw;
    case '1':
    case '1p1':
      return 'single';
    case '1p3':
      return 'one_plus_three';
    case '2x2':
      return 'grid';
    default:
      return null;
  }
}

/**
 * Auto: one game fills the screen; sideways with more than one game is 2×2; upright is 1+3.
 * A saved choice stays put when the phone rotates.
 */
export function resolveLayout(choice: LayoutChoice, landscape: boolean, shown: number): Layout {
  switch (choice) {
    case 'single':
    case 'one_plus_three':
    case 'grid':
      return choice;
    case 'auto':
      if (shown <= 1) return 'single';
      return landscape ? 'grid' : 'one_plus_three';
    default: {
      const never: never = choice;
      return never;
    }
  }
}

/** Wall `data-view` for a resolved layout. */
export function wallView(layout: Layout): 'single' | 'p13' | 'grid' {
  switch (layout) {
    case 'single':
      return 'single';
    case 'one_plus_three':
      return 'p13';
    case 'grid':
      return 'grid';
    default: {
      const never: never = layout;
      return never;
    }
  }
}

/** Hard limit on the phone (decision 6; core `SlotConfig::MAX_SCREENS`). */
export const MAX_MOBILE_TILES = 4;

/** Screen order for a layout: 1+3 and single put the program on the big screen. Doesn't change the state. */
export function displayOrder(order: number[], program: number | null, layout: Layout): number[] {
  if (layout === 'grid' || program === null) return order;
  const at = order.indexOf(program);
  if (at <= 0) return order;
  const out = order.slice();
  out[at] = order[0] ?? program;
  out[0] = program;
  return out;
}

/** Tile → slot score, for the bench rows, the grid rows and the director's queue. */
export function slotScores(view: SlotsView | null | undefined): Map<number, number> {
  return new Map((view?.candidates ?? []).map((c) => [c.tile, c.score]));
}

/** The guard on a shown tile, or null when the director may replace it. */
export function guardOf(view: SlotsView | null | undefined, tile: number): SlotGuard | null {
  return view?.guards[tile] ?? null;
}

/** Tiles with a stream this device can't play (sent with `set_slots`), sorted. */
export function unplayableTiles(tiles: TileView[], playable: (t: TileView) => boolean): number[] {
  return tiles
    .filter((t) => t.source !== null && !playable(t))
    .map((t) => t.index)
    .sort((a, b) => a - b);
}

/** The command that turns the phone's screens on with this many screens. */
export function setSlots(capacity: number, unplayable: number[]): Command {
  return {
    type: 'set_slots',
    capacity: Math.max(1, Math.min(MAX_MOBILE_TILES, Math.round(capacity))),
    unplayable,
  };
}
