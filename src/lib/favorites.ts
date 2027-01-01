import type { GameView, RosterTeam, Team } from '../types';
import { boardFor } from './boards';
import { sidesNow, starTeams } from './fightCard';

/** A team the user starred. Names come from the live feed or from what they typed. */
export interface FavoriteTeam {
  id: string;
  name: string;
  abbr: string;
  /** A [`FAVORITE_SPORTS`] id, or "" when the team was saved without one. */
  sport: string;
}

export interface FavoriteSport {
  id: string;
  label: string;
  group: string;
}

/**
 * Leagues the user can prefer. Group headings stay the sport. The live scoreboard covers the
 * rows with a built-in board; the ids match the core allow-list.
 */
export const FAVORITE_SPORTS: FavoriteSport[] = [
  { id: 'college_football', label: 'NCAA Football', group: 'Football' },
  { id: 'pro_football', label: 'NFL', group: 'Football' },
  { id: 'college_basketball', label: "NCAA Men's Basketball", group: 'Basketball' },
  { id: 'womens_college_basketball', label: "NCAA Women's Basketball", group: 'Basketball' },
  { id: 'pro_basketball', label: 'NBA', group: 'Basketball' },
  { id: 'womens_pro_basketball', label: 'WNBA', group: 'Basketball' },
  { id: 'hockey', label: 'NHL', group: 'Hockey' },
  { id: 'college_hockey', label: 'NCAA Hockey', group: 'Hockey' },
  { id: 'baseball', label: 'MLB', group: 'Baseball' },
  { id: 'college_baseball', label: 'NCAA Baseball', group: 'Baseball' },
  { id: 'softball', label: 'NCAA Softball', group: 'Softball' },
  { id: 'soccer', label: 'Premier League', group: 'Soccer' },
  { id: 'womens_soccer', label: 'NWSL', group: 'Soccer' },
  { id: 'mma', label: 'UFC and PFL', group: 'MMA' },
];

export function favoriteKey(sport: string, id: string): string {
  return `${sport}:${id}`;
}

export function starred(favorites: readonly FavoriteTeam[], sportId: string, id: string): boolean {
  return favorites.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(sportId, id));
}

/** Which of the two sides on a game's picture the user starred (ez-053). */
export type FavoriteSides = 'none' | 'away' | 'home' | 'both';

/** The two sides that are drawn: for a fight card, those in the bout it is at, not everyone on it. */
export function favoriteSides(game: GameView, favorites: readonly FavoriteTeam[]): FavoriteSides {
  const sport = boardFor(game.sport).favoriteId;
  const { away, home } = sidesNow(game);
  // A side with no id is not announced yet, and can't be starred.
  const [a, h] = [away, home].map((t) => t.id !== '' && starred(favorites, sport, t.id));
  if (a && h) return 'both';
  return a ? 'away' : h ? 'home' : 'none';
}

export interface TeamGroup {
  sportId: string;
  label: string;
  teams: FavoriteTeam[];
}

/** Teams on the current scoreboard, one group per sport. MMA's are the fighters on its cards. */
export function teamsFromGames(games: GameView[]): TeamGroup[] {
  const map = new Map<string, TeamGroup>();
  for (const game of games) {
    const board = boardFor(game.sport);
    let group = map.get(board.favoriteId);
    if (!group) {
      group = {
        sportId: board.favoriteId,
        label: `${board.sport} · ${board.league}`,
        teams: [],
      };
      map.set(board.favoriteId, group);
    }
    for (const team of starTeams(game)) {
      if (group.teams.some((t) => t.id === team.id)) continue;
      group.teams.push({
        id: team.id,
        name: team.name,
        abbr: team.abbr,
        sport: board.favoriteId,
      });
    }
  }
  const groups = [...map.values()];
  for (const group of groups) {
    group.teams.sort((a, b) => a.name.localeCompare(b.name));
  }
  groups.sort((a, b) => a.label.localeCompare(b.label));
  return groups;
}

/**
 * A full sport's list is longer than a day's slate (a college bye week, a hockey off-day).
 * At this size and under, every team is shown. Above it, teams that are not playing and
 * not already starred wait for a search.
 */
export const ROSTER_SHOW_ALL = 48;

/** Teams on the scoreboard plus the league list. A team in both is kept once. */
export function teamsForFavorites(games: GameView[], roster: readonly RosterTeam[] = []): TeamGroup[] {
  const groups = teamsFromGames(games);
  for (const team of roster) {
    const board = boardFor(team.sport);
    let group = groups.find((g) => g.sportId === board.favoriteId);
    if (!group) {
      group = {
        sportId: board.favoriteId,
        label: `${board.sport} · ${board.league}`,
        teams: [],
      };
      groups.push(group);
    }
    if (group.teams.some((t) => t.id === team.id)) continue;
    group.teams.push({
      id: team.id,
      name: team.name,
      abbr: team.abbr,
      sport: board.favoriteId,
    });
  }
  for (const group of groups) {
    group.teams.sort((a, b) => a.name.localeCompare(b.name));
  }
  groups.sort((a, b) => a.label.localeCompare(b.label));
  return groups;
}

/** What draws a team's logo or monogram. */
export type TeamMark = Pick<Team, 'abbr' | 'color' | 'logo'>;

/** The marks of the teams on the scoreboard and the league list, by [`favoriteKey`]. */
export function teamMarks(games: readonly GameView[], roster: readonly RosterTeam[]): Map<string, TeamMark> {
  const marks = new Map<string, TeamMark>();
  for (const g of games) {
    const sport = boardFor(g.sport).favoriteId;
    for (const t of starTeams(g)) marks.set(favoriteKey(sport, t.id), t);
  }
  for (const team of roster) {
    const key = favoriteKey(boardFor(team.sport).favoriteId, team.id);
    if (!marks.has(key)) {
      marks.set(key, { abbr: team.abbr || team.name, color: team.color, logo: team.logo });
    }
  }
  return marks;
}

