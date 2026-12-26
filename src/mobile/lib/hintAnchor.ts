/**
 * Where the tap pill sits: the middle of one tile, clear of the score bug at the top and the break strip
 * at the bottom (ez-040).
 */
export interface HintRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HintAnchor {
  x: number;
  y: number;
  maxW: number;
}

export function hintAnchor(rect: HintRect): HintAnchor {
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
    maxW: rect.width * 0.6,
  };
}
