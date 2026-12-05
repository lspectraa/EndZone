import type { Command, Promotion, SlotGuard, SlotsView, TileView } from '../../types';

/**
 * The phone's screens, seen from the UI. The decisions (which four tiles play, protection, break
 * grace, Keep, pins, the swap margin) live in the core: `crates/endzone-core/src/director/slots.rs`,
 * run by the engine on every tick once the phone sends `set_slots`. The snapshot carries the result
 * (`snap.slots`); user actions are engine commands. This file only adapts that view for the screens.
 */

export type { Promotion, SlotGuard, SlotsView };

export type Layout = 'one_plus_three' | 'grid';

/** Hard limit on the phone (decision 6; core `SlotConfig::MAX_SCREENS`). */
export const MAX_MOBILE_TILES = 4;

/** Screen order for a layout: 1+3 puts the program on the big screen. Doesn't change the state. */
export function displayOrder(order: number[], program: number | null, layout: Layout): number[] {
  if (layout !== 'one_plus_three' || program === null) return order;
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
