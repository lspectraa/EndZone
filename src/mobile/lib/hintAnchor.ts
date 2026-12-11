/** Where the landscape tap pill sits: the centre of one tile, 12 px above its bottom edge. */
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
    y: rect.y + rect.height - 12,
    maxW: rect.width * 0.6,
  };
}
