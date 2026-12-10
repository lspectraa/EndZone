import type { GameView } from '../types';
import { showsOnBoard } from './boards';
import { SPORT_TAB_LABELS } from './liveConfig';

/** Sport chips on the Live page. `cbb` and `soccer` stay hidden until those games exist. */
export type SportTab = 'all' | 'cfb' | 'pfb' | 'cbb' | 'pbb' | 'hockey' | 'soccer' | 'baseball';

const ORDER: readonly SportTab[] = ['cfb', 'pfb', 'cbb', 'pbb', 'hockey', 'soccer', 'baseball'];

/** Which chip a game belongs on. A new sport has to be added here (the `never` check). */
export function tabFor(g: GameView): SportTab {
  switch (g.sport) {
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
      const never: never = g.sport;
      return never;
    }
  }
}

export function sportTabLabel(tab: SportTab): string {
  return SPORT_TAB_LABELS[tab];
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
