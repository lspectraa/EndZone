import { PREVIEW_ROSTER } from '../lib/favorites';
import { FINAL_AUTO_CLOSE_MS } from '../lib/finals';
import { gameOff, localDay } from '../lib/format';
import { afterCursor, newestFirst } from '../lib/newsFormat';
import type {
  AddonInfo,
  BracketMatchup,
  BracketView,
  BracketSlot,
  BreakState,
  ChannelView,
  ClipSourceCheck,
  ClipSourceStatus,
  Command,
  CommandResult,
  DetectedKind,
  DisplayMode,
  EntryChange,
  FeedCheck,
  FeedStatusView,
  GameDetail,
  FoundStream,
  NewsCard,
  NewsItem,
  NewsPage,
  NewsQuery,
  RosterTeam,
  GameView,
  LinearChannel,
  SaveSourceRequest,
  Settings,
  SourcePreview,
  SourcesState,
  TestVerdict,
  TileBreakView,
  TileView,
  UiSnapshot,
  Sport,
} from '../types';
import { demoCards, demoCardScores } from './demoCard';
import { DEMO_FEATURED_TITLE, demoChampGames } from './demoChamps';
import { fictionalDetail } from './demoDetail';
import { demoMoments } from './demoMoments';
import { demoPlayoff } from './demoPlayoff';
import { demoPlayoffs, type DemoPlayoffs } from './demoPlayoffs';
import { DemoSources, detectDemo } from './demoSources';
import { demoWrap } from './demoWrap';
import { previewParams, type PreviewParams, type PreviewState } from './preview';
import { BridgeError, DEFAULT_SETTINGS, validateHttpUrl, type Bridge } from './types';
import { clampSettings } from '../lib/settingsControls';

export { previewParams } from './preview';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

const DEMO_NEWS: NewsItem[] = [
  {
    id: 'demo-1',
    feedId: 'placeholder',
    source: 'placeholder',
    builtin: false,
    headline: 'Ember Ridge’s walk-on QB has three total TDs in his first start',
    teaser: 'The placeholder feed says he threw two and ran one. No article text is stored.',
    author: 'Placeholder desk',
    categories: ['NCAA Football', 'Ember Ridge'],
    via: null,
    at: 1_700_000_000_000,
    atFromFeed: false,
    firstSeen: 1_700_000_000_000,
    url: null,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    alsoIn: [],
  },
];

/** Keep only keys the current settings shape knows. An old file can still carry a removed flag. */
function knownSettings(raw: unknown): Settings {
  const parsed = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const next: Settings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (Object.prototype.hasOwnProperty.call(parsed, key)) {
      (next as unknown as Record<string, unknown>)[key] = parsed[key];
    }
  }
  return clampSettings(next);
}
import { placeholderLogo } from '../lib/placeholderLogo';
import { MAX_DESKTOP_TILES } from '../lib/slots';
import {
  applySlots,
  initialSlotOverrides,
  isSlotCommand,
  nextBest,
  slotCommand,
  type SlotOverrides,
} from './browserSlots';

const DESKTOP_ONLY = 'Available in the desktop app (the browser preview runs the demo only).';
const SETTINGS_KEY = 'endzone.preview.settings';

/** Local, approximate overrides so controls respond in the browser preview. */
export interface Overrides {
  directorOn: boolean;
  frozenFeatured: number | null;
  pinned: number | null;
  /** Clicked tile. Featured, but not pinned. */
  chosen: number | null;
  /** Heard tile while the director is off. Null while the director is on. */
  audioTile: number | null;
  forcedLive: Set<number>;
  /** Tiles whose commercial detection the user turned off. */
  commercialsOff: Set<number>;
  hidden: Set<number>;
  /** Finals the user chose to keep watching (the engine's `close_hold`). */
  kept: Set<number>;
}

/**
 * One tile is heard: the audio tile. `main` is the featured game while the director is on, or a
 * game held by a pin. That game stays heard through a delay or a final only when it holds the
 * audio. A pin does not grant sound of its own. A commercial, a halftime or an intermission
 * still mutes it. R11: a final the user kept watching is heard when it holds the audio.
 */
export function audibleTile(
  t: Pick<TileView, 'index' | 'brk'>,
  audioTile: number | null,
  kept: boolean,
  main = false,
): boolean {
  const quiet = t.brk.state === 'break' || t.brk.state === 'halftime' || t.brk.state === 'intermission';
  const keptFinal = t.brk.state === 'final' && kept;
  return t.index === audioTile && (!t.brk.muted || keptFinal || (main && !quiet));
}

/** `removed`: tiles the user took off the phone's screens. The director leaves them alone. */
export function applyOverrides(
  s: UiSnapshot,
  o: Overrides,
  removed: ReadonlySet<number> = new Set(),
): UiSnapshot {
  let featured = o.chosen ?? s.featured;
  if (o.pinned != null) featured = o.pinned;
  else if (!o.directorOn && o.frozenFeatured != null) featured = o.frozenFeatured;
  // The director never features a game that's off (R7). Recorded frames already obey it;
  // this covers states forced by the capture switches. A pin yields the same way: a
  // commercial, a halftime or an intermission moves the picture, and play returning
  // takes it back (director/mod.rs pin_away).
  const off = (i: number | null) => {
    const st = s.tiles.find((t) => t.index === i)?.brk.state;
    return st != null && gameOff(st) && !o.forcedLive.has(i!);
  };
  if (o.directorOn && o.pinned != null && off(o.pinned)) {
    featured =
      s.tiles.find((t) => t.index !== o.pinned && !gameOff(t.brk.state) && !o.hidden.has(t.index))?.index ??
      o.pinned;
  } else if (o.directorOn && o.pinned == null && o.chosen == null && off(featured)) {
    featured = s.tiles.find((t) => !gameOff(t.brk.state) && !o.hidden.has(t.index))?.index ?? featured;
  }
  if (featured != null && removed.has(featured)) {
    const rest = s.tiles.filter((t) => !removed.has(t.index) && !o.hidden.has(t.index));
    featured = (rest.find((t) => !gameOff(t.brk.state)) ?? rest[0])?.index ?? null;
  }
  const audioTile = o.directorOn ? featured : o.audioTile;
  const tiles = s.tiles
    .map((t) => {
      const forced = o.forcedLive.has(t.index) && t.brk.state !== 'live' && t.brk.state !== 'final';
      let brk = forced
        ? { ...t.brk, state: 'live' as const, muted: false, countdown: null, chip: '' }
        : t.brk;
      const breaksOff = o.commercialsOff.has(t.index) || t.breaksOff === true;
      // A linear channel has no commercial detection either (core `TileView::layout_state`).
      const noCommercials = breaksOff || t.linear === true;
      if (noCommercials && (brk.state === 'break' || brk.state === 'likely_break')) {
        brk = { ...brk, state: 'live', muted: false, countdown: null, chip: '' };
      }
      const kept = brk.state === 'final' && o.kept.has(t.index);
      return {
        ...t,
        brk,
        breaksOff,
        featured: t.index === featured,
        pinned: t.index === o.pinned,
        audible: audibleTile(
          { index: t.index, brk },
          audioTile,
          kept,
          t.index === featured && (o.directorOn || o.pinned === t.index),
        ),
        kept,
      };
    })
    .filter((t) => !o.hidden.has(t.index));
  const caption =
    o.pinned != null && s.caption
      ? {
          ...s.caption,
          reason: 'pinned' as const,
          reasonLabel: 'Pinned by you',
          headline: 'You pinned this game',
          context: 'Director paused for this tile · press Enter again or Esc to resume',
        }
      : s.caption;
  return {
    ...s,
    tiles,
    featured,
    pinned: o.pinned,
    directorOn: o.directorOn,
    audioFollow: o.directorOn,
    audioTile,
    caption,
  };
}

