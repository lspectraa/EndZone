import type { IconName } from '../parts';

export type Tab = 'home' | 'multiview' | 'news';

/** A tab in a sentence: "Back to Live". */
export const TAB_NAME: Record<Tab, string> = { home: 'Live', multiview: 'multiview', news: 'News' };

/** The three tabs, at the bottom and on the landscape rail (ez-033). See docs/adr/ADR-012-android.md. */
export const NAV: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Live', icon: 'live' },
  { id: 'multiview', label: 'Multiview', icon: 'grid' },
  { id: 'news', label: 'News', icon: 'list' },
];
