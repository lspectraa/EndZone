/**
 * The thumbnail asset kit in `src/assets/thumbs`: the 40 ez-011 SVGs, the 24 ez-012 news category
 * glyphs and motifs (`news-cat-NN-<key>-glyph|motif`), and the 18 motifs and 6 championship watermarks
 * of ez-053. White line art (sport colour only in the hockey lines and the softball seams), except the
 * watermarks, which are gold. Loaded as local URLs; nothing is fetched.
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
    'football-motif-05-endzone-chevrons',
    'football-motif-06-midfield-arc-hashes',
    'football-motif-07-goalpost',
  ],
  basketball: [
    'basketball-motif-01-centrecourt',
    'basketball-motif-02-key',
    'basketball-motif-03-arcs',
    'basketball-motif-04-hoop',
    'basketball-motif-05-paint-key',
    'basketball-motif-06-herringbone',
    'basketball-motif-07-rim-net',
  ],
  baseball: [
    'baseball-motif-01-diamond',
    'baseball-motif-02-infield',
    'baseball-motif-03-seams',
    'baseball-motif-04-outfield',
    'baseball-motif-05-infield-diamond',
    'baseball-motif-06-stitch-seam',
    'baseball-motif-07-outfield-wall',
  ],
  hockey: [
    'hockey-motif-01-rink',
    'hockey-motif-02-goalcrease',
    'hockey-motif-03-faceoff',
    'hockey-motif-04-boards',
    'hockey-motif-05-faceoff-marks',
    'hockey-motif-06-crease-goal',
    'hockey-motif-07-skate-etchings',
  ],
  soccer: [
    'soccer-motif-01-pitch',
    'soccer-motif-02-penaltybox',
    'soccer-motif-03-ball',
    'soccer-motif-04-corner',
    'soccer-motif-05-center-circle',
    'soccer-motif-06-penalty-box',
    'soccer-motif-07-net-hex',
  ],
  softball: [
    'softball-motif-01-diamond',
    'softball-motif-02-ball',
    'softball-motif-03-pitchcircle',
    'softball-motif-04-bat',
  ],
  mma: ['mma-motif-01-octagon-mesh', 'mma-motif-02-spotlight-ring', 'mma-motif-03-canvas-tape'],
};

/** The trophy behind a championship game's seam (ez-053). Softball has baseball's until it gets its own. */
export const WATERMARKS: Readonly<Record<string, string>> = {
  football: 'champ-watermark-football',
  basketball: 'champ-watermark-basketball',
  baseball: 'champ-watermark-baseball',
  hockey: 'champ-watermark-hockey',
  soccer: 'champ-watermark-soccer',
  softball: 'champ-watermark-baseball',
  mma: 'champ-watermark-mma',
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