/** Fictional eighth game for `tiles=8` captures. */
const EXTRA_GAME: Omit<GameView, 'breakState'> = {
  id: 'preview-8',
  away: { id: 'pv-okc', abbr: 'OKC', name: 'Oak Crossing', color: '#2f6f9f', rank: null },
  home: { id: 'pv-pnh', abbr: 'PNH', name: 'Pine Hollow', color: '#8a3b2e', rank: 19 },
  awayScore: 21,
  homeScore: 17,
  status: 'in_progress',
  period: 3,
  clockSecs: 8 * 60 + 41,
  clockLabel: 'Q3 8:41',
  situationLabel: '2nd & 7 · PNH 38',
  possession: 'away',
  homeWp: 0.42,
  redZone: false,
};

function forcedBreak(base: TileBreakView, st: PreviewState, now: number): TileBreakView {
  const quiet = { countdown: null, countdownMs: null, chip: '', backFlash: null, halftime: false };
  switch (st) {
    case 'live':
      return { ...base, ...quiet, state: 'live', muted: false, cause: null, evidence: '' };
    case 'likely':
      return {
        ...base,
        ...quiet,
        state: 'likely_break',
        muted: false,
        confidence: 0.55,
        cause: 'change_of_possession',
        chip: 'Likely break · change of possession · no snap 38s',
        evidence: 'no snap 38s',
        since: now - 38_000,
      };
    case 'break':
      return {
        ...base,
        ...quiet,
        state: 'break',
        muted: true,
        confidence: 0.94,
        cause: 'score_pat',
        evidence: '94% sure · scorebug gone 3/3 · no snap 12s',
        countdown: 'Back in ~0:48',
        countdownMs: 48_000,
        since: now - 102_000,
      };
    case 'half':
      return {
        ...base,
        ...quiet,
        state: 'halftime',
        halftime: true,
        muted: true,
        confidence: 1,
        cause: 'halftime',
        evidence: 'data feed: End of Half',
        countdown: 'Back in ~13:48',
        countdownMs: 828_000,
        since: now - 372_000,
      };
    case 'delay':
      return {
        ...base,
        ...quiet,
        state: 'delay',
        muted: true,
        confidence: 1,
        cause: 'weather_delay',
        evidence: 'data feed: weather delay',
        since: now - 1_140_000,
      };
    case 'final':
      return {
        ...base,
        ...quiet,
        state: 'final',
        muted: true,
        confidence: 1,
        cause: null,
        evidence: 'data feed: Final',
        since: now - 60_000,
      };
  }
}

const STATUS_FOR: Partial<Record<BreakState, GameView['status']>> = {
  halftime: 'halftime',
  delay: 'delayed',
  final: 'final',
};
const CLOCK_FOR: Partial<Record<BreakState, string>> = { halftime: 'HALF', delay: 'DELAY', final: 'FINAL' };

/** The tile a card that has started plays on: the last one the recording has. */
const CARD_TILE = 6;

/** The break detector's answer for a card: off between two bouts, else as for any game. */
function cardBreak(base: TileBreakView, state: BreakState, now: number): TileBreakView {
  if (state !== 'intermission') return forcedBreak(base, state === 'final' ? 'final' : 'live', now);
  return {
    ...forcedBreak(base, 'delay', now),
    state,
    cause: 'between_bouts',
    evidence: 'intermission',
    countdown: 'Back at the next bout',
    since: now - 372_000,
  };
}

