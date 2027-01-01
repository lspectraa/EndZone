import type { AutoStyle, Command, Promotion, SlotGuard, SlotsView, TileView } from '../../types';
import { freeTiles } from '../../lib/addAtStart';
import { autoPresence, MAX_DESKTOP_TILES, pinHoldsMainPlus } from '../../lib/slots';

/**
 * The phone's screens, seen from the UI. The decisions (which four tiles play, protection, break
 * grace, Keep, pins, the swap margin) live in the core: `crates/endzone-core/src/director/slots.rs`,
 * run by the engine on every tick once the phone sends `set_slots`. The snapshot carries the result
 * (`snap.slots`); user actions are engine commands. This file only adapts that view for the screens.
 */

export type { Promotion, SlotGuard, SlotsView };

/** Portrait modes: Auto, a vertical stack, and 2×2. `single` is the one-game preview link. */
export type PortraitChoice = 'auto' | 'stack' | 'grid' | 'single';
/**
 * Landscape modes: Auto, and the desktop arrangements that fit four games (Focus, 2×1, 1+3 and 2×2)
 * with 1+2. `single` is the same one-game preview link.
 */
export type LandscapeChoice = 'auto' | 'focus' | 'side' | 'main2' | 'main3' | 'quad' | 'single';
/** What the user saved. `auto` picks a screen arrangement as the phone moves. */
export type LayoutChoice = PortraitChoice | LandscapeChoice;

/** How the phone is held. Each way has a layout of its own (ez-040). */
export type Orientation = 'portrait' | 'landscape';
export type Layouts = { portrait: PortraitChoice; landscape: LandscapeChoice };

export const ORIENTATION_TEXT: Record<Orientation, string> = { portrait: 'Upright', landscape: 'Sideways' };

/** The arrangement actually drawn. */
export type Layout = 'single' | 'stack' | 'side' | 'main2' | 'one_plus_three' | 'grid';

type ChoiceInfo = { value: LayoutChoice; label: string; aria: string };

/** Portrait picker: Auto, 1×N, 2×2. */
export const PORTRAIT_CHOICES: readonly ChoiceInfo[] = [
  { value: 'auto', label: 'Auto', aria: 'Auto layout' },
  { value: 'stack', label: '1×N', aria: 'Vertical stack' },
  { value: 'grid', label: '2×2', aria: 'Two by two' },
];

/** Landscape picker: Auto, and the arrangements that fit four games. */
export const LANDSCAPE_CHOICES: readonly ChoiceInfo[] = [
  { value: 'auto', label: 'Auto', aria: 'Auto layout' },
  { value: 'focus', label: 'Focus', aria: 'Focus' },
  { value: 'side', label: '2×1', aria: 'Two by one' },
  { value: 'main2', label: '1+2', aria: 'One plus two' },
  { value: 'main3', label: '1+3', aria: 'One plus three' },
  { value: 'quad', label: '2×2', aria: 'Two by two' },
];

/** Every choice, for labels. The picker uses the list for the way the phone is held. */
export const LAYOUT_CHOICES: readonly ChoiceInfo[] = [
  ...PORTRAIT_CHOICES,
  ...LANDSCAPE_CHOICES.filter((c) => !PORTRAIT_CHOICES.some((p) => p.value === c.value)),
  { value: 'single', label: '1', aria: '1 game only' },
];

/** Modes the Layout picker shows for this hold. */
export function layoutChoices(held: Orientation): readonly ChoiceInfo[] {
  return held === 'portrait' ? PORTRAIT_CHOICES : LANDSCAPE_CHOICES;
}

const PORTRAIT_OK = new Set<string>(['auto', 'stack', 'grid', 'single']);
const LANDSCAPE_OK = new Set<string>(['auto', 'focus', 'side', 'main2', 'main3', 'quad', 'single']);

/**
 * `?layout=` and a stored preference. Unknown values are not a choice. An earlier build saved
 * `single`, `one_plus_three` and `grid` for both holds; those map onto this hold's modes.
 */
export function layoutChoice(raw: string | null | undefined, held: 'portrait'): PortraitChoice | null;
export function layoutChoice(raw: string | null | undefined, held: 'landscape'): LandscapeChoice | null;
export function layoutChoice(raw: string | null | undefined, held?: Orientation): LayoutChoice | null;
export function layoutChoice(raw: string | null | undefined, held?: Orientation): LayoutChoice | null {
  if (raw == null || raw === '') return null;
  let value: string = raw;
  switch (raw) {
    case '1':
    case '1p1':
      value = 'single';
      break;
    case '1pn':
    case '1xn':
      value = 'stack';
      break;
    case '1p2':
      value = 'main2';
      break;
    case '1p3':
    case 'one_plus_three':
      value = held === 'portrait' ? 'stack' : 'main3';
      break;
    case '2x2':
      value = held === 'landscape' ? 'quad' : 'grid';
      break;
    case '2x1':
    case '2×1':
      value = held === 'portrait' ? 'stack' : 'side';
      break;
    case 'focus':
      value = held === 'portrait' ? 'single' : 'focus';
      break;
    default:
      break;
  }
  if (held === 'portrait') {
    if (value === 'quad') value = 'grid';
    if (value === 'main3') value = 'stack';
    return PORTRAIT_OK.has(value) ? (value as PortraitChoice) : null;
  }
  if (held === 'landscape') {
    if (value === 'grid') value = 'quad';
    if (value === 'single') value = 'focus';
    if (value === 'stack') return null;
    return LANDSCAPE_OK.has(value) ? (value as LandscapeChoice) : null;
  }
  if (PORTRAIT_OK.has(value) || LANDSCAPE_OK.has(value)) return value as LayoutChoice;
  return null;
}

