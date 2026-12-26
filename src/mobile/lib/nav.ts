import type { IconName } from '../parts';

/** Live and Multiview are one page (ez-040): the games on screen, and under them every other game. */
export type Tab = 'multiview' | 'news';

/** The tabs, at the bottom and on the landscape rail. */
export const NAV: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'multiview', label: 'Multiview', icon: 'grid' },
  { id: 'news', label: 'News', icon: 'list' },
];
