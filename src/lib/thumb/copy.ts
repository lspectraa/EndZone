/** Lines drawn on and under a marquee card. Numbers come from the scoreboard only. */
import type { GameView, Sport } from '../../types';
import { cardProgress, CARD_TEXT } from '../fightCard';
import { dateText, kickoffLabel, sameLocalDay } from '../format';
import { LEAGUE_FALLBACK_NAMES, LEAGUE_SHORT_NAMES } from '../liveConfig';
import { gameReason } from '../recommend';
import { tabFor, type LeagueTab } from '../sportTabs';

function pausedLine(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime · back when play resumes';
  if (status === 'intermission') return 'Intermission · back when play resumes';
  if (status === 'delayed') return 'Weather delay · back when play resumes';
  return null;
}

const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'short' };

/** "Tonight", or a short weekday when the start is another day. */
export function dayPill(startsAt: number | null | undefined, now = Date.now()): string {
  if (startsAt == null) return 'Soon';
  if (sameLocalDay(startsAt, now)) return 'Tonight';
  return dateText(WEEKDAY, startsAt);
}

function regulation(sport: Sport | undefined): number {
  switch (sport) {
    case 'hockey':
      return 3;
    case 'soccer':
    case 'college_basketball':
      return 2;
    case 'baseball':
      return 9;
    // Rounds, and no bout goes past its last one.
    case 'mma':
      return 5;
    case 'basketball':
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 4;
    default: {
      const never: never = sport;
      return never;
    }
  }
}

/** What the thumbnail of a finished game says (ez-092). */
const FINAL = 'Final';
/** What a game that went past regulation is called. */
const OVERTIME = 'OT';

/**
 * "Final", "Final / OT", or "Final / 11" for baseball, which counts its innings. Empty for a game that is
 * not final. The core keeps a game `in_progress` until a delayed stream has shown its end, so this does too.
 */
export function finalText(game: GameView): string {
  if (game.status !== 'final') return '';
  if (game.period <= regulation(game.sport)) return FINAL;
  return `${FINAL} / ${game.sport === 'baseball' ? game.period : OVERTIME}`;
}

/** One line of the time in the middle of a card. `sep` joined it to the line before. */
export interface WhenLine {
  text: string;
  sep: string;
}

const WHEN_SEPS = [' · ', ' / '];

function cut(text: string, at: number, sep: string): WhenLine[] {
  return [
    { text: text.slice(0, at), sep: '' },
    { text: text.slice(at + sep.length), sep },
  ];
}

function cutAtSep(text: string): WhenLine[] | null {
  for (const sep of WHEN_SEPS) {
    const at = text.indexOf(sep);
    if (at > 0) return cut(text, at, sep);
  }
  return null;
}

/** A start on another day has its day over its time. */
export function startLines(text: string): WhenLine[] {
  return cutAtSep(text) ?? [{ text, sep: '' }];
}

/** The period over the time, so the clock fits between two scores: "2nd half" over "13:20". */
export function clockLines(text: string): WhenLine[] {
  if (text === '') return [];
  const parts = cutAtSep(text);
  if (parts) {
    const [top, rest] = parts as [WhenLine, WhenLine];
    const [first, ...more] = clockLines(rest.text) as [WhenLine, ...WhenLine[]];
    return [top, { ...first, sep: rest.sep }, ...more];
  }
  const at = text.lastIndexOf(' ');
  return at > 0 ? cut(text, at, ' ') : [{ text, sep: '' }];
}

/** How many characters the longest line has. */
export function widest(lines: readonly WhenLine[]): number {
  return Math.max(0, ...lines.map((l) => l.text.length));
}

/** The pill of a starred team (ez-053): on the desktop and the billboards, and on the phone's card. */
export const FAVORITE_TAG = {
  one: { full: 'Your team', short: 'Fav' },
  both: { full: '2 favorites', short: '2 favs' },
} as const;

/** A status that fits beside a 16-character tag on the phone's card. `null`: its own word does. */
export function statusShort(status: GameView['status']): string | null {
  switch (status) {
    case 'halftime':
      return 'Half';
    case 'intermission':
      return 'Int';
    case 'delayed':
      return 'Delay';
    case 'postponed':
      return 'PPD';
    case 'in_progress':
    case 'final':
    case 'scheduled':
      return null;
    default: {
      const never: never = status;
      return never;
    }
  }
}

/**
 * Short league mark on the art (the feed's name when it sent a short one). `short`: the phone's card
 * is narrow, so a league the feed did not name gets its abbreviation there (ez-033).
 */
export function leagueTag(game: GameView, short = false): string {
  const fed = game.league?.trim();
  if (fed && fed.length <= 8) return fed.toUpperCase();
  const tab = tabFor(game) as LeagueTab;
  return (short ? LEAGUE_SHORT_NAMES : LEAGUE_FALLBACK_NAMES)[tab];
}

export interface CardLine {
  /** Reason chip, tally-coloured. Empty when the rest of the line stands alone. */
  reason: string;
  /** The rest of the line under the art. "Tonight" leads a separate `time`. */
  rest: string;
  /** Start time, in its own element so the line can say "Tonight" beside it. */
  time?: string;
}

/** What sits under the art. Upcoming games show the day and the start time. Records are not in the feed. */
export function cardLine(game: GameView, now = Date.now()): CardLine {
  if (game.status === 'final') return { reason: '', rest: 'Final · highlights in News' };
  if (game.status === 'postponed') return { reason: '', rest: 'Postponed · not played today' };
  if (game.status === 'scheduled') {
    const when = kickoffLabel(game.startsAt, now);
    const tonight = dayPill(game.startsAt, now) === 'Tonight';
    return { reason: '', rest: tonight ? 'Tonight' : '', time: when };
  }
  if (game.fightCard && game.status === 'intermission')
    return { reason: '', rest: `Intermission · ${CARD_TEXT.back}` };
  const paused = pausedLine(game.status);
  if (paused) return { reason: '', rest: paused };
  const reason = gameReason(game);
  return { reason, rest: cardProgress(game) };
}
