/** Lines drawn on and under a marquee card. Numbers come from the scoreboard only. */
import type { GameView, Sport } from '../../types';
import { cardProgress, CARD_TEXT } from '../fightCard';
import { kickoffLabel } from '../format';
import { LEAGUE_FALLBACK_NAMES, LEAGUE_SHORT_NAMES } from '../liveConfig';
import { gameReason } from '../recommend';
import { tabFor, type LeagueTab } from '../sportTabs';

function pausedLine(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime · back when play resumes';
  if (status === 'intermission') return 'Intermission · back when play resumes';
  if (status === 'delayed') return 'Weather delay · back when play resumes';
  return null;
}

function sameLocalDay(ms: number, now: number): boolean {
  const a = new Date(ms);
  const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "Tonight", or a short weekday when the start is another day. */
export function dayPill(startsAt: number | null | undefined, now = Date.now()): string {
  if (startsAt == null) return 'Soon';
  if (sameLocalDay(startsAt, now)) return 'Tonight';
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(startsAt));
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

/** What a game that went past regulation is called. */
export const OVERTIME = 'OT';

/** "Final / OT" once the game went past regulation. Otherwise nothing. */
export function finalExtra(game: GameView): string {
  if (game.status !== 'final' || game.period <= regulation(game.sport)) return '';
  return `Final / ${OVERTIME}`;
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

/** "Q3 4:21" as its two halves. A label with no running clock ("Bot 8th", "PENS", "67'") stays whole. */
export function clockParts(label: string): { period: string; time: string | null } {
  const text = label.trim();
  const m = /^(\S.*?)\s+(\d{1,2}:\d{2}(?:\.\d)?)$/.exec(text);
  return m ? { period: m[1] ?? '', time: m[2] ?? null } : { period: text, time: null };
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
