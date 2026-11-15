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
