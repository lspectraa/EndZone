/**
 * One thumbnail's resolved paint: colours, look and which kit files to draw.
 * Memoised for the session. The SVG is rebuilt from this; it does not store pixels.
 */
import type { GameView, Sport, Team } from '../../types';
import { sidesNow } from '../fightCard';
import { EQUIP, MOTIFS, NEWS_MOTIFS, TEXTURES } from './assets';
import { thumbCacheKey, memoThumb } from './cache';
import { resolveNews, resolvePair, type ResolvedSide, type ThumbSideIn } from './colors';
import { fnv1a, lookAt, newsMotifIndex, baseLook, TEXTURE_OPACITY, type Look } from './looks';

export type ThumbSport =
  'football' | 'basketball' | 'baseball' | 'hockey' | 'soccer' | 'softball' | 'generic';

export type ThumbState = 'live' | 'upcoming' | 'final' | 'offseason';

export interface ThumbPaint {
  key: string;
  away: ResolvedSide;
  home: ResolvedSide;
  look: Look;
  lookIndex: number;
  sport: ThumbSport;
  state: ThumbState;
  /** Sport motif asset, or a news motif. Null draws the generic beams. */
  motif: string | null;
  motifOpacity: number;
  texture: { name: string; opacity: number; flip: boolean } | null;
  equip: string | null;
  news: boolean;
  width: number;
  height: number;
}

export function thumbSportOf(sport: Sport | undefined): ThumbSport {
  switch (sport) {
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 'football';
    case 'basketball':
    case 'college_basketball':
      return 'basketball';
    case 'baseball':
      return 'baseball';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    // The kit has no fight art: the beams, with the fighters' flags on them.
    case 'mma':
      return 'generic';
    default: {
      const never: never = sport;
      return never;
    }
  }
}

export function cardState(status: GameView['status']): Exclude<ThumbState, 'offseason'> {
  switch (status) {
    case 'scheduled':
      return 'upcoming';
    case 'final':
    case 'postponed':
      return 'final';
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'live';
    default: {
      const never: never = status;
      return never;
    }
  }
}

export function sideFromTeam(team: Pick<Team, 'id' | 'abbr' | 'color'> & Partial<Team>): ThumbSideIn {
  const abbr = team.abbr?.trim() ?? '';
  return {
    id: team.id,
    abbr,
    color: team.color,
    alternateColor: team.alternateColor,
    colorMissing: team.colorMissing === true,
    logo: team.logo,
    tbd: !team.id || abbr.toUpperCase() === 'TBD',
  };
}

function hashSides(away: ThumbSideIn | null | undefined, home: ThumbSideIn | null | undefined): string {
  const part = (side: ThumbSideIn | null | undefined) =>
    [
      side?.id ?? '',
      side?.abbr ?? '',
      side?.color ?? '',
      side?.alternateColor ?? '',
      side?.colorMissing ? '1' : '0',
      side?.logo ?? '',
      side?.tbd ? '1' : '0',
    ].join('|');
  return fnv1a(`${part(away)}~${part(home)}`).toString(16);
}

export interface ThumbRequest {
  kind?: 'game' | 'news';
  sport: ThumbSport;
  id: string;
  state: ThumbState;
  width: number;
  height: number;
  /** Row-adjusted look. Omitted: the base look of `id`. */
  look?: number;
  away?: ThumbSideIn | null;
  home?: ThumbSideIn | null;
  /** News: the one team, when the item names one. */
  team?: ThumbSideIn | null;
  league?: string;
}

function motifFor(sport: ThumbSport, look: Look, news: boolean, id: string): string | null {
  if (news) return NEWS_MOTIFS[newsMotifIndex(id)] ?? NEWS_MOTIFS[0] ?? null;
  const list = MOTIFS[sport];
  if (!list) return null;
  return list[look.motif % list.length] ?? null;
}

export function paintThumb(req: ThumbRequest): ThumbPaint {
  const news = req.kind === 'news';
  const lookIndex = req.look ?? (news ? newsMotifIndex(req.id) : baseLook(req.id));
  const look = lookAt(news ? baseLook(req.id) : lookIndex);
  const awayIn = news ? (req.team ?? null) : req.away;
  const homeIn = news ? null : req.home;
  const key = thumbCacheKey({
    kind: news ? 'news' : 'game',
    sport: req.sport,
    id: req.id,
    awayId: awayIn?.id || (news ? req.league || 'league' : 'tbd'),
    homeId: news ? 'news' : homeIn?.id || 'tbd',
    state: req.state,
    look: news ? newsMotifIndex(req.id) : lookIndex,
    width: req.width,
    height: req.height,
    colorLogo: hashSides(awayIn, news ? { abbr: req.league, color: req.sport } : homeIn),
  });
  return memoThumb(key, () => {
    const pair = news
      ? resolveNews({ sport: req.sport, league: req.league, team: req.team })
      : resolvePair(req.away, req.home);
    const textureName = !news && look.texture ? TEXTURES[look.texture] : null;
    const equipName = !news && look.equip ? (EQUIP[req.sport] ?? null) : null;
    return {
      key,
      away: pair.away,
      home: pair.home,
      look,
      lookIndex: news ? newsMotifIndex(req.id) : lookIndex,
      sport: req.sport,
      state: req.state,
      motif: motifFor(req.sport, look, news, req.id),
      motifOpacity: news ? 0.22 : 0.3,
      texture:
        textureName && look.texture
          ? { name: textureName, opacity: TEXTURE_OPACITY[look.texture], flip: look.flip }
          : null,
      equip: equipName,
      news,
      width: req.width,
      height: req.height,
    };
  });
}

export function paintGame(game: GameView, width: number, height: number, look?: number): ThumbPaint {
  const { away, home } = sidesNow(game);
  return paintThumb({
    kind: 'game',
    sport: thumbSportOf(game.sport),
    id: game.id,
    state: cardState(game.status),
    width,
    height,
    look,
    away: sideFromTeam(away),
    home: sideFromTeam(home),
  });
}
