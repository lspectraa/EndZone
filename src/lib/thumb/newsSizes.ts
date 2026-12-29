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

/** The desktop Live page's clip card, half as wide as a game's. */
export const CLIP_CARD_THUMB = 200;

/**
 * The headline rows that have a picture: the side panel's, a spare tile's and the desktop Live
 * page's cards, whose width is used until the card is measured. The phone's have a mark (ez-067).
 */
export const HEADLINE_THUMB = { rail: 104, filler: 150, lane: NEWS_CARD_THUMB } as const;
/** Headline cards in a row on the desktop Live page (slash.css). */
export const HEADLINE_COLS = 3;