/** Apply the capture switches to a recorded frame (8th tile, forced states). */
function withPreview(s: UiSnapshot, p: PreviewParams): UiSnapshot {
  let games = s.games;
  let tiles = s.tiles;
  let scores = s.scores;
  if (p.tiles8 && !tiles.some((t) => t.index === 7) && tiles[0]) {
    const base = tiles[0];
    games = [...games, { ...EXTRA_GAME, breakState: 'live' }];
    tiles = [
      ...tiles,
      {
        ...base,
        index: 7,
        gameId: EXTRA_GAME.id,
        featured: false,
        audible: false,
        pinned: false,
        redZone: false,
        brk: forcedBreak(base.brk, 'live', s.now),
        source: base.source ? { ...base.source, id: 'preview-src-8', label: 'Demo stream 8' } : null,
      },
    ];
  }
  if (p.provider != null) {
    const at = p.provider - 1;
    tiles = tiles.map((t) =>
      t.index === at
        ? {
            ...t,
            source: {
              label: 'Provider window',
              typeLabel: 'Provider window',
              detail: '',
              kind: { kind: 'provider_window' as const, external_url: 'https://provider.example.com/watch' },
            },
          }
        : t,
    );
  }
  if (p.slate) games = [...games, ...multiSlateGames(s.now)];
  if (p.week) games = [...games, ...weekGames(s.now)];
  if (p.champs) {
    const program = tiles.find((t) => t.featured)?.gameId;
    games = [
      ...games.map((g) => (g.id === program ? { ...g, champLabel: DEMO_FEATURED_TITLE } : g)),
      ...demoChampGames(),
    ];
  }
  let brackets = s.brackets;
  if (p.playoff) {
    const made = demoPlayoff(games, s.now, p.playoff);
    games = made.games;
    brackets = [made.bracket];
  }
  if (p.mma) {
    const [card, later] = demoCards(p.mma, s.now, p.logos);
    games = [...games, card, later];
    if (card.status !== 'scheduled') {
      tiles = tiles.map((t) =>
        t.index === CARD_TILE ? { ...t, gameId: card.id, brk: cardBreak(t.brk, card.breakState, s.now) } : t,
      );
      scores = demoCardScores(scores, CARD_TILE, card, p.mma);
    }
  }
  if (p.upnext) {
    // On today's clock: the desktop's lists drop a start time that has passed.
    const now = Date.now();
    games = games.map((g, i) => notStarted(g, now + (2 + (i % 3)) * 60 * 60 * 1000));
    tiles = tiles.map((t) => ({ ...t, source: null }));
    return { ...s, now, games, tiles, scores: [], caption: null, brackets };
  }
  let slots = s.slots;
  if (p.fill) {
    const keep = tiles
      .filter(
        (t) => t.brk.state === 'live' || t.brk.state === 'likely_break' || p.states.get(t.index) === 'final',
      )
      .slice(0, p.fill)
      .map((t) => t.index);
    const held = new Set(keep);
    tiles = tiles.map((t) => (held.has(t.index) ? t : { ...t, brk: forcedBreak(t.brk, 'half', s.now) }));
    if (slots) slots = { ...slots, order: keep };
  }
  if (p.nogames) {
    tiles = tiles.map((t) => ({ ...t, brk: forcedBreak(t.brk, 'half', s.now) }));
    if (slots) slots = { ...slots, order: [] };
  }
  const touched = new Set(tiles.map((t) => t.index));
  if (p.fill || p.nogames) {
    games = games.map((g) => {
      const t = tiles.find((x) => x.gameId === g.id);
      if (!t || !touched.has(t.index)) return g;
      const st = t.brk.state;
      return {
        ...g,
        breakState: st,
        status: STATUS_FOR[st] ?? g.status,
        clockLabel: CLOCK_FOR[st] ?? g.clockLabel,
        situationLabel: st === 'live' || st === 'likely_break' ? g.situationLabel : '',
      };
    });
  }
  const autoStyle = p.fill === 2 ? ('grid' as const) : s.autoStyle;
  if (p.states.size === 0) return { ...s, games, tiles, scores, slots, autoStyle, brackets };
  tiles = tiles.map((t) => {
    const st = p.states.get(t.index);
    return st ? { ...t, brk: forcedBreak(t.brk, st, s.now), redZone: st === 'live' && t.redZone } : t;
  });
  games = games.map((g) => {
    const t = tiles.find((x) => x.gameId === g.id);
    if (!t || !p.states.has(t.index)) return g;
    const st = t.brk.state;
    return {
      ...g,
      breakState: st,
      status: STATUS_FOR[st] ?? (g.status === 'final' ? 'in_progress' : g.status),
      clockLabel: CLOCK_FOR[st] ?? g.clockLabel,
      situationLabel: st === 'live' || st === 'likely_break' ? g.situationLabel : '',
      redZone: st === 'live' && g.redZone,
    };
  });
  return { ...s, games, tiles, scores, slots, autoStyle, brackets };
}

function side(
  id: string,
  abbr: string,
  name: string,
  color: string,
  rank: number | null = null,
  conference: string | null = null,
): GameView['away'] {
  return { id, abbr, name, color, rank, conference };
}

/** The same game before its start. */
function notStarted(g: GameView, startsAt: number): GameView {
  return {
    ...g,
    status: 'scheduled',
    breakState: 'live',
    awayScore: 0,
    homeScore: 0,
    period: 0,
    clockSecs: 0,
    clockLabel: '',
    situationLabel: '',
    possession: null,
    homeWp: null,
    redZone: false,
    startsAt,
    detail: null,
    teamStats: [],
  };
}

/** Fictional games so a multi-sport Live page can be screenshotted. Names are made up. */
function multiSlateGames(now: number): GameView[] {
  const soon = now + 90 * 60 * 1000;
  const live = (id: string, over: Partial<GameView>): GameView => ({
    id,
    away: side('a', 'AAA', 'Away', '#888'),
    home: side('h', 'HHH', 'Home', '#444'),
    awayScore: 10,
    homeScore: 7,
    status: 'in_progress',
    period: 2,
    clockSecs: 400,
    clockLabel: '2nd',
    situationLabel: 'In play',
    possession: 'away',
    homeWp: 0.4,
    redZone: false,
    breakState: 'live',
    ...over,
  });
  return [
    live('slate-pfb', {
      sport: 'pro_football',
      away: side('nrd', 'NRD', 'North Ridge', '#c9a227', 4, 'North'),
      home: side('svl', 'SVL', 'Southvale', '#1f4b8f', null, 'North'),
      situationLabel: '2nd & 7 · NRD 34',
      broadcasts: ['Harbor Network'],
    }),
    live('slate-pbb', {
      sport: 'basketball',
      away: side('qcy', 'QCY', 'Quarry City', '#e07a3d', 2, 'West'),
      home: side('mpl', 'MPL', 'Maple Court', '#2e7d4f', null, 'West'),
      period: 4,
      clockSecs: 192,
      clockLabel: 'Q4 3:12',
      situationLabel: 'QCY ball',
      broadcasts: ['Harbor 2'],
    }),
    live('slate-pbb-later', {
      sport: 'basketball',
      status: 'scheduled',
      awayScore: 0,
      homeScore: 0,
      period: 0,
      clockSecs: 0,
      clockLabel: '',
      situationLabel: '',
      possession: null,
      homeWp: null,
      startsAt: soon,
      away: side('brk', 'BRK', 'Brookline', '#7a4ea3'),
      home: side('elm', 'ELM', 'Elmhurst', '#3d6b4f'),
      broadcasts: ['Harbor 2'],
    }),
    live('slate-cbb', {
      sport: 'college_basketball',
      away: side('pcr', 'PCR', 'Pinecrest', '#2f6db5', 9, 'Valley'),
      home: side('rvb', 'RVB', 'Riverbend', '#b8432f', 21, 'Valley'),
      awayScore: 47,
      homeScore: 51,
      period: 2,
      clockSecs: 800,
      clockLabel: '2nd half 13:20',
      situationLabel: '',
      possession: 'home',
      homeWp: 0.64,
      broadcasts: ['Ridge Sports'],
      teamStats: [
        ['Field goal %', '41.9', '45.5'],
        ['3-pointers', '7/18', '6/15'],
        ['Rebounds', '21', '24'],
        ['Assists', '9', '11'],
        ['Free throw %', '80.0', '71.4'],
      ],
    }),
    live('slate-soccer', {
      sport: 'soccer',
      away: side('mdw', 'MDW', 'Meadowvale', '#c9473f', null, 'Harbor League'),
      home: side('kgp', 'KGP', 'Kingsport', '#1f6fb2', null, 'Harbor League'),
      awayScore: 1,
      homeScore: 1,
      period: 2,
      clockSecs: 1380,
      clockLabel: "67'",
      situationLabel: '',
      possession: null,
      homeWp: null,
      broadcasts: ['Pine Network'],
      detail: { yellow: [2, 1] },
      teamStats: [
        ['Possession %', '47.7', '52.3'],
        ['Shots', '9', '11'],
        ['Shots on target', '3', '4'],
        ['Corners', '2', '6'],
        ['Fouls', '10', '8'],
        ['Yellow cards', '2', '1'],
      ],
    }),
    live('slate-hockey', {
      sport: 'hockey',
      away: side('glc', 'GLC', 'Glacier', '#7eb6d6', 1),
      home: side('frg', 'FRG', 'Forge', '#c45c26'),
      awayScore: 2,
      homeScore: 2,
      period: 3,
      clockSecs: 521,
      clockLabel: '3rd 8:41',
      situationLabel: 'GLC power play',
      broadcasts: ['Lakeshore Sports'],
    }),
    live('slate-hockey-break', {
      sport: 'hockey',
      status: 'intermission',
      breakState: 'intermission',
      away: side('pks', 'PKS', 'Peaks', '#4a6fa5'),
      home: side('dun', 'DUN', 'Dune', '#b4532a'),
      awayScore: 1,
      homeScore: 0,
      period: 2,
      clockSecs: 0,
      clockLabel: '2nd intermission',
      situationLabel: '',
      possession: null,
      broadcasts: ['Lakeshore Sports'],
    }),
    live('slate-cfb-later', {
      status: 'scheduled',
      awayScore: 0,
      homeScore: 0,
      period: 0,
      clockSecs: 0,
      clockLabel: '',
      situationLabel: '',
      possession: null,
      homeWp: null,
      startsAt: soon + 60 * 60 * 1000,
      away: side('hbr', 'HBR', 'Harbor', '#1d4e89', 12, 'Lakes'),
      home: side('cnd', 'CND', 'Cinder', '#8a3a2a', 18, 'Lakes'),
      broadcasts: ['Ridge Sports'],
    }),
    live('slate-cfb-final', {
      status: 'final',
      breakState: 'final',
      awayScore: 24,
      homeScore: 31,
      period: 4,
      clockSecs: 0,
      clockLabel: 'Final',
      situationLabel: '',
      possession: null,
      homeWp: null,
      away: side('ash', 'ASH', 'Ashland', '#5c6b3a', null, 'Ridge'),
      home: side('vlt', 'VLT', 'Vale Tech', '#6b3a4a', null, 'Ridge'),
      broadcasts: ['Quarry Channel'],
    }),
  ];
}

