// TypeScript mirror of the engine's serde types (crates/endzone-core/src/engine.rs and friends).
// Keep in sync with the Rust structs: field names are camelCase, enum values snake_case.

import type { FavoriteTeam } from './lib/favorites';
import type { SportMultipliers, TeamMultiplier } from './lib/multipliers';

export type Side = 'home' | 'away';
export type GameStatus =
  'scheduled' | 'in_progress' | 'halftime' | 'intermission' | 'final' | 'delayed' | 'postponed';
/** `delay`: a weather delay. The game is off (lower-third, muted) until play resumes. */
export type BreakState = 'live' | 'likely_break' | 'break' | 'halftime' | 'intermission' | 'delay' | 'final';
export type DetectionMode = 'data_and_scorebug' | 'data_only';
/** Why a game is featured (core `director::situations::Reason`; SPEC priority tiers P1–P9). */
export type ReasonId =
  // P1 sudden-death deciders
  | 'ot_two_point_round'
  | 'shootout'
  | 'playoff_overtime'
  | 'walk_off'
  // P2 final two minutes, one score
  | 'two_minute_drill'
  | 'one_possession_late'
  | 'last_shot'
  // P3 late high leverage
  | 'empty_net'
  | 'late_high_leverage'
  // P4 overtime / extra innings
  | 'overtime'
  | 'extra_innings'
  // P5 big single play
  | 'two_point_try'
  | 'onside_kick'
  | 'five_on_three'
  // P6 and the sport-tuned scoring chances
  | 'power_play'
  | 'goal_to_go'
  | 'red_zone'
  | 'fourth_down'
  | 'high_leverage'
  | 'tying_run_up'
  // P7 historic watch
  | 'no_hitter'
  // P8 close and late
  | 'close_late'
  // MMA (ez-038): one per bout, the strongest signal it has
  | 'knockdown'
  | 'championship_rounds'
  | 'title_fight'
  | 'main_event'
  | 'fight_on'
  | 'walkouts'
  // P9 context
  | 'upset'
  | 'ranked'
  // additive cues and fallbacks
  | 'big_moment'
  | 'wp_swing'
  | 'favorite_team'
  | 'best_available'
  | 'pinned';
/** What a stream is showing (core `director::content::ContentType`, SPEC §2.5). */
export type ContentType = 'live_gameplay' | 'highlight_or_replay' | 'unknown' | 'other';
export type Stoppage =
  | 'kickoff'
  | 'score_pat'
  | 'change_of_possession'
  | 'quarter_end'
  | 'team_timeout'
  | 'two_minute_mark'
  | 'halftime'
  | 'half_inning'
  | 'review'
  | 'weather_delay'
  | 'media_timeout'
  | 'between_bouts'
  | 'unknown';
export type EngineMode = 'demo' | 'live' | 'replay';
export type ToastKind = 'switch' | 'suggestion' | 'info' | 'error';

export interface Team {
  id: string;
  abbr: string;
  name: string;
  color: string;
  rank: number | null;
  /** Nickname when it differs from `name`. */
  shortName?: string;
  /** HTTPS logo from the data feed. */
  logo?: string | null;
  /** Conference or division from the feed. Absent when the feed has none. */
  conference?: string | null;
  /** ESPN `alternateColor`. The thumbnail uses it as the edge stripe, and to separate a clash. */
  alternateColor?: string | null;
  /**
   * The feed sent no usable colour. `color` may still be a placeholder for older callers.
   * Thumbnail fields use the neutral slate whenever this is set.
   */
  colorMissing?: boolean;
}

export interface GameView {
  id: string;
  home: Team;
  away: Team;
  homeScore: number;
  awayScore: number;
  status: GameStatus;
  period: number;
  clockSecs: number;
  clockLabel: string;
  situationLabel: string;
  possession: Side | null;
  homeWp: number | null;
  redZone: boolean;
  breakState: BreakState;
  /** Missing on older snapshots; those are college football. */
  sport?: Sport;
  /** Baseball: a runner on second or third while someone is batting. Absent for other sports. */
  scoringPosition?: boolean;
  /** Baseball: inning half, outs, count, runners and line. Absent for other sports. */
  baseball?: BaseballView | null;
  /** Kickoff or first pitch, unix milliseconds. Absent when the feed didn't say. */
  startsAt?: number | null;
  /** The stream delay is known and this score and down have not reached the picture yet. */
  scorePending?: boolean;
  /**
   * False after a decoded tile leaves a commercial, until the next commercial check
   * still shows the game. Absent on older snapshots, which are confirmed.
   */
  returnConfirmed?: boolean;
  /** Feed broadcast names. Shown even while a score is still pending. Absent on older snapshots. */
  broadcasts?: string[];
  /** Extra situation numbers. Absent until the feed sends them. */
  detail?: SportDetail | null;
  /** Up to a handful of team stat rows: label, away, home. Absent when the feed has none. */
  teamStats?: [string, string, string][];
  /** The league's short name the feed sent with the board (ESPN). Absent when it sent none. */
  league?: string | null;
  /** The board's event headline ("Rose Bowl"), when it sent one. Live search reads it. */
  note?: string | null;
  /**
   * The championship tag on the thumbnail, at most 16 characters: "FINALS - GM 7", "TITLE BOUT" (core
   * `championship.rs`). Absent for an ordinary game and on older snapshots.
   */
  champLabel?: string | null;
  /**
   * Place in the core's top-game order, 1 first. Absent for a game with no place (postponed,
   * long over) and on older snapshots. ADR-017: a place, not a score. See
   * docs/adrs/017-top-game-ranking.md.
   */
  topRank?: number | null;
  /**
   * The game is not over, but its sport's scoreboards dropped it a while ago, so its score and
   * clock are stuck. It is not offered as a game to watch. Absent when false and on older snapshots.
   */
  offBoard?: boolean;
  /** A playoff or bowl game: its page leads to the bracket. Absent when false and on older snapshots. */
  postseason?: boolean;
  /**
   * MMA: the card's bouts. One card is one game, with its main event's two fighters as `away` and
   * `home`, and it never has a score. Absent for other sports. Read it through `lib/fightCard.ts`.
   */
  fightCard?: FightCard | null;
}

