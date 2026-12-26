import type { GameView, Sport, Team } from '../types';
import { pickHero, upcomingHero, type HeroTile } from './hero';
import { statusOf } from './liveFilters';
import { inRankOrder, topGame } from './recommend';
import { hexBytes, luminance, toHex } from './thumb/colors';

/**
 * The Live page's dynamic background (ez-026, AB-2 "Multi-plane architectural depth"): what it
 * shows, which part of the page decides that, and how one picture hands over to the next. No DOM
 * here. `components/Backdrop.tsx` runs it, `components/BackdropArt.tsx` draws it, and its colours
 * are the `--bgd-*` tokens.
 */

/** The switch: Settings › Breaks & display, on the phone Settings › General › Appearance. */
export const BACKDROP_TEXT = {
  setting: 'Dynamic background',
  settingNote: 'Live page · follows the sport and the teams as you scroll',
  /** The phone has it behind its other pages too (ez-033). */
  phoneNote: 'Behind the board, News and Settings · on the board it follows the games as you scroll',
};

/**
 * Whose field is drawn. `neutral` is the stadium with no field and amber edges: MMA, which has none
 * and whose sides have no colours, and a sport this build does not know.
 */
export type BackdropSport = 'football' | 'hoops' | 'hockey' | 'soccer' | 'baseball' | 'neutral';

/** How lit it is: a game is on, one is coming up, or neither. */
export type SlateState = 'live' | 'pregame' | 'quiet';

export interface BackdropScene {
  sport: BackdropSport;
  state: SlateState;
  /** The edge glow of a live game, left and right. Null is the stylesheet's neutral glow. */
  away: string | null;
  home: string | null;
}

/**
 * Baseball has a field here; the hero's `themeFor` leaves it neutral. No sport counts as college
 * football, as on the board (`tabForSport`).
 */
export function backdropSport(sport: Sport | undefined): BackdropSport {
  switch (sport) {
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 'football';
    case 'basketball':
    case 'college_basketball':
      return 'hoops';
    case 'hockey':
    case 'soccer':
    case 'baseball':
      return sport;
    case 'mma':
      return 'neutral';
    default:
      void (sport satisfies never);
      return 'neutral';
  }
}

function slateState(game: GameView): SlateState {
  const status = statusOf(game);
  return status === 'live' ? 'live' : status === 'later' ? 'pregame' : 'quiet';
}

/** The brightest channel of the darkest team colour in the locked pictures (`#2e7d4f`). */
const GLOW_MIN = 125;
/** With no channel over this a colour is as good as black: there is no hue to brighten. */
const NEAR_BLACK = 48;
/** Relative luminance. A lighter glow (white, mostly) takes small text on it under 4.5:1. */
const GLOW_LIGHTEST = 0.5;

/**
 * A team's colour for the edge glow, or null when the feed has none. Plenty of teams wear navy,
 * maroon or black, which would not show at the glow's 22% on near-black. A dark colour is
 * brightened to the darkest one in the locked pictures, hue kept; black gives way to the team's
 * second colour. White is toned down, so the page stays readable on it.
 */
export function glowColor(team: Team): string | null {
  if (team.colorMissing) return null;
  for (const hex of [team.color, team.alternateColor]) {
    const rgb = hex ? hexBytes(hex) : null;
    const brightest = rgb ? Math.max(...rgb) : 0;
    if (!hex || !rgb || brightest < NEAR_BLACK) continue;
    const light = luminance(hex);
    const level =
      light > GLOW_LIGHTEST ? (GLOW_LIGHTEST / light) ** (1 / 2.2) : Math.max(1, GLOW_MIN / brightest);
    return toHex(rgb.map((v) => v * level));
  }
  return null;
}

/** The picture for a game. With no game at all it is a football field on a quiet night. */
export function sceneOf(game: GameView | null | undefined): BackdropScene {
  if (!game) return { sport: 'football', state: 'quiet', away: null, home: null };
  const sport = backdropSport(game.sport);
  const state = slateState(game);
  const colored = state === 'live' && sport !== 'neutral';
  return {
    sport,
    state,
    away: colored ? glowColor(game.away) : null,
    home: colored ? glowColor(game.home) : null,
  };
}

/**
 * The game a list is about, by the page's own rule for its top event: the program tile's game,
 * else the core's top game, else the best one coming up. A list that is over still has its sport.
 */
export function featuredGame(games: readonly GameView[], tiles: readonly HeroTile[]): GameView | null {
  const board = inRankOrder(games);
  const top = topGame(board);
  const pick = pickHero(board, [...tiles], top ? [top] : []) ?? upcomingHero(board, tiles);
  return pick?.game ?? board[0] ?? null;
}

