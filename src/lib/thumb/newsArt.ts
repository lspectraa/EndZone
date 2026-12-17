/**
 * The B2 "Big Category Word" news thumbnail (ez-012): one story's resolved art. Pure: the same
 * story, teams, mark and width give the same paint. NewsThumb draws it.
 *
 * Tiers (spec §3), from the confident teams only:
 * - team: 1 team on its primary and alternate halves; 2 teams on the game-card split; 3–4 teams
 *   on skewed bands. Real ESPN logos (ezlogo: cache), monogram when one fails.
 * - sport: no confident team. The sport's ESPN league mark on the sport accent. Soccer shows a
 *   drawn generic ball unless the headline names FIFA and the soccer board is a FIFA one (§9).
 * - generic: no confident team and no league mark for the sport (or no sport). Slate field,
 *   dashed EndZone mark, a news motif.
 *
 * Small sizes (§4, §7): under 150px the word shrinks and the mark grows and moves up; under
 * 140px at most 2 logos, and a rankings card with 3+ teams drops to the sport tier.
 */
import type { LeagueMark, Sport } from '../../types';
import { LEAGUE_FALLBACK_NAMES } from '../liveConfig';
import {
  categoryGlyph,
  categoryMotif,
  namesFifa,
  newsCategory,
  type NewsCategory,
  type NewsCategoryKey,
} from '../newsCategory';
import { tabForSport } from '../sportTabs';
import { MOTIFS, NEWS_MOTIFS, TEXTURES } from './assets';
import { memoThumb, thumbCacheKey } from './cache';
import {
  luminance,
  resolveGenericNews,
  resolveNews,
  resolvePair,
  resolveSide,
  resolveSportNews,
  type ResolvedSide,
  type ThumbSideIn,
} from './colors';
import { baseLook, fnv1a, lookAt, placeTransform, seamEnds, type Look, type TextureName } from './looks';
import { thumbSportOf, type ThumbSport } from './paint';

export type NewsTier = 'team' | 'sport' | 'generic';

/** Below this width: at most 2 logos; rankings with 3+ teams drop to the sport tier. */
export const SMALL_W = 140;
/** Below this width: the smaller word and the larger, higher mark. */
export const B2_SMALL_W = 150;
/** Most teams a thumbnail shows (the matcher keeps up to 4). */
export const MAX_TEAMS = 4;

/** Texture strength on news art (the B2 reference renderer). */
const NEWS_TEXTURE_OPACITY: Readonly<Record<TextureName, number>> = {
  flare: 0.55,
  halftone: 0.24,
  rays: 0.12,
  speedlines: 0.18,
  chevron: 0.18,
};

/**
 * Paint of the drawn marks (the approved board values). These are art colours like the team
 * fields, not theme colours, so they live with the painter.
 */
export const DRAWN_MARK = {
  ring: '#0f1114',
  ringLine: '#f3efe6',
  ball: '#f6f3ec',
  ballInk: '#15171b',
  disc: '#15171b',
  discLine: '#5b606b',
  post: '#f3efe6',
  chevron: '#ffb547',
  rim: '#ffffff',
  shade: '#000000',
} as const;

export interface NewsArtInput {
  id: string;
  headline: string;
  sport: Sport | null;
  category: NewsCategoryKey;
  /** The confident teams, in the matcher's order, as found on the board or in the lists. */
  teams: readonly ThumbSideIn[];
  /** The league mark for the story's sport, when a scoreboard sent one. */
  leagueMark: LeagueMark | null;
  /** Rendered width in CSS px. The art is 16:9. */
  width: number;
  /** List-adjusted look (`listLooks`). Omitted: the base look of the id. */
  look?: number;
}

export type NewsMark =
  | { kind: 'team'; x: number; y: number; r: number; side: ResolvedSide }
  | {
      kind: 'league';
      x: number;
      y: number;
      r: number;
      /** Local ezlogo: URL, or null until the shell has cached it (the label shows meanwhile). */
      logo: string | null;
      label: string;
      /** The field under the mark, for the fallback disc. */
      side: ResolvedSide;
    }
  | { kind: 'soccer'; x: number; y: number; r: number }
  | { kind: 'generic'; x: number; y: number; r: number };

export interface NewsBand {
  points: string;
  fill: string;
  /** The dark separator on the band's left edge (none on the first band). */
  separator: string | null;
}

