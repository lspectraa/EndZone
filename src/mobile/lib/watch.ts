import { ADD_AT_START } from '../../lib/addAtStart';
import { beforeStart, BEFORE_START, startsShort, startsText } from '../../lib/beforeStart';
import { matchup } from '../../lib/format';
import type { GameView, TileView } from '../../types';
import { unplayable, UNPLAYABLE_TEXT, type Unplayable } from './view';

/**
 * The one button on a game (ez-033). Cards, rows, the hero and the game page all ask here what it
 * does, so a game never shows Find, Watch, Add and Details side by side.
 *
 * `watch`: a tile has its stream, and the tap makes it the program (`on`: it is on screen already).
 * `find`: none yet, one tap finds it and plays it. `finding`: that is running. `add_feed`: not started,
 * the tap marks Add at game start (ez-020). `starts`: not started and that option is not on offer here.
 * `blocked`: its stream plays only on the desktop. `details`: nothing to watch, it opens the game page.
 */
export type WatchState =
  | { kind: 'watch'; tile: number; on: boolean }
  | { kind: 'blocked'; tile: number; why: Exclude<Unplayable, 'no_source'> }
  | { kind: 'finding' }
  | { kind: 'find' }
  | { kind: 'add_feed'; on: boolean }
  | { kind: 'starts' }
  | { kind: 'details'; final: boolean };

/** The tile that has a stream for this game, on screen or not. */
export function tileOf(tiles: readonly TileView[], g: GameView): TileView | undefined {
  return tiles.find((t) => t.gameId === g.id && t.source);
}

/** Not started, as far as the feed says. A game with no start time (TBD) counts until it is on. */
function upcoming(g: GameView, now: number): boolean {
  return beforeStart(g, now) || (g.status === 'scheduled' && g.startsAt == null);
}

export function watchState(
  g: GameView,
  c: {
    tiles: readonly TileView[];
    now: number;
    /** The tiles on screen. */
    shown?: readonly number[];
    /** Games whose stream is being found. */
    finding: ReadonlySet<string>;
    /** The Add at game start choice, or null when it is not on offer for this game here. */
    atStart?: { on: boolean } | null;
  },
): WatchState {
  // A final never offers Watch, even while a tile still holds its stream.
  if (g.status === 'final') return { kind: 'details', final: true };
  if (g.status === 'postponed') return { kind: 'details', final: false };
  const tile = tileOf(c.tiles, g);
  if (tile) {
    const why = unplayable(tile);
    return why && why !== 'no_source'
      ? { kind: 'blocked', tile: tile.index, why }
      : { kind: 'watch', tile: tile.index, on: c.shown?.includes(tile.index) === true };
  }
  if (c.finding.has(g.id)) return { kind: 'finding' };
  if (upcoming(g, c.now)) {
    if (c.atStart) return { kind: 'add_feed', on: c.atStart.on };
    // Without the option a TBD game is still never held back (ez-035), so it falls to `find`.
    if (beforeStart(g, c.now)) return { kind: 'starts' };
  }
  return { kind: 'find' };
}

export type WatchIcon = 'play' | 'plus' | 'check' | 'refresh' | null;

export interface WatchWords {
  icon: WatchIcon;
  /** The big line. */
  main: string;
  /** The small line under it, or beside it on the hero. */
  sub: string | null;
  /** The hero's one-line text. */
  wide: string;
  /** The accessible name. It says which game, and holds the words on the button. */
  name: string;
}

/** What the button says for each state. */
export const WATCH_TEXT = {
  watch: 'Watch',
  /** Its stream is up already, and maybe on screen too. */
  ready: 'Ready',
  onScreen: 'On screen',
  find: 'Auto-find',
  finding: 'Finding…',
  addFeed: 'Add feed',
  boxScore: 'Box score',
  /** An MMA card that is over: its page has every bout's. */
  results: 'Results',
  details: 'Game details',
  detailsShort: 'Details',
  postponed: 'Postponed',
  desktop: 'Desktop',
  mpv: 'mpv',
  notHere: 'Not on phone',
} as const;

export function watchWords(s: WatchState, g: GameView, now: number): WatchWords {
  const game = matchup(g);
  const T = WATCH_TEXT;
  const numbers = g.fightCard ? T.results : T.boxScore;
  switch (s.kind) {
    case 'watch':
      return {
        icon: 'play',
        main: T.watch,
        sub: s.on ? T.onScreen : T.ready,
        wide: T.watch,
        name: `${T.watch} ${game}, ${s.on ? 'on screen' : 'stream ready'}`,
      };
    case 'find':
      return {
        icon: 'play',
        main: T.watch,
        sub: T.find,
        wide: T.watch,
        name: `${T.watch} ${game}, auto-find a stream`,
      };
    case 'finding':
      return {
        icon: 'refresh',
        main: T.finding,
        sub: null,
        wide: T.finding,
        name: `Finding a stream for ${game}`,
      };
    case 'add_feed': {
      const at = startsShort(g, now);
      return s.on
        ? {
            icon: 'check',
            main: at,
            sub: ADD_AT_START.tag,
            wide: at,
            name: `${ADD_AT_START.tag}: ${game}, ${at}`,
          }
        : {
            icon: 'plus',
            main: T.addFeed,
            sub: at,
            wide: T.addFeed,
            name: `${T.addFeed} at game start: ${game}, ${at}`,
          };
    }
    case 'starts':
      return {
        icon: null,
        main: BEFORE_START.starts,
        sub: startsShort(g, now),
        wide: BEFORE_START.starts,
        name: `${startsText(g, now)}: ${game}`,
      };
    case 'blocked': {
      const main = s.why === 'desktop_only' ? T.desktop : T.mpv;
      return { icon: null, main, sub: T.notHere, wide: main, name: `${UNPLAYABLE_TEXT[s.why]}: ${game}` };
    }
    case 'details':
      return s.final
        ? {
            icon: null,
            main: numbers,
            sub: T.details,
            wide: numbers,
            name: `${numbers} for ${game}`,
          }
        : {
            icon: null,
            main: T.detailsShort,
            sub: T.postponed,
            wide: T.detailsShort,
            name: `${T.details} for ${game}, postponed`,
          };
    default: {
      const never: never = s;
      return never;
    }
  }
}

/** The states a tap does nothing in. */
export function watchOff(s: WatchState): boolean {
  return s.kind === 'finding' || s.kind === 'starts' || s.kind === 'blocked';
}