/** Fictional games on the days around today, as in a week of bowls: last night's final, then days ahead. */
function weekGames(now: number): GameView[] {
  const at = (days: number, hour: number) => localDay(now, days) + hour * 60 * 60 * 1000;
  const next = (
    id: string,
    startsAt: number | null,
    away: GameView['away'],
    home: GameView['home'],
    sport?: GameView['sport'],
  ): GameView => ({
    ...notStarted(multiSlateGames(now)[0]!, 0),
    id: `week-${id}`,
    sport,
    away,
    home,
    startsAt,
    broadcasts: ['Ridge Sports'],
  });
  return [
    {
      ...next(
        'last',
        at(-1, 21.5),
        side('dlt', 'DLT', 'Delta Plains', '#2f7d6b'),
        side('hol', 'HOL', 'Hollis', '#8c3b52'),
      ),
      status: 'final',
      breakState: 'final',
      awayScore: 27,
      homeScore: 24,
      period: 4,
      clockLabel: 'Final',
    },
    next(
      'tbd',
      null,
      side('wst', 'WST', 'Westmere', '#a8562a'),
      side('orc', 'ORC', 'Orchard State', '#3d6b2f'),
    ),
    next(
      'd1-late',
      at(1, 19),
      side('fxb', 'FXB', 'Foxborough Tech', '#b0452f', 11),
      side('lkm', 'LKM', 'Lakemont', '#28629b', 7),
    ),
    next(
      'd1-early',
      at(1, 10),
      side('sbr', 'SBR', 'Stonebridge', '#6a7f3a'),
      side('cpr', 'CPR', 'Copper Hill', '#b06a2c'),
    ),
    next(
      'd1-mid',
      at(1, 13.5),
      side('tbl', 'TBL', 'Tablerock', '#7a5230'),
      side('eva', 'EVA', 'Evanside', '#3e5fa8', 20),
    ),
    next(
      'd2-early',
      at(2, 11),
      side('blk', 'BLK', 'Blackwater', '#4b4f5c', 5),
      side('sum', 'SUM', 'Summit State', '#2d8a87', 4),
    ),
    next(
      'd2-late',
      at(2, 18),
      side('grv', 'GRV', 'Grovetown', '#59803a', 3),
      side('ptr', 'PTR', 'Porter', '#a33b3b', 6),
    ),
    next(
      'd3',
      at(3, 14),
      side('hvn', 'HVN', 'Haven Bay', '#2676a6'),
      side('rdg', 'RDG', 'Redgate', '#a8403a'),
      'pro_football',
    ),
  ];
}

const DEMO_CHANNELS: LinearChannel[] = [
  {
    id: 'harbor',
    type: 'linear',
    name: 'Harbor Network',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/harbor.m3u8',
  },
  {
    id: 'harbor-2',
    type: 'linear',
    name: 'Harbor 2',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/harbor2.m3u8',
  },
  {
    id: 'lakeshore',
    type: 'linear',
    name: 'Lakeshore Sports',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/lakeshore.m3u8',
  },
  {
    id: 'ridge',
    type: 'linear',
    name: 'Ridge Sports',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/ridge.m3u8',
  },
  {
    id: 'quarry',
    type: 'linear',
    name: 'Quarry Channel',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/quarry.m3u8',
  },
  {
    id: 'pine',
    type: 'linear',
    name: 'Pine Network',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/pine.m3u8',
  },
  {
    id: 'cedar',
    type: 'linear',
    name: 'Cedar Plus',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/cedar.m3u8',
  },
  {
    id: 'northline',
    type: 'linear',
    name: 'Northline Sports Network',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/northline.m3u8',
  },
  {
    id: 'westbend',
    type: 'linear',
    name: 'Westbend Regional Sports Channel',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/westbend.m3u8',
  },
  {
    id: 'clearwater',
    type: 'linear',
    name: 'Clearwater',
    description: 'League & regional',
    manifestUrl: 'https://example.invalid/clearwater.m3u8',
  },
];

