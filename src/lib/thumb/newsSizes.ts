/**
 * Rendered widths of the B2 news thumbnail on each surface (ez-012 §1, §7). The art is 16:9 and
 * the small-size rules (under 150 px, under 140 px) follow these widths.
 */

export type HeadlineVariant = 'lane' | 'rail' | 'phone';

/** The News tab card (N1). */
export const NEWS_CARD_THUMB = 232;
/** The phone News tab card (P1). */
export const PHONE_CARD_THUMB = 140;
/** The phone Multiview spare (P3). */
export const PHONE_FILLER_THUMB = 128;
/** The summary dialog's hero until its box is measured. */
export const SUMMARY_THUMB = 432;

/** The shared headline rows: Home lane, Home grid, side panel rail, phone Home, desktop spare. */
export const HEADLINE_THUMB = { lane: 128, grid: 150, rail: 104, phone: 128, filler: 150 } as const;

/** Columns of the Home headlines grid (frame H2), for the look rule. */
export const HEADLINE_GRID_COLS = 3;

/** A narrow phone spare stacks a smaller thumbnail over the headline; never under 84 px. */
const NARROW_MIN_THUMB = 84;

/** The thumbnail width for a headline variant and layout. */
export function headlineThumb(variant: HeadlineVariant, layout: 'list' | 'grid' = 'list'): number {
  if (layout === 'grid') return HEADLINE_THUMB.grid;
  return HEADLINE_THUMB[variant];
}

/** The phone spare's thumbnail: 128 px, or what a narrow cell leaves after its padding. */
export function fillerThumb(cellWidth: number, narrow: boolean): number {
  if (!narrow) return PHONE_FILLER_THUMB;
  return Math.max(NARROW_MIN_THUMB, Math.min(PHONE_FILLER_THUMB, Math.floor(cellWidth - 18)));
}
