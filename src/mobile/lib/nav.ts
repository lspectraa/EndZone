import type { IconName } from '../parts';

export type Tab = 'home' | 'multiview' | 'news';

/** The three tabs, at the bottom and on the landscape rail (ez-033). */
export const NAV: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Live', icon: 'live' },
  { id: 'multiview', label: 'Multiview', icon: 'grid' },
  { id: 'news', label: 'News', icon: 'list' },
];