/** Drawn marks for three of the demo channels (`logos=demo`); the others keep their monogram. */
const DEMO_CHANNEL_MARKS: Readonly<Record<string, string>> = {
  'harbor-2':
    '<path d="M4 16c5-9 19-9 24 0-5 9-19 9-24 0z" fill="none" stroke="#e9e5dc" stroke-width="2"/><circle cx="16" cy="16" r="4.2" fill="#e9e5dc"/><path d="M6 5h20M6 27h20" stroke="#e9e5dc" stroke-width="1.6"/>',
  pine: '<path d="M16 3l11 6v14l-11 6L5 23V9z" fill="none" stroke="#e9e5dc" stroke-width="2"/><path d="M16 9v14M11 12l5-3 5 3M11 20l5 3 5-3" fill="none" stroke="#e9e5dc" stroke-width="1.8"/>',
  westbend:
    '<path d="M3 21c4-7 8-7 13 0s9 7 13 0M3 13c4-7 8-7 13 0s9 7 13 0" fill="none" stroke="#e9e5dc" stroke-width="2.4" stroke-linecap="round"/>',
};

function withChannelMark(ch: LinearChannel): LinearChannel {
  const mark = DEMO_CHANNEL_MARKS[ch.id];
  if (!mark) return ch;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${mark}</svg>`;
  return { ...ch, logo: `data:image/svg+xml;base64,${btoa(svg)}` };
}

/** The demo's channels that were put on a tile, as the shell shows one: no game, never in a break. */
function withChannelTiles(s: UiSnapshot, on: ReadonlyMap<number, LinearChannel>): UiSnapshot {
  const base = s.tiles[0];
  if (on.size === 0 || !base) return s;
  const channels = [...on].map(([index, ch]) => ({
    ...base,
    index,
    gameId: null,
    featured: false,
    audible: false,
    pinned: false,
    redZone: false,
    linear: true,
    matchedBy: 'channel',
    brk: forcedBreak(base.brk, 'live', s.now),
    source: {
      id: `demo-${ch.id}`,
      label: `Add-on channel · ${ch.name}`,
      typeLabel: 'Add-on channel',
      detail: ch.name,
      kind: { kind: 'demo' as const },
    },
  }));
  return { ...s, tiles: [...s.tiles.filter((t) => !on.has(t.index)), ...channels] };
}

function withPlaceholderLogos(s: UiSnapshot): UiSnapshot {
  return {
    ...s,
    games: s.games.map((g) => ({
      ...g,
      away: { ...g.away, logo: g.away.logo ?? placeholderLogo(g.away) },
      home: { ...g.home, logo: g.home.logo ?? placeholderLogo(g.home) },
    })),
    brackets: s.brackets?.map(withLogos),
    playoffs: s.playoffs?.map((p) => ({ ...p, bracket: p.bracket && withLogos(p.bracket) })),
  };
}

function withLogos(b: BracketView): BracketView {
  return {
    ...b,
    rounds: b.rounds.map((r) => ({
      ...r,
      matchups: r.matchups.map((m) => {
        const [top, bottom] = m.slots;
        return { ...m, slots: [withLogo(top), withLogo(bottom)] as BracketMatchup['slots'] };
      }),
    })),
  };
}

function withLogo(s: BracketSlot): BracketSlot {
  return s.team ? { ...s, team: { ...s.team, logo: s.team.logo ?? placeholderLogo(s.team) } } : s;
}

/**
 * The board teams a demo headline names in full. The browser preview has no core matcher, so
 * this stands in for the shell's `relevance::annotate` (the fictional names never collide, so
 * every match counts as confident and the thumbnail shows that team).
 */
export function demoTeamsIn(headline: string, games: Pick<GameView, 'away' | 'home'>[]): string[] {
  const ids = games
    .flatMap((g) => [g.away, g.home])
    .filter((t) => t.name.length > 0 && headline.includes(t.name))
    .map((t) => t.id);
  return [...new Set(ids)];
}

/** The recorded demo cards carry only a headline: fill the sport and the confident teams. */
function withDemoNewsTeams(s: UiSnapshot): UiSnapshot {
  const news = s.news.map((c) => {
    if (c.teamsConfident) return c;
    const teams = demoTeamsIn(c.headline, s.games);
    return { ...c, sport: c.sport ?? 'college_football', teamsConfident: teams };
  });
  return { ...s, news };
}

/** Browser preview bridge: plays the engine-exported demo timeline (src/demo/timeline.json). */
export class BrowserBridge implements Bridge {
  readonly kind = 'browser' as const;
  private frames: UiSnapshot[] = [];
  private i = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: UiSnapshot) => void>();
  private o: Overrides = {
    directorOn: true,
    frozenFeatured: null,
    pinned: null,
    chosen: null,
    audioTile: null,
    forcedLive: new Set(),
    commercialsOff: new Set(),
    hidden: new Set(),
    kept: new Set(),
  };
  private preview: PreviewParams;
  /** `setup=1` shows the first run once per page load. */
  private setupSeen = false;
  private slots: SlotOverrides;
  /** Tiles whose game is final, and whether each held the audio when it went final. */
  private wentFinal = new Map<number, boolean>();
  /** When the preview first showed this tile as final (`Date.now`). */
  private finalAt = new Map<number, number>();
  private lastAudio: number | null = null;
  private sources: SourcesState = { sources: [], tiles: [] };
  /** Tile → the demo channel watched or added there. */
  private onTiles = new Map<number, LinearChannel>();
  private demoSources = new DemoSources(() =>
    (this.frames[this.i]?.games ?? []).map((g) => ({ id: g.id, away: g.away.name, home: g.home.name })),
  );
  private seeded = false;
  private loading: Promise<void> | null = null;
  /** The leagues whose playoffs were opened (ez-091), and what they show. */
  private playoffs: Sport[] = [];
  private madePlayoffs: DemoPlayoffs | null = null;

  private freeze = false;
  private logos = false;

  constructor(
    private stepMs = 2000,
    search: string = typeof location !== 'undefined' ? location.search : '',
  ) {
    const p = previewParams(search);
    this.preview = p;
    this.slots = initialSlotOverrides(p.promo);
    this.i = p.frame;
    this.freeze = p.freeze;
    this.logos = p.logos;
    p.kept.forEach((k) => {
      this.o.kept.add(k - 1);
      if (!p.states.has(k - 1)) p.states.set(k - 1, 'final');
    });
    if (p.audio != null) {
      this.o.directorOn = false;
      this.o.audioTile = p.audio - 1;
    } else if (!p.follow) {
      this.o.directorOn = false;
    }
    if (p.main != null) this.o.chosen = p.main - 1;
  }

  private async load() {
    if (!this.loading) {
      this.loading = import('../demo/timeline.json').then(async (m) => {
        if (this.preview.playoffs) {
          this.madePlayoffs = (await import('../demo/playoffs.json')).default as unknown as DemoPlayoffs;
        }
        this.frames = (m.default as unknown as UiSnapshot[]) ?? [];
        if (this.i >= this.frames.length) this.i = 0;
        // `follow=0`: the audio stays where the recording had it.
        if (!this.preview.follow && this.o.audioTile == null) {
          this.o.audioTile = this.frames[this.i]?.audioTile ?? null;
        }
      });
    }
    return this.loading;
  }

  private current(): UiSnapshot | null {
    const f = this.frames[this.i];
    if (!f) return null;
    let s = withDemoNewsTeams(
      applySlots(
        this.annotateFinals(
          applyOverrides(
            withChannelTiles(withPreview(f, this.preview), this.onTiles),
            this.o,
            this.slots.removed,
          ),
          f.audioTile,
        ),
        this.slots,
      ),
    );
    s = this.withPlayoffs(s);
    const start = this.frames[0]?.now ?? s.now;
    s = this.preview.wrap ? demoWrap(s, start) : { ...s, moments: demoMoments(s.games, start) };
    // The phone refills slots up to four. These capture switches want the spare cells left empty.
    if (s.slots && (this.preview.fill || this.preview.nogames)) {
      const order = this.preview.nogames ? [] : s.slots.order.slice(0, this.preview.fill);
      s = { ...s, slots: { ...s.slots, order } };
    }
    return this.logos ? withPlaceholderLogos(s) : s;
  }

  private withPlayoffs(s: UiSnapshot): UiSnapshot {
    const { playoffs } = this.preview;
    const on = playoffs === 'demo' ? this.madePlayoffs?.game : null;
    if (!on && this.playoffs.length === 0) return s;
    return {
      ...s,
      games: on ? [...s.games, { ...on, startsAt: s.now - 2 * 60 * 60 * 1000 }] : s.games,
      playoffs: this.playoffs.map((sport) => demoPlayoffs(this.madePlayoffs, playoffs, sport, s.now)),
    };
  }

  /** Mirror of the engine's `had_audio`: did the tile hold the audio when it went final? */
  private annotateFinals(s: UiSnapshot, recordedAudio: number | null): UiSnapshot {
    const tiles = s.tiles.flatMap((t) => {
      if (t.brk.state !== 'final') {
        this.wentFinal.delete(t.index);
        this.finalAt.delete(t.index);
        return [{ ...t, hadAudio: false, closesAt: null, closeTotalMs: null }];
      }
      if (!this.wentFinal.has(t.index)) {
        // A capture switch can start a tile final; then the audio tile from before the
        // switch (the `audio=` switch, else the recording's) counts as the one it held.
        const before =
          this.lastAudio ?? (this.preview.audio != null ? this.preview.audio - 1 : recordedAudio);
        this.wentFinal.set(t.index, before === t.index);
      }
      if (!this.finalAt.has(t.index)) this.finalAt.set(t.index, Date.now());
      const started = this.finalAt.get(t.index) ?? Date.now();
      const kept = this.o.kept.has(t.index);
      const elapsed = Date.now() - started;
      if (!kept && elapsed >= FINAL_AUTO_CLOSE_MS) {
        this.o.hidden.add(t.index);
        return [];
      }
      // closesAt is on the snapshot clock, which is what the card counts down. The
      // close itself waits on the wall clock, so a frozen preview still shows 1:00.
      const left = Math.max(0, FINAL_AUTO_CLOSE_MS - elapsed);
      return [
        {
          ...t,
          hadAudio: this.wentFinal.get(t.index) ?? false,
          closesAt: kept ? null : s.now + left,
          closeTotalMs: kept ? null : FINAL_AUTO_CLOSE_MS,
        },
      ];
    });
    return { ...s, tiles };
  }

  private emit() {
    const s = this.current();
    if (s) {
      this.lastAudio = s.audioTile;
      this.listeners.forEach((l) => l(s));
    }
  }

  subscribe(onSnapshot: (s: UiSnapshot) => void): () => void {
    this.listeners.add(onSnapshot);
    void this.load().then(() => {
      this.emit();
      if (!this.timer && this.frames.length > 1 && !this.freeze) {
        this.timer = setInterval(() => {
          this.i = (this.i + 1) % this.frames.length;
          // Clear forced-live once the recording itself is live again.
          const f = this.frames[this.i];
          f?.tiles.forEach((t) => t.brk.state === 'live' && this.o.forcedLive.delete(t.index));
          this.emit();
        }, this.stepMs);
      }
    });
    return () => {
      this.listeners.delete(onSnapshot);
      if (!this.listeners.size && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  /** The engine's `hand_over`: what a tile taken off the phone's screens had goes to another one. */
  private handOver(cur: UiSnapshot, from: number, to: number | null) {
    if (this.o.pinned === from) this.o.pinned = null;
    if (cur.featured === from) {
      this.o.chosen = to;
      if (!this.o.directorOn) this.o.frozenFeatured = to;
    }
    if (!this.o.directorOn && cur.audioTile === from) this.o.audioTile = to;
  }

  async command(cmd: Command): Promise<CommandResult> {
    const cur = this.current();
    const ok = (message: string | null = null): CommandResult => ({ ok: true, message });
    if (isSlotCommand(cmd)) {
      const r = slotCommand(cur, this.slots, cmd);
      if (r.ok) {
        if (cur && cmd.type === 'swap_slot') this.handOver(cur, cmd.outgoing, cmd.incoming);
        if (cur && cmd.type === 'remove_slot') this.handOver(cur, cmd.tile, nextBest(cur, this.slots));
        this.emit();
      }
      return r;
    }
    // Asking for a tile takes back an earlier Remove of it.
    if (cmd.type === 'toggle_pin' || cmd.type === 'feature' || cmd.type === 'set_audio_tile')
      this.slots.removed.delete(cmd.tile);
    switch (cmd.type) {
      case 'toggle_pin': {
        const t = cur?.tiles.find((x) => x.index === cmd.tile);
        if (this.o.pinned === cmd.tile) this.o.pinned = null;
        else if (t && gameOff(t.brk.state)) {
          return { ok: false, message: 'That game is in break · press B if it’s back' };
        } else {
          this.o.pinned = cmd.tile;
          this.o.chosen = null;
        }
        break;
      }
      case 'feature':
        this.o.pinned = null;
        this.o.chosen = cmd.tile;
        break;
      case 'unpin':
        this.o.pinned = null;
        break;
      case 'set_director':
        this.o.directorOn = cmd.on;
        if (cmd.on) {
          this.o.audioTile = null;
          this.o.frozenFeatured = null;
        } else {
          this.o.frozenFeatured = cur?.featured ?? null;
          this.o.audioTile = cur?.audioTile ?? cur?.featured ?? null;
        }
        break;
      case 'set_audio_tile':
        if (!this.o.directorOn) this.o.audioTile = cmd.tile;
        break;
      case 'clear_audio':
        if (!this.o.directorOn) this.o.audioTile = null;
        break;
      case 'keep_stream': {
        const t = cur?.tiles.find((x) => x.index === cmd.tile);
        if (t?.brk.state !== 'final') return { ok: false, message: 'That tile isn’t final' };
        this.o.kept.add(cmd.tile);
        break;
      }
      case 'reset_scorebug':
        break;
      case 'set_commercials':
        if (cmd.on) this.o.commercialsOff.delete(cmd.tile);
        else this.o.commercialsOff.add(cmd.tile);
        break;
      case 'its_back':
      case 'not_a_break': {
        // R5: "It's back" can't hold a final live.
        const t = cur?.tiles.find((x) => x.index === cmd.tile);
        if (t?.brk.state === 'final') return { ok: false, message: 'That game is final' };
        this.o.forcedLive.add(cmd.tile);
        this.preview.states.delete(cmd.tile);
        break;
      }
      case 'open_bracket': {
        // While a tournament is on the boards, its bracket is drawn from there.
        const { sport } = cmd;
        const onBoards = cur?.brackets?.some((b) => b.sport === sport);
        if (sport && !onBoards && !this.playoffs.includes(sport)) this.playoffs.push(sport);
        break;
      }
      case 'map_tile':
        break;
      default:
        return { ok: false, message: DESKTOP_ONLY };
    }
    this.emit();
    return ok();
  }

  async getSettings(): Promise<Settings> {
    let base: Settings;
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      base = raw ? knownSettings(JSON.parse(raw) as unknown) : DEFAULT_SETTINGS;
    } catch {
      base = DEFAULT_SETTINGS;
    }
    if (this.preview.channels && base.savedAddons.length === 0) {
      base = { ...base, savedAddons: [{ name: 'Demo lineup', url: 'https://example.invalid/demo-addon' }] };
    }
    if (this.preview.setup && !this.setupSeen) {
      // One first run per page load; finishing or skipping it saves `setupDone` as usual.
      this.setupSeen = true;
      base = { ...base, setupDone: false };
    }
    if (this.preview.favs && base.favoriteTeams.length === 0) {
      await this.load();
      const games = (this.frames[this.i]?.games ?? []) as GameView[];
      const favoriteTeams = games.slice(0, 2).map((g) => ({
        id: g.home.id,
        name: g.home.name,
        abbr: g.home.abbr,
        sport: g.sport ?? 'college_football',
      }));
      base = { ...base, favoriteTeams };
    }
    return base;
  }

  async saveSettings(patch: Partial<Settings>): Promise<Settings> {
    const next = knownSettings({ ...(await this.getSettings()), ...patch, dataAdapter: 'demo' as const });
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
    return next;
  }

  async setSecret(): Promise<Settings> {
    throw new BridgeError(DESKTOP_ONLY);
  }

  private async sourcesView(): Promise<SourcesState> {
    if (this.preview.sources && !this.seeded) {
      await this.load();
      // Two readers can be waiting here at once. The list is only filled for the first.
      if (!this.seeded) this.demoSources.seed(Date.now());
      this.seeded = true;
    }
    return this.demoSources.state(this.sources);
  }

  async listSources(): Promise<SourcesState> {
    return this.sourcesView();
  }

  async readManifest(): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async addAddonStream(
    _manifestUrl: string,
    _channelId: string,
    _channelName: string,
    _index: number,
    _contentType: string,
  ): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async detectSource(
    text: string,
    fileName?: string | null,
    kind?: DetectedKind | null,
  ): Promise<SourcePreview> {
    return detectDemo(text, fileName, kind);
  }
  async saveSource(request: SaveSourceRequest): Promise<SourcesState> {
    await this.sourcesView();
    this.demoSources.save(request);
    return this.sourcesView();
  }
  async editSource(id: string, change: EntryChange): Promise<SourcesState> {
    this.demoSources.edit(id, change);
    return this.sourcesView();
  }
  async removeSourceEntry(id: string): Promise<SourcesState> {
    this.demoSources.remove(id);
    return this.sourcesView();
  }
  async undoRemoveSource(id: string): Promise<SourcesState> {
    this.demoSources.undo(id);
    return this.sourcesView();
  }
  async listChannels(id: string): Promise<ChannelView[]> {
    return this.demoSources.channels(id);
  }
  private async slowCheck() {
    if (this.preview.slowChecks) await new Promise((r) => setTimeout(r, 6000));
  }
  async checkSource(id: string | null): Promise<SourcesState> {
    await this.slowCheck();
    this.demoSources.check(id);
    return this.sourcesView();
  }
  async refreshSource(id: string): Promise<SourcesState> {
    await this.slowCheck();
    this.demoSources.refresh(id);
    return this.sourcesView();
  }
  async findStreams(query: string): Promise<FoundStream[]> {
    await this.sourcesView();
    return this.demoSources.findStreams(query);
  }
  async testStream(
    target: { sourceId: string } | { url: string; headers: [string, string][] },
  ): Promise<TestVerdict> {
    return this.demoSources.test(target);
  }
  async pinStream(gameId: string, sourceId: string | null): Promise<SourcesState> {
    this.demoSources.pin(gameId, sourceId);
    return this.sourcesView();
  }
  async addonDetails(id: string): Promise<AddonInfo> {
    return this.demoSources.addon(id);
  }

  async removeSource(id: string): Promise<SourcesState> {
    for (const [tile, ch] of this.onTiles) {
      if (id !== `demo-${ch.id}`) continue;
      this.onTiles.delete(tile);
      this.o.hidden.add(tile);
      this.emit();
    }
    this.sources = { ...this.sources, sources: this.sources.sources.filter((s) => s.id !== id) };
    return this.sources;
  }

  async tryMirror(_tile: number): Promise<SourcesState> {
    throw new BridgeError('No other stream for this game');
  }

  async findAnother(_tile: number): Promise<number> {
    throw new BridgeError('No other stream for this game');
  }

  async watchGame(): Promise<number> {
    throw new BridgeError('Add a stream in Sources. Looking up an add-on channel is desktop only.');
  }

  async listLinearChannels(): Promise<LinearChannel[]> {
    if (this.preview.channels) return this.logos ? DEMO_CHANNELS.map(withChannelMark) : DEMO_CHANNELS;
    throw new BridgeError(DESKTOP_ONLY);
  }

  /** The shell's rule: the tile the channel is on already, else a free one. */
  async watchChannel(_manifestUrl?: string, channelId?: string): Promise<number> {
    if (!this.preview.channels) throw new BridgeError(DESKTOP_ONLY);
    const ch = DEMO_CHANNELS.find((c) => c.id === channelId);
    if (!ch) return 4;
    for (const [tile, on] of this.onTiles) if (on.id === ch.id) return tile;
    if (this.preview.slowChecks) await new Promise((r) => setTimeout(r, 6000));
    const used = new Set(this.current()?.tiles.map((t) => t.index));
    const free = Array.from({ length: MAX_DESKTOP_TILES }, (_, i) => i).find((i) => !used.has(i));
    if (free == null) throw new BridgeError(`All ${MAX_DESKTOP_TILES} tiles are in use`);
    this.onTiles.set(free, ch);
    this.o.hidden.delete(free);
    this.emit();
    return free;
  }

  async assignSource(tile: number, sourceId: string | null): Promise<SourcesState> {
    while (this.sources.tiles.length <= tile && this.sources.tiles.length < 8) {
      const index = this.sources.tiles.length;
      this.sources.tiles.push({
        index,
        sourceId: null,
        gameId: null,
        matchedBy: null,
        delayMs: 0,
        detection: 'data_only',
      });
    }
    const row = this.sources.tiles.find((t) => t.index === tile);
    if (row) row.sourceId = sourceId;
    if (sourceId == null) this.o.hidden.add(tile);
    else this.o.hidden.delete(tile);
    this.emit();
    return this.sources;
  }

  /**
   * The demo's stored stories: the current frame's headline cards (the ones Home and the fillers
   * show) plus the placeholder story, newest first.
   */
  private demoNews(): NewsItem[] {
    const cards = (this.frames[this.i]?.news ?? []) as Partial<NewsCard>[];
    const games = this.frames[this.i]?.games ?? [];
    const withTeams = (item: NewsItem): NewsItem => ({
      ...item,
      teamsConfident: item.teamsConfident ?? demoTeamsIn(item.headline, games),
    });
    const fromFrame: NewsItem[] = cards.flatMap((c) =>
      c.id && c.headline && c.at != null
        ? [
            {
              id: c.id,
              feedId: 'placeholder',
              source: c.source ?? 'placeholder',
              builtin: c.builtin ?? false,
              headline: c.headline,
              teaser: null,
              author: null,
              categories: [],
              via: null,
              at: c.at,
              atFromFeed: true,
              firstSeen: c.at,
              url: null,
              image: c.image ?? null,
              sport: c.sport ?? 'college_football',
              teams: c.teams ?? [],
              gameId: c.gameId ?? null,
              alsoIn: [],
            },
          ]
        : [],
    );
    return [...DEMO_NEWS, ...fromFrame].map(withTeams).sort(newestFirst);
  }

  async teamCatalog(): Promise<RosterTeam[]> {
    return PREVIEW_ROSTER;
  }

  async getNews(query?: NewsQuery): Promise<NewsPage> {
    await this.load();
    const limit = Math.min(60, Math.max(1, query?.limit ?? 30));
    const all = this.demoNews();
    const items = all
      .filter((item) => {
        if (query?.ids && query.ids.length > 0 && !query.ids.includes(item.id)) return false;
        if (query?.sport && item.sport !== query.sport) return false;
        if (query?.before != null && !afterCursor(item, query.before, query.beforeId)) return false;
        return true;
      })
      .slice(0, limit);
    const feedsOn = (await this.getSettings()).newsFeeds.filter((f) => f.enabled).length;
    return {
      items: items.map((item) => ({ ...item, yourTeam: false, onTile: null })),
      rev: 1,
      counts: { stories: all.length, feedsOn, forYourTeams: 0 },
      updatedAt: this.frames[this.i]?.now ?? null,
      failing: this.preview.feedFailing ? 1 : 0,
      stale: false,
    };
  }

  /** Every saved feed answers in the demo (paused when off; `feeds=failing` breaks one); nothing is fetched. */
  async getFeeds(): Promise<FeedStatusView[]> {
    await this.load();
    const now = this.frames[this.i]?.now ?? null;
    const stories = this.demoNews().length;
    const feeds = (await this.getSettings()).newsFeeds;
    const failing = this.preview.feedFailing ? feeds.filter((f) => f.enabled)[1]?.id : undefined;
    return feeds.map((feed, order) => ({
      id: feed.id,
      label: feed.label,
      host: hostOf(feed.url),
      builtin: feed.builtin,
      enabled: feed.enabled,
      sport: null,
      team: feed.team ?? null,
      order,
      state:
        feed.id === failing
          ? ('failing' as const)
          : feed.enabled
            ? ('working' as const)
            : ('paused' as const),
      reason: feed.id === failing ? 'The address answered 503 three times' : null,
      lastOkAt: feed.enabled && feed.id !== failing ? now : null,
      items: feed.enabled && feed.id !== failing ? stories : 0,
      hasImages: false,
    }));
  }

  /** The preview reads no feeds: a source that is on has "not been read yet". */
  async getClipSources(): Promise<ClipSourceStatus[]> {
    return [];
  }

  async checkClipSource(): Promise<ClipSourceCheck> {
    throw new BridgeError(DESKTOP_ONLY);
  }

  async checkFeed(url: string): Promise<FeedCheck> {
    if (validateHttpUrl(url)) {
      return {
        kind: 'refused',
        title: '',
        items: 0,
        newestAt: null,
        withImages: 0,
        withoutLink: 0,
        inferredSport: null,
        preview: [],
        alternates: [],
      };
    }
    if (/\/page(?:$|[/?#])|\.html(?:$|[?#])/i.test(url)) {
      return {
        kind: 'html',
        title: 'Web page',
        items: 0,
        newestAt: null,
        withImages: 0,
        withoutLink: 0,
        inferredSport: null,
        preview: [],
        alternates: [],
      };
    }
    return {
      kind: 'rss',
      title: 'Placeholder',
      items: DEMO_NEWS.length,
      newestAt: DEMO_NEWS[0]?.at ?? null,
      withImages: 0,
      withoutLink: 0,
      inferredSport: 'college_football',
      preview: DEMO_NEWS.slice(0, 3),
      alternates: [],
    };
  }

  async refreshNews(): Promise<void> {}

  async openNews(id: string): Promise<void> {
    const item = DEMO_NEWS.find((n) => n.id === id);
    if (item?.url) await this.openExternal(item.url);
  }

  async gameDetail(gameId: string): Promise<GameDetail | null> {
    const frame = this.current();
    const game = frame?.games.find((row) => row.id === gameId);
    // The core has no more on a fight card than its bouts, which are on the game already.
    return frame && game && !game.fightCard ? fictionalDetail(game, frame.now) : null;
  }

  async openExternal(url: string): Promise<void> {
    if (validateHttpUrl(url)) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /** The browser preview has no data feed; nothing to retry. */
  async retryData(): Promise<void> {}

  async openProviderWindow(_tile: number, url: string): Promise<void> {
    return this.openExternal(url);
  }

  /** The preview has no Game Mode; `tv=1` pretends it was detected. */
  async displayMode(): Promise<DisplayMode> {
    return {
      gameMode: { detected: this.preview.tv, signals: this.preview.tv ? ['tv=1 (preview)'] : [] },
      launchFullscreen: false,
      fullscreen: typeof document !== 'undefined' && document.fullscreenElement != null,
    };
  }
}
