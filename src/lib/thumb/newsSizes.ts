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

/** The headline rows that have a picture: the side panel's and a spare tile's. Live's have a mark (ez-067). */
export const HEADLINE_THUMB = { rail: 104, filler: 150 } as const;
