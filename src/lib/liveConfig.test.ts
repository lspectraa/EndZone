import { describe, expect, it } from 'vitest';
import {
  CHANNEL_SCHEDULE_SOURCE,
  GAME_LIST_CAP,
  LIVE_SECTION_ORDER,
  LOGO_TONE,
  MISSED_COLLAPSED_BY_DEFAULT,
  SPORT_TAB_LABELS,
  STATUS_CHIP_FILTERS_HERO,
  WATCH_LATER_AUTO_ADD,
  WORTH_A_LOOK_MAX,
} from './liveConfig';

describe('live page flags', () => {
  it('defaults match the v8 mockup', () => {
    expect(LIVE_SECTION_ORDER).toEqual([
      'multiview',
      'worth',
      'teams',
      'today',
      'clips',
      'missed',
      'games',
      'channels',
    ]);
    expect(MISSED_COLLAPSED_BY_DEFAULT).toEqual({ desktop: true, phone: true });
    expect(STATUS_CHIP_FILTERS_HERO).toBe(false);
    expect(CHANNEL_SCHEDULE_SOURCE).toBe('games_feed');
    expect(GAME_LIST_CAP).toEqual({
      enabled: true,
      desktopCards: 9,
      desktopRows: 9,
      phoneCards: 4,
      phoneRows: 6,
    });
    expect(SPORT_TAB_LABELS.cfb).toBe('NCAA Football');
    expect(SPORT_TAB_LABELS.soccer).toBe('Premier League');
    expect(WORTH_A_LOOK_MAX).toBe(3);
    expect(WATCH_LATER_AUTO_ADD).toBe(true);
    expect(LOGO_TONE).toEqual({ light: 0.62, dark: 0.4 });
  });
});
