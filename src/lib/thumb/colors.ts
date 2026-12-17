/**
 * Colour rules for a generated thumbnail (ez-011). Applied in order: clash, near-black,
 * near-white, then an edge stripe that sits too close to its own field. No randomness.
 */

export const SLATE = '#2a2d33';
export const FIELD_BASE = '#0b0c0f';
export const INK_DARK = '#0b0b0c';
/** Redmean distance under this and the two halves read as one colour. */
export const CLASH = 110;
/** An edge stripe closer than this to its field is shifted toward the ink. */
export const EDGE_CLOSE = 60;

const NEAR_BLACK = 0.018;
const NEAR_WHITE = 0.75;
/** The mark's halo (floodlight.css `.mk`): this much black over the disc where the letters sit. */
export const DISC_CORE = 0.42;

export interface ThumbSideIn {
  id?: string;
  abbr?: string;
  color?: string | null;
  alternateColor?: string | null;
  /**
   * The feed sent no usable colour. `color` may still hold a placeholder for older callers.
   * The field is the neutral slate, never that placeholder.
   */
  colorMissing?: boolean;
  logo?: string | null;
  /** Opponent not set: slate field and a dashed TBD mark. */
  tbd?: boolean;
}

export interface ResolvedSide {
  abbr: string;
  field: string;
  edge: string;
  /**
   * Ink for the field: white when white reaches 4.5:1 on it, else #0b0b0c. A too-close edge
   * stripe shifts toward it. The mark itself sits on `disc`, where white always reads (see
   * `DISC_CORE`), so the monogram is white whatever the field.
   */
  ink: string;
  /** Dark disc behind a mark (logo or monogram): the field 45% toward black. */
  disc: string;
  logo: string | null;
  tbd: boolean;
  /** Missing colour, or TBD. A monogram on this field uses a dashed ring. */
  slate: boolean;
  hatch: boolean;
  /** Near-black field: a 2px rim after the 12% lift. */
  rim: boolean;
  /** This side took its alternate colour to fix a clash. */
  swapped: boolean;
  /** Draw a mark. A news card's second half does not. */
  mark: boolean;
}

type Work = ResolvedSide & { alt: string | null };

