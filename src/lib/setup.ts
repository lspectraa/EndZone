/**
 * First-run setup (Blitz ez-007, approved 2026-12-15): the nine steps, which of them can be
 * skipped, when setup opens by itself, and the plain lines its last step sums up. The screen
 * itself is `components/Setup.tsx`.
 */
import type { Settings } from '../types';
import { FAVORITE_SPORTS } from './favorites';
import { LEAGUE_FALLBACK_NAMES } from './liveConfig';
import { LEAGUE_ORDER, type LeagueTab } from './sportTabs';
import { layoutInfo, type NamedLayout } from './slots';

export type SetupStepId =
  'welcome' | 'data' | 'sports' | 'teams' | 'streams' | 'layout' | 'news' | 'controller' | 'done';

export interface SetupStep {
  id: SetupStepId;
  /** The step list's name. */
  name: string;
  /** The step's heading. */
  title: string;
  /** Where the same choice lives in Settings ("Settings › Data"), or a plain note. */
  later: string | null;
}

export const SETUP_STEPS: readonly SetupStep[] = [
  { id: 'welcome', name: 'Welcome', title: 'Welcome to EndZone', later: null },
  { id: 'data', name: 'Score data', title: 'Where do scores come from?', later: 'Settings › Data' },
  { id: 'sports', name: 'Sports', title: 'Which sports do you follow?', later: 'Settings › Favorites' },
  { id: 'teams', name: 'Teams', title: 'Star your teams', later: 'Settings › Favorites' },
  { id: 'streams', name: 'Streams', title: 'Add a stream source', later: 'Settings › Sources' },
  {
    id: 'layout',
    name: 'Layout',
    title: 'How should the multiview behave?',
    later: 'Settings › Director · Dock › Layout',
  },
  { id: 'news', name: 'News', title: 'Headlines and clips', later: 'Settings › News & clips' },
  {
    id: 'controller',
    name: 'Controller',
    title: 'Your controller is ready',
    later: 'No setting: works everywhere',
  },
  { id: 'done', name: 'All set', title: 'You’re all set', later: null },
];

export const SETUP_LAST = SETUP_STEPS.length;

/** Steps 2–8 can be skipped: Next works without a choice. Welcome and All set are not choices. */
export function isSkippableStep(step: number): boolean {
  return step >= 2 && step <= SETUP_LAST - 1;
}

/** A step number kept inside 1–9. */
export function clampStep(step: number): number {
  return Math.min(SETUP_LAST, Math.max(1, Math.round(step)));
}

/** "Step 3 of 9 · Sports". */
export function stepEyebrow(step: number): string {
  const s = SETUP_STEPS[clampStep(step) - 1]!;
  return `Step ${clampStep(step)} of ${SETUP_LAST} · ${s.name}`;
}

/** "03 / 09". */
export function stepCount(step: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(clampStep(step))} / ${pad(SETUP_LAST)}`;
}

/**
 * Setup opens by itself on a first run: no settings were ever saved (`setupDone` is false only
 * then) and there are no sources. Someone who already added a source is not new.
 */
export function shouldAutoRunSetup(settings: Pick<Settings, 'setupDone'>, sourceCount: number): boolean {
  return !settings.setupDone && sourceCount === 0;
}

/**
 * Sports the scoreboard does not fully cover yet: setup's Sports step tags them "Limited". They
 * can be followed for teams and news, but their games may not show scores.
 */
export const LIMITED_SPORTS: ReadonlySet<string> = new Set([
  'womens_college_basketball',
  'womens_pro_basketball',
  'college_hockey',
  'college_baseball',
  'softball',
  'womens_soccer',
]);

export const LIMITED_CAPTION =
  'Limited: the scoreboard doesn’t fully cover this sport yet. You can follow it for teams and news, but its games may not show scores.';

/** Favorite-sport ids that have a league on Home, and that league. */
const SPORT_LEAGUE: Readonly<Record<string, LeagueTab>> = {
  college_football: 'cfb',
  pro_football: 'pfb',
  college_basketball: 'cbb',
  pro_basketball: 'pbb',
  hockey: 'hockey',
  baseball: 'baseball',
  soccer: 'soccer',
};

/** The short league tag beside a sport in setup ("NFL"); none for a Limited sport. */
export function sportTag(sportId: string): string | null {
  const tab = SPORT_LEAGUE[sportId];
  return tab ? LEAGUE_FALLBACK_NAMES[tab] : null;
}

/**
 * "Your Live page will show": ★ Your teams, then each picked sport's league in Home's league
 * order. With no sport picked the ESPN adapter polls its college football board, so that one
 * shows; once sports are picked, only theirs are polled.
 */
export function livePreview(favoriteSports: readonly string[]): string[] {
  const tabs = new Set<LeagueTab>();
  for (const id of favoriteSports) {
    const tab = SPORT_LEAGUE[id];
    if (tab) tabs.add(tab);
  }
  if (favoriteSports.length === 0) tabs.add('cfb');
  return ['★ Your teams', ...LEAGUE_ORDER.filter((t) => tabs.has(t)).map((t) => LEAGUE_FALLBACK_NAMES[t])];
}

/** Every sport setup lists, in the favorites order (all of `FAVORITE_SPORTS`). */
export const SETUP_SPORTS = FAVORITE_SPORTS;

export interface SetupSummary {
  key: 'scores' | 'sports' | 'teams' | 'streams' | 'layout' | 'news';
  label: string;
  value: string;
  later: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The All set step's six cards. */
export function setupSummary(o: {
  settings: Settings;
  sources: number;
  layout: NamedLayout | null;
  directorOn: boolean;
}): SetupSummary[] {
  const s = o.settings;
  const scores = { demo: 'Demo slate', espn: 'ESPN site API' }[s.dataAdapter];
  const feedsOn = s.newsFeeds.filter((f) => f.enabled).length;
  return [
    { key: 'scores', label: 'Scores', value: scores, later: 'Settings › Data' },
    {
      key: 'sports',
      label: 'Sports',
      value: s.favoriteSports.length ? `${s.favoriteSports.length} followed` : 'College football',
      later: 'Settings › Favorites',
    },
    {
      key: 'teams',
      label: 'Teams',
      value: s.favoriteTeams.length ? `${s.favoriteTeams.length} starred` : 'None yet',
      later: 'Settings › Favorites',
    },
    {
      key: 'streams',
      label: 'Streams',
      value: o.sources ? plural(o.sources, 'stream') : 'None yet',
      later: 'Settings › Sources',
    },
    {
      key: 'layout',
      label: 'Layout',
      value: `${o.layout ? layoutInfo(o.layout).label : 'Auto'} · Director ${o.directorOn ? 'on' : 'off'}`,
      later: 'Settings › Director',
    },
    {
      key: 'news',
      label: 'News',
      value: `${feedsOn} of ${plural(s.newsFeeds.length, 'feed')} on`,
      later: 'Settings › News & clips',
    },
  ];
}
