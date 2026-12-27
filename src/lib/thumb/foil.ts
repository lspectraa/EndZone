/**
 * What Direction A adds to a thumbnail's art (ez-053, locked): the gold foil of a championship game and
 * the bloom behind a starred team. Positions are in the kit's 320×180 frame, and the painter scales
 * them to the card. The tag and the pill are HTML, and their colours are in `theme/cards.css`.
 */

/** The frame every kit SVG and every position here is drawn in. */
export const FRAME = { w: 320, h: 180 } as const;

/** The ribbon over the seam, in place of the two team stripes. */
export const RIBBON = {
  /** Its width on a card, in the frame's units. */
  card: 24,
  /** Its width on a billboard, in that box's own units. */
  board: 32,
  opacity: 0.92,
  stops: [
    ['0%', '#fff0bc'],
    ['35%', '#d89e3c'],
    ['68%', '#ffe599'],
    ['100%', '#9e6d20'],
  ],
} as const;

/** The thin line outside each edge of the ribbon. `gap` keeps it off the foil. */
export const HAIRLINE = { width: 2, gap: 1, color: '#fff2c6', opacity: 0.65 } as const;

/** Floodlight rays from the two top corners, fading down. */
export const RAYS = {
  color: '#ffe8a8',
  from: 0.8,
  beams: [
    { points: '0,0 130,0 72,180 0,180', opacity: 0.28 },
    { points: '320,0 190,0 248,180 320,180', opacity: 0.22 },
  ],
} as const;

/** The amber light behind a starred team: amber, then the team's own colour, then nothing. */
export const BLOOM = {
  away: { cx: 84, cy: 90 },
  home: { cx: 236, cy: 90 },
  r: 88,
  opacity: 0.62,
  amber: '#ffb547',
  amberOpacity: 0.72,
  team: '55%',
  teamOpacity: 0.45,
} as const;

/** The ribbon's measures in a box `width` wide. `band`: a billboard's own ribbon, not scaled. */
export function ribbon(width: number, band?: number): { half: number; gap: number; hair: number } {
  const unit = band == null ? width / FRAME.w : 1;
  return {
    half: ((band ?? RIBBON.card) * unit) / 2,
    gap: HAIRLINE.gap * unit,
    hair: HAIRLINE.width * unit,
  };
}