export function hexBytes(input: string): [number, number, number] | null {
  const raw = input.trim().replace(/^#/, '');
  const h = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function toHex(rgb: readonly number[]): string {
  return (
    '#' +
    rgb
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function mix(a: string, b: string, t: number): string {
  const left = hexBytes(a) ?? [0, 0, 0];
  const right = hexBytes(b) ?? [0, 0, 0];
  return toHex(left.map((v, i) => v + ((right[i] ?? 0) - v) * t));
}

/** Relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const c = (hexBytes(hex) ?? [0, 0, 0]).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
}

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Redmean colour distance. 0 is the same colour; the practical ceiling is about 765. */
export function colorDistance(a: string, b: string): number {
  const left = hexBytes(a) ?? [0, 0, 0];
  const right = hexBytes(b) ?? [0, 0, 0];
  const r = ((left[0] ?? 0) + (right[0] ?? 0)) / 2;
  const dr = (left[0] ?? 0) - (right[0] ?? 0);
  const dg = (left[1] ?? 0) - (right[1] ?? 0);
  const db = (left[2] ?? 0) - (right[2] ?? 0);
  return Math.sqrt((2 + r / 256) * dr * dr + 4 * dg * dg + (2 + (255 - r) / 256) * db * db);
}

function normalizeHex(input: string | null | undefined): string | null {
  if (!input) return null;
  const bytes = hexBytes(input);
  return bytes ? toHex(bytes) : null;
}

function letters(abbr: string | undefined): string {
  const clean = (abbr ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.slice(0, 4) || '?';
}

function blank(over: Partial<Work> = {}): Work {
  return {
    abbr: '?',
    field: SLATE,
    edge: '#5b606b',
    ink: '#f3efe6',
    disc: mix(SLATE, '#000000', 0.45),
    logo: null,
    tbd: false,
    slate: false,
    hatch: false,
    rim: false,
    swapped: false,
    mark: true,
    alt: null,
    ...over,
  };
}

function prepare(side: ThumbSideIn | null | undefined): Work {
  if (!side || side.tbd) {
    return blank({ abbr: 'TBD', tbd: true, slate: true, mark: true, logo: null });
  }
  const given = side.colorMissing ? null : normalizeHex(side.color);
  const slate = given == null;
  const field = given ?? SLATE;
  const alt = normalizeHex(side.alternateColor);
  const edge = alt ?? (luminance(field) < 0.2 ? mix(field, '#ffffff', 0.45) : mix(field, '#000000', 0.45));
  return blank({
    abbr: letters(side.abbr),
    field,
    edge,
    logo: side.logo ?? null,
    slate,
    alt,
  });
}

function usableAlt(alt: string | null, otherField: string): alt is string {
  return alt != null && colorDistance(alt, otherField) >= CLASH && luminance(alt) < NEAR_WHITE;
}

/**
 * Clash step 1 or 2: the side takes its alternate as the field, its primary becomes the edge. A
 * side whose colour was missing is then a coloured field, not the slate: no dashed ring.
 */
function swapToAlt(side: Work, alt: string): void {
  side.edge = side.field;
  side.field = alt;
  side.swapped = true;
  side.slate = false;
}

function finish(side: Work): void {
  if (side.tbd) return;
  if (luminance(side.field) < NEAR_BLACK) {
    side.field = mix(side.field, '#ffffff', 0.12);
    side.rim = true;
  }
  if (luminance(side.field) > NEAR_WHITE) {
    side.field = mix(side.field, '#000000', 0.14);
  }
  side.ink = contrast(side.field, '#ffffff') >= 4.5 ? '#ffffff' : INK_DARK;
  side.disc = mix(side.field, '#000000', 0.45);
  if (colorDistance(side.edge, side.field) < EDGE_CLOSE) {
    side.edge = side.ink === '#ffffff' ? mix(side.field, '#ffffff', 0.55) : mix(side.field, '#000000', 0.55);
  }
}

function publish(side: Work): ResolvedSide {
  const published: ResolvedSide = { ...side };
  return published;
}

/** Resolve the two halves of a game thumbnail. */
export function resolvePair(
  awayIn: ThumbSideIn | null | undefined,
  homeIn: ThumbSideIn | null | undefined,
): { away: ResolvedSide; home: ResolvedSide } {
  const away = prepare(awayIn);
  const home = prepare(homeIn);
  if (!away.tbd && !home.tbd && colorDistance(away.field, home.field) < CLASH) {
    if (usableAlt(away.alt, home.field)) {
      swapToAlt(away, away.alt);
    } else if (usableAlt(home.alt, away.field)) {
      swapToAlt(home, home.alt);
    } else {
      away.field =
        luminance(away.field) < 0.18 ? mix(away.field, '#ffffff', 0.32) : mix(away.field, '#000000', 0.4);
      away.hatch = true;
    }
  }
  finish(away);
  finish(home);
  return { away: publish(away), home: publish(home) };
}

const SPORT_ACCENT: Readonly<Record<string, string>> = {
  football: '#ffb547',
  basketball: '#ff7a4f',
  baseball: '#e9e2d0',
  hockey: '#4cc2ff',
  soccer: '#4ade80',
  softball: '#f2dd4b',
  generic: '#ffb547',
};

/**
 * A news thumbnail (ez-012) on the same frame. One team: its primary and alternate are the
 * two halves, and only that team gets a mark. No team: the sport accent in two shades and
 * the league monogram.
 */
export function resolveNews(input: { sport: string; league?: string; team?: ThumbSideIn | null }): {
  away: ResolvedSide;
  home: ResolvedSide;
} {
  if (input.team && !input.team.tbd) {
    const away = prepare(input.team);
    const home = blank({
      abbr: '',
      field: away.alt ?? away.edge,
      edge: away.field,
      mark: false,
      logo: null,
    });
    finish(away);
    finish(home);
    home.mark = false;
    home.abbr = '';
    return { away: publish(away), home: publish(home) };
  }
  const accent = SPORT_ACCENT[input.sport] ?? SPORT_ACCENT.generic ?? '#ffb547';
  const away = prepare({
    abbr: input.league || 'EZ',
    color: mix(accent, '#000000', 0.5),
    alternateColor: accent,
  });
  const home = blank({
    abbr: '',
    field: mix(accent, '#000000', 0.72),
    edge: mix(accent, '#000000', 0.3),
    mark: false,
    logo: null,
  });
  finish(away);
  finish(home);
  home.mark = false;
  return { away: publish(away), home: publish(home) };
}

/** One team's side on its own (ez-012 news bands): the same lift, tone and ink rules. */
export function resolveSide(input: ThumbSideIn | null | undefined): ResolvedSide {
  const side = prepare(input);
  finish(side);
  return publish(side);
}

/**
 * Sport-level news art (ez-012 B2, no confident team): the sport accent in two shades, the
 * accent and a darker accent as the edge stripes.
 */
export function resolveSportNews(sport: string): { away: ResolvedSide; home: ResolvedSide } {
  const accent = SPORT_ACCENT[sport] ?? SPORT_ACCENT.generic ?? '#ffb547';
  const away = blank({ abbr: '', field: mix(accent, '#000000', 0.45), edge: accent, logo: null });
  const home = blank({
    abbr: '',
    field: mix(accent, '#000000', 0.7),
    edge: mix(accent, '#000000', 0.25),
    mark: false,
    logo: null,
  });
  finish(away);
  finish(home);
  home.mark = false;
  return { away: publish(away), home: publish(home) };
}

/** Generic news art (ez-012 B2, no team and no league mark): the neutral slate in two shades. */
export function resolveGenericNews(): { away: ResolvedSide; home: ResolvedSide } {
  const away = blank({ abbr: 'EZ', field: SLATE, edge: '#5b606b', slate: true, logo: null });
  const home = blank({
    abbr: '',
    field: mix(SLATE, '#000000', 0.3),
    edge: '#454a55',
    mark: false,
    logo: null,
  });
  return { away: publish(away), home: publish(home) };
}
