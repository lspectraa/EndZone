/**
 * Rendered widths of the B2 news thumbnail on each surface (ez-012 §1, §7). The art is 16:9 and
 * the small-size rules (under 150 px, under 140 px) follow these widths.
 */

export type HeadlineVariant = 'lane' | 'rail' | 'phone';

/** The News tab card (N1). */
export const NEWS_CARD_THUMB = 232;
/** The phone News tab card (P1). */
export const PHONE_CARD_THUMB = 140;
/** The phone News page's big story, until its box is measured, and its crests over the words (ez-033). */
export const PHONE_LEAD_THUMB = 332;
export const PHONE_LEAD_CRESTS = { y: 50, r: 20 } as const;
/** The summary dialog's hero until its box is measured. */
export const SUMMARY_THUMB = 432;

/** The shared headline rows: Home lane, Home grid, side panel rail, phone Home, desktop spare. */
export const HEADLINE_THUMB = { lane: 128, grid: 150, rail: 104, phone: 128, filler: 150 } as const;

/** Columns of the Home headlines grid (frame H2), for the look rule. */
export const HEADLINE_GRID_COLS = 3;

/** The thumbnail width for a headline variant and layout. */
export function headlineThumb(variant: HeadlineVariant, layout: 'list' | 'grid' = 'list'): number {
  if (layout === 'grid') return HEADLINE_THUMB.grid;
  return HEADLINE_THUMB[variant];
}
