import type { Command, Promotion, SlotGuard, SlotsView, TileView } from '../../types';
import { freeTiles } from '../../lib/addAtStart';
import { MAX_DESKTOP_TILES } from '../../lib/slots';

/**
 * The phone's screens, seen from the UI. The decisions (which four tiles play, protection, break
 * grace, Keep, pins, the swap margin) live in the core: `crates/endzone-core/src/director/slots.rs`,
 * run by the engine on every tick once the phone sends `set_slots`. The snapshot carries the result
 * (`snap.slots`); user actions are engine commands. This file only adapts that view for the screens.
 */

export type { Promotion, SlotGuard, SlotsView };

/** What the user saved. `auto` picks a screen arrangement as the phone moves. */
export type LayoutChoice = 'auto' | 'single' | 'one_plus_three' | 'grid';

/** How the phone is held. Each way has a layout of its own (ez-040). */
export type Orientation = 'portrait' | 'landscape';
export type Layouts = Record<Orientation, LayoutChoice>;

export const ORIENTATION_TEXT: Record<Orientation, string> = { portrait: 'Upright', landscape: 'Sideways' };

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
 * Auto: one game has the whole width (sideways, the whole screen). Upright, more than one is 1+3.
 * Sideways, two are side by side and four are 2×2; three are 1+3, which leaves no empty cell.
 */
export function resolveLayout(choice: LayoutChoice, landscape: boolean, shown: number): Layout {
  switch (choice) {
    case 'single':
    case 'one_plus_three':
    case 'grid':
      return choice;
    case 'auto':
      if (shown <= 1) return 'single';
      return landscape && shown !== 3 ? 'grid' : 'one_plus_three';
    default: {
      const never: never = choice;
      return never;
    }
  }
}

/** Every choice, in the order the dock's Layout button goes through them. */
export const LAYOUT_CHOICES: readonly { value: LayoutChoice; label: string; aria: string }[] = [
  { value: 'auto', label: 'Auto', aria: 'Auto layout' },
  { value: 'single', label: '1', aria: '1 game only' },
  { value: 'one_plus_three', label: '1+3', aria: 'One plus three' },
  { value: 'grid', label: '2×2', aria: 'Two by two' },
];

/** What a choice is called on the dock and in Controls. */
export function choiceText(choice: LayoutChoice): { label: string; aria: string } {
  return LAYOUT_CHOICES.find((c) => c.value === choice) ?? LAYOUT_CHOICES[0]!;
}

/** The dock's Layout button: the next choice for the way the phone is held. */
export function nextChoice(choice: LayoutChoice): LayoutChoice {
  const at = LAYOUT_CHOICES.findIndex((c) => c.value === choice);
  return LAYOUT_CHOICES[(at + 1) % LAYOUT_CHOICES.length]!.value;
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

/**
 * The core keeps the listening and program tiles on screen (`slots.rs`, step 3). To take one off,
 * the phone first hands its role to another game: the best other tile on screen that isn't a
 * final, else the best one waiting off screen. Null when there is no other game.
 */
export function handoffTarget(
  view: SlotsView | null | undefined,
  tiles: TileView[],
  tile: number,
): number | null {
  if (!view) return null;
  const final = (t: number) => tiles.find((x) => x.index === t)?.brk.state === 'final';
  const best = (pool: { tile: number; score: number }[]) =>
    pool
      .filter((c) => c.tile !== tile)
      .sort(
        (a, b) => Number(final(a.tile)) - Number(final(b.tile)) || b.score - a.score || a.tile - b.tile,
      )[0]?.tile ?? null;
  const shown = view.candidates.filter((c) => view.order.includes(c.tile));
  return best(shown) ?? best(view.candidates.filter((c) => !view.order.includes(c.tile)));
}

/** The tile holds the audio or is the program, so the core keeps it on screen. */
export function isRequired(audioTile: number | null, featured: number | null, tile: number): boolean {
  return (audioTile ?? featured) === tile || featured === tile;
}

/**
 * How many games one "Add to multiview" batch can put on screen (2026-12-12 audit E3). The core's
 * `add` never replaces the listening or program tile or a pin, so a pick past this number would
 * replace an earlier pick of the same batch. Without the screen layer, the phone's most screens.
 */
export function batchRoom(
  view: SlotsView | null | undefined,
  audioTile: number | null,
  featured: number | null,
): number {
  if (!view) return MAX_MOBILE_TILES;
  const kept = view.order.filter((t) => view.pins.includes(t) || isRequired(audioTile, featured, t));
  return Math.max(0, view.capacity - kept.length);
}

/**
 * Screens free for Add at game start (ez-020): empty ones only, since that never replaces a game.
 * `placed`: tiles just filled that are not on screen yet. The board behind the screens (the core's
 * `sources::MAX_TILES`) needs a free tile too. Null until the core sends the phone's screens.
 */
export function freeScreens(
  view: SlotsView | null | undefined,
  tiles: readonly TileView[],
  placed: ReadonlySet<number>,
): number | null {
  if (!view) return null;
  const coming = [...placed].filter((t) => !view.order.includes(t)).length;
  const screens = view.capacity - view.order.length - coming;
  return Math.max(0, Math.min(screens, freeTiles(tiles, placed, MAX_DESKTOP_TILES)));
}