/**
 * Auto upright prefers a vertical stack. Auto sideways follows the desktop: Focus for one game, 2×1 for
 * two (ez-083), otherwise 1+3 when one game leads and 2×2 when they are close. A pinned game that is
 * still live keeps Auto on 1+3 (ez-050). Sideways, Auto shows the program alone while the core's shape
 * is `focus` (ez-080, `phoneAutoStyle`). Upright it stays a stack: every game there is already as
 * wide as the phone, so one alone would be no larger. A chosen mode draws that arrangement; one
 * game still fills the screen.
 */
/** True when the pinned game is live, so Auto stays on 1 + n (ez-050). */
export function pinnedGameHoldsLayout(snap: { tiles: readonly TileView[] } | null | undefined): boolean {
  return pinHoldsMainPlus(snap?.tiles ?? []);
}

/** The core's Auto shape for this phone. Without the program on it, Focus would leave another game alone. */
export function phoneAutoStyle(
  style: AutoStyle | undefined,
  program: number | null,
  shown: readonly number[],
): AutoStyle | undefined {
  return style === 'focus' && (program == null || !shown.includes(program)) ? 'main_plus' : style;
}

export function resolveLayout(
  choice: LayoutChoice,
  landscape: boolean,
  shown: number,
  style: AutoStyle = 'main_plus',
  pinned = false,
): Layout {
  if (shown <= 1 && choice !== 'grid' && choice !== 'quad' && choice !== 'stack') return 'single';
  switch (choice) {
    case 'single':
    case 'focus':
      return 'single';
    case 'stack':
      return shown <= 1 ? 'single' : 'stack';
    case 'side':
      return 'side';
    case 'main2':
      return 'main2';
    case 'main3':
      return 'one_plus_three';
    case 'grid':
    case 'quad':
      return 'grid';
    case 'auto':
      if (!landscape) return 'stack';
      // ADR-010 / ez-050: a live pinned game keeps Auto on 1 + n. ez-080: Focus gives way to it too.
      // See docs/adr/ADR-010-featured-game-algorithm.md
      if (style === 'focus' && !pinned) return 'single';
      if (shown === 2 && !pinned) return 'side';
      return pinned || style !== 'grid' ? 'one_plus_three' : 'grid';
    default: {
      const never: never = choice;
      return never;
    }
  }
}

/** How many games this arrangement puts on screen. The rest stay mounted and hidden. */
export function layoutTiles(layout: Layout): number {
  switch (layout) {
    case 'single':
      return 1;
    case 'side':
      return 2;
    case 'main2':
      return 3;
    case 'stack':
    case 'one_plus_three':
    case 'grid':
      return 4;
    default: {
      const never: never = layout;
      return never;
    }
  }
}

/** What a choice is called on the dock and in Controls. */
export function choiceText(choice: LayoutChoice): { label: string; aria: string } {
  return LAYOUT_CHOICES.find((c) => c.value === choice) ?? LAYOUT_CHOICES[0]!;
}

/** The dock's Layout button: the next choice for the way the phone is held. */
export function nextChoice(choice: LayoutChoice, held: Orientation): LayoutChoice {
  const choices = layoutChoices(held);
  const at = choices.findIndex((c) => c.value === choice);
  return choices[(at + 1) % choices.length]!.value;
}

/** Wall `data-view` for a resolved layout. */
export function wallView(layout: Layout): 'single' | 'stack' | 'side' | 'p12' | 'p13' | 'grid' {
  switch (layout) {
    case 'single':
      return 'single';
    case 'stack':
      return 'stack';
    case 'side':
      return 'side';
    case 'main2':
      return 'p12';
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

/**
 * Auto on the phone, matching desktop Auto: a commercial does not size the layout. When at least
 * one game is on, commercials (and a pinned game in a commercial) stay off so the live games get
 * the smaller layout. When every on-screen game is in a commercial, they stay up. A chosen
 * layout (1, 1+3, 2×2) keeps every screen the core put on.
 */
export function autoShown(order: readonly number[], tiles: readonly TileView[], auto: boolean): number[] {
  if (!auto) return [...order];
  const byIndex = new Map(tiles.map((t) => [t.index, t]));
  const presence = (i: number) => {
    const t = byIndex.get(i);
    return t ? autoPresence(t) : 'empty';
  };
  const live = order.some((i) => presence(i) === 'on');
  if (!live) return [...order];
  return order.filter((i) => presence(i) !== 'commercial');
}

/** Hard limit on the phone (decision 6; core `SlotConfig::MAX_SCREENS`). */
export const MAX_MOBILE_TILES = 4;

/** Screen order for a layout: 1+2, 1+3 and single put the program on the big screen. Doesn't change the state. */
export function displayOrder(order: number[], program: number | null, layout: Layout): number[] {
  if (layout === 'grid' || layout === 'stack' || layout === 'side' || program === null) return order;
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
