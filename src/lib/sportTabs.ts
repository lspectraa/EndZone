import type { GameView } from '../types';
import { showsOnBoard } from './boards';
import { LEAGUE_FALLBACK_NAMES, SPORT_TAB_LABELS, SPORT_TAB_NAMES } from './liveConfig';

/** Sport chips on the Live page. `cbb` and `soccer` stay hidden until those games exist. */
export type SportTab = 'all' | 'cfb' | 'pfb' | 'cbb' | 'pbb' | 'hockey' | 'soccer' | 'baseball';

const ORDER: readonly SportTab[] = ['cfb', 'pfb', 'cbb', 'pbb', 'hockey', 'soccer', 'baseball'];

/** Which chip a game belongs on. A new sport has to be added here (the `never` check). */
export function tabFor(g: GameView): SportTab {
  return tabForSport(g.sport);
}

/** The league chip for a sport. No sport counts as college football, as on the board. */
export function tabForSport(sport: GameView['sport']): LeagueTab {
  switch (sport) {
    case 'college_football':
    case undefined:
      return 'cfb';
    case 'pro_football':
      return 'pfb';
    case 'basketball':
      return 'pbb';
    case 'college_basketball':
      return 'cbb';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    case 'baseball':
      return 'baseball';
    default: {
      const never: never = sport;
      return never;
    }
  }
}

export function sportTabLabel(tab: SportTab): string {
  return SPORT_TAB_LABELS[tab];
}

/** The league name; the same string as the short label. */
export function sportTabName(tab: SportTab): string {
  return SPORT_TAB_NAMES[tab];
}

/**
 * All, then each sport that has at least one game on today's board (finals included).
 * A sport with nothing today gets no tab. That is the off-season rule.
 */
export function visibleTabs(games: readonly GameView[], now: number): SportTab[] {
  const have = new Set<SportTab>();
  for (const g of games) {
    if (showsOnBoard(g, now)) have.add(tabFor(g));
  }
  return ['all', ...ORDER.filter((t) => have.has(t))];
}

export type LeagueTab = Exclude<SportTab, 'all'>;

/**
 * League order on Home's league chips and sections (approved Blitz design, ez-009): pro football,
 * pro basketball, baseball, hockey, then college football, college basketball and soccer.
 */
export const LEAGUE_ORDER: readonly LeagueTab[] = [
  'pfb',
  'pbb',
  'baseball',
  'hockey',
  'cfb',
  'cbb',
  'soccer',
];

/** Favorite-sport and extra-scoreboard ids that have a league on Home. Other rows have none yet. */
const FOLLOW_TAB: Readonly<Record<string, LeagueTab>> = {
  college_football: 'cfb',
  pro_football: 'pfb',
  college_basketball: 'cbb',
  pro_basketball: 'pbb',
  hockey: 'hockey',
  soccer: 'soccer',
  baseball: 'baseball',
};

/**
 * Leagues the user follows: every favorite sport that has a league on Home and every extra
 * scoreboard they added. With no favorite sports the ESPN adapter polls every supported board;
 * once sports are picked only theirs are polled. A followed league with no games today is
 * off-season, not gone.
 */
export function followedTabs(
  favoriteSports: readonly string[],
  boards: readonly { sport: string }[],
): LeagueTab[] {
  const have = new Set<LeagueTab>(favoriteSports.length === 0 ? LEAGUE_ORDER : []);
  for (const id of [...favoriteSports, ...boards.map((b) => b.sport)]) {
    const tab = FOLLOW_TAB[id];
    if (tab) have.add(tab);
  }
  return LEAGUE_ORDER.filter((t) => have.has(t));
}

/** The league name the game's feed sent (ESPN sends one with every board), or null. */
function feedLeague(g: GameView): string | null {
  const name = g.league?.trim();
  return name ? name : null;
}

/**
 * A league's name on Home: the name the feed sent with that league's games when they agree on
 * one, else the fallback (`LEAGUE_FALLBACK_NAMES`). An off-season league has no games, so it
 * always gets the fallback.
 */
export function leagueName(tab: LeagueTab, games: readonly GameView[]): string {
  const names = new Set<string>();
  for (const g of games) {
    if (tabFor(g) !== tab) continue;
    const name = feedLeague(g);
    if (name) names.add(name);
  }
  const [only] = names;
  return names.size === 1 && only ? only : LEAGUE_FALLBACK_NAMES[tab];
}

/** One game's league name: its feed's, else the fallback for its sport. */
export function gameLeagueName(g: GameView): string {
  const tab = tabFor(g) as LeagueTab;
  return feedLeague(g) ?? LEAGUE_FALLBACK_NAMES[tab];
}

/** The league name under a feed nickname; none when it would repeat the title. */
export function leagueSub(tab: LeagueTab, name: string): string | undefined {
  const sub = SPORT_TAB_NAMES[tab];
  return sub === name ? undefined : sub;
}

export interface LeagueChip {
  tab: SportTab;
  /** The chip's text: "All" or the league's name (`leagueName`). */
  label: string;
  /** Games on today's board (finals included). */
  count: number;
  /** Games in play. */
  live: number;
  /** Followed, but no games today: the chip reads "off" and the league shows as a strip. */
  off: boolean;
}

/**
 * Home's league chips: All, then each league in `LEAGUE_ORDER` with a game today, and each
 * followed league without one (off-season). Leagues nobody follows and nobody plays stay out.
 */
export function leagueChips(
  games: readonly GameView[],
  now: number,
  followed: readonly SportTab[],
  isLive: (g: GameView) => boolean,
): LeagueChip[] {
  const today = games.filter((g) => showsOnBoard(g, now));
  const chips: LeagueChip[] = [
    {
      tab: 'all',
      label: SPORT_TAB_LABELS.all,
      count: today.length,
      live: today.filter(isLive).length,
      off: false,
    },
  ];
  for (const tab of LEAGUE_ORDER) {
    const mine = today.filter((g) => tabFor(g) === tab);
    const label = leagueName(tab, mine);
    if (mine.length)
      chips.push({ tab, label, count: mine.length, live: mine.filter(isLive).length, off: false });
    else if (followed.includes(tab)) chips.push({ tab, label, count: 0, live: 0, off: true });
  }
  return chips;
}

/** Followed leagues with no games on today's board. */
export function offSeasonTabs(
  games: readonly GameView[],
  now: number,
  followed: readonly SportTab[],
): LeagueTab[] {
  const have = new Set(games.filter((g) => showsOnBoard(g, now)).map(tabFor));
  return LEAGUE_ORDER.filter((t) => followed.includes(t) && !have.has(t));
}
