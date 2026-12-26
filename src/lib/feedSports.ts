import { SPORT_TAB_LABELS } from './liveConfig';
import type { SportTab } from './sportTabs';
import type { Sport } from '../types';

/** The sport a feed can be tagged with in Add feed and Manage feeds. Generic labels only. */
export const FEED_SPORT_CHOICES: { id: SportTab | 'any'; label: string; sport: Sport | null }[] = [
  { id: 'any', label: 'Any', sport: null },
  { id: 'cfb', label: SPORT_TAB_LABELS.cfb, sport: 'college_football' },
  { id: 'pfb', label: SPORT_TAB_LABELS.pfb, sport: 'pro_football' },
  { id: 'cbb', label: SPORT_TAB_LABELS.cbb, sport: 'college_basketball' },
  { id: 'pbb', label: SPORT_TAB_LABELS.pbb, sport: 'basketball' },
  { id: 'hockey', label: SPORT_TAB_LABELS.hockey, sport: 'hockey' },
  { id: 'soccer', label: SPORT_TAB_LABELS.soccer, sport: 'soccer' },
  { id: 'baseball', label: SPORT_TAB_LABELS.baseball, sport: 'baseball' },
  { id: 'mma', label: SPORT_TAB_LABELS.mma, sport: 'mma' },
];
