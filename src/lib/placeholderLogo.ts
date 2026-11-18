import type { Team } from '../types';

/**
 * A generated stand-in logo for the browser demo (`?logos=demo`): a shield in the team colour
 * with a paper chevron, as an inline SVG data URI. Nothing is fetched and no logo file ships;
 * it only exists so the logo-present layout can be previewed and tested with fictional teams.
 */
export function placeholderLogo(team: Pick<Team, 'color' | 'id'>): string {
  const color = /^#[0-9a-fA-F]{6}$/.test(team.color) ? team.color : '#888888';
  // A per-team variant (chevron up or down, one or two bars) so neighbours look different.
  const n = [...team.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const chevron =
    n % 2 === 0
      ? 'M14 46 L50 30 L86 46 L86 58 L50 42 L14 58 Z'
      : 'M14 34 L50 50 L86 34 L86 46 L50 62 L14 46 Z';
  const bar = n % 3 === 0 ? '<rect x="44" y="64" width="12" height="22" fill="#f3efe6"/>' : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
    `<path d="M50 4 L92 16 L92 52 C92 76 72 90 50 97 C28 90 8 76 8 52 L8 16 Z" fill="${color}" stroke="#f3efe6" stroke-width="5"/>` +
    `<path d="${chevron}" fill="#f3efe6"/>${bar}</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
