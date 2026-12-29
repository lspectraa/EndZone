import type { GameView, Moment } from '../types';
import { CARD_TEXT } from './fightCard';
import { dateText, dayLabel } from './format';

/**
 * The Moments timeline (ez-056): the big plays of every game today, newest first. The core keeps the
 * list (`crates/endzone-core/src/timeline.rs`) and holds a game's moments back until its stream has
 * reached them. This file has the words and the order.
 */

/** Everything the desktop and the phone say about it. */
export const MOMENTS_TEXT = {
  title: 'Moments',
  /** The button that opens the list. */
  open: 'Catch me up',
  /** The section on Live. */
  missed: 'What you missed',
  all: 'All moments',
  /** The same button once the day is over: the summary is above the list (ez-065). */
  allAndSummary: 'Day summary and all moments',
  show: 'Show this game',
  finding: 'Finding a stream',
  plays: 'Scoring plays',
  /** In place of the scoring plays, which a fight card does not have. */
  card: CARD_TEXT.open,
  close: 'Close',
  back: 'Back',
  empty:
    'Nothing yet. Touchdowns, goals, lead changes, turnovers and knockouts from today’s games show here.',
  emptyShort: 'Big plays from today’s games show here.',
} as const;

/** Rows in the side panel, and in What you missed on Live. The full list has them all. */
export const MOMENTS_SHOWN = { rail: 3, live: 5, phone: 2 } as const;

export const NO_MOMENTS: readonly Moment[] = [];

/** Newest first. The core's list is in the order things came to light, which a late feed mixes up. */
export function latestMoments(moments: readonly Moment[], limit = Infinity): Moment[] {
  return [...moments].sort((a, b) => b.at - a.at || b.id - a.id).slice(0, limit);
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

/** "8:41 PM". */
export function momentTime({ at }: Moment): string {
  return dateText(TIME, at);
}

/** "CWT–IWS · Q4 1:58 · 21–20". The score is in the order of the names. */
export function momentPlace({ matchup, clock, score }: Moment): string {
  return [matchup, clock, score?.join('–')].filter(Boolean).join(' · ');
}

/** "24 moments · Today". The list can still be last night's in the morning. */
export function momentsNote(moments: readonly Moment[], now: number): string {
  const [latest] = latestMoments(moments, 1);
  if (!latest) return '';
  const count = `${moments.length} ${moments.length === 1 ? 'moment' : 'moments'}`;
  return `${count} · ${dayLabel(latest.at, now)}`;
}

/** The game can go up on the multiview: it is on, or its stream is already there. */
export function canShow(game: GameView, onTile: boolean): boolean {
  switch (game.status) {
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return true;
    case 'scheduled':
    case 'postponed':
    case 'final':
      return onTile;
    default: {
      const never: never = game.status;
      return never;
    }
  }
}