/** An MMA card (core `fight.rs`). */
export interface FightCard {
  promotion: 'ufc' | 'pfl';
  /** "UFC Fight Night: Rodriguez vs. Garcia". */
  name: string;
  /** "UFC Fight Night", "UFC 336". */
  shortName: string;
  /** "American Airlines Center · Dallas, TX". */
  venue?: string;
  /** In the order they are fought: the main event is last. */
  bouts: Bout[];
  /**
   * The place in `bouts` of the bout the card is at: the one that is on, else the next one, else (all
   * over) the main event. Absent until the stream has caught up with the feed.
   */
  at?: number;
}

export type CardSegment = 'early_prelims' | 'prelims' | 'main';

/**
 * Where a bout is. `walkouts`: the fighters are coming out. `between_rounds` is also the wait for the
 * judges after the last round.
 */
export type BoutPhase = 'scheduled' | 'walkouts' | 'in_round' | 'between_rounds' | 'over' | 'called_off';

export interface Bout {
  id: string;
  segment: CardSegment;
  billing?: 'main' | 'co_main';
  fighters: [Fighter, Fighter];
  /** "Lightweight". */
  weight?: string;
  /** Rounds scheduled. */
  rounds: number;
  /** A belt is on the line, as far as the feed shows it. */
  title?: boolean;
  /** The start of its part of the card, unix milliseconds. The feed has no time for one bout. */
  startsAt?: number;
  phase: BoutPhase;
  /** The round that is on, or the last one. 0 before the first. */
  round: number;
  /** Seconds left in the round. 0 unless one is on. */
  clockSecs: number;
  result?: BoutResult;
}

/** An official result. */
export interface BoutResult {
  /** The winner's place in `fighters`. Absent for a draw or a no contest: the feed does not say which. */
  winner?: number;
  /** Absent when the feed did not say, which is most PFL bouts. */
  method?: 'submission' | 'knockout' | 'decision';
  round: number;
  /** Seconds into that round. */
  atSecs: number;
}

export interface Fighter {
  /** What a starred fighter is saved under. Empty: not announced. */
  id: string;
  name: string;
  /** The whole name when the feed has only one. */
  lastName: string;
  /** "37-12-0": wins, losses, draws. */
  record?: string;
  /** The flag of the fighter's country. */
  flag?: string;
}

/** Optional situation numbers. Each field is shown only when the feed sent it. */
export interface SportDetail {
  shot?: string;
  possession?: 'away' | 'home';
  run?: ['away' | 'home', string];
  fouls?: [number, number];
  pp?: 'away' | 'home';
  ppt?: string;
  sog?: [number, number];
  /** Soccer: the minute of stoppage time being played (core `SportDetail.added`). */
  added?: number;
  /** Soccer: yellow cards, away then home. Absent until there is one. */
  yellow?: [number, number];
  /** Soccer: red cards, away then home. Absent until there is one. */
  red?: [number, number];
}

export type Sport =
  | 'college_football'
  | 'pro_football'
  | 'hockey'
  | 'basketball'
  | 'baseball'
  | 'college_basketball'
  | 'soccer'
  /** UFC and PFL cards (`GameView.fightCard`). */
  | 'mma';

/** A team from the league list, including one with no game on this date. */
export interface RosterTeam {
  id: string;
  name: string;
  abbr: string;
  sport: Sport;
  color: string;
  logo?: string | null;
}

/** The game page's facts: the ESPN summary and what the scoreboard has. Absent until a page asks. */
export interface GameDetail {
  gameId: string;
  sport: Sport;
  fetchedAt: number;
  final: boolean;
  periodLabels: string[];
  linescore: [LineRow, LineRow];
  teamStats: StatRow[];
  leaders: LeaderRow[];
  timeline: GameTimeline;
  venue: VenueLine | null;
  /** Records, form, season stats, injuries, the line and the weather (ez-023). Absent when none. */
  matchup?: Matchup | null;
}

/** Pregame matchup info (core `matchup.rs`). Pairs are away, then home. Each part can be missing. */
export interface Matchup {
  records: [TeamRecord | null, TeamRecord | null];
  /** Newest first. */
  form: [FormGame[], FormGame[]];
  seasonStats: StatRow[];
  seasonLeaders: LeaderRow[];
  /** Null when the feed sends no injury report for this game. */
  injuries: [Injury[], Injury[]] | null;
  line: BettingLine | null;
  weather: Weather | null;
  series: { label: string; text: string } | null;
  /** The game's own name ("Harbor Bowl"). */
  note: string | null;
}

export interface TeamRecord {
  overall: string;
  /** "5-1 home", "4-2 away" or "36 pts". */
  split?: string | null;
}

export interface FormGame {
  /** `W`, `L`, `D` or `T`. */
  result: string;
  score: string | null;
  opponent: string | null;
  at: number | null;
}

export interface Injury {
  name: string;
  pos: string | null;
  status: string;
  part: string | null;
}

