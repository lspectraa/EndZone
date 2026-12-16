/**
 * Art boxes the painter lays out in. Cards are 16:9. The billboard is the wide
 * banner on A-H1 (about 749×214) and the phone banner under the copy (about 2:1),
 * so the seam is drawn for that frame instead of a squashed 16:9.
 */
export const DESK_ART = { w: 258, h: 145 } as const;
export const PHONE_ART = { w: 240, h: 135 } as const;
export const BOARD_ART = { w: 749, h: 214 } as const;
export const PHONE_BOARD = { w: 760, h: 400 } as const;
