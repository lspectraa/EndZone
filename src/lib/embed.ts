/** YouTube embeds have to be at least this large on both sides. */
export const YT_MIN = 200;

export function canEmbed(width: number, height: number): boolean {
  return width >= YT_MIN && height >= YT_MIN;
}
