import type { AutoStyle, BreakState } from '../types';

/** Grid placement for however many tiles are actually on screen. */
export interface StageLayout {
  /** Class on the stage element, `n1` … `n8`. */
  countClass: string;
  /** Grid area of the large tile. */
  featured: string;
  /** Grid areas of the remaining tiles, in order. */
  slots: string[];
}

const LAYOUTS: StageLayout[] = [
  { countClass: 'n1', featured: '1 / 1 / 2 / 2', slots: [] },
  { countClass: 'n2', featured: '1 / 1 / 2 / 2', slots: ['1 / 2 / 2 / 3'] },
  {
    countClass: 'n3',
    featured: '1 / 1 / 3 / 2',
    slots: ['1 / 2 / 2 / 3', '2 / 2 / 3 / 3'],
  },
  {
    countClass: 'n4',
    featured: '1 / 1 / 3 / 2',
    slots: ['1 / 2 / 2 / 3', '1 / 3 / 2 / 4', '2 / 2 / 3 / 4'],
  },
  {
    countClass: 'n5',
    featured: '1 / 1 / 3 / 4',
    slots: ['1 / 4 / 2 / 5', '2 / 4 / 3 / 5', '3 / 1 / 4 / 3', '3 / 3 / 4 / 5'],
  },
  {
    countClass: 'n6',
    featured: '1 / 1 / 3 / 4',
    slots: ['1 / 4 / 2 / 5', '2 / 4 / 3 / 5', '3 / 1 / 4 / 2', '3 / 2 / 4 / 3', '3 / 3 / 4 / 5'],
  },
  {
    countClass: 'n7',
    featured: '1 / 1 / 3 / 4',
    slots: [
      '1 / 4 / 2 / 5',
      '2 / 4 / 3 / 5',
      '3 / 1 / 4 / 2',
      '3 / 2 / 4 / 3',
      '3 / 3 / 4 / 4',
      '3 / 4 / 4 / 5',
    ],
  },
  {
    countClass: 'n8',
    featured: '1 / 1 / 4 / 4',
    slots: [
      '1 / 4 / 2 / 5',
      '2 / 4 / 3 / 5',
      '3 / 4 / 4 / 5',
      '4 / 1 / 5 / 2',
      '4 / 2 / 5 / 3',
      '4 / 3 / 5 / 4',
      '4 / 4 / 5 / 5',
    ],
  },
];

/** Layout for `count` visible tiles. Counts outside 1–8 clamp to that range. */
export function layoutFor(count: number): StageLayout {
  const n = Math.min(8, Math.max(1, Math.floor(count)));
  return LAYOUTS[n - 1]!;
}

/**
 * Keep small-tile slots stable: when the featured tile changes, the old featured tile takes the
 * slot the new one vacated, so nothing else reshuffles (NOTES "Switching").
 */
export function nextSlotOrder(
  prev: number[],
  prevFeatured: number | null,
  tiles: number[],
  featured: number | null,
): number[] {
  let order = prev.filter((t) => tiles.includes(t));
  if (featured != null && prevFeatured != null && featured !== prevFeatured) {
    const i = order.indexOf(featured);
    if (i >= 0 && tiles.includes(prevFeatured) && !order.includes(prevFeatured)) order[i] = prevFeatured;
  }
  order = order.filter((t) => t !== featured);
  for (const t of tiles) if (t !== featured && !order.includes(t)) order.push(t);
  return order;
}

// ---- Named layouts (multiview v3): picked from the Layout menu, `G` cycles. ----
// They sit next to the count-based n1…n8 above. Every tile stays 16:9.

export type NamedLayout = 'focus' | 'two' | 'main3' | 'quad' | 'main5' | 'grid6' | 'main7' | 'grid8';

export interface LayoutInfo {
  id: NamedLayout;
  label: string;
  /** Short line under the label in the menu. */
  desc: string;
  /** Tiles on screen. The rest wait off-screen, muted. */
  tiles: number;
  /** Equal layouts don't reorder when another tile becomes main; it only gets the tally. */
  equal: boolean;
}

