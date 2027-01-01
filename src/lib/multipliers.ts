import type { Sport } from '../types';
import { boardFor } from './boards';
import { FAVORITE_SPORTS, favoriteKey, type FavoriteSport, type FavoriteTeam } from './favorites';

/**
 * The user's own multipliers on the director's score (ez-085): one per sport, and one for each
 * team the user picks. The numbers mirror `MultiplierConfig` in the core, which clamps again.
 */
export const MULTIPLIER = { min: 0, max: 3, step: 0.25, bigStep: 1, neutral: 1 } as const;

/** Teams with their own number. The same as `MAX_TEAM_MULTIPLIERS` in the core. */
export const MAX_TEAM_MULTIPLIERS = 40;

/** A team with its own number. One at 1x stays in the list so it can still be changed. */
export interface TeamMultiplier extends FavoriteTeam {
  multiplier: number;
}

/** By [`FAVORITE_SPORTS`] id. A sport that is not here is at 1x. */
export type SportMultipliers = Record<string, number>;

export interface Multipliers {
  sports: SportMultipliers;
  teams: TeamMultiplier[];
}

/** Every sport the director scores. The type makes a new one show up here. */
const SCORED: Record<Sport, true> = {
  college_football: true,
  pro_football: true,
  hockey: true,
  basketball: true,
  baseball: true,
  college_basketball: true,
  soccer: true,
  mma: true,
};
const SCORED_IDS = new Set((Object.keys(SCORED) as Sport[]).map((s) => boardFor(s).favoriteId));

/** The sports with a multiplier, in the Favorites page's order. */
export const MULTIPLIER_SPORTS: FavoriteSport[] = FAVORITE_SPORTS.filter((s) => SCORED_IDS.has(s.id));

export const MULTIPLIER_TEXT = {
  title: 'Multipliers',
  intro:
    'Turn a sport or a team up or down for the director. It multiplies a game’s score by your number, favorite bonuses included.',
  sports: 'Sports',
  teams: 'Teams',
  range: '0× to 3× · 1× changes nothing',
  rule: 'A game gets its sport times its team: a 2× team in a 0.5× sport is 1×. When both teams have a number, the higher one counts.',
  zero: 'At 0× the director shows a game only when nothing else is on, and its big moments don’t cut in. They still do at any other number.',
  noTeams: 'No team has its own number yet. Pick one below.',
  add: 'Add a team',
  reset: 'Reset to defaults',
  undo: 'Undo reset',
  resetHint: 'Puts every sport back to 1× and clears the teams.',
  resetDone: 'Every sport is back to 1× and the team list is empty.',
  full: `You can set up to ${MAX_TEAM_MULTIPLIERS} teams`,
  none: 'all 1×',
} as const;

/** A usable multiplier: in range, and 1x for what is not a number. */
export function clampMultiplier(raw: unknown): number {
  const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : MULTIPLIER.neutral;
  return Math.min(MULTIPLIER.max, Math.max(MULTIPLIER.min, v));
}

/** One step up or down the scale, on its marks: a stored 1.1 goes to 1.25 or 1. */
export function stepMultiplier(v: number, by: number): number {
  const marks = v / MULTIPLIER.step;
  const from = by > 0 ? Math.floor(marks + 1e-6) : Math.ceil(marks - 1e-6);
  return clampMultiplier((from + by / MULTIPLIER.step) * MULTIPLIER.step);
}

/** "1×", "0.5×", "1.25×". */
export function formatMultiplier(v: number): string {
  return `${Number(v.toFixed(2))}×`;
}

/** The sport's number in the map. 1x takes it out. */
export function withSport(sports: SportMultipliers, id: string, v: number): SportMultipliers {
  const next = { ...sports };
  const m = clampMultiplier(v);
  if (m === MULTIPLIER.neutral) delete next[id];
  else next[id] = m;
  return next;
}

/** A stored sport map, cleaned the way the core does. */
export function cleanSports(raw: unknown): SportMultipliers {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.entries(raw)
    .filter(([id, v]) => SCORED_IDS.has(id) && typeof v === 'number')
    .reduce<SportMultipliers>((out, [id, v]) => withSport(out, id, v as number), {});
}

/** A stored team list, cleaned the way the core does. */
export function cleanTeams(raw: unknown): TeamMultiplier[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamMultiplier[] = [];
  for (const row of raw as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const { id, name, abbr, sport, multiplier } = row as Partial<TeamMultiplier>;
    if (typeof id !== 'string' || !id.trim() || typeof multiplier !== 'number') continue;
    if (typeof sport !== 'string' || !SCORED_IDS.has(sport)) continue;
    if (out.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(sport, id))) continue;
    out.push({
      id,
      name: name || abbr || id,
      abbr: abbr ?? '',
      sport,
      multiplier: clampMultiplier(multiplier),
    });
    if (out.length === MAX_TEAM_MULTIPLIERS) break;
  }
  return out;
}

/** "all 1×", or how many numbers are not 1x. */
export function multiplierSummary({ sports, teams }: Multipliers): string {
  const set =
    Object.values(sports).filter((v) => v !== MULTIPLIER.neutral).length +
    teams.filter((t) => t.multiplier !== MULTIPLIER.neutral).length;
  return set === 0 ? MULTIPLIER_TEXT.none : `${set} set`;
}
