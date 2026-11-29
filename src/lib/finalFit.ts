/**
 * What one side of the final card can show without clipping.
 * A side that has not been laid out yet (width 0) keeps its text.
 * The logo always stays. The score stays when it fits next to the logo.
 * The name stays only when it fits between them.
 */
export function finalSideFit(
  sideWidth: number,
  logoWidth: number,
  scoreWidth: number,
  gap: number,
  nameWidth: number,
): { name: boolean; score: boolean } {
  if (sideWidth <= 0) return { name: true, score: true };
  const scoreFits = logoWidth + scoreWidth + gap <= sideWidth + 1;
  if (!scoreFits) return { name: false, score: false };
  const room = sideWidth - logoWidth - scoreWidth - gap * 2;
  return { name: nameWidth <= room + 1, score: true };
}
