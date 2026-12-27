/**
 * Six looks (ez-011). Each look fixes the seam, the angle, the motif, where that motif sits
 * and the texture. Consecutive looks differ in all of those. A sport with seven motifs (ez-053) has one
 * for each look and a seventh that the first look shares (`motifIndex`). The base look is FNV-1a of the
 * game id. A row walks left to right and bumps a card when it would repeat the card on its left.
 */

export type Placement = 'mid' | 'low' | 'high' | 'big' | 'corner' | 'wide';

export type TextureName = 'speedlines' | 'halftone' | 'rays' | 'flare' | 'chevron';

export interface Look {
  /** Seam position, 0–1 from the left. */
  seam: number;
  /** Degrees. Negative leans the away half wider at the top. */
  angle: number;
  /** Place in that sport's motifs, wrapped to how many it has. Read it through `motifIndex`. */
  motif: number;
  place: Placement;
  texture: TextureName | null;
  /** Mirror the motif and the texture. */
  flip: boolean;
  /** Looks 4 and 6 also draw a faint equipment silhouette. */
  equip: boolean;
}

export const LOOKS: readonly Look[] = [
  { seam: 0.56, angle: -11, motif: 0, place: 'mid', texture: null, flip: false, equip: false },
  { seam: 0.5, angle: -20, motif: 1, place: 'low', texture: 'speedlines', flip: false, equip: false },
  { seam: 0.6, angle: 14, motif: 2, place: 'high', texture: 'halftone', flip: true, equip: false },
  { seam: 0.46, angle: -6, motif: 3, place: 'big', texture: 'rays', flip: false, equip: true },
  { seam: 0.54, angle: 20, motif: 4, place: 'corner', texture: 'flare', flip: true, equip: false },
  { seam: 0.58, angle: -16, motif: 5, place: 'wide', texture: 'chevron', flip: false, equip: true },
];

/** How strong a texture sits over the fields. */
export const TEXTURE_OPACITY: Readonly<Record<TextureName, number>> = {
  flare: 0.7,
  halftone: 0.26,
  rays: 0.13,
  speedlines: 0.2,
  chevron: 0.2,
};

/** FNV-1a, 32-bit, over the UTF-16 code units of the string. */
export function fnv1a(value: string): number {
  let h = 0x811c9dc5;
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Base look, 0–5, before the row rule. The billboard uses this. */
export function baseLook(id: string): number {
  return fnv1a(id) % LOOKS.length;
}

/**
 * Final look for each id in a row, left to right. A card whose base look equals the previous
 * card's final look takes the next look, wrapping from the last back to the first.
 * The same order always yields the same looks, and neighbours never share one.
 */
export function rowLooks(ids: readonly string[]): number[] {
  const out: number[] = [];
  let prev = -1;
  for (const id of ids) {
    let look = baseLook(id);
    if (look === prev) look = (look + 1) % LOOKS.length;
    out.push(look);
    prev = look;
  }
  return out;
}

/**
 * Final look for each id of a list or grid in reading order (ez-012 §8). `cols` is how many
 * cards sit in a row (1 for a vertical list). A card whose look equals the final look of the
 * previous card in its row, or of the card above it, takes the next look (wrapping L6 → L1)
 * until it differs from both. A look can change when the order changes.
 */
export function listLooks(ids: readonly string[], cols = 1): number[] {
  const step = Math.max(1, Math.floor(cols));
  const out: number[] = [];
  ids.forEach((id, i) => {
    const avoid = new Set<number>();
    const left = i % step > 0 ? out[i - 1] : undefined;
    // A one-column list has no left neighbour: the card above is the previous card.
    const above = i >= step ? out[i - step] : undefined;
    if (left !== undefined) avoid.add(left);
    if (above !== undefined) avoid.add(above);
    let look = baseLook(id);
    while (avoid.has(look)) look = (look + 1) % LOOKS.length;
    out.push(look);
  });
  return out;
}

/**
 * Which of a sport's `count` motifs a card draws. The look decides, so two neighbours never draw the same
 * one of seven. There are six looks: the seventh motif goes to every other game on the first look.
 */
export function motifIndex(look: Look, id: string, count: number): number {
  // The base look is the hash modulo 6, so its low bits say nothing new here.
  const seventh = look.motif === 0 && count > LOOKS.length && ((fnv1a(id) >>> 16) & 1) === 1;
  return seventh ? LOOKS.length : look.motif % count;
}

/** News motif, 0–2, from the item id. */
export function newsMotifIndex(id: string): number {
  return fnv1a(id) % 3;
}

export function lookAt(index: number): Look {
  const look = LOOKS[index % LOOKS.length];
  return look ?? LOOKS[0]!;
}

/**
 * Transform that places a 320×180 asset in a box. `flip` mirrors the whole placement.
 * The thumbnail then stretches that box to the card.
 */
export function placeTransform(place: Placement, flip: boolean, boxW = 320, boxH = 180): string {
  let sx = boxW / 320;
  let sy = boxH / 180;
  let tx = 0;
  let ty = 0;
  let rot = 0;
  const cx = boxW / 2;
  const cy = boxH / 2;
  if (place === 'low') ty = boxH * 0.12;
  if (place === 'high') ty = -boxH * 0.08;
  if (place === 'big') {
    sx *= 1.55;
    sy *= 1.55;
    tx = boxW / 2 - sx * 160;
    ty = boxH / 2 - sy * 90;
  }
  if (place === 'corner') {
    sx *= 1.25;
    sy *= 1.25;
    tx = -boxW * 0.18;
    ty = boxH * 0.05;
    rot = -12;
  }
  if (place === 'wide') {
    sx *= 1.2;
    tx = boxW / 2 - sx * 160;
  }
  let t = `translate(${tx} ${ty}) scale(${sx} ${sy})`;
  if (rot) t = `rotate(${rot} ${cx} ${cy}) ${t}`;
  if (flip) t = `translate(${boxW} 0) scale(-1 1) ${t}`;
  return t;
}

/** Seam line in a width×height box: the x at the top and the x at the bottom. */
export function seamEnds(look: Look, width: number, height: number): { top: number; bottom: number } {
  const k = height * Math.tan((look.angle * Math.PI) / 180);
  const sx = width * look.seam;
  return { top: sx + k / 2, bottom: sx - k / 2 };
}
