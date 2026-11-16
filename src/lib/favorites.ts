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

export function favoriteGroups(): { group: string; sports: FavoriteSport[] }[] {
  const groups: { group: string; sports: FavoriteSport[] }[] = [];
  for (const sport of FAVORITE_SPORTS) {
    const last = groups[groups.length - 1];
    if (last && last.group === sport.group) last.sports.push(sport);
    else groups.push({ group: sport.group, sports: [sport] });
  }
  return groups;
}
