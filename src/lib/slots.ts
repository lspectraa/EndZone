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
