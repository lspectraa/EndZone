import type {
  BettingLine,
  FormGame,
  GameDetail,
  GameView,
  Injury,
  Matchup,
  StatRow,
  Team,
  Weather,
} from '../types';
import { kickoffLabel } from './format';

/**
 * Words for the pregame matchup (ez-023), shared by the hero and the game page on the desktop and
 * the phone. Everything here reads what the feed sent. A missing value gives null, and its row or
 * section is left out.
 */

/** Which page a game gets. A postponed game has no numbers of its own, so it reads as before it. */
export type GamePhase = 'pregame' | 'live' | 'final';

export function phaseOf(game: GameView): GamePhase {
  switch (game.status) {
    case 'scheduled':
    case 'postponed':
      return 'pregame';
    case 'final':
      return 'final';
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'live';
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

/** The summary has numbers from this game: a line score, team stats, leaders or a scoring play. */
export function hasNumbers(detail: GameDetail | null): detail is GameDetail {
  if (!detail) return false;
  if (detail.periodLabels.length > 0 || detail.teamStats.length > 0 || detail.leaders.length > 0) return true;
  return hasTimeline(detail);
}

export function hasTimeline({ timeline }: GameDetail): boolean {
  switch (timeline.kind) {
    case 'scoringPlays':
      return timeline.plays.length > 0;
    case 'goals':
      return timeline.goals.length > 0;
    case 'runs':
      return timeline.runs.length > 0 || timeline.leadChanges > 0 || timeline.ties > 0;
    case 'none':
      return false;
    default: {
      const never: never = timeline;
      return never;
    }
  }
}

/** A minus sign as wide as the plus, so prices line up. */
const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

type Sides = Pick<GameView, 'away' | 'home'>;

/** "CWT −6.5": the favourite and what it gives. "Even" when neither does. */
export function spreadText(line: BettingLine, { away, home }: Sides): string | null {
  if (line.spread == null) return null;
  if (line.spread === 0) return 'Even';
  const favourite: Team = line.spread < 0 ? home : away;
  return `${favourite.abbr} −${Math.abs(line.spread)}`;
}

/** "CWT −240 · IWS +198", with the draw in soccer. */
export function pricesText(line: BettingLine, { away, home }: Sides): string | null {
  const cells = [
    line.awayPrice == null ? null : `${away.abbr} ${signed(line.awayPrice)}`,
    line.drawPrice == null ? null : `Draw ${signed(line.drawPrice)}`,
    line.homePrice == null ? null : `${home.abbr} ${signed(line.homePrice)}`,
  ].filter((c): c is string => c != null);
  return cells.length > 0 ? cells.join(' · ') : null;
}

/** The line in one row: the spread and the total, or the prices when that is all there is. */
export function lineText(line: BettingLine, sides: Sides): string | null {
  const total = line.total == null ? null : `O/U ${line.total}`;
  const cells = [spreadText(line, sides) ?? pricesText(line, sides), total];
  return cells.filter(Boolean).join(' · ') || null;
}

export function weatherCells(w: Weather): string[] {
  return [
    w.tempF == null ? null : `${w.tempF}°F`,
    w.sky,
    w.gustMph == null ? null : `Gusts ${w.gustMph} mph`,
    w.precipPct == null ? null : `${w.precipPct}% chance of rain or snow`,
  ].filter((c): c is string => c != null);
}

/** "LT · Knee". */
export function injuryNote(i: Injury): string {
  return [i.pos, i.part].filter(Boolean).join(' · ');
}

const RESULT_WORDS: Readonly<Record<string, string>> = { W: 'Win', L: 'Loss', D: 'Draw', T: 'Tie' };

const resultWord = (result: string): string => RESULT_WORDS[result] ?? result;

/** The away team's part of a two-sided bar, 0 to 100. Null when the pair has no share to draw. */
export function barShare(row: StatRow): number | null {
  const { awayV: a, homeV: b } = row;
  if (a == null || b == null || a < 0 || b < 0 || a + b <= 0) return null;
  const share = a / (a + b);
  return Math.round((row.lowerIsBetter ? 1 - share : share) * 100);
}

/** The start in the viewer's time, or null when the feed gave none. Never a placeholder. */
export function startText(game: GameView, now: number): string | null {
  return game.startsAt == null ? null : kickoffLabel(game.startsAt, now);
}

/** Two parts of `startText`: the day (absent today) and the time. */
export function startParts(game: GameView, now: number): { day: string | null; time: string } | null {
  const text = startText(game, now);
  if (text == null) return null;
  const at = text.lastIndexOf(' · ');
  return at < 0 ? { day: null, time: text } : { day: text.slice(0, at), time: text.slice(at + 3) };
}

/** "Dec 14", for a past result. */
export function shortDay(at: number): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(at));
}

