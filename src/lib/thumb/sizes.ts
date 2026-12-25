/**
 * Art boxes the painter lays out in. Desktop cards are 16:9, the phone's half-width card is a little
 * taller (ez-033). The billboard is the wide banner on A-H1 (about 749×214) and the phone banner
 * behind the copy (about 2:1), so the seam is drawn for that frame instead of a squashed 16:9.
 */
export const DESK_ART = { w: 258, h: 145 } as const;
export const PHONE_ART = { w: 164, h: 96 } as const;
/** `grid`: a clip in the two columns of News › Clips. The smaller word stays clear of the length. */
export const PHONE_CLIP = { w: 176, h: 99, grid: 148 } as const;
/** A game on the phone's bench (ez-033). */
export const PHONE_BENCH = { w: 118, h: 66 } as const;
export const BOARD_ART = { w: 749, h: 214 } as const;
export const PHONE_BOARD = { w: 760, h: 400 } as const;