export const NAMED_LAYOUTS: readonly LayoutInfo[] = [
  { id: 'focus', label: 'Focus', desc: 'one game', tiles: 1, equal: false },
  { id: 'two', label: 'Side by side', desc: '2 × 1', tiles: 2, equal: true },
  { id: 'main3', label: '1 + 3', desc: 'main + three', tiles: 4, equal: false },
  { id: 'quad', label: 'Quad', desc: '2 × 2', tiles: 4, equal: true },
  { id: 'main5', label: '1 + 5', desc: 'main + five', tiles: 6, equal: false },
  { id: 'grid6', label: 'Six', desc: '3 × 2', tiles: 6, equal: true },
  { id: 'main7', label: '1 + 7', desc: 'main + seven', tiles: 8, equal: false },
  { id: 'grid8', label: 'Eight', desc: '3 · 3 · 2', tiles: 8, equal: true },
];

/** The Layout menu, grouped by tile count (1 · 2 · 4 · 6 · 8). */
export const LAYOUT_GROUPS: readonly (readonly [number, readonly NamedLayout[]])[] = [
  [1, ['focus']],
  [2, ['two']],
  [4, ['main3', 'quad']],
  [6, ['main5', 'grid6']],
  [8, ['main7', 'grid8']],
];

/** The most tiles a desktop or Steam Deck multiview shows (core `sources::MAX_TILES`). */
export const MAX_DESKTOP_TILES = Math.max(...NAMED_LAYOUTS.map((l) => l.tiles));

export function isNamedLayout(v: unknown): v is NamedLayout {
  return typeof v === 'string' && NAMED_LAYOUTS.some((l) => l.id === v);
}

export function layoutInfo(id: NamedLayout): LayoutInfo {
  return NAMED_LAYOUTS.find((l) => l.id === id) ?? NAMED_LAYOUTS[0]!;
}

/**
 * The layout used until the user picks one, sized for the games on. The core decides the shape
 * from the director's scores (`snap.autoStyle`, `director/auto_layout.rs`): `main_plus` when one
 * game leads the others by more than the switch margin, `grid` when they are close. A pinned
 * game that is still live keeps `main_plus` so Auto stays on 1 + n (ez-050). `focus` is the
 * featured game alone, however many are on: it leads by a lot, or a big moment is coming up
 * (ez-080). One game is Focus either way. Two games are side by side in either shape (ez-083),
 * unless `spare` asks for the 4-tile layouts (1 + 3 or Quad): a game in commercial has a slot
 * there, and a pinned game its large tile.
 */
export function autoLayout(count: number, style: AutoStyle = 'main_plus', spare = false): NamedLayout {
  if (count <= 1 || style === 'focus') return 'focus';
  if (count === 2 && !spare) return 'two';
  const grid = style === 'grid';
  if (count <= 4) return grid ? 'quad' : 'main3';
  if (count <= 6) return grid ? 'grid6' : 'main5';
  return grid ? 'grid8' : 'main7';
}

/** A tile Auto can size a layout from. Tiles with no stream are ignored. */
export interface AutoTile {
  index: number;
  source: unknown;
  kept?: boolean;
  pinned?: boolean;
  brk: { state: BreakState; halftime: boolean };
  /** Commercial detection is off for this stream (the tile menu's toggle). */
  breaksOff?: boolean;
  /** A linear channel: commercial detection stays off. */
  linear?: boolean;
}

/**
 * Whether Auto puts this stream on the grid.
 * `on` is play or a final (the picture stays so it can be kept). A commercial fills a spare
 * slot and does not size the layout, including a pinned game in a commercial, halftime or
 * intermission. An unpinned halftime, intermission, or weather delay stays off the grid. A
 * stream with commercial detection off, or a linear channel, is never in a commercial (core
 * `TileView::layout_state`); the engine already sends it live.
 */
/** A pin forces 1 + n only while that game is live (ez-050). */
export function pinHoldsMainPlus(tiles: readonly AutoTile[]): boolean {
  const pin = tiles.find((t) => t.pinned && t.source != null);
  if (!pin) return false;
  // Halftime stays a break even when commercial detection is off.
  if (
    pin.brk.halftime ||
    pin.brk.state === 'halftime' ||
    pin.brk.state === 'intermission' ||
    pin.brk.state === 'delay' ||
    pin.brk.state === 'final'
  ) {
    return false;
  }
  if (
    (pin.breaksOff === true || pin.linear === true) &&
    (pin.brk.state === 'break' || pin.brk.state === 'likely_break')
  ) {
    return true;
  }
  return pin.brk.state !== 'break';
}

