import { vi } from 'vitest';
import type { Bridge } from '../bridge';
import { DEFAULT_SETTINGS } from '../bridge';
import { demoCards, type CardMoment } from '../bridge/demoCard';
import type {
  BaseballView,
  DayResult,
  DaySummary,
  FeatureBreakdown,
  GameView,
  Moment,
  Settings,
  SlotsView,
  SourcesState,
  TileBreakView,
  TileView,
  UiSnapshot,
} from '../types';

// Fictional placeholder data only.

/** A FeatureScore that is all situation (no multipliers or bonuses). */
export function breakdown(total: number, over: Partial<FeatureBreakdown> = {}): FeatureBreakdown {
  return {
    situation: total,
    sportWeight: 1,
    playoff: 1,
    liveness: 1,
    content: 1,
    userTeam: 0,
    userSport: 0,
    anticipation: 0,
    swing: 0,
    upsetRanked: 0,
    highImplication: 0,
    total,
    ...over,
  };
}

const team = (abbr: string, name: string, color: string, rank: number | null = null) => ({
  id: abbr.toLowerCase(),
  abbr,
  name,
  color,
  rank,
});

export function game(id: string, over: Partial<GameView> = {}): GameView {
  return {
    id,
    away: team('CWT', 'Coldwater Tech', '#36b3a8', 9),
    home: team('IWS', 'Ironwood State', '#c9473f'),
    awayScore: 17,
    homeScore: 20,
    status: 'in_progress',
    period: 4,
    clockSecs: 131,
    clockLabel: 'Q4 2:11',
    situationLabel: '1st & Goal · IWS 4',
    possession: 'away',
    homeWp: 0.35,
    redZone: true,
    breakState: 'live',
    ...over,
  };
}

/** A row of the Moments timeline (ez-056): the home side of `game()` takes the lead. */
export function moment(id: number, over: Partial<Moment> = {}): Moment {
  return {
    id,
    gameId: 'g1',
    at: 1_000_000 + id * 60_000,
    sport: 'college_football',
    matchup: 'CWT–IWS',
    label: 'Go-ahead touchdown',
    team: 'IWS',
    clock: 'Q4 2:30',
    score: [17, 20],
    tier: 2,
    ...over,
  };
}

/** A result of the end-of-day summary (ez-065): the home side of `game()` won. */
export function dayResult(gameId: string, over: Partial<DayResult> = {}): DayResult {
  return {
    gameId,
    sport: 'college_football',
    sides: [
      { name: 'Ironwood State', score: 20 },
      { name: 'Coldwater Tech', rank: 9, score: 17 },
    ],
    won: true,
    ...over,
  };
}

export function daySummary(over: Partial<DaySummary> = {}): DaySummary {
  return {
    at: 1_000_000,
    finals: 12,
    swings: [dayResult('g1', { low: { down: 14, clock: 'Q3 2:00', winPct: 6 } })],
    upsets: [dayResult('g1', { pregamePct: 22 })],
    favorites: [],
    ...over,
  };
}

export const diamond = (over: Partial<BaseballView> = {}): BaseballView => ({
  half: 'bottom',
  outs: 1,
  balls: 2,
  strikes: 1,
  onFirst: false,
  onSecond: true,
  onThird: true,
  awayHits: 6,
  homeHits: 8,
  awayErrors: 0,
  homeErrors: 1,
  ...over,
});

/** A fictional baseball game: Ember Ridge at Lakeshire, bottom of the 8th, runners on 2nd & 3rd. */
export function baseballGame(
  id: string,
  over: Partial<GameView> = {},
  bb: Partial<BaseballView> = {},
): GameView {
  return game(id, {
    sport: 'baseball',
    away: team('ERU', 'Ember Ridge', '#e05a7a'),
    home: team('LKS', 'Lakeshire', '#5aa0e0'),
    awayScore: 3,
    homeScore: 2,
    period: 8,
    clockSecs: 0,
    clockLabel: 'Bot 8th',
    situationLabel: '1 out · 2-1 · runners on 2nd & 3rd',
    possession: 'home',
    homeWp: 0.44,
    redZone: false,
    scoringPosition: true,
    baseball: diamond(bb),
    ...over,
  });
}

/** The preview's made-up UFC card at one moment (`?mma=<moment>`): UFC 900, ten bouts. */
export const ufcCard = (moment: CardMoment, over: Partial<GameView> = {}, now = 1_000_000): GameView => ({
  ...demoCards(moment, now, false)[0],
  ...over,
});