/** "Win 31-17 vs SDT", for a screen reader. */
export function resultText(f: FormGame): string {
  return [resultWord(f.result), f.score, f.opponent].filter(Boolean).join(' ');
}

/** The parts of a matchup, one section each on the game page. */
export type MatchupPart = 'form' | 'stats' | 'leaders' | 'line' | 'weather' | 'injuries' | 'series';

/**
 * The parts each page shows, in reading order: the wide column, then the narrow one. Once the game
 * is on, its own numbers lead and the season leaders go. After it, the injury report and the
 * weather say nothing new, so only the results around it and the line stay.
 */
export const PAGE_PARTS: Readonly<
  Record<GamePhase, { main: readonly MatchupPart[]; side: readonly MatchupPart[] }>
> = {
  pregame: { main: ['form', 'stats', 'leaders'], side: ['line', 'weather', 'injuries', 'series'] },
  live: { main: ['form', 'stats'], side: ['line', 'weather', 'injuries', 'series'] },
  final: { main: ['form'], side: ['series', 'line'] },
};

export function hasPart(m: Matchup | null | undefined, part: MatchupPart): boolean {
  if (!m) return false;
  switch (part) {
    case 'form':
      return m.form.some((f) => f.length > 0);
    case 'stats':
      return m.seasonStats.length > 0;
    case 'leaders':
      return m.seasonLeaders.length > 0;
    case 'line':
      return m.line != null;
    case 'weather':
      return m.weather != null && weatherCells(m.weather).length > 0;
    case 'injuries':
      return m.injuries != null;
    case 'series':
      return m.series != null;
    default: {
      const never: never = part;
      return never;
    }
  }
}

/** The parts this page has for this game, so an empty column can be left out. */
export function partsOf(phase: GamePhase, m: Matchup | null | undefined) {
  const { main, side } = PAGE_PARTS[phase];
  return { main: main.filter((p) => hasPart(m, p)), side: side.filter((p) => hasPart(m, p)) };
}

/** The matchup has something for the hero's summary. Records show beside the names, and the season
 * leaders are on the page only. */
export function hasPregame(m: Matchup | null | undefined): m is Matchup {
  const { main, side } = partsOf('pregame', m);
  return [...main, ...side].some((part) => part !== 'leaders');
}

/** The words on the game page and in the hero's summary, for the desktop and the phone. */
export const MATCHUP_TEXT = {
  form: 'Recent results',
  stats: 'Season stats',
  leaders: 'Season leaders',
  injuries: 'Injuries',
  noInjuries: 'None listed',
  /** The feed keeps the line from before the start, so it says so once the game is on. */
  line: 'Betting line',
  lineBefore: 'Pregame line',
  spread: 'Spread',
  total: 'Total',
  prices: 'To win',
  weather: 'Weather',
  chance: 'Win probability',
  upNext: 'Up next',
  open: 'Full matchup',
  scoreHidden: 'The score shows here once your stream catches up.',
  noPregame: 'The feed has no matchup info for this game yet.',
  noNumbers: 'Stats show up here when the feed has them.',
} as const;
