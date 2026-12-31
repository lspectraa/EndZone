/** Live page product calls (open with Spectra). Mockup defaults. Flip here only. */
export type LiveSectionId =
  'multiview' | 'channels' | 'headlines' | 'teams' | 'today' | 'clips' | 'missed' | 'games';

/**
 * Order under the hero. The first three are the locked board's (ez-067). What is on the multiview comes
 * after them, since the side panel's On the grid already says it. Channels sit last. Swap entries to flip.
 */
export const LIVE_SECTION_ORDER: readonly LiveSectionId[] = [
  'teams',
  'today',
  'headlines',
  'multiview',
  'clips',
  'missed',
  'games',
  'channels',
];

/** The sections drawn with the page. The rest are under the window and come right after it (ez-039). */
export const LIVE_SECTIONS_FIRST = 3;

/** (b) What you missed starts collapsed. A saved toggle still wins. */
export const MISSED_COLLAPSED_BY_DEFAULT = { desktop: true, phone: true } as const;

/** (c) false = the status chip never changes the hero (mockup). Sport and conference still do. */
export const STATUS_CHIP_FILTERS_HERO = false;

/** (d) Channel Live/Next rows: derived from today's games feed, or off (rows hidden). */
export const CHANNEL_SCHEDULE_SOURCE: 'games_feed' | 'off' = 'games_feed';

/** The words on a channel card (ez-030). */
export const CHANNEL_CARD = {
  live: 'Live',
  next: 'Next',
  idle: 'Nothing live',
  noNext: 'No more today',
  /** The phone's one schedule line. */
  noneToday: 'Nothing listed today',
  unknown: 'Schedule not known',
  watch: 'Watch',
  finding: 'Finding a stream',
  multiview: 'Multiview',
  inGrid: 'In Grid',
  /** The card's menu. */
  add: 'Add to Multiview',
  remove: 'Remove from Multiview',
  /** Under the focused card while a controller is the input. */
  hints: ['A Watch', 'Hold A Options', 'R3 Pin'],
} as const;

/** (e) Capped game groups with "Show N more". */
export const GAME_LIST_CAP = {
  enabled: true,
  desktopCards: 9,
  desktopRows: 9,
  phoneCards: 4,
  phoneRows: 6,
} as const;

/** (g) Sport tab labels: the league each built-in board follows. MMA has two, UFC and PFL. */
export const SPORT_TAB_LABELS = {
  all: 'All',
  cfb: 'NCAA Football',
  pfb: 'NFL',
  cbb: "NCAA Men's Basketball",
  pbb: 'NBA',
  hockey: 'NHL',
  soccer: 'Premier League',
  baseball: 'MLB',
  mma: 'MMA',
} as const;

/** The same on the phone's one rail of chips, where the longest name takes most of a screen (ez-033). */
export const SPORT_TAB_SHORT = { ...SPORT_TAB_LABELS, cbb: "NCAA Men's BB" } as const;

/**
 * League names on Home's league chips and sections, and in the dock and Director lines, when the
 * feed sends none (the demo slate, a league with no games today). The feed's own short name
 * (`GameView.league`, from the ESPN scoreboard) wins. Real names here are Spectra's approved
 * override of the generic-names rule for the Blitz league chips (2026-12-15).
 */
export const LEAGUE_FALLBACK_NAMES = {
  cfb: 'NCAA Football',
  pfb: 'NFL',
  cbb: "NCAA Men's Basketball",
  pbb: 'NBA',
  hockey: 'NHL',
  soccer: 'Premier League',
  baseball: 'MLB',
  mma: 'MMA',
} as const;

/** The same leagues on the phone's narrow game cards, when the feed sends no name (ez-033). */
export const LEAGUE_SHORT_NAMES = {
  cfb: 'NCAAF',
  pfb: 'NFL',
  cbb: 'NCAAM',
  pbb: 'NBA',
  hockey: 'NHL',
  soccer: 'EPL',
  baseball: 'MLB',
  mma: 'MMA',
} as const;

/** The league name under a feed nickname on Home. Hidden when it would repeat the title. */
export const SPORT_TAB_NAMES = {
  all: 'All sports',
  cfb: 'NCAA Football',
  pfb: 'NFL',
  cbb: "NCAA Men's Basketball",
  pbb: 'NBA',
  hockey: 'NHL',
  soccer: 'Premier League',
  baseball: 'MLB',
  mma: 'UFC and PFL',
} as const;

/** The line over the phone's featured game (ez-033), by what that game is doing. */
export const HERO_KICKERS = {
  live: 'Game of the hour',
  later: 'Up next',
  final: 'Latest final',
} as const;

/** Recommended today (ez-021, `dayLists`): the section's name and the line beside it. */
export const RECOMMENDED_TODAY = {
  title: 'Recommended today',
  note: 'The best games on now and later today.',
  phoneNote: 'on now and later',
} as const;

/** The parts of the day, in the order they are listed. */
export const DAY_WINDOW_TITLES = {
  now: 'On now',
  morning: 'This morning',
  afternoon: 'This afternoon',
  evening: 'This evening',
  late: 'Late night',
  tbd: 'Time TBD',
} as const;
export type DayWindowId = keyof typeof DAY_WINDOW_TITLES;

/**
 * Local hour each part of the day starts. Late night runs past midnight to `morning`, which is
 * also when the core stops reading last night's boards (ez-024).
 */
export const DAY_WINDOW_STARTS = { morning: 6, afternoon: 12, evening: 17, late: 21 } as const;

/**
 * Most games in one Recommended today list (ez-052). All games has the rest. A list with more games
 * of favorite teams than this has all of those (ez-078).
 */
export const DAY_LIST_CAP = { desktop: 8, phone: 8 } as const;

/** (h) Offer "Add at game start" on a game that has not started (ez-020, `useAddAtStart`). */
export const WATCH_LATER_AUTO_ADD = true;

/** Opaque-pixel luminance cutoffs from the v8 logo recipe. */
export const LOGO_TONE = { light: 0.62, dark: 0.4 } as const;
