import type { GameView } from '../types';
import { boardFor } from './boards';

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
 * Major US sports the user can prefer. Labels stay generic on purpose.
 * The live scoreboard does not cover every row yet; the ids match the core allow-list.
 */
export const FAVORITE_SPORTS: FavoriteSport[] = [
  { id: 'college_football', label: 'College football', group: 'Football' },
  { id: 'pro_football', label: 'Pro football', group: 'Football' },
  { id: 'college_basketball', label: 'College basketball', group: 'Basketball' },
  { id: 'womens_college_basketball', label: "Women's college basketball", group: 'Basketball' },
  { id: 'pro_basketball', label: 'Pro basketball', group: 'Basketball' },
  { id: 'womens_pro_basketball', label: "Women's pro basketball", group: 'Basketball' },
  { id: 'hockey', label: 'Hockey', group: 'Hockey' },
  { id: 'college_hockey', label: 'College hockey', group: 'Hockey' },
  { id: 'baseball', label: 'Baseball', group: 'Baseball' },
  { id: 'college_baseball', label: 'College baseball', group: 'Baseball' },
  { id: 'softball', label: 'College softball', group: 'Softball' },
  { id: 'soccer', label: 'Soccer', group: 'Soccer' },
  { id: 'womens_soccer', label: "Women's soccer", group: 'Soccer' },
];

export function favoriteKey(sport: string, id: string): string {
  return `${sport}:${id}`;
}

export interface TeamGroup {
  sportId: string;
  label: string;
  teams: FavoriteTeam[];
}

/** Teams on the current scoreboard, one group per sport. */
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
    for (const team of [game.away, game.home]) {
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

export function favoriteGroups(): { group: string; sports: FavoriteSport[] }[] {
  const groups: { group: string; sports: FavoriteSport[] }[] = [];
  for (const sport of FAVORITE_SPORTS) {
    const last = groups[groups.length - 1];
    if (last && last.group === sport.group) last.sports.push(sport);
    else groups.push({ group: sport.group, sports: [sport] });
  }
  return groups;
}