export function autoPresence(t: AutoTile): 'on' | 'commercial' | 'away' | 'empty' {
  if (t.source == null) return 'empty';
  if (t.pinned && (t.brk.state === 'break' || t.brk.state === 'halftime' || t.brk.state === 'intermission')) {
    return 'commercial';
  }
  switch (t.brk.state) {
    case 'live':
    case 'likely_break':
    case 'final':
      return 'on';
    case 'break':
      if (t.brk.halftime) return 'away';
      return t.breaksOff === true || t.linear === true ? 'on' : 'commercial';
    case 'halftime':
    case 'intermission':
    case 'delay':
      return 'away';
    default: {
      const never: never = t.brk.state;
      return never;
    }
  }
}

/**
 * Auto's grid: sized by games actually on, in the shape the core picked (`style`, see
 * `autoLayout`). Commercials do not raise the count; they fill a spare slot of that layout when
 * one is left. Two games on with a third in a commercial keep the 4-tile layouts for that: side
 * by side has no slot for it. A pinned commercial, halftime or intermission takes a spare slot and
 * does not raise the count. Any other intermission, halftime, or delay stays off (the panel still
 * lists it). A final stays up.
 * One game on is Focus until another is on. When every game is in a
 * commercial, the layout follows those. The core's own Focus needs its featured game on: without
 * it the shape is 1 + n, so Auto never leaves some other game alone on screen.
 *
 * `settledOn`, when the snapshot has one, is the core's waited set (`autoOn`). A tile in that
 * set that is in a commercial does not size the grid: commercials are bypassed, then fill a
 * spare slot of the live layout, ahead of any headline filler. A tile that is live now is
 * included even if that set has not added it yet, so "It's back" keeps the game on the grid.
 * Omit it for a snapshot that predates the field.
 *
 * Headline fillers are not tiles. They are drawn later, in rectangles this order does not use,
 * and they never change `layout` or `order`.
 */
export function autoBoard(
  tiles: readonly AutoTile[],
  featured: number | null,
  prev: readonly number[] = [],
  style: AutoStyle = 'main_plus',
  settledOn?: readonly number[] | null,
): { layout: NamedLayout; order: number[] } {
  const on: number[] = [];
  const commercial: number[] = [];
  const present = new Set<number>();
  for (const t of [...tiles].sort((a, b) => a.index - b.index)) {
    if (t.source != null) present.add(t.index);
    const presence = autoPresence(t);
    if (presence === 'on') on.push(t.index);
    else if (presence === 'commercial') commercial.push(t.index);
  }
  if (settledOn) {
    const liveNow = new Set(on);
    on.length = 0;
    for (const index of settledOn) {
      // A commercial in the waited set does not size the grid. It fills a spare slot below.
      if (liveNow.has(index)) on.push(index);
    }
    for (const index of liveNow) {
      if (!on.includes(index)) on.push(index);
    }
    on.sort((a, b) => a - b);
  }
  const count = on.length > 0 ? on.length : commercial.length;
  if (count === 0) return { layout: 'focus', order: [] };
  // ADR-010 / ez-050: a live pinned game keeps Auto on 1 + n. ez-080: Focus is only ever the
  // featured game. See docs/adr/ADR-010-featured-game-algorithm.md
  const alone = featured != null && on.includes(featured);
  const held = pinHoldsMainPlus(tiles);
  const mainPlus = held || (style === 'focus' && !alone);
  const sparePool = commercial.filter((i) => !on.includes(i));
  const waiting = on.length > 0 && sparePool.length > 0;
  const layout = autoLayout(count, mainPlus ? 'main_plus' : style, held || waiting);
  const spare = Math.max(0, layoutInfo(layout).tiles - (on.length > 0 ? on.length : 0));
  const pinIds = new Set(tiles.filter((t) => t.pinned).map((t) => t.index));
  // A pinned commercial or intermission takes a spare ahead of any other commercial, and never
  // raises the layout count.
  const prefer = (pool: number[]) => [
    ...prev.filter((i) => pool.includes(i)),
    ...pool.filter((i) => !prev.includes(i)),
  ];
  const commercialShown =
    on.length > 0
      ? [
          ...prefer(sparePool.filter((i) => pinIds.has(i))),
          ...prefer(sparePool.filter((i) => !pinIds.has(i))),
        ].slice(0, spare)
      : sparePool;
  const pool = on.length > 0 ? [...on, ...commercialShown] : commercialShown;
  const main =
    featured != null && (on.length > 0 ? on.includes(featured) : pool.includes(featured))
      ? featured
      : (on[0] ?? pool[0] ?? null);
  const pins = tiles.filter((t) => t.pinned && pool.includes(t.index)).map((t) => t.index);
  return { layout, order: showPins(arrangeOrder(prev, pool, main, null, layout), pins, layout) };
}

