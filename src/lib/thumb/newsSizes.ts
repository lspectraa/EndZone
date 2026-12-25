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
/** The phone Multiview spare (P3). */
export const PHONE_FILLER_THUMB = 128;
/** The summary dialog's hero until its box is measured. */
export const SUMMARY_THUMB = 432;

/** The shared headline rows: Home lane, Home grid, side panel rail, phone Home, desktop spare. */
export const HEADLINE_THUMB = { lane: 128, grid: 150, rail: 104, phone: 128, filler: 150 } as const;

/** Columns of the Home headlines grid (frame H2), for the look rule. */
export const HEADLINE_GRID_COLS = 3;

/** A stacked phone spare's thumbnail is never under 84 px (the smallest size in §7). */
const STACKED_MIN_THUMB = 84;
/**
 * The phone spare's chrome around a row: the cell's padding and borders (16 + 2), the row's
 * padding and borders (7 + 2) and the gap before the headline (8).
 */
const FILLER_CHROME = 35;
/** The narrowest headline column a phone spare puts beside its thumbnail. */
const FILLER_MIN_COPY = 110;
/**
 * Below this cell width a phone spare stacks the thumbnail over the headline: a 128 px thumbnail
 * beside the words would leave them a column a few letters wide (the 2x2 and 1+3 walls).
 */
export const FILLER_STACK_BELOW = PHONE_FILLER_THUMB + FILLER_CHROME + FILLER_MIN_COPY;
/** A stacked row's padding and borders (1 + 1 + 1 + 1), inside the cell's padding and borders. */
const STACKED_CHROME = 22;

/** The thumbnail width for a headline variant and layout. */
export function headlineThumb(variant: HeadlineVariant, layout: 'list' | 'grid' = 'list'): number {
  if (layout === 'grid') return HEADLINE_THUMB.grid;
  return HEADLINE_THUMB[variant];
}

/** Does a phone spare this wide stack its thumbnail over the headline? */
export function fillerStacked(cellWidth: number): boolean {
  return cellWidth < FILLER_STACK_BELOW;
}

/** The phone spare's thumbnail: 128 px, or what a stacked cell leaves after its padding. */
export function fillerThumb(cellWidth: number, stacked: boolean): number {
  if (!stacked) return PHONE_FILLER_THUMB;
  return Math.max(STACKED_MIN_THUMB, Math.min(PHONE_FILLER_THUMB, Math.floor(cellWidth - STACKED_CHROME)));
}