/**
 * The picture for the top of the page: its top event, or the best of today's games (`board`) once
 * they are all over. With one league `picked`, `board` is that league's, and the page keeps its
 * picture wherever it is scrolled.
 */
export function pageScene(
  hero: GameView | null | undefined,
  board: readonly GameView[],
  picked: boolean,
  tiles: readonly HeroTile[],
): BackdropScene {
  return sceneOf(hero && (!picked || board.includes(hero)) ? hero : featuredGame(board, tiles));
}

function sameScene(a: BackdropScene, b: BackdropScene): boolean {
  return a.sport === b.sport && a.state === b.state && a.away === b.away && a.home === b.home;
}

// ---- the page's sections ----

/** What a section of the page puts on its element, for `readScene`. */
export function sceneAttrs(scene: BackdropScene): Record<`data-bg-${string}`, string | undefined> {
  return {
    'data-bg-sport': scene.sport,
    'data-bg-state': scene.state,
    'data-bg-away': scene.away ?? undefined,
    'data-bg-home': scene.home ?? undefined,
  };
}

/** `sceneAttrs` for a list of games. */
export function listAttrs(games: readonly GameView[], tiles: readonly HeroTile[]) {
  return sceneAttrs(sceneOf(featuredGame(games, tiles)));
}

export function readScene(section: HTMLElement): BackdropScene {
  const { bgSport, bgState, bgAway, bgHome } = section.dataset;
  return {
    sport: bgSport as BackdropSport,
    state: bgState as SlateState,
    away: bgAway ?? null,
    home: bgHome ?? null,
  };
}

/** The band across the middle of the window that decides the section, cut from its top and bottom. */
const BAND_FROM_TOP = 0.35;
const BAND_FROM_BOTTOM = 0.45;
export const BAND_MARGIN = `-${BAND_FROM_TOP * 100}% 0px -${BAND_FROM_BOTTOM * 100}% 0px`;

/** Two sections within this much of the band are level, and the current one stays. */
const TIE = 0.1;

/**
 * Which section the background follows: the one that fills most of the band. A tie keeps the
 * current one, so a page resting on a boundary does not flicker. With none in the band it is the
 * last one above it; -1 (the top of the page) when there is none above it either.
 */
export function sectionInBand(
  sections: readonly { top: number; bottom: number }[],
  windowHeight: number,
  current: number,
): number {
  const from = windowHeight * BAND_FROM_TOP;
  const to = windowHeight * (1 - BAND_FROM_BOTTOM);
  const shares = sections.map((s) => (Math.min(s.bottom, to) - Math.max(s.top, from)) / (to - from));
  const most = Math.max(0, ...shares);
  if (most > 0) {
    const mine = shares[current] ?? 0;
    return mine > 0 && most - mine <= TIE ? current : shares.indexOf(most);
  }
  // A section that is not laid out (collapsed) has no height and is nowhere.
  return sections.map((s) => s.bottom > s.top && s.bottom <= from).lastIndexOf(true);
}

// ---- one picture into the next ----

export interface BackdropLayer {
  id: number;
  scene: BackdropScene;
}

/**
 * Never more than two layers, in paint order. The upper one fades in over the lower one, and out
 * again when the page turns back.
 */
export interface BackdropView {
  layers: readonly [BackdropLayer] | readonly [BackdropLayer, BackdropLayer];
  /** The id of the layer that is on. */
  on: number;
}

export function firstView(scene: BackdropScene): BackdropView {
  return { layers: [{ id: 0, scene }], on: 0 };
}

/**
 * Turn a scene on. One that has a layer already only needs that one turned on: a fade turns around
 * where it is. Any other comes in over the layer that is on screen now, which in the middle of a
 * fade is the one there is more of. `upperOpacity` is how far the upper one is in, 0 to 1 (NaN if
 * that cannot be read).
 */
export function showScene(
  view: BackdropView,
  scene: BackdropScene,
  upperOpacity: () => number,
): BackdropView {
  const ready = view.layers.find((l) => sameScene(l.scene, scene));
  if (ready) return ready.id === view.on ? view : { ...view, on: ready.id };
  const lower = view.layers[0];
  const upper = view.layers.length === 2 ? view.layers[1] : lower;
  const how = upperOpacity();
  const stays = (Number.isNaN(how) ? upper.id === view.on : how >= 0.5) ? upper : lower;
  const id = Math.max(lower.id, upper.id) + 1;
  return { layers: [stays, { id, scene }], on: id };
}