/** Postal codes and state names a search may add to tell two schools apart. */
const STATE_TAGS: ReadonlyArray<readonly [string, string]> = [
  ['alabama', 'al'],
  ['alaska', 'ak'],
  ['arizona', 'az'],
  ['arkansas', 'ar'],
  ['california', 'ca'],
  ['colorado', 'co'],
  ['connecticut', 'ct'],
  ['delaware', 'de'],
  ['florida', 'fl'],
  ['georgia', 'ga'],
  ['hawaii', 'hi'],
  ['idaho', 'id'],
  ['illinois', 'il'],
  ['indiana', 'in'],
  ['iowa', 'ia'],
  ['kansas', 'ks'],
  ['kentucky', 'ky'],
  ['louisiana', 'la'],
  ['maine', 'me'],
  ['maryland', 'md'],
  ['massachusetts', 'ma'],
  ['michigan', 'mi'],
  ['minnesota', 'mn'],
  ['mississippi', 'ms'],
  ['missouri', 'mo'],
  ['montana', 'mt'],
  ['nebraska', 'ne'],
  ['nevada', 'nv'],
  ['ohio', 'oh'],
  ['oklahoma', 'ok'],
  ['oregon', 'or'],
  ['pennsylvania', 'pa'],
  ['tennessee', 'tn'],
  ['texas', 'tx'],
  ['utah', 'ut'],
  ['vermont', 'vt'],
  ['virginia', 'va'],
  ['washington', 'wa'],
  ['wisconsin', 'wi'],
  ['wyoming', 'wy'],
  ['columbia', 'dc'],
  ['nh', 'nh'],
  ['nj', 'nj'],
  ['nm', 'nm'],
  ['ny', 'ny'],
  ['nc', 'nc'],
  ['nd', 'nd'],
  ['ri', 'ri'],
  ['sc', 'sc'],
  ['wv', 'wv'],
];

const COLLEGE_SPORTS = new Set(['college_football', 'college_basketball', 'womens_college_basketball']);

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);
}

function stateCode(word: string): string | null {
  const hit = STATE_TAGS.find(([name, code]) => word === name || word === code);
  return hit ? hit[1] : null;
}

function teamCampusTag(team: FavoriteTeam): string | null {
  const fromName = team.name.match(/\(([A-Za-z]{2})\)/);
  const code = fromName?.[1];
  if (code) return code.toLowerCase();
  const parts = wordsOf(team.name);
  if (parts.length >= 2) {
    const last = stateCode(parts[parts.length - 1] ?? '');
    if (last && parts[parts.length - 1] !== parts[0]) return last;
  }
  return null;
}

function teamBase(team: FavoriteTeam): string {
  const tagged = team.name.replace(/\([^)]*\)/g, ' ');
  const parts = wordsOf(tagged);
  if (parts.length >= 2 && stateCode(parts[parts.length - 1] ?? '')) parts.pop();
  return parts[0] ?? '';
}

/** A search matches the name, the abbreviation, or a state tag the feed leaves off Miami. */
export function teamMatchesQuery(team: FavoriteTeam, query: string, slate: readonly FavoriteTeam[]): boolean {
  const words = wordsOf(query);
  if (words.length === 0) return false;
  const hay = `${team.name} ${team.abbr}`.toLowerCase();
  const tokens = wordsOf(hay);
  const have = teamCampusTag(team);
  return words.every((w) => {
    if (tokens.includes(w) || (w.length >= 4 && hay.includes(w))) return true;
    const tag = stateCode(w);
    if (!tag) return false;
    if (have) return have === tag;
    if (!COLLEGE_SPORTS.has(team.sport)) return false;
    const owned = slate.some(
      (other) => other.id !== team.id && teamBase(other) === teamBase(team) && teamCampusTag(other) === tag,
    );
    return !owned && words.some((other) => other !== w && (tokens.includes(other) || hay.includes(other)));
  });
}

/** Which of `teams` to draw. A search matches the name or the abbreviation. */
export function visibleFavoriteTeams(
  teams: readonly FavoriteTeam[],
  saved: readonly FavoriteTeam[],
  onSlate: ReadonlySet<string>,
  query: string,
): FavoriteTeam[] {
  const q = query.trim().toLowerCase();
  if (q) {
    return teams.filter((t) => teamMatchesQuery(t, q, teams));
  }
  if (teams.length <= ROSTER_SHOW_ALL) return [...teams];
  return teams.filter(
    (t) =>
      onSlate.has(favoriteKey(t.sport, t.id)) ||
      saved.some((s) => favoriteKey(s.sport, s.id) === favoriteKey(t.sport, t.id)),
  );
}

/** Fictional schools that are not on the demo slate. Keep in step with `demo::catalog`. */
export const PREVIEW_ROSTER: RosterTeam[] = [
  {
    id: 'rmc',
    name: 'Red Mesa',
    abbr: 'RMC',
    sport: 'college_football',
    color: '#8d3b2f',
  },
  {
    id: 'nln',
    name: 'Northline',
    abbr: 'NLN',
    sport: 'hockey',
    color: '#2f5f8d',
  },
];

export function favoriteGroups(): { group: string; sports: FavoriteSport[] }[] {
  const groups: { group: string; sports: FavoriteSport[] }[] = [];
  for (const sport of FAVORITE_SPORTS) {
    const last = groups[groups.length - 1];
    if (last && last.group === sport.group) last.sports.push(sport);
    else groups.push({ group: sport.group, sports: [sport] });
  }
  return groups;
}
