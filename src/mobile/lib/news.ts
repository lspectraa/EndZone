import { dayGroup, type DayGroup } from '../../lib/newsFormat';
import type { SportTab } from '../../lib/sportTabs';
import type { NewsView, Sport } from '../../types';

/** The lists of the phone's News page, one chip each (ez-033). Feeds is the fourth chip and its own page. */
export type NewsList = 'top' | 'clips' | 'mine';

/** Whose stories. `user` is every feed that did not come with the app. */
export type NewsPublisher = 'all' | 'espn' | 'yahoo' | 'user';

/** What the phone News page shows. MobileApp keeps it, so it survives Feeds and the other tabs. */
export interface PhoneNewsFilters {
  list: NewsList;
  sport: SportTab;
  publisher: NewsPublisher;
  /** `any`, or a team id: a favourite, or one from the "Any team" list. */
  team: string;
}

/** The three questions of the Filters sheet, unanswered. */
export const NO_NEWS_FILTERS = {
  sport: 'all',
  publisher: 'all',
  team: 'any',
} as const satisfies Omit<PhoneNewsFilters, 'list'>;

export const NEWS_START: PhoneNewsFilters = { list: 'top', ...NO_NEWS_FILTERS };

/** The chips of the rail, and the publishers of the Filters sheet. */
export const NEWS_LISTS = {
  top: 'Top stories',
  clips: 'Clips',
  mine: 'My teams',
} as const satisfies Record<NewsList, string>;

export const NEWS_PUBLISHERS = {
  all: 'All',
  espn: 'ESPN',
  yahoo: 'Yahoo',
  user: 'Added by you',
} as const satisfies Record<NewsPublisher, string>;

/** The core's sport for a tab. Null is every sport. */
export function newsSport(tab: SportTab): Sport | null {
  switch (tab) {
    case 'all':
      return null;
    case 'cfb':
      return 'college_football';
    case 'pfb':
      return 'pro_football';
    case 'cbb':
      return 'college_basketball';
    case 'pbb':
      return 'basketball';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    case 'baseball':
      return 'baseball';
    case 'mma':
      return 'mma';
    default: {
      const never: never = tab;
      return never;
    }
  }
}

function publisherOf(source: string): NewsPublisher | null {
  const lower = source.toLowerCase();
  if (lower.includes('espn')) return 'espn';
  if (lower.includes('yahoo')) return 'yahoo';
  return null;
}

/** Does this story belong on the page as it is filtered? */
export function onNewsPage(item: NewsView, filters: PhoneNewsFilters): boolean {
  const { list, publisher, team } = filters;
  const sport = newsSport(filters.sport);
  if (sport && item.sport !== sport) return false;
  if (publisher === 'user' ? item.builtin : publisher !== 'all' && publisherOf(item.source) !== publisher)
    return false;
  if (list === 'mine' && !item.yourTeam) return false;
  return team === 'any' || item.teams.includes(team);
}

const DAYS: readonly DayGroup[] = ['Today', 'Yesterday', 'Earlier'];

/** Stories under the big one, before the clips. */
const LEAD_ROWS = 2;

export interface NewsLayout {
  /** The newest story, drawn big, and the ones under it. */
  lead: NewsView[];
  /** The rest by day, each with its name over it. */
  days: { name: DayGroup; items: NewsView[] }[];
}

/**
 * The page in reading order: the newest story, two more, the clips, then the days. Without clips
 * nothing parts the first day, so all of it is the lead and only the older days have a title.
 */
export function newsLayout(items: readonly NewsView[], now: number, clips: boolean): NewsLayout {
  const days = DAYS.map((name) => ({ name, items: items.filter((item) => dayGroup(now, item.at) === name) }));
  const order = days.flatMap((day) => day.items);
  const lead = clips
    ? order.slice(0, 1 + LEAD_ROWS)
    : (days.find((day) => day.items.length > 0)?.items ?? []);
  return {
    lead,
    days: days
      .map((day) => ({ ...day, items: day.items.filter((item) => !lead.includes(item)) }))
      .filter((day) => day.items.length > 0),
  };
}

/** How big the lead's headline is set. Real ones run from a few words to three lines. */
export function leadSize(headline: string): 'short' | 'mid' | 'long' {
  const { length } = headline;
  if (length <= 44) return 'short';
  return length <= 72 ? 'mid' : 'long';
}

/** The headline as it is set: a score stays on one line, where "12–7" would break after its dash. */
export function headlineText(headline: string): string {
  return headline.replace(/(\d)–(?=\d)/g, '$1\u2060–\u2060');
}
