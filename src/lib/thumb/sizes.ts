import { RIBBON } from './foil';

/**
 * Art boxes the painter lays out in; the page crops them (ez-067). Desktop cards are 16:9, the phone's half-width card is a little
 * taller (ez-033). The billboard is the wide banner on A-H1 (about 749×214) and the phone banner
 * behind the copy (about 2:1), so the seam is drawn for that frame instead of a squashed 16:9.
 */
export interface ArtBox {
  w: number;
  h: number;
  /** Where the seam is, 0–1, whatever the look says. Omitted: the look's own. */
  seam?: number;
  /** Every seam leans the way the page does (ez-067), as steep as the look says. */
  slash?: boolean;
  /** A billboard's foil ribbon, in this box's units. Omitted: a card's, scaled with the card. */
  foil?: number;
}

/** Where the marks stand on the art: away and home in % across, % down, and their size in px. */
export interface MarkPlace {
  x: readonly [number, number];
  y: number;
  size: number;
  /** The stylesheet may move and size them (`--mk-x0`, `--mk-x1`, `--mk-box`) to fit a narrow box. */
  fit?: boolean;
}

/** The locked places of ez-067. A card's scores stand beside its marks, facing the time in the middle. */
export const CARD_MARKS = { x: [16, 84], y: 50, size: 84, fit: true } as const satisfies MarkPlace;
/** The phone's card has each score under its own mark, and the clock under both (ez-081). */
export const PHONE_MARKS = { x: [24, 76], y: 37, size: 24 } as const satisfies MarkPlace;
/** The hero's marks, with a score under each. With no scores they stand level with the time. */
export const BOARD_MARKS = { x: [22, 78], y: 37, size: 144, fit: true } as const satisfies MarkPlace;
export const BOARD_MARKS_LEVEL = { ...BOARD_MARKS, y: 50 } as const satisfies MarkPlace;
/** The phone's hero has its words over the away side, so only the home mark shows (slashPhone.css). */
export const PHONE_BOARD_MARKS = { x: [18, 82], y: 50, size: 40 } as const satisfies MarkPlace;

export const DESK_ART = { w: 258, h: 145, slash: true } as const satisfies ArtBox;
export const PHONE_ART = { w: 164, h: 96, slash: true } as const satisfies ArtBox;
/** `grid`: a clip in the two columns of News › Clips. The smaller word stays clear of the length. */
export const PHONE_CLIP = { w: 176, h: 99, grid: 148 } as const;
/** The seam is in the middle, so each crest has its half (ez-067). */
export const BOARD_ART = {
  w: 749,
  h: 214,
  seam: 0.5,
  slash: true,
  foil: RIBBON.board,
} as const satisfies ArtBox;
/** Right of the middle: the names and the score are over the away side. */
export const PHONE_BOARD = {
  w: 760,
  h: 400,
  seam: 0.64,
  slash: true,
  foil: RIBBON.board,
} as const satisfies ArtBox;