export interface BettingLine {
  source: string | null;
  /** Home spread. Negative: the home team is favoured. */
  spread: number | null;
  total: number | null;
  awayPrice: number | null;
  homePrice: number | null;
  drawPrice: number | null;
}

export interface Weather {
  sky: string | null;
  tempF: number | null;
  gustMph: number | null;
  precipPct: number | null;
}

export interface LineRow {
  teamId: string;
  abbr: string;
  periods: string[];
  total: string;
}

export interface StatRow {
  key: string;
  label: string;
  away: string;
  home: string;
  awayV: number | null;
  homeV: number | null;
  lowerIsBetter: boolean;
}

export interface Leader {
  name: string;
  pos: string | null;
  line: string;
}

export interface LeaderRow {
  key: string;
  label: string;
  away: Leader | null;
  home: Leader | null;
}

export interface ScoringPlay {
  period: string;
  clock: string;
  teamId: string;
  kind: string;
  text: string;
  away: number;
  home: number;
}

export interface ScoringRun {
  teamId: string;
  pointsFor: number;
  pointsAgainst: number;
  startPeriod: string;
  startClock: string;
  endPeriod: string;
  endClock: string;
  away: number;
  home: number;
}

export interface ScoringGoal {
  period: string;
  clock: string;
  teamId: string;
  text: string;
  strength: string;
  away: number;
  home: number;
}

export type GameTimeline =
  | { kind: 'scoringPlays'; plays: ScoringPlay[] }
  | { kind: 'runs'; runs: ScoringRun[]; leadChanges: number; ties: number }
  | { kind: 'goals'; goals: ScoringGoal[] }
  | { kind: 'none' };

export interface VenueLine {
  name: string;
  place: string;
  attendance: number | null;
}

/** `middle` / `end`: between halves (the clock label says "Mid 5th" / "End 5th"). */
export type InningHalf = 'top' | 'middle' | 'bottom' | 'end';

/** Live baseball state (core `model::BaseballState`). `GameView.period` is the inning. */
export interface BaseballView {
  half: InningHalf;
  outs: number;
  balls: number;
  strikes: number;
  onFirst: boolean;
  onSecond: boolean;
  onThird: boolean;
  /** Feed id of the pitcher on the mound, when the scoreboard names one. */
  pitcher?: string;
  /** Hits and errors are part of the line score: spoilers, like runs. */
  awayHits: number;
  homeHits: number;
  awayErrors: number;
  homeErrors: number;
  /** 1 or 2 when the same teams play twice on the slate. */
  doubleheaderGame?: number;
}

export interface TileBreakView {
  state: BreakState;
  since: number;
  confidence: number;
  cause: Stoppage | null;
  evidence: string;
  chip: string;
  countdown: string | null;
  countdownMs: number | null;
  muted: boolean;
  halftime: boolean;
  mode: DetectionMode;
  backFlash: string | null;
}

export type SourceKind =
  | { kind: 'stream_url'; url: string; headers?: [string, string][] }
  | { kind: 'video_embed'; video_id: string }
  | { kind: 'provider_window'; external_url: string }
  | { kind: 'tuner'; url: string; channel: string; name: string }
  | { kind: 'demo' };

export interface TileSource {
  /** Absent on older snapshots. */
  id?: string;
  label: string;
  typeLabel: string;
  detail: string;
  kind: SourceKind;
}

export interface TileView {
  index: number;
  gameId: string | null;
  featured: boolean;
  audible: boolean;
  pinned: boolean;
  redZone: boolean;
  /** Baseball: runners in scoring position. Absent on older snapshots and other sports. */
  scoringPosition?: boolean;
  brk: TileBreakView;
  source: TileSource | null;
  detection: DetectionMode;
  /** Commercial detection is off for this stream. Absent on older snapshots (detection on). */
  breaksOff?: boolean;
  /** A linear channel. Commercial detection stays off. Absent on older snapshots. */
  linear?: boolean;
  delayMs: number;
  /** The user edited the delay. Absent on older snapshots. */
  delayLocked?: boolean;
  /** What a decoded picture is doing. Absent on older snapshots. */
  picture?: PictureStatus;
  matchedBy: string | null;
  /** Final and the user picked Keep watching: not auto-muted while it holds the audio (R11). */
  kept?: boolean;
  /** Final, and this tile held the audio on the tick it went final. */
  hadAudio?: boolean;
  /** Clock read off the stream, such as "Q3 12:04". Absent until a frame shows one. */
  screenClock?: string | null;
  /** Engine time when this final leaves the grid unless the user keeps it (ADR-016). */
  closesAt?: number | null;
  /** The full countdown, so the bar is remaining / closeTotalMs. */
  closeTotalMs?: number | null;
  /**
   * How often to sample this tile's picture, from the engine: the commercial check, or twice
   * that in the lower-scoring half of the decoded tiles (ez-006). 0 or absent: use Settings.
   */
  sampleMs?: number;
  /** When this stream was opened. Absent on a tile with no stream and in the demo (ez-087). */
  openedAt?: number;
}

export type PictureStatus = 'off' | 'learning' | 'reading' | 'held';

export interface Caption {
  reason: ReasonId;
  reasonLabel: string;
  kicker: string;
  headline: string;
  context: string;
  /** Live gameplay, a highlight or unknown: the reason string carries it (SPEC §3.8). */
  content: ContentType;
  /** Short reason with the content type, such as "Live — CWT two-minute drill". */
  reasonText: string;
}