/** A pinned tile stays on screen when the layout is full. Slot 0 is left to the featured game. */
function showPins(order: readonly number[], pins: readonly number[], layout: NamedLayout): number[] {
  const cap = layoutInfo(layout).tiles;
  const next = [...order];
  for (const pin of pins) {
    const at = next.indexOf(pin);
    if (at < 0 || at < cap) continue;
    let swapAt = cap - 1;
    while (swapAt > 0 && pins.includes(next[swapAt]!)) swapAt -= 1;
    if (swapAt > 0 && swapAt < at) {
      const hold = next[swapAt]!;
      next[swapAt] = pin;
      next[at] = hold;
    }
  }
  return next;
}

/** `G`: the next layout, 1 → 8 tiles, then back to Focus. */
export function nextLayout(id: NamedLayout): NamedLayout {
  const i = NAMED_LAYOUTS.findIndex((l) => l.id === id);
  return NAMED_LAYOUTS[(i + 1) % NAMED_LAYOUTS.length]!.id;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Slot rectangles for a stage of `width` × `height` px, slot 0 first (the main tile in the
 * 1 + N layouts). Focus fills the stage so the picture runs behind the control bar. Every
 * other slot is 16:9 and the group is centred in the stage, horizontally and vertically.
 */
export function layoutGeometry(id: NamedLayout, width: number, height: number, gap = 8): { rects: Rect[] } {
  const W = Math.max(0, width);
  const H = Math.max(0, height);
  const G = gap;
  const r: Rect[] = [];
  const put = (x: number, y: number, w: number, h: number) => r.push({ x, y, w, h });
  /** The largest 16:9 cell that fits `cols` × `rows` with gaps. */
  const cell = (cols: number, rows: number): [number, number] => {
    const h = Math.max(0, Math.min((H - (rows - 1) * G) / rows, ((W - (cols - 1) * G) / cols) * (9 / 16)));
    return [(h * 16) / 9, h];
  };
  /**
   * A 16:9 main tile `span` small rows tall with a column of small tiles on its right, in a
   * grid `rows` small tiles tall (rows > span adds a row of small tiles underneath).
   */
  const mainPlus = (span: number, rows: number) => {
    const k = 16 / 9;
    // Width: main ((span·h + (span-1)·G)·k) + G + one small tile (h·k).
    const byW = (W - G - (span - 1) * G * k) / ((span + 1) * k);
    const byH = (H - (rows - 1) * G) / rows;
    const h = Math.max(0, Math.min(byW, byH));
    const w = h * k;
    const mh = span * h + (span - 1) * G;
    const mw = mh * k;
    return { w, h, mw, mh, x0: (W - (mw + G + w)) / 2 };
  };
  switch (id) {
    case 'focus':
      put(0, 0, W, H);
      break;
    case 'two': {
      const [w, h] = cell(2, 1);
      const x0 = (W - (2 * w + G)) / 2;
      for (let k = 0; k < 2; k++) put(x0 + k * (w + G), 0, w, h);
      break;
    }
    case 'main3': {
      const { w, h, mw, mh, x0 } = mainPlus(3, 3);
      put(x0, 0, mw, mh);
      for (let k = 0; k < 3; k++) put(x0 + mw + G, k * (h + G), w, h);
      break;
    }
    case 'quad': {
      const [w, h] = cell(2, 2);
      const x0 = (W - (2 * w + G)) / 2;
      for (let k = 0; k < 4; k++) put(x0 + (k % 2) * (w + G), Math.floor(k / 2) * (h + G), w, h);
      break;
    }
    case 'main5': {
      const { w, h, mw, mh, x0 } = mainPlus(2, 3);
      put(x0, 0, mw, mh);
      put(x0 + mw + G, 0, w, h);
      put(x0 + mw + G, h + G, w, h);
      for (let k = 0; k < 3; k++) put(x0 + k * (w + G), mh + G, w, h);
      break;
    }
    case 'grid6': {
      const [w, h] = cell(3, 2);
      const x0 = (W - (3 * w + 2 * G)) / 2;
      for (let k = 0; k < 6; k++) put(x0 + (k % 3) * (w + G), Math.floor(k / 3) * (h + G), w, h);
      break;
    }
    case 'main7': {
      const { w, h, mw, mh, x0 } = mainPlus(3, 4);
      put(x0, 0, mw, mh);
      for (let k = 0; k < 3; k++) put(x0 + mw + G, k * (h + G), w, h);
      for (let k = 0; k < 4; k++) put(x0 + k * (w + G), mh + G, w, h);
      break;
    }
    case 'grid8': {
      // 3 · 3 · 2, the last row centred: larger tiles than a 4 × 2 grid.
      const [w, h] = cell(3, 3);
      const x0 = (W - (3 * w + 2 * G)) / 2;
      for (let k = 0; k < 6; k++) put(x0 + (k % 3) * (w + G), Math.floor(k / 3) * (h + G), w, h);
      for (let k = 0; k < 2; k++) put(x0 + (w + G) / 2 + k * (w + G), 2 * (h + G), w, h);
      break;
    }
  }
  // 16:9 slots are often shorter than the stage. Centre the group so leftover height
  // sits equally above and below (ez-044). Focus already fills the stage.
  if (id !== 'focus' && r.length > 0) {
    let bottom = 0;
    for (const rect of r) bottom = Math.max(bottom, rect.y + rect.h);
    const dy = (H - bottom) / 2;
    if (dy > 0.01) for (const rect of r) rect.y += dy;
  }
  return { rects: r };
}

/**
 * Slot order for a named layout: every tile, slot 0 first; the first `tiles` are on screen.
 *
 * - 1 + N layouts (and Focus): the featured tile takes slot 0, and the tile it
 *   replaces takes the slot it left, so nothing else reshuffles.
 * - Equal layouts (Side by side, Quad, Six, Eight): nothing moves when another tile becomes main,
 *   unless it was off-screen; then it trades places with the old main (or the last slot).
 * - New tiles join at the end; removed tiles drop out.
 */
export function arrangeOrder(
  prev: readonly number[],
  tiles: readonly number[],
  featured: number | null,
  prevFeatured: number | null,
  layout: NamedLayout,
): number[] {
  const order = prev.filter((t) => tiles.includes(t));
  for (const t of [...tiles].sort((a, b) => a - b)) if (!order.includes(t)) order.push(t);
  if (featured == null || !order.includes(featured)) return order;
  const info = layoutInfo(layout);
  const at = order.indexOf(featured);
  const swap = (a: number, b: number) => {
    const x = order[a]!;
    order[a] = order[b]!;
    order[b] = x;
  };
  if (!info.equal) {
    if (at !== 0) swap(0, at);
  } else if (at >= info.tiles) {
    const old = prevFeatured != null ? order.indexOf(prevFeatured) : -1;
    swap(old >= 0 && old < info.tiles ? old : Math.max(0, Math.min(info.tiles, order.length) - 1), at);
  }
  return order;
}

/** Trade the slots of two tiles (the swap picker). */
export function swapInOrder(order: readonly number[], a: number, b: number): number[] {
  const next = [...order];
  const i = next.indexOf(a);
  const j = next.indexOf(b);
  if (i < 0 || j < 0) return next;
  next[i] = b;
  next[j] = a;
  return next;
}
