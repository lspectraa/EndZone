import type { BaseballView, BreakState, GameView, Sport, TileView } from '../types';

export function sportLabel(sport: Sport | undefined): string {
  switch (sport) {
    case 'hockey':
      return 'NHL';
    case 'basketball':
      return 'NBA';
    case 'college_basketball':
      return "NCAA Men's Basketball";
    case 'soccer':
      return 'Premier League';
    case 'pro_football':
      return 'NFL';
    case 'baseball':
      return 'MLB';
    case 'mma':
      return 'MMA';
    case 'college_football':
    case undefined:
      return 'NCAA Football';
    default: {
      const never: never = sport;
      return never;
    }
  }
}

/** A game in a few letters: "HOU–PHI". An MMA card has a short name of its own: "UFC 336". */
export function matchup(g: GameView): string {
  return g.fightCard?.shortName ?? `${g.away.abbr}–${g.home.abbr}`;
}

/** The whole name: "Houston at Philadelphia", "UFC 336: Van vs. Kape". */
export function gameName(g: GameView): string {
  return g.fightCard?.name ?? `${g.away.name} at ${g.home.name}`;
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

const START_TIME: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
};
const START_DAY: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
};

/** A day as a heading: "Thursday, Dec 31". */
const HEADING_DAY: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
};

const formats = new Map<Intl.DateTimeFormatOptions, { zone: number; format: Intl.DateTimeFormat }>();

/**
 * A time in the viewer's words. Making a formatter takes longer than anything else on a card, so one is
 * kept for each `how` (a constant), until the computer's time zone changes (ez-039).
 */
export function dateText(how: Intl.DateTimeFormatOptions, at: number): string {
  const zone = new Date().getTimezoneOffset();
  let made = formats.get(how);
  if (made?.zone !== zone) {
    made = { zone, format: new Intl.DateTimeFormat(undefined, how) };
    formats.set(how, made);
  }
  return made.format.format(at);
}

export function sameLocalDay(ms: number, now: number): boolean {
  const a = new Date(ms);
  const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The local day `ms` is on, as the time that day begins. `days` later (or earlier) than that day. */
export function localDay(ms: number, days = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** A day in words: "Today", "Tomorrow", else the weekday and the date ("Thursday, Dec 31"). */
export function dayLabel(ms: number, now: number): string {
  const day = localDay(ms);
  if (day === localDay(now)) return 'Today';
  if (day === localDay(now, 1)) return 'Tomorrow';
  return dateText(HEADING_DAY, ms);
}

/**
 * Kickoff or first pitch in the viewer's local time, without a timezone abbreviation.
 * Today is just the time ("7:05 PM"). Another day leads with the date. Missing times stay "Time TBD".
 */
export function kickoffLabel(startsAt: number | null | undefined, now = Date.now()): string {
  if (startsAt == null) return 'Time TBD';
  const time = dateText(START_TIME, startsAt);
  return sameLocalDay(startsAt, now) ? time : `${dateText(START_DAY, startsAt)} · ${time}`;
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
    case 'delay':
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

function stateWords(state: BreakState, halftime: boolean, heard: boolean): string {
  const muted = heard ? '' : ', muted';
  switch (state) {
    case 'break':
      return halftime ? `at halftime${muted}` : `in commercial break${muted}`;
    case 'halftime':
      return `at halftime${muted}`;
    case 'intermission':
      return `in an intermission${muted}`;
    case 'delay':
      return `in a weather delay${muted}`;
    case 'final':
      return `final${muted}`;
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

/** "1st", "2nd", "3rd", "4th", "11th", "21st". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function runnersWords(b: BaseballView): string {
  const on = [b.onFirst && '1st', b.onSecond && '2nd', b.onThird && '3rd'].filter(Boolean) as string[];
  if (on.length === 0) return 'bases empty';
  if (on.length === 3) return 'bases loaded';
  if (on.length === 1) return `runner on ${on[0]}`;
  return `runners on ${on[0]} and ${on[1]}`;
}

/**
 * The inning, outs, count and runners in plain words: "bottom of the 8th, 1 out, 2 balls 1
 * strike, runners on 2nd and 3rd". Between halves only the inning ("middle of the 5th"). None of
 * Runs and hits stay off this line.
 */
export function baseballWords(g: GameView): string | null {
  const b = g.baseball;
  if (!b || g.status !== 'in_progress') return null;
  const inning = ordinal(Math.max(1, g.period));
  switch (b.half) {
    case 'middle':
      return `middle of the ${inning}`;
    case 'end':
      return `end of the ${inning}`;
    case 'top':
    case 'bottom':
      return [
        `${b.half} of the ${inning}`,
        plural(b.outs, 'out', 'outs'),
        `${plural(b.balls, 'ball', 'balls')} ${plural(b.strikes, 'strike', 'strikes')}`,
        runnersWords(b),
      ].join(', ');
    default: {
      const never: never = b.half;
      return never;
    }
  }
}

/** Compact inning for bugs and the ticker: "▲8", "▼8", "Mid 5", "End 5". Visual only. */
export function inningMark(g: GameView, b: BaseballView): string {
  const n = Math.max(1, g.period);
  switch (b.half) {
    case 'top':
      return `▲${n}`;
    case 'bottom':
      return `▼${n}`;
    case 'middle':
      return `Mid ${n}`;
    case 'end':
      return `End ${n}`;
    default: {
      const never: never = b.half;
      return never;
    }
  }
}

/** Started and not over. */
function gameOnWay(status: GameView['status']): boolean {
  return status !== 'scheduled' && status !== 'postponed' && status !== 'final';
}

/** Screen-reader label for a tile (NOTES "Accessibility"). */
export function tileAriaLabel(t: TileView, g: GameView | undefined): string {
  const n = `Tile ${t.index + 1}`;
  if (!g) return `${n}: no game assigned`;
  // A card has no score. The bout it is at comes with the rest, after the state.
  const who =
    g.scorePending || g.fightCard
      ? gameName(g)
      : `${g.away.name} ${g.awayScore}, ${g.home.name} ${g.homeScore}`;
  const state =
    g.status === 'final'
      ? 'final'
      : g.status === 'postponed'
        ? 'postponed'
        : stateWords(t.brk.state, t.brk.halftime, t.audible);
  const parts = [n + ': ' + who, state];
  // Keep watching: the final stays up and streams the postgame (R11 gives it sound if it's heard).
  if (t.brk.state === 'final' && t.kept) parts.push('still streaming');
  const diamond = baseballWords(g);
  if (diamond) parts.push(diamond);
  if (g.fightCard && gameOnWay(g.status)) parts.push(...[g.clockLabel, g.situationLabel].filter(Boolean));
  const dh = g.baseball?.doubleheaderGame;
  if (dh) parts.push(`game ${dh} of a doubleheader`);
  if (t.screenClock) parts.push(`stream clock ${t.screenClock}`);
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
