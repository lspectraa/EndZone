import type { GameView } from '../types';
import { themeFor } from './sportTheme';

export interface StoryLine {
  head: string;
  line: string;
  stat: string | null;
}

const SPOILER_LINE = 'Lines are hidden because they give away the score. The game is still on.';

function ordinal(period: number): string {
  if (period === 1) return '1st';
  if (period === 2) return '2nd';
  if (period === 3) return '3rd';
  return period > 0 ? `${period}th` : '';
}

/** A short clock for a story head. Numbers come from the feed. */
export function clkShort(g: GameView): string {
  const theme = themeFor(g.sport);
  if (g.status === 'intermission' && g.sport === 'soccer') return 'before extra time';
  if (g.status === 'halftime' || g.status === 'intermission') return 'halftime';
  if (g.status === 'final') return 'Final';
  if (theme === 'football') return `${ordinal(g.period)} qtr`;
  if (theme === 'hoops') return g.clockLabel || `Q${g.period}`;
  if (theme === 'hockey') return `${ordinal(g.period)} period`;
  if (theme === 'soccer') return g.clockLabel;
  return g.clockLabel;
}

function statLine(g: GameView): string | null {
  const row = g.teamStats?.[0];
  if (!row) return null;
  const [label, away, home] = row;
  return `${g.away.abbr} ${away} ${label} · ${g.home.abbr} ${home}`;
}

/** One stat line for the story card. No wording that is not a number from the feed. */
export function storyFor(g: GameView, opts: { spoilerFree: boolean }): StoryLine {
  if (opts.spoilerFree) {
    return { head: 'Spoiler-free is on', line: SPOILER_LINE, stat: null };
  }
  if (g.scorePending) {
    return { head: g.clockLabel || 'Live', line: g.situationLabel, stat: null };
  }
  const clk = clkShort(g);
  const stat = statLine(g);
  if (g.awayScore === g.homeScore) {
    return { head: `Tied ${g.awayScore}–${g.homeScore}, ${clk}`, line: g.situationLabel || clk, stat };
  }
  const awayLeads = g.awayScore > g.homeScore;
  const leader = awayLeads ? g.away.abbr : g.home.abbr;
  const hi = Math.max(g.awayScore, g.homeScore);
  const lo = Math.min(g.awayScore, g.homeScore);
  const head = g.status === 'final' ? `${leader} ${hi}–${lo}, Final` : `${leader} leads ${hi}–${lo}, ${clk}`;
  return { head, line: g.situationLabel || clk, stat };
}