/** How firmly the featured tile is held (core `engine::DwellView`). */
export interface DwellView {
  /** How long the tile has been featured. */
  onAirMs: number;
  /** Points a challenger needs over the featured FeatureScore now (stickiness + margin, eased, or 0). */
  barrier: number;
  /** The featured game's moment ended, it went to garbage time or its picture degraded. */
  free: boolean;
  /** Best challenger's score over what it would need, in thousandths (the meter fill). */
  pressurePermille: number;
  label: string;
  /** A big moment holds the featured tile for this much longer (absent when no hold). */
  holdMs?: number | null;
}

/** One FeatureScore with its parts (core `director::score::FeatureBreakdown`, SPEC §3). */
export interface FeatureBreakdown {
  situation: number;
  sportWeight: number;
  playoff: number;
  liveness: number;
  content: number;
  userTeam: number;
  userSport: number;
  anticipation: number;
  swing: number;
  upsetRanked: number;
  highImplication: number;
  /** ImminentBonus: a score may be one snap, shot or pitch away (older snapshots omit it). */
  imminent?: number;
  /** The user's sport and team multiplier on the whole score (ez-085). Absent at 1x. */
  userMultiplier?: number;
  total: number;
}

/** One row of the director rail (core `director::TileScore`). */
export interface TileScore {
  tile: number;
  gameId: string;
  matchup: string;
  /** FeatureScore, rounded to 0.1. Unbounded: playoff and sport multipliers can pass 100. */
  score: number;
  reason: ReasonId;
  reasonText: string;
  content: ContentType;
  /** The delayed-stream lookahead bonus is part of this score. */
  anticipation: boolean;
  /** Garbage time (sticky until the margin comes back under the line). */
  garbage: boolean;
  excluded: boolean;
  breakState: BreakState;
  breakdown: FeatureBreakdown;
  /** A big moment is coming up on this game's stream (core `TileScore::moment_next`, ez-080). */
  momentNext?: boolean;
}

export interface ToastView {
  id: number;
  kind: ToastKind;
  text: string;
  at: number;
}

/** Snapshot headline. No teaser or article text; the summary card loads those with get_news. */
export interface NewsCard {
  id: string;
  source: string;
  builtin: boolean;
  headline: string;
  at: number;
  /** Local ezimg: URL, or null until the picture is cached. */
  image: string | null;
  sport: Sport | null;
  teams: string[];
  /** The teams the confidence rule kept (ez-012): only these show a logo on the thumbnail. */
  teamsConfident?: string[];
  gameId: string | null;
  yourTeam: boolean;
  onTile: number | null;
  alsoIn: number;
}

/** One stored headline, returned by get_news. Plain text only. */
export interface NewsItem {
  id: string;
  feedId: string;
  source: string;
  builtin: boolean;
  headline: string;
  teaser: string | null;
  author: string | null;
  categories: string[];
  via: string | null;
  at: number;
  atFromFeed: boolean;
  firstSeen: number;
  url: string | null;
  image: string | null;
  sport: Sport | null;
  teams: string[];
  /** The teams the confidence rule kept (ez-012): only these show a logo on the thumbnail. */
  teamsConfident?: string[];
  gameId: string | null;
  alsoIn: string[];
}

export interface NewsView extends NewsItem {
  yourTeam: boolean;
  onTile: number | null;
}

export interface NewsPage {
  items: NewsView[];
  rev: number;
  counts: { stories: number; feedsOn: number; forYourTeams: number };
  updatedAt: number | null;
  failing: number;
  stale: boolean;
}

export interface NewsQuery {
  ids?: string[];
  sport?: Sport | null;
  source?: string | null;
  team?: string | null;
  myTeams?: boolean;
  before?: number | null;
  /** With `before`: the id of the last story shown, so stories sharing its time still page. */
  beforeId?: string | null;
  limit?: number;
}

export interface FeedStatusView {
  id: string;
  label: string;
  host: string;
  builtin: boolean;
  enabled: boolean;
  sport: Sport | null;
  team: string | null;
  order: number;
  state: 'working' | 'failing' | 'paused' | 'checking' | 'new';
  reason: string | null;
  lastOkAt: number | null;
  items: number;
  hasImages: boolean;
}

export interface FeedCheck {
  kind: string;
  title: string;
  items: number;
  newestAt: number | null;
  withImages: number;
  withoutLink: number;
  inferredSport: Sport | null;
  preview: NewsItem[];
  alternates: string[];
}

export interface Clip {
  id: string;
  title: string;
  durationSecs: number;
  gameId: string | null;
  channel: string;
  videoId: string | null;
  url: string | null;
  /** The video's picture: a local `ezimg:` URL. Absent until it is cached, and in the demo. */
  image?: string | null;
  at: number;
}

/** Data-feed problem or empty-state line (core `health::DataStatus`). Plain words, hosts only. */
export type DataStatusKind = 'offline' | 'rate_limited' | 'adapter_error' | 'no_games' | 'no_adapter';
export type DataRecovery = 'retry_now' | 'open_settings';

export interface DataStatus {
  kind: DataStatusKind;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  /** Milliseconds until the next automatic try; null waits for the user. */
  retryInMs: number | null;
  /** Age of the newest data on screen; null when nothing has loaded yet. */
  dataAgeMs: number | null;
  actions: DataRecovery[];
}

