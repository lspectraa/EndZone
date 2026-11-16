import type { BreakState, GameView, Sport, TileView } from '../types';

export function sportLabel(sport: Sport | undefined): string {
  switch (sport) {
    case 'hockey':
      return 'Hockey';
    case 'basketball':
      return 'Basketball';
    case 'pro_football':
      return 'Pro football';
    case 'college_football':
    case undefined:
      return 'College football';
    default: {
      const never: never = sport;
      return never;
    }
  }
}

export function matchup(g: GameView): string {
  return `${g.away.abbr}–${g.home.abbr}`;
}

export function rankPrefix(rank: number | null): string {
  return rank ? `#${rank} ` : '';
}

/** "0:38" from seconds. */
export function mmss(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Data age in words: under a minute is "just now", then "2:15 ago". */
export function ageWords(ms: number): string {
  return ms < 60_000 ? 'just now' : `${mmss(ms / 1000)} ago`;
}

/** Away/home win probability as integer percents. */
export function wpPercents(g: GameView): { away: number; home: number } | null {
  if (g.homeWp == null) return null;
  const home = Math.round(g.homeWp * 100);
  return { away: 100 - home, home };
}

/** The game is not on, so the tile is dimmed and muted. */
export function gameOff(state: BreakState): boolean {
  switch (state) {
    case 'break':
    case 'halftime':
    case 'intermission':
    case 'final':
      return true;
    case 'live':
    case 'likely_break':
      return false;
    default: {
      const never: never = state;
      return never;
    }
  }
}

function stateWords(state: BreakState, halftime: boolean): string {
  switch (state) {
    case 'break':
      return halftime ? 'at halftime, muted' : 'in commercial break, muted';
    case 'halftime':
      return 'at halftime, muted';
    case 'intermission':
      return 'in an intermission, muted';
    case 'final':
      return 'final, muted';
    case 'likely_break':
      return 'likely going to break';
    case 'live':
      return 'live';
    default: {
      const never: never = state;
      return never;
    }
  }
}

/** Screen-reader label for a tile (NOTES "Accessibility"). */
export function tileAriaLabel(t: TileView, g: GameView | undefined): string {
  const n = `Tile ${t.index + 1}`;
  if (!g) return `${n}: no game assigned`;
  const parts = [
    `${n}: ${g.away.name} ${g.awayScore}, ${g.home.name} ${g.homeScore}`,
    g.status === 'final' ? 'final' : stateWords(t.brk.state, t.brk.halftime),
  ];
  if (t.featured) parts.push('featured');
  if (t.audible) parts.push('audio on');
  if (t.pinned) parts.push('pinned');
  return parts.join(', ');
}

/** Field position 0..100 measured from the away team's goal line (for the canvas field). */
export function ballX(g: GameView): number {
  // situationLabel ends with e.g. "IWS 4" / "GBU 38" / "50"; derive from possession + label.
  const m = /(?:^|· )([A-Z0-9&]+ )?(\d{1,2})$/.exec(g.situationLabel);
  if (!m || !g.possession) return 50;
  const yard = Number(m[2]);
  const team = m[1]?.trim();
  if (!team || yard === 50) return 50;
  // Yard line on `team`'s side: away side is 0..50, home side is 50..100.
  return team === g.away.abbr ? yard : 100 - yard;
}