export interface NewsArtPaint {
  key: string;
  tier: NewsTier;
  width: number;
  height: number;
  /** k = width / 320, the overlay scale. */
  k: number;
  /** 'L' ≥ 200px, 'M' ≥ 130px, else 'S'. */
  size: 'L' | 'M' | 'S';
  /** Under 150px: the B2 small word and mark. */
  small: boolean;
  look: Look;
  lookIndex: number;
  sport: ThumbSport;
  /** The two halves (1–2 teams, sport and generic tiers). */
  away: ResolvedSide;
  home: ResolvedSide;
  seam: { top: number; bottom: number; edge: number };
  /** 3–4 teams: one band per team instead of the split. */
  bands: NewsBand[];
  rim: boolean;
  texture: { name: string; opacity: number; flip: boolean } | null;
  motif: { name: string; opacity: number; transform: string | null } | null;
  categoryMotif: { name: string; opacity: number; transform: string };
  marks: NewsMark[];
  category: NewsCategory;
  glyph: string;
  /** Font size of the big word, px. */
  wordSize: number;
  /** Glyph size inside the chip, px. */
  glyphSize: number;
  sportTag: string;
  /** How many confident teams came in, and how many are drawn. */
  teamsIn: number;
  teamsShown: number;
}

/** The tag in the top left: the league name the app already uses (upper case), or NEWS. */
export function newsSportTag(sport: Sport | null): string {
  if (sport == null) return 'NEWS';
  return LEAGUE_FALLBACK_NAMES[tabForSport(sport)].toUpperCase();
}

/** The big word's font size at a rendered width. */
export function wordSize(word: string, width: number): number {
  const long = word.length > 6;
  if (width < B2_SMALL_W) return Math.max(11, Math.round(width * (long ? 0.118 : 0.14)));
  return Math.max(16, Math.round(width * (long ? 0.15 : 0.19)));
}

/** The teams drawn at a width, and whether the card drops to the sport tier (§7). */
export function teamsAtWidth<T>(teams: readonly T[], width: number, category: NewsCategoryKey): T[] {
  const list = teams.slice(0, MAX_TEAMS);
  if (width < SMALL_W && list.length >= 3 && category === 'rankings') return [];
  if (width < SMALL_W && list.length > 2) return list.slice(0, 2);
  return list;
}

/** A soccer story uses a league mark only when the headline and the board both say FIFA. */
function fifaMark(headline: string, mark: LeagueMark | null): boolean {
  if (!mark || !namesFifa(headline)) return false;
  return /\bFIFA\b/i.test(`${mark.name} ${mark.label}`);
}

function markLogo(mark: LeagueMark | null, field: string): string | null {
  if (!mark) return null;
  const dark = luminance(field) < 0.22;
  return (dark ? (mark.logoDark ?? mark.logo) : (mark.logo ?? mark.logoDark)) ?? null;
}

function sideKey(side: ThumbSideIn): string {
  return [
    side.id ?? '',
    side.abbr ?? '',
    side.color ?? '',
    side.alternateColor ?? '',
    side.colorMissing ? '1' : '0',
    side.logo ?? '',
  ].join('|');
}

/**
 * The tier for a story with this many teams drawn. A league mark the shell has not cached yet
 * still counts: it shows its short name on the disc until the logo arrives, like a team.
 */
export function tierOf(input: Pick<NewsArtInput, 'sport' | 'leagueMark'>, teams: number): NewsTier {
  if (teams > 0) return 'team';
  if (input.sport === 'soccer') return 'sport';
  if (input.sport != null && input.leagueMark != null && input.leagueMark.sport === input.sport) {
    return 'sport';
  }
  return 'generic';
}

export function paintNews(input: NewsArtInput): NewsArtPaint {
  const width = Math.max(1, Math.round(input.width));
  const height = Math.round((width * 9) / 16);
  const teams = teamsAtWidth(input.teams, width, input.category);
  const tier = tierOf(input, teams.length);
  const lookIndex = input.look ?? baseLook(input.id);
  const mark = input.leagueMark;
  const key = thumbCacheKey({
    kind: 'news',
    sport: input.sport ?? 'none',
    id: input.id,
    awayId: tier,
    homeId: input.category,
    state: 'news',
    look: lookIndex,
    width,
    height,
    colorLogo: fnv1a(
      [
        teams.map(sideKey).join('~'),
        mark ? `${mark.label}|${mark.name}|${mark.logo ?? ''}|${mark.logoDark ?? ''}` : '',
        fifaMark(input.headline, mark) ? 'fifa' : '',
      ].join('#'),
    ).toString(16),
  });
  return memoThumb(key, () => build(input, { width, height, teams, tier, lookIndex, key }));
}