export interface UiSnapshot {
  now: number;
  mode: EngineMode;
  games: GameView[];
  tiles: TileView[];
  featured: number | null;
  pinned: number | null;
  directorOn: boolean;
  audioFollow: boolean;
  audioTile: number | null;
  caption: Caption | null;
  dwell: DwellView | null;
  /** The director rail: every tile's FeatureScore, best first, excluded tiles last. */
  scores: TileScore[];
  toasts: ToastView[];
  news: NewsCard[];
  newsRev?: number;
  /** Bumped when a cached game summary changes. The body stays off the snapshot. */
  detailRev?: number;
  clips: Clip[];
  /** Absent when the data feed is healthy (and always in demo mode). */
  dataStatus?: DataStatus | null;
  /** The phone's screens (core `director/slots.rs`). Absent until the phone sends `set_slots`. */
  slots?: SlotsView | null;
  /**
   * Auto's layout shape (core `director/auto_layout.rs`): `grid` when no game in play leads the
   * others by more than the switch margin, else `main_plus`; `focus` while the featured game is
   * shown alone, for a big lead or a big moment coming up (ez-080). Absent on old snapshots.
   */
  autoStyle?: AutoStyle;
  /**
   * Tiles that size Auto's grid, after the layout wait. Absent on old snapshots, which then size
   * from the live tiles. An empty list is a settled "nobody is on".
   */
  autoOn?: number[];
  /**
   * League marks the scoreboards sent (ez-012), as local `ezlogo:` URLs once cached. A news
   * thumbnail with no confident team shows its sport's mark. Absent until a board sends one.
   */
  leagueMarks?: LeagueMark[];
  /** Starred teams from the league lists, for news thumbnails of teams with no game on the board. */
  newsTeams?: RosterTeam[];
  /** The big moments of today's games, in the order they came to light. Absent until there is one. */
  moments?: Moment[];
  /** The day in short, once its last game is over (ez-065). */
  daySummary?: DaySummary;
  /** The brackets of the tournaments on the scoreboards (ez-090). Absent when there is none. */
  brackets?: BracketView[];
  /** The playoffs that were opened from the Sports section (ez-091). Absent until one is. */
  playoffs?: PlayoffView[];
  /** Old games that were taken out, oldest first. Absent until there is one (ez-087). */
  removals?: Removal[];
}

/** A playoff bracket (core `bracket::BracketView`, ez-090). */
export interface BracketView {
  /** The tournament: "cfp". */
  id: string;
  sport: Sport;
  /** "College Football Playoff". */
  title: string;
  /** "CFP". */
  short: string;
  /** First round first. */
  rounds: BracketRound[];
  /** The round being played or up next, as a place in `rounds`. */
  current: number;
}

export interface BracketRound {
  name: string;
  /** Top to bottom. */
  matchups: BracketMatchup[];
}

export interface BracketMatchup {
  /** "r2-1": the round and the place in it. */
  id: string;
  /** Absent while the feed does not have the game yet. */
  gameId?: string;
  /** Where it is played, from the headline: "Rose Bowl". */
  site?: string;
  /** The matchup the winner goes to. Absent on the last game, and while it is not known. */
  next?: string;
  status: GameStatus;
  clockLabel: string;
  startsAt?: number | null;
  /** The stream is behind the feed, so there is no score here yet. */
  scorePending: boolean;
  broadcasts?: string[];
  /** Top and bottom. */
  slots: [BracketSlot, BracketSlot];
  /** The conference, league or region it is in. Absent once those have met (ez-091). */
  group?: string;
  /** Absent for a single game (ez-091). The slots' scores are wins then. */
  series?: BracketSeries;
}

/** The matchup's other fields are about the game of it that is on, or the next one. */
export interface BracketSeries {
  bestOf: number;
  /** Which game of the series that is. Absent when none is on the schedule. */
  game?: number;
  /** The score of the game that is on, top and bottom. */
  points?: [number, number];
}

export interface BracketSlot {
  /** Absent until it is known who plays here. */
  team?: Team;
  seed?: number;
  /** In place of a number: "A1", "WC2" (the NHL, ez-091). */
  label?: string;
  /** Absent before the game and while its score is pending. */
  score?: number;
  won: boolean;
  /** The two teams whose winner comes here. One entry: the name of that game, as its teams are not known. */
  awaits?: string[];
  /** Who comes here when it is not the winner of `awaits` (ez-091). */
  comes?: 'loser' | 'lowest_seed' | 'other_winner' | 'other_conference';
}

/** A league's playoffs, real or projected (core `playoffs::PlayoffView`, ez-091). */
export interface PlayoffView {
  sport: Sport;
  state: 'loading' | 'ready' | 'failed' | 'early' | 'none' | 'no_feed';
  /** "2026-27". */
  season?: string;
  /** Set for a projection: where its seeds are from. Absent for the real bracket. */
  projected?: 'standings' | 'committee' | 'poll' | 'projected_field';
  /** When the seeds or the scores are from. Absent once every game is over. */
  asOf?: number;
  /** The season is over, and the next one has not started. */
  offSeason: boolean;
  /** Something could not be read, so games may be missing or old. */
  partial: boolean;
  bracket?: BracketView;
}

/** Why a game was taken out (core `open_times::RemovalReason`). */
export type RemovalReason = 'ended' | 'called_off' | 'open_too_long' | 'off_board' | 'by_user';

/** One line of the removal log (core `open_times::Removal`). It outlives a restart. */
export interface Removal {
  at: number;
  /** Null for a stream that was only in Sources. */
  tile: number | null;
  name: string;
  reason: RemovalReason;
  openedAt: number | null;
  /** False when the stream stays in Sources, such as a channel. */
  sourceRemoved: boolean;
}

/** The end-of-day summary (core `timeline::DaySummary`, ez-065). At least one list has something. */
export interface DaySummary {
  /** A time on that day, to name it with. */
  at: number;
  /** The games that went final. */
  finals: number;
  /** Biggest first. */
  swings: DayResult[];
  /** Least likely first. */
  upsets: DayResult[];
  /** In the order you have your favorites. */
  favorites: DayResult[];
}

