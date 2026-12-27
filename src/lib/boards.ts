import type { GameView, Sport } from '../types';

/** Where a live game sits on the home page: a sport, then the league inside it. */
export interface Board {
  sport: string;
  league: string;
  /** Favorite-sport id for a team starred from this board. */
  favoriteId: string;
  order: number;
}

export interface LeagueGroup {
  board: Board;
  on: GameView[];
  finals: GameView[];
  soon: GameView[];
}

export interface SportSection {
  sport: string;
  leagues: LeagueGroup[];
}

/** College football when an older snapshot has no sport. */
export function boardFor(sport: Sport | undefined): Board {
  switch (sport) {
    case 'pro_football':
      return { sport: 'Football', league: 'NFL', favoriteId: 'pro_football', order: 1 };
    case 'college_basketball':
      return {
        sport: 'Basketball',
        league: "NCAA Men's Basketball",
        favoriteId: 'college_basketball',
        order: 1.5,
      };
    case 'basketball':
      return { sport: 'Basketball', league: 'NBA', favoriteId: 'pro_basketball', order: 2 };
    case 'hockey':
      return { sport: 'Hockey', league: 'NHL', favoriteId: 'hockey', order: 3 };
    case 'soccer':
      return { sport: 'Soccer', league: 'Premier League', favoriteId: 'soccer', order: 3.5 };
    case 'baseball':
      return { sport: 'Baseball', league: 'MLB', favoriteId: 'baseball', order: 4 };
    case 'mma':
      return { sport: 'MMA', league: 'UFC and PFL', favoriteId: 'mma', order: 5 };
    case 'college_football':
    case undefined:
      return { sport: 'Football', league: 'NCAA Football', favoriteId: 'college_football', order: 0 };
    default: {
      const never: never = sport;
      return never;
    }
  }
}

function bucket(status: GameView['status']): 'on' | 'final' | 'soon' {
  switch (status) {
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'on';
    case 'final':
    case 'postponed':
      return 'final';
    case 'scheduled':
      return 'soon';
    default: {
      const never: never = status;
      return never;
    }
  }
}

function onThisSlate(game: GameView, now: number): boolean {
  if (game.startsAt == null) return true;
  if (sameLocalDay(game.startsAt, now)) return true;
  const age = now - game.startsAt;
  return age >= 0 && age <= 18 * 60 * 60 * 1000;
}

/** A game that is on right now. Finals, postponements and games that have not started stay off
 * the ticker. A start on another day stays off too, except a game that is still going after
 * midnight. */
export function showsOnHome(game: GameView, now = Date.now()): boolean {
  switch (game.status) {
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return onThisSlate(game, now);
    case 'final':
    case 'postponed':
    case 'scheduled':
      return false;
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

/** A scheduled game still belongs on today's board: later today, later this week, or with no
 * start time yet. One whose start was on an earlier local day stays off. */
function stillAhead(game: GameView, now: number): boolean {
  if (game.startsAt == null) return true;
  if (game.startsAt >= now) return true;
  return sameLocalDay(game.startsAt, now);
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** College and pro football. A snapshot with no sport is college football. */
export function isFootball(sport: GameView['sport']): boolean {
  return sport == null || sport === 'college_football' || sport === 'pro_football';
}

/** NFL. A snapshot with no sport is college football, so it is not NFL. */
export function isNfl(sport: GameView['sport']): boolean {
  return sport === 'pro_football';
}

/** A football kickoff more than seven days from now stays off the home board. */
function footballWithinWeek(game: GameView, now: number): boolean {
  if (!isFootball(game.sport) || game.startsAt == null) return true;
  return game.startsAt - now <= WEEK_MS;
}

/** Home page: games that are on, finals from this slate, and upcoming games. Postponements and
 * scheduled games from an earlier day stay off. A football game more than seven days away stays
 * off too. The ticker uses `showsOnHome` and skips these. */
export function showsOnBoard(game: GameView, now = Date.now()): boolean {
  switch (game.status) {
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
    case 'final':
      return onThisSlate(game, now);
    case 'scheduled':
      return stillAhead(game, now) && footballWithinWeek(game, now);
    case 'postponed':
      return false;
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

function sameLocalDay(ms: number, now: number): boolean {
  const a = new Date(ms);
  const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Games grouped by sport, then by league, in a stable order. Empty leagues are omitted. */
export function sportSections(games: GameView[]): SportSection[] {
  const bySport = new Map<string, Map<string, LeagueGroup>>();
  for (const game of games) {
    const board = boardFor(game.sport);
    let leagues = bySport.get(board.sport);
    if (!leagues) {
      leagues = new Map();
      bySport.set(board.sport, leagues);
    }
    let group = leagues.get(board.league);
    if (!group) {
      group = { board, on: [], finals: [], soon: [] };
      leagues.set(board.league, group);
    }
    const place = bucket(game.status);
    if (place === 'on') group.on.push(game);
    else if (place === 'final') group.finals.push(game);
    else group.soon.push(game);
  }
  for (const leagues of bySport.values()) {
    for (const group of leagues.values()) {
      group.soon.sort(
        (a, b) => (a.startsAt ?? Number.POSITIVE_INFINITY) - (b.startsAt ?? Number.POSITIVE_INFINITY),
      );
    }
  }
  const sections: SportSection[] = [...bySport.entries()].map(([sport, leagues]) => ({
    sport,
    leagues: [...leagues.values()].sort((a, b) => a.board.order - b.board.order),
  }));
  sections.sort((a, b) => a.leagues[0]!.board.order - b.leagues[0]!.board.order);
  return sections;
}
