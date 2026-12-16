/** Live page product calls (open with Spectra). Mockup defaults. Flip here only. */
export type LiveSectionId = 'multiview' | 'channels' | 'worth' | 'teams' | 'missed' | 'games';

/** Order under the hero. (a) Worth a look above Your teams = mockup. Swap entries to flip. (f) section order. */
export const LIVE_SECTION_ORDER: readonly LiveSectionId[] = [
  'multiview',
  'channels',
  'worth',
  'teams',
  'missed',
  'games',
];

/** (b) What you missed starts collapsed. A saved toggle still wins. */
export const MISSED_COLLAPSED_BY_DEFAULT = { desktop: true, phone: true } as const;

/** (c) false = the status chip never changes the hero (mockup). Sport and conference still do. */
export const STATUS_CHIP_FILTERS_HERO = false;

/** (d) Channel Live/Next rows: derived from today's games feed, or off (rows hidden). */
export const CHANNEL_SCHEDULE_SOURCE: 'games_feed' | 'off' = 'games_feed';

/** (e) Capped game groups with "Show N more". */
export const GAME_LIST_CAP = {
  enabled: true,
  desktopCards: 9,
  desktopRows: 9,
  phoneCards: 4,
  phoneRows: 6,
} as const;

/** (g) Sport tab labels: generic on purpose (AGENTS.md: no league slugs in code). */
export const SPORT_TAB_LABELS = {
  all: 'All',
  cfb: 'CFB',
  pfb: 'Pro FB',
  cbb: 'CBB',
  pbb: 'Pro BB',
  hockey: 'Hockey',
  soccer: 'Soccer',
  baseball: 'Baseball',
} as const;

/**
 * League names on Home's league chips and sections, and in the dock and Director lines, when the
 * feed sends none (CFBD, the demo slate, a league with no games today). The feed's own short name
 * (`GameView.league`, from the ESPN scoreboard) wins. Real names here are Spectra's approved
 * override of the generic-names rule for the Blitz league chips (2026-12-15).
 */
export const LEAGUE_FALLBACK_NAMES = {
  cfb: 'CFB',
  pfb: 'NFL',
  cbb: 'CBB',
  pbb: 'NBA',
  hockey: 'NHL',
  soccer: 'Soccer',
  baseball: 'MLB',
} as const;

/** The long generic name under a league name on Home (Blitz ez-009). */
export const SPORT_TAB_NAMES = {
  all: 'All sports',
  cfb: 'College football',
  pfb: 'Pro football',
  cbb: 'College basketball',
  pbb: 'Pro basketball',
  hockey: 'Hockey',
  soccer: 'Soccer',
  baseball: 'Baseball',
} as const;

export const WORTH_A_LOOK_MAX = 3;

/** (h) Offer "Add at kickoff" next to "Remind me". */
export const WATCH_LATER_AUTO_ADD = true;

/** Opaque-pixel luminance cutoffs from the v8 logo recipe. */
export const LOGO_TONE = { light: 0.62, dark: 0.4 } as const;
