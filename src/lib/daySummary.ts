import type { DayResult, DaySummary } from '../types';
import { dayLabel } from './format';

/**
 * The end-of-day summary (ez-065): the biggest swings, the upsets and your teams' results, when the
 * day's last game is over. The core picks the games (`crates/endzone-core/src/timeline/summary.rs`).
 * This file has the words.
 */

export const SUMMARY_TEXT = {
  title: 'Day summary',
  swings: 'Biggest swings',
  upsets: 'Upsets',
  favorites: 'Your teams',
  won: 'won',
  lost: 'lost',
  draw: 'Draw',
  /** A bout that was a draw or a no contest. The feed does not say which. */
  noWinner: 'No winner',
  /** Two favorites that played each other. */
  met: 'Both are your teams',
} as const;

/** Its key in the sections that are folded up on Live. */
export const SUMMARY_SECTION = 'summary';

export type SummaryPart = 'swings' | 'upsets' | 'favorites';

/** The parts that have something in them. */
export function summaryParts(summary: DaySummary): { id: SummaryPart; title: string; rows: DayResult[] }[] {
  return (['swings', 'upsets', 'favorites'] as const)
    .map((id) => ({ id, title: SUMMARY_TEXT[id], rows: summary[id] }))
    .filter((part) => part.rows.length > 0);
}

/** "12 finals · Today". The summary is still there the next morning. */
export function summaryNote({ finals, at }: DaySummary, now: number): string {
  return `${finals} ${finals === 1 ? 'final' : 'finals'} · ${dayLabel(at, now)}`;
}

/** "Granite Bluff, Marrow Valley", to name a row's button. */
export function resultNames({ sides }: DayResult): string {
  return sides.map((s) => s.name).join(', ');
}

/** The line under a result: why it is in this part. */
export function resultNote(part: SummaryPart, row: DayResult): string {
  const { low, pregamePct, sides, won, how, sport } = row;
  if (part === 'swings') {
    if (!low) return '';
    const when = low.clock ? ` at ${low.clock}` : '';
    return [`Down ${low.down}${when}`, low.winPct != null && `${low.winPct}% chance`]
      .filter(Boolean)
      .join(' · ');
  }
  const [first, second] = sides;
  if (part === 'upsets') {
    const beat = first.rank == null && second.rank != null ? `Beat No. ${second.rank}` : null;
    const odds = pregamePct == null ? null : `${pregamePct}% chance before the game`;
    return [beat, odds].filter(Boolean).join(' · ');
  }
  if (!won) return sport === 'mma' ? SUMMARY_TEXT.noWinner : SUMMARY_TEXT.draw;
  if (first.favorite && second.favorite) return SUMMARY_TEXT.met;
  const [team, word] = first.favorite ? [first.name, SUMMARY_TEXT.won] : [second.name, SUMMARY_TEXT.lost];
  return [team, word, how].filter(Boolean).join(' ');
}