/** The preview's PFL card: four bouts, one opponent not announced, five hours ahead. */
export const pflCard = (now = 1_000_000): GameView => demoCards('soon', now, false)[1];

export const liveBrk: TileBreakView = {
  state: 'live',
  since: 0,
  confidence: 1,
  cause: null,
  evidence: '',
  chip: '',
  countdown: null,
  countdownMs: null,
  muted: false,
  halftime: false,
  mode: 'data_and_scorebug',
  backFlash: null,
};

export function tile(index: number, gameId: string, over: Partial<TileView> = {}): TileView {
  return {
    index,
    gameId,
    featured: false,
    audible: false,
    pinned: false,
    redZone: false,
    brk: liveBrk,
    source: { label: 'Demo', typeLabel: 'Demo graphics', detail: '', kind: { kind: 'demo' } },
    detection: 'data_and_scorebug',
    delayMs: 6000,
    matchedBy: 'schedule',
    ...over,
  };
}

export function snapshot(over: Partial<UiSnapshot> = {}): UiSnapshot {
  const g2 = game('g2', {
    away: team('ERU', 'Ember Ridge', '#e05a7a', 6),
    home: team('LKS', 'Lakeshire', '#5aa0e0'),
    awayScore: 10,
    homeScore: 17,
    period: 3,
    clockLabel: 'Q3 8:15',
    situationLabel: '3rd & 2 · ERU 41',
    possession: 'home',
    homeWp: 0.59,
    redZone: false,
  });
  const g3 = game('g3', {
    away: team('SAM', 'Saltmarsh A&M', '#8a6fe0'),
    home: team('HPU', 'Harbor Point', '#e07a3f'),
    awayScore: 10,
    homeScore: 14,
    period: 2,
    clockLabel: 'Q2 4:39',
    situationLabel: '1st & 10 · HPU 25',
    redZone: false,
    breakState: 'break',
  });
  const g4 = game('g4', {
    away: team('GBU', 'Granite Bluff', '#3f7fe0'),
    home: team('MVU', 'Marrow Valley', '#e0a43f', 14),
    breakState: 'likely_break',
    redZone: false,
  });
  return {
    now: 1_000_000,
    mode: 'demo',
    games: [game('g1'), g2, g3, g4],
    tiles: [
      tile(0, 'g1', { featured: true, audible: true, redZone: true }),
      tile(1, 'g2'),
      tile(2, 'g3', {
        brk: {
          ...liveBrk,
          state: 'break',
          muted: true,
          confidence: 0.94,
          cause: 'kickoff',
          evidence: '94% sure · scorebug gone 3/3 · no snap 47s',
          countdown: 'Back in ~2:00',
          countdownMs: 120000,
        },
      }),
      tile(3, 'g4', {
        brk: {
          ...liveBrk,
          state: 'likely_break',
          confidence: 0.53,
          cause: 'kickoff',
          chip: 'Likely break · kickoff · no snap 12s',
        },
      }),
    ],
    featured: 0,
    pinned: null,
    directorOn: true,
    audioFollow: true,
    audioTile: 0,
    caption: {
      reason: 'two_minute_drill',
      reasonLabel: 'Two-minute drill',
      kicker: "Why we're here",
      headline: 'CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left',
      context: 'One score decides it',
      content: 'live_gameplay',
      reasonText: 'Live — CWT two-minute drill',
    },
    dwell: {
      onAirMs: 42000,
      barrier: 22,
      free: false,
      pressurePermille: 300,
      label: 'On air 0:42 · a cut needs +22',
    },
    scores: [
      {
        tile: 0,
        gameId: 'g1',
        matchup: 'CWT–IWS',
        score: 112.5,
        reason: 'two_minute_drill',
        reasonText: 'Live — CWT two-minute drill',
        content: 'live_gameplay',
        anticipation: false,
        garbage: false,
        excluded: false,
        breakState: 'live',
        breakdown: breakdown(112.5),
      },
      {
        tile: 1,
        gameId: 'g2',
        matchup: 'ERU–LKS',
        score: 70,
        reason: 'upset',
        reasonText: 'Highlight — ERU upset in progress',
        content: 'highlight_or_replay',
        anticipation: true,
        garbage: false,
        excluded: false,
        breakState: 'live',
        breakdown: breakdown(70),
      },
      {
        tile: 2,
        gameId: 'g3',
        matchup: 'SAM–HPU',
        score: 12,
        reason: 'close_late',
        reasonText: 'Live feed — SAM–HPU close and late',
        content: 'unknown',
        anticipation: false,
        garbage: false,
        excluded: true,
        breakState: 'break',
        breakdown: breakdown(12),
      },
    ],
    toasts: [],
    news: [
      {
        id: 'n1',
        source: 'placeholder',
        builtin: false,
        headline: 'Ember Ridge’s walk-on QB has three total TDs',
        at: 640_000,
        image: null,
        sport: null,
        teams: [],
        gameId: null,
        yourTeam: false,
        onTile: null,
        alsoIn: 0,
      },
    ],
    clips: [
      {
        id: 'c1',
        title: 'ERU 61-yd catch-and-run',
        durationSecs: 38,
        gameId: 'g2',
        channel: 'Placeholder channel',
        videoId: null,
        url: null,
        at: 0,
      },
    ],
    ...over,
  };
}