/** A game that is over, or one bout of a card. */
export interface DayResult {
  gameId: string;
  sport: Sport;
  /** The winner is first. Without one, the away side is. */
  sides: [ResultSide, ResultSide];
  /** False for a draw, and for a bout that nobody won. */
  won: boolean;
  /** Where the winner stood at its lowest. Only on a swing. `winPct` is there when the feed had it. */
  low?: { down: number; clock?: string; winPct?: number };
  /** The winner's chance before the game, in percent. Only on an upset, when the feed has it. */
  pregamePct?: number;
  /** How a bout ended: "by submission · R1 3:07". */
  how?: string;
}

export interface ResultSide {
  name: string;
  rank?: number;
  /** A fighter has none. */
  score?: number;
  favorite?: boolean;
}

/** One row of the Moments timeline (core `timeline::Moment`, ez-056). */
export interface Moment {
  id: number;
  gameId: string;
  /** When it happened, in the feed's time. */
  at: number;
  sport: Sport;
  /** "CWT–IWS". On a fight card, the bout: "Oliveira vs. Lopes". */
  matchup: string;
  /** "Go-ahead touchdown", "Knockdown", "Oliveira by submission". */
  label: string;
  /** The team that made the play. Absent when the feed does not say, and on a fight card. */
  team?: string;
  /** "Q4 1:58", "67'", "Bot 9th". */
  clock?: string;
  /** Away and home, after the play. A fight card has none. */
  score?: [number, number];
  /** 1 decisive, 2 a big score or play, 3 any other. */
  tier: 1 | 2 | 3;
}

/** A scoreboard's league mark (ez-012). Logos are local cache URLs, or null until cached. */
export interface LeagueMark {
  sport: Sport;
  label: string;
  name: string;
  logo?: string | null;
  logoDark?: string | null;
}

/** Auto's shape: a main tile plus the rest, equal tiles, or the featured game alone. */
export type AutoStyle = 'main_plus' | 'grid' | 'focus';

// ---- the phone's screens (crates/endzone-core/src/director/slots.rs) ----

export type SlotPhase = 'live' | 'break' | 'returning';

export interface SlotCandidate {
  tile: number;
  /** Comparable director score (core `slot_score`). */
  score: number;
  phase: SlotPhase;
  /** Engine time the phase began. */
  since: number;
  keptFinal: boolean;
}

export type PromotionKind = 'margin' | 'program' | 'listening' | 'manual';

export interface Promotion {
  id: number;
  at: number;
  kind: PromotionKind;
  incoming: number;
  outgoing: number;
}

/** Why a shown tile can't be replaced right now. */
export type SlotGuard = 'pinned' | 'listening' | 'program' | 'new' | 'break' | 'returning' | 'kept';

export interface SlotsView {
  capacity: number;
  /** Swap margin: the director's switch margin (`directorMargin`). */
  margin: number;
  protectMs: number;
  breakGraceMs: number;
  returnGraceMs: number;
  removeMs: number;
  /** Tiles on screen, in screen order. */
  order: number[];
  pins: number[];
  /** The newest promotion (the toast). */
  last: Promotion | null;
  /** Every tile that can play here, with its slot score. */
  candidates: SlotCandidate[];
  /** Score a waiting game needs to come on screen, or null. */
  cutLine: number | null;
  next: { tile: number; score: number } | null;
  /** Guarded shown tiles; a tile that is absent is replaceable. */
  guards: Partial<Record<number, SlotGuard>>;
}

export type Command =
  | { type: 'toggle_pin'; tile: number }
  | { type: 'feature'; tile: number }
  | { type: 'unpin' }
  | { type: 'its_back'; tile: number }
  | { type: 'not_a_break'; tile: number }
  | { type: 'reset_scorebug'; tile: number }
  | { type: 'set_commercials'; tile: number; on: boolean }
  | { type: 'set_director'; on: boolean }
  | { type: 'set_audio_tile'; tile: number }
  | { type: 'clear_audio' }
  | { type: 'keep_stream'; tile: number }
  | { type: 'nudge_delay'; tile: number; delta_ms: number }
  | { type: 'set_delay_follow'; tile: number; on: boolean }
  | {
      type: 'observe_frame';
      tile: number;
      width: number;
      height: number;
      gray: string;
      read?: { text: string; x: number; y: number; w: number; h: number }[] | null;
      ocr?: {
        width: number;
        height: number;
        top: number;
        top_frac: number;
        bottom_frac: number;
        gray: string;
      } | null;
    }
  | { type: 'map_tile'; tile: number; game_id: string | null }
  /** The phone's screens: capacity 1–4 turns the layer on, 0 off. */
  | { type: 'set_slots'; capacity: number; unplayable: number[] }
  | { type: 'keep_slot'; id: number }
  | { type: 'pin_slot'; tile: number }
  | { type: 'swap_slot'; outgoing: number; incoming: number }
  | { type: 'trade_slots'; a: number; b: number }
  | { type: 'add_slot'; tile: number }
  | { type: 'remove_slot'; tile: number }
  /** A bracket is on screen, so the core reads its structure. With a sport: that league's playoffs. */
  | { type: 'open_bracket'; sport?: Sport };

export interface CommandResult {
  ok: boolean;
  message: string | null;
}

// ---- settings & sources (src-tauri/src/settings.rs, sources commands) ----

export type DataAdapterId = 'demo' | 'espn';
/** Sports an extra scoreboard path may be tagged with (core `Prefs::espn_paths`). */
export type ExtraBoardSport =
  'pro_football' | 'hockey' | 'pro_basketball' | 'baseball' | 'college_basketball' | 'soccer';

