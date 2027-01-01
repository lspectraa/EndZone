import type { SectionId } from '../../components/settings/parts';

/**
 * The phone's Settings (ez-033): six groups, over the desktop's own sections and the phone's pages.
 * A group with more than one page shows them as one rail of chips.
 */
export type SettingsPage =
  | 'sources'
  | 'look'
  | 'fav'
  | 'news'
  | 'data'
  | 'bb'
  | 'time'
  | 'director'
  | 'dir'
  | 'mult'
  | 'phone'
  | 'delay'
  | 'alerts'
  | 'about'
  | 'diag';

export interface SettingsGroup {
  n: string;
  title: string;
  /** What is in it, on its row. Notifications and About show how they stand instead. */
  hint: string;
  /** The first one opens. */
  pages: readonly [SettingsPage, ...SettingsPage[]];
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { n: '01', title: 'General', hint: 'Appearance, favorites, news', pages: ['look', 'fav', 'news'] },
  { n: '02', title: 'Live & Scores', hint: 'Data, baseball, timing', pages: ['data', 'bb', 'time'] },
  { n: '03', title: 'Multiview', hint: 'Layout, director, multipliers', pages: ['director', 'mult'] },
  { n: '04', title: 'Playback', hint: 'Phone, stream delay', pages: ['phone', 'delay'] },
  { n: '05', title: 'Notifications', hint: 'Playback', pages: ['alerts'] },
  { n: '06', title: 'About', hint: 'Version, diagnostics', pages: ['about', 'diag'] },
];

/** A page's name on its chip, or in the head when it is not in a group. */
export const PAGE_NAME: Record<SettingsPage, string> = {
  sources: 'Sources',
  look: 'Appearance',
  fav: 'Favorites',
  news: 'News & clips',
  data: 'Data',
  bb: 'Baseball',
  time: 'Timing',
  director: 'Multiview',
  dir: 'Director',
  mult: 'Multipliers',
  phone: 'Phone',
  delay: 'Stream delay',
  alerts: 'Notifications',
  about: 'About',
  diag: 'Diagnostics',
};

/** The pages that are one of the desktop's sections. The others are the phone's own. */
export const PAGE_SECTION: Partial<Record<SettingsPage, SectionId>> = {
  sources: 'src',
  fav: 'fav',
  news: 'news',
  data: 'data',
  bb: 'bb',
  time: 'time',
  dir: 'dir',
  mult: 'mult',
  delay: 'delay',
  diag: 'diag',
};

/** A link inside a shared section leads to the phone's page for it. */
export function pageOfSection(section: SectionId): SettingsPage {
  if (section === 'src') return 'sources';
  if (section === 'brk') return 'look';
  if (section === 'upd') return 'about';
  return section;
}

export function groupOf(page: SettingsPage): SettingsGroup | undefined {
  return SETTINGS_GROUPS.find((g) => g.pages.includes(page));
}

/** The page Back goes to, or null for the list: the director's other settings open from Multiview. */
export function pageAbove(page: SettingsPage): SettingsPage | null {
  return page === 'dir' ? 'director' : null;
}

/** A preview link's `page=`. The names from before the groups still work. */
export function settingsPage(name: string | null): SettingsPage | null {
  if (name === 'brk' || name === 'upd') return pageOfSection(name);
  return name != null && name in PAGE_NAME ? (name as SettingsPage) : null;
}
