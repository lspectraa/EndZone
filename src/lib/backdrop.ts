import type { GameView, Sport, Team } from '../types';
import { pickHero, upcomingHero, type HeroTile } from './hero';
import { statusOf } from './liveFilters';
import { inRankOrder, topGame } from './recommend';
import { hexBytes, luminance, toHex } from './thumb/colors';

/**
 * The dynamic background (ez-026, AB-2 "Multi-plane architectural depth"): what it shows, and how one
 * picture hands over to the next. Live has its own since ez-067 (`components/Floodlights.tsx`). No DOM
 * here. `components/Backdrop.tsx` runs it, `components/BackdropArt.tsx` draws it, and its colours
 * are the `--bgd-*` tokens.
 */

/** The switch: Settings › Breaks & display, on the phone Settings › General › Appearance. */
export const BACKDROP_TEXT = {
  setting: 'Dynamic background',
  settingNote: 'Floodlight beams on Live · the sport and the teams behind a game page',
  /** The phone has it behind its other pages too (ez-033). */
  phoneNote: 'Floodlight beams on Live · the sport and the teams behind News, Settings and a game page',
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

function sameScene(a: BackdropScene, b: BackdropScene): boolean {
  return a.sport === b.sport && a.state === b.state && a.away === b.away && a.home === b.home;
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