export interface EspnSportPath {
  /** One of [`ExtraBoardSport`]; the core drops rows with any other value. */
  sport: string;
  /** Relative scoreboard path the user typed. EndZone ships none. */
  path: string;
}

/** One row in Settings. A built-in row stores the id and the switch; the shell fills the URL. */
export interface NewsFeedPref {
  id: string;
  label: string;
  url: string;
  enabled: boolean;
  sport?: string;
  team?: string;
  builtin: boolean;
}

/** A YouTube channel (`UC…`) or playlist the Clips section reads (ez-028). */
export interface ClipSourcePref {
  id: string;
  /** The user's name for it. Empty shows the channel's or playlist's own title. */
  label: string;
  enabled: boolean;
}

/** A channel Settings can add with one press. */
export interface ClipPreset {
  id: string;
  label: string;
}

/** How a clip source was last read. */
export interface ClipSourceStatus {
  id: string;
  /** Its own title, once a read gave one. */
  title: string;
  state: FeedStatusView['state'];
  reason: string | null;
  lastOkAt: number | null;
  clips: number;
}

/** What a pasted address leads to. `id` null: nothing EndZone can read. */
export interface ClipSourceCheck {
  id: string | null;
  title: string;
  clips: number;
  problem: string | null;
}

export interface Settings {
  dataAdapter: DataAdapterId;
  /** User acknowledged the personal-use-only notice for the ESPN adapter. */
  espnPersonalUseAck: boolean;
  /** Points a challenger must beat the featured game by right after a cut (margin, 0–40; eases, ez-082). */
  directorMargin: number;
  /** Stickiness bonus the featured game keeps (0–20). */
  directorStickiness: number;
  /** Score multiplier for a highlight or replay (0.1–1.0; 1 turns the discount off). */
  highlightDiscount: number;
  /**
   * How sure the watermark reader must be before it calls a REPLAY / HIGHLIGHT / LIVE tag or the
   * network mark (0.5–0.95; core `WatermarkConfig::enter`).
   */
  watermarkConfidence: number;
  /** Look ahead of delayed streams and switch early for a big moment. */
  directorLookahead: boolean;
  /** Always feature a favorite team's close, late game. */
  favoriteMustFeature: boolean;
  featuredBreakPolicy: 'swap_to_next_best' | 'hold_slate';
  pinMode: 'pause_for_tile' | 'turn_director_off';
  newsFeeds: NewsFeedPref[];
  /** Headlines on the Live page. */
  newsOnLive: boolean;
  /** Fill spare multiview tiles with headlines. */
  newsFillTiles: boolean;
  /** Download feed pictures on a metered connection. */
  newsImagesOnMetered: boolean;
  /** YouTube channels and playlists for the Clips section. Read without a key. */
  clipSources: ClipSourcePref[];
  /** Read-only, from the shell: the channels Settings suggests. */
  clipPresets: ClipPreset[];
  /** Never the key itself: "not set" / "set (…7f2a)". */
  youtubeKeyHint: string;
  /**
   * Read-only, from the shell: a system text engine reads the picture's top and bottom bands
   * (Windows, macOS, Android). When false, picture samples skip capturing them (ez-006).
   * Missing (browser preview) captures them as before.
   */
  systemText?: boolean;
  useMpvForTuners: boolean;
  /** The Live page's background follows the games on it (ez-026). Off is the still one. */
  dynamicBackground: boolean;
  /** The display stays on while a stream plays on the multiview (ez-055), on desktop and phone. */
  keepAwake: boolean;
  /** Add-on manifests the user saved. Empty until they save one. */
  savedAddons: { name: string; url: string }[];
  /** Favorite-sport ids, first pick first. The director gives the first a UserSportBonus. */
  favoriteSports: string[];
  /** Teams the user starred. The director adds a UserTeamBonus when they play. */
  favoriteTeams: FavoriteTeam[];
  /** How much the director wants each sport's games, by favorite-sport id (ez-085). Absent: 1x. */
  sportMultipliers: SportMultipliers;
  /** The same for the teams the user picked. */
  teamMultipliers: TeamMultiplier[];
  /** Extra scoreboards for the ESPN adapter. Empty means the college board only. */
  espnSportPaths: EspnSportPath[];
  /** One volume for every stream, 0–100 (client gain, applied after the audio rules). */
  masterVolume: number;
  /** Mute all (M). Leaves which tile has the audio alone. */
  masterMuted: boolean;
  /** Timing (Settings → Timing), all in ms. The shell clamps each into its bounds. */
  /** How often a decoded stream's picture is checked for a commercial (250–5000). */
  breakCheckMs: number;
  /** Scoreboard poll interval (5000–120000). */
  scoreboardPollMs: number;
  /** Play-by-play poll interval for the high-leverage games (5000–120000). */
  playsPollMs: number;
  /** How long the director stays on a game after its big moment airs (0–120000). */
  bigMomentHoldMs: number;
  /** Assumed delay of a stream nobody measured or set (0–180000). */
  defaultStreamDelayMs: number;
  /** How long Auto must want a new shape before the grid changes (0–60000). */
  autoLayoutSettleMs: number;
  /** Auto shows a standout, or a game with a big moment coming up, alone (ez-080). */
  autoLayoutFocus: boolean;
  /**
   * First-run setup was finished or skipped (Blitz ez-007). False only on a fresh install (no
   * settings file yet); setup then opens by itself once. Settings › Run setup again leaves it.
   */
  setupDone: boolean;
}