/**
 * A core slot view (`snap.slots`) as the engine would send it: `scores` are the slot scores per
 * tile, `order` the tiles on screen. Timings are the core defaults (director/config.rs).
 */
export function slotsView(scores: number[], order: number[], over: Partial<SlotsView> = {}): SlotsView {
  return {
    capacity: 4,
    margin: 12,
    protectMs: 20_000,
    breakGraceMs: 180_000,
    returnGraceMs: 30_000,
    removeMs: 300_000,
    order,
    pins: [],
    last: null,
    candidates: scores.map((score, tile) => ({ tile, score, phase: 'live', since: 0, keptFinal: false })),
    cutLine: null,
    next: null,
    guards: {},
    ...over,
  };
}

export function mockBridge(snap: UiSnapshot = snapshot(), settings: Settings = DEFAULT_SETTINGS): Bridge {
  const sources: SourcesState = { sources: [], tiles: [] };
  const b = {
    kind: 'static' as const,
    subscribe: vi.fn((cb: (s: UiSnapshot) => void) => {
      cb(snap);
      return () => undefined;
    }),
    command: vi.fn(async () => ({ ok: true, message: null })),
    getSettings: vi.fn(async () => settings),
    saveSettings: vi.fn(async (p: Partial<Settings>) => ({ ...settings, ...p })),
    setSecret: vi.fn(async () => ({ ...settings, youtubeKeyHint: 'set (…abcd)' })),
    retryData: vi.fn(async () => undefined),
    listSources: vi.fn(async () => sources),
    readManifest: vi.fn(),
    addAddonStream: vi.fn(),
    detectSource: vi.fn(),
    saveSource: vi.fn(async () => sources),
    editSource: vi.fn(async () => sources),
    removeSourceEntry: vi.fn(async () => sources),
    undoRemoveSource: vi.fn(async () => sources),
    listChannels: vi.fn(async () => []),
    checkSource: vi.fn(async () => sources),
    refreshSource: vi.fn(async () => sources),
    findStreams: vi.fn(async () => []),
    testStream: vi.fn(async () => ({ ok: true, reason: 'Answers with an HLS playlist.', nextStep: '' })),
    pinStream: vi.fn(async () => sources),
    addonDetails: vi.fn(),
    removeSource: vi.fn(async () => sources),
    assignSource: vi.fn(),
    watchGame: vi.fn(async () => 0),
    listLinearChannels: vi.fn(async () => []),
    watchChannel: vi.fn(async () => 0),
    tryMirror: vi.fn(async () => sources),
    findAnother: vi.fn(async () => 0),
    teamCatalog: vi.fn(async () => []),
    getNews: vi.fn(async () => ({
      items: [],
      rev: 0,
      counts: { stories: 0, feedsOn: 0, forYourTeams: 0 },
      updatedAt: null,
      failing: 0,
      stale: false,
    })),
    getFeeds: vi.fn(async () => []),
    checkFeed: vi.fn(async () => ({
      kind: 'rss',
      title: '',
      items: 0,
      newestAt: null,
      withImages: 0,
      withoutLink: 0,
      inferredSport: null,
      preview: [],
      alternates: [],
    })),
    getClipSources: vi.fn(async () => []),
    checkClipSource: vi.fn(async () => ({
      id: 'PLfictional-new',
      title: 'Placeholder highlights',
      clips: 3,
      problem: null,
    })),
    refreshNews: vi.fn(async () => undefined),
    openNews: vi.fn(async () => undefined),
    gameDetail: vi.fn(async () => null),
    openExternal: vi.fn(async () => undefined),
    openProviderWindow: vi.fn(async () => undefined),
  };
  return b as unknown as Bridge;
}
