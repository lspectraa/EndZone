import { RIBBON } from './foil';

/**
 * Art boxes the painter lays out in. Desktop cards are 16:9, the phone's half-width card is a little
 * taller (ez-033). The billboard is the wide banner on A-H1 (about 749×214) and the phone banner
 * behind the copy (about 2:1), so the seam is drawn for that frame instead of a squashed 16:9.
 */
export interface ArtBox {
  w: number;
  h: number;
  /** Where the seam is, 0–1, whatever the look says. Omitted: the look's own. */
  seam?: number;
  /** A billboard's foil ribbon, in this box's units. Omitted: a card's, scaled with the card. */
  foil?: number;
}

export const DESK_ART = { w: 258, h: 145 } as const satisfies ArtBox;
export const PHONE_ART = { w: 164, h: 96 } as const satisfies ArtBox;
/** `grid`: a clip in the two columns of News › Clips. The smaller word stays clear of the length. */
export const PHONE_CLIP = { w: 176, h: 99, grid: 148 } as const;
/** The seam is left of the middle, so the home crest clears the ribbon and the tag (ez-053). */
export const BOARD_ART = { w: 749, h: 214, seam: 0.41, foil: RIBBON.board } as const satisfies ArtBox;
export const PHONE_BOARD = { w: 760, h: 400, foil: RIBBON.board } as const satisfies ArtBox;