/** What the desktop shell knows about the display (`get_display_mode`, ez-002). */
export interface DisplayMode {
  gameMode: {
    /** SteamOS Game Mode or Steam's gamepad UI: the window stays fullscreen, Deck power savers apply. */
    detected: boolean;
    /** The variables that matched, e.g. `XDG_CURRENT_DESKTOP=gamescope`. */
    signals: string[];
  };
  /** `--fullscreen` was on the command line. */
  launchFullscreen: boolean;
  /** The main window is fullscreen. */
  fullscreen: boolean;
}

export interface UserSource {
  id: string;
  label: string;
  kind: SourceKind;
  broadcastHint: string | null;
  /** Stream title and other text used to match a game. */
  matchText?: string;
  origin: string;
}

export interface TileAssignment {
  index: number;
  sourceId: string | null;
  gameId: string | null;
  matchedBy: string | null;
  delayMs: number;
  detection: DetectionMode;
}

export interface SourcesState {
  sources: UserSource[];
  tiles: TileAssignment[];
  /** Settings › Sources entries in rank order (1 = tried first). Absent on older shells. */
  entries?: SourceEntry[];
  /** Game id → the stream tried first for it. */
  pins?: PinView[];
  /** Removed in the last ten seconds; Undo can bring them back. */
  pending?: PendingRemoval[];
}

export type EntryKind = 'playlist' | 'addon' | 'stream_link' | 'tuner';
export type EntryStatus = 'unchecked' | 'working' | 'failing' | 'needs_setup' | 'paused';

export interface GroupView {
  name: string;
  count: number;
  on: boolean;
}

/** One thing the user added: a playlist, an add-on, a stream link or an antenna tuner. */
export interface SourceEntry {
  id: string;
  kind: EntryKind;
  kindLabel: string;
  name: string;
  enabled: boolean;
  rank: number;
  address: string;
  host: string;
  carries: string;
  status: EntryStatus;
  /** Why the last check failed (with the next step), or a note on a working source. */
  reason: string;
  lastChecked: number | null;
  channelCount: number;
  hiddenCount: number;
  skipped: number;
  groups: GroupView[];
  catalogsOff: string[];
  headers: [string, string][];
  version: string;
}

export interface PinView {
  gameId: string;
  sourceId: string;
  label: string;
}

export interface PendingRemoval {
  entryId: string;
  name: string;
  channels: number;
  expiresAt: number;
}

export interface ChannelView {
  id: string;
  name: string;
  group: string;
  hidden: boolean;
  groupOff: boolean;
  host: string;
}

export type DetectedKind = 'm3u_text' | 'playlist_url' | 'addon' | 'stream_link' | 'tuner' | 'unknown';

export interface SourcePreview {
  kind: DetectedKind;
  address: string;
  host: string;
  name: string;
  checks: { ok: boolean; text: string }[];
  playlist: {
    channels: number;
    skipped: number;
    protected: number;
    groups: { name: string; count: number }[];
    first: string[];
  } | null;
  problem: { reason: string; nextStep: string } | null;
  addon: AddonInfo | null;
}

export interface AddonInfo {
  name: string;
  version: string;
  supportsLive: boolean;
  hasStreams: boolean;
  catalogs: { key: string; name: string; type: string; on: boolean }[];
  configureUrl: string;
  update: string | null;
}

export interface SaveSourceRequest {
  kind: DetectedKind;
  address?: string;
  text?: string;
  name?: string;
  carries?: string;
  headers?: [string, string][];
  force?: boolean;
  failedReason?: string;
  groupsOff?: string[];
}

export type EntryChange =
  | { type: 'enable'; on: boolean }
  | { type: 'rename'; name: string }
  | { type: 'move'; to: number }
  | { type: 'stream_link'; name: string; address: string; carries: string; headers: [string, string][] }
  | { type: 'addon_address'; address: string }
  | { type: 'hide_channels'; ids: string[]; hidden: boolean }
  | { type: 'hide_group'; group: string; hidden: boolean }
  | { type: 'group'; group: string; on: boolean }
  | { type: 'catalog'; key: string; on: boolean }
  | { type: 'rename_channel'; channel: string; name: string };

export interface FoundStream {
  sourceId: string;
  entryId: string;
  entryName: string;
  entryKind: EntryKind;
  entryEnabled: boolean;
  label: string;
  gameId: string | null;
  game: string;
  reason: string;
  pinned: boolean;
}

export interface TestVerdict {
  ok: boolean;
  reason: string;
  nextStep: string;
}

export interface HandlingLine {
  text: string;
  supported: boolean;
}

export type CatalogRole = 'game' | 'channel';

export interface ListedChannel {
  id: string;
  type: string;
  name: string;
  description?: string | null;
  catalog: string;
  /** A matchup is a game. Anything else in the catalog is a linear network. */
  role: CatalogRole;
}

/** A sports network from a saved add-on, offered when no game is on. */
export interface LinearChannel {
  id: string;
  type: string;
  name: string;
  description: string;
  manifestUrl: string;
  /** Local cache URL for the network mark, once the shell has downloaded it. */
  logo?: string | null;
}

export interface ManifestRead {
  name: string;
  version: string;
  supportsLive: boolean;
  hasStreams: boolean;
  catalogs: { type: string; id: string; name: string | null }[];
  handling: HandlingLine[];
  channels: ListedChannel[];
}

export interface StreamTriage {
  accepted: { label: string; kind: SourceKind; notWebReady: boolean; handledAs: string }[];
  ignored: [string, string][];
}

export interface TunerChannel {
  number: string | null;
  name: string;
  url: string;
  hd: boolean;
  drm: boolean;
  group: string | null;
  headers: [string, string][];
}
