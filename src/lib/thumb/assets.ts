/**
 * The thumbnail asset kit in `src/assets/thumbs`: the 40 ez-011 SVGs plus the 24 ez-012 news
 * category glyphs and motifs (`news-cat-NN-<key>-glyph|motif`). White line art (sport colour
 * only in the hockey lines and the softball seams). Loaded as local URLs; nothing is fetched.
 * No logos: team and league marks come from the data feeds at runtime.
 */

const files = import.meta.glob('../../assets/thumbs/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

function nameOf(path: string): string {
  const file = path.split('/').pop() ?? path;
  return file.replace(/\.svg$/, '');
}

export const THUMB_ASSETS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [nameOf(path), url]),
);

export const MOTIFS: Readonly<Record<string, readonly string[]>> = {
  football: [
    'football-motif-01-yardlines',
    'football-motif-02-perspective',
    'football-motif-03-endzone',
    'football-motif-04-hashfield',
  ],
  basketball: [
    'basketball-motif-01-centrecourt',
    'basketball-motif-02-key',
    'basketball-motif-03-arcs',
    'basketball-motif-04-hoop',
  ],
  baseball: [
    'baseball-motif-01-diamond',
    'baseball-motif-02-infield',
    'baseball-motif-03-seams',
    'baseball-motif-04-outfield',
  ],
  hockey: [
    'hockey-motif-01-rink',
    'hockey-motif-02-goalcrease',
    'hockey-motif-03-faceoff',
    'hockey-motif-04-boards',
  ],
  soccer: [
    'soccer-motif-01-pitch',
    'soccer-motif-02-penaltybox',
    'soccer-motif-03-ball',
    'soccer-motif-04-corner',
  ],
  softball: [
    'softball-motif-01-diamond',
    'softball-motif-02-ball',
    'softball-motif-03-pitchcircle',
    'softball-motif-04-bat',
  ],
};

export const EQUIP: Readonly<Record<string, string>> = {
  football: 'football-equip-01-ball',
  basketball: 'basketball-equip-01-ball',
  baseball: 'baseball-equip-01-ball',
  hockey: 'hockey-equip-01-puck',
  soccer: 'soccer-equip-01-ball',
  softball: 'softball-equip-01-ball',
};

export const TEXTURES: Readonly<Record<string, string>> = {
  halftone: 'generic-texture-01-halftone',
  speedlines: 'generic-texture-02-speedlines',
  flare: 'generic-texture-03-flare',
  scanlines: 'generic-texture-04-scanlines',
  rays: 'generic-texture-05-rays',
  grain: 'generic-texture-06-grain',
  chevron: 'generic-texture-07-chevron',
};

export const NEWS_MOTIFS: readonly string[] = [
  'news-motif-01-broadcast',
  'news-motif-02-headlines',
  'news-motif-03-ticker',
];

export function assetUrl(name: string | null | undefined): string | null {
  if (!name) return null;
  return THUMB_ASSETS[name] ?? null;
}