function build(
  input: NewsArtInput,
  ctx: {
    width: number;
    height: number;
    teams: ThumbSideIn[];
    tier: NewsTier;
    lookIndex: number;
    key: string;
  },
): NewsArtPaint {
  const { width: W, height: H, teams, tier, lookIndex } = ctx;
  const look = lookAt(lookIndex);
  const sport = input.sport == null ? 'generic' : thumbSportOf(input.sport);
  const category = newsCategory(input.category);
  const small = W < B2_SMALL_W;

  // ---- fields
  let pair: { away: ResolvedSide; home: ResolvedSide };
  if (tier === 'team' && teams.length === 1) pair = resolveNews({ sport, team: teams[0] });
  else if (tier === 'team') pair = resolvePair(teams[0], teams[1]);
  else if (tier === 'sport') pair = resolveSportNews(sport);
  else pair = resolveGenericNews();
  const bandsOn = tier === 'team' && teams.length >= 3;
  const seamLook = bandsOn ? { ...look, seam: 0.5 } : look;
  const ends = seamEnds(seamLook, W, H);
  const bands: NewsBand[] = [];
  const sides = bandsOn ? teams.map((t) => resolveSide(t)) : [];
  if (bandsOn) {
    const n = sides.length;
    const sk = H * Math.tan((-12 * Math.PI) / 180);
    sides.forEach((side, i) => {
      const x0 = (W * i) / n;
      const x1 = (W * (i + 1)) / n;
      bands.push({
        points: `${x0 + sk / 2},0 ${x1 + sk / 2},0 ${x1 - sk / 2},${H} ${x0 - sk / 2},${H}`,
        fill: side.field,
        separator:
          i > 0 ? `${x0 + sk / 2 - 3},0 ${x0 + sk / 2},0 ${x0 - sk / 2},${H} ${x0 - sk / 2 - 3},${H}` : null,
      });
    });
  }

  // ---- texture and motifs
  const texture = look.texture
    ? {
        name: TEXTURES[look.texture] ?? '',
        opacity: NEWS_TEXTURE_OPACITY[look.texture],
        flip: look.flip,
      }
    : null;
  let motif: NewsArtPaint['motif'] = null;
  if (tier === 'generic') {
    const name = NEWS_MOTIFS[fnv1a(input.id) % NEWS_MOTIFS.length];
    if (name) motif = { name, opacity: 0.2, transform: null };
  } else {
    const list = MOTIFS[sport];
    const name = list ? list[look.motif % list.length] : undefined;
    if (name) motif = { name, opacity: 0.26, transform: placeTransform(look.place, look.flip, W, H) };
  }
  const catMotif = {
    name: categoryMotif(input.category),
    opacity: 0.2,
    transform: placeTransform(lookIndex % 2 ? 'low' : 'mid', look.flip, W, H),
  };

  // ---- marks
  const marks: NewsMark[] = [];
  let r = Math.min(H * 0.21, W * 0.12);
  if (small) r *= 1.18;
  const cy = small ? H * 0.31 : H * 0.38;
  if (bandsOn) {
    const n = sides.length;
    const rr = Math.min(H * 0.17, W * 0.085);
    sides.forEach((side, i) => {
      const nudge = i === 0 ? W * 0.02 : i === n - 1 ? -W * 0.06 : 0;
      marks.push({
        kind: 'team',
        x: (W * (i + 0.5)) / n + nudge,
        y: small ? H * 0.3 : H * 0.37,
        r: small ? rr * 1.15 : rr,
        side,
      });
    });
  } else if (tier === 'team' && teams.length === 2) {
    const sx = W * look.seam;
    marks.push({ kind: 'team', x: sx / 2, y: cy, r, side: pair.away });
    marks.push({ kind: 'team', x: (sx + W) / 2, y: cy, r, side: pair.home });
  } else if (tier === 'team') {
    marks.push({ kind: 'team', x: W * 0.3, y: cy, r: r * 1.08, side: pair.away });
  } else if (tier === 'sport') {
    const league = input.leagueMark;
    const drawn = input.sport === 'soccer' && !fifaMark(input.headline, league);
    if (league && !drawn) {
      marks.push({
        kind: 'league',
        x: W * 0.3,
        y: cy,
        r: r * 1.08,
        logo: markLogo(league, pair.away.field),
        label: league.label,
        side: pair.away,
      });
    } else {
      marks.push({ kind: 'soccer', x: W * 0.3, y: cy, r: r * 1.05 });
    }
  } else {
    marks.push({ kind: 'generic', x: W * 0.3, y: cy, r: r * 1.05 });
  }

  const sizeClass = W >= 200 ? 'L' : W >= 130 ? 'M' : 'S';
  return {
    key: ctx.key,
    tier,
    width: W,
    height: H,
    k: W / 320,
    size: sizeClass,
    small,
    look,
    lookIndex,
    sport,
    away: pair.away,
    home: pair.home,
    seam: { top: ends.top, bottom: ends.bottom, edge: Math.max(5, W * 0.026) },
    bands,
    rim: !bandsOn && pair.away.rim,
    texture: texture && texture.name ? texture : null,
    motif,
    categoryMotif: catMotif,
    marks,
    category,
    glyph: categoryGlyph(input.category),
    wordSize: wordSize(category.word, W),
    glyphSize: sizeClass === 'S' ? 10 : Math.max(11, Math.round(W * 0.07)),
    sportTag: newsSportTag(input.sport),
    teamsIn: Math.min(input.teams.length, MAX_TEAMS),
    teamsShown: teams.length,
  };
}
