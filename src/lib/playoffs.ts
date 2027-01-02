import type { BracketView, GameView, PlayoffView, Sport, UiSnapshot } from '../types';
import { BRACKET_TEXT, matchupPhase } from './bracket';
import { dateText } from './format';
import { SPORT_TAB_SHORT } from './liveConfig';
import { LEAGUE_ORDER, tabForSport, type SportTab } from './sportTabs';

/**
 * The Brackets button of the Sports section (ez-091): every league with playoffs, the real bracket
 * or the projected one. The core reads and draws them (`crates/endzone-core/src/playoffs.rs`). This
 * file has the words and which league is shown. ADR-021, see docs/adrs/021-playoffs-for-every-sport.md.
 */
export const PLAYOFF_TEXT = {
  /** The button in the row of sports. */
  button: 'Brackets',
  buttonName: 'Playoff brackets',
  leagues: 'League',
  parts: 'Part of the bracket',
  projected: 'Projected',
  /** Where a projection's seeds are from, before the time they are from. */
  seeds: {
    standings: 'From the standings of',
    committee: "From the playoff committee's ranking of",
    poll: 'From the AP poll of',
    projected_field: 'From the projected tournament field of',
  },
  season: (name: string) => `${name} season`,
  ifItEnded: 'Not the real bracket yet. This is who would play if the regular season ended now.',
  seasonOver: 'This season is over. The next bracket shows here once its games start.',
  drawnAgain:
    'The pairs are drawn again after the first round. The 1 seed then plays the lowest seed still in.',
  scoresFrom: (time: string) => `Scores as of ${time}. Open the bracket again for newer ones.`,
  partial: 'Some of this could not be read, so parts may be missing or old.',
  retry: 'Try again',
  bestOf: (games: number) => (games > 1 ? `Best of ${games}` : 'One game'),
  loading: 'Reading the bracket…',
  failed: ['The bracket could not be read.', 'Check the connection, then try again.'],
  early: ['No games yet this season.', 'A projected bracket shows here after the first ones.'],
  none: ['No playoff bracket right now.', 'The data feed has no playoff games or seeds for this league.'],
  no_feed: ['Brackets come from live data.', 'Turn on the ESPN site API in Settings to see them.'],
} as const;

/** The leagues with playoffs, in Home's order. Soccer is a league table, and a fight card has no rounds. */
const WITH_PLAYOFFS: readonly Sport[] = [
  'pro_football',
  'basketball',
  'baseball',
  'hockey',
  'college_football',
  'college_basketball',
];

export const PLAYOFF_LEAGUES: readonly { sport: Sport; label: string }[] = LEAGUE_ORDER.flatMap((tab) =>
  WITH_PLAYOFFS.filter((sport) => tabForSport(sport) === tab).map((sport) => ({
    sport,
    label: SPORT_TAB_SHORT[tab],
  })),
);

/** For the picker of either screen. */
export const LEAGUE_NAMES: readonly string[] = PLAYOFF_LEAGUES.map((l) => l.label);
export const leagueAt = (sport: Sport) => PLAYOFF_LEAGUES.findIndex((l) => l.sport === sport);

/** The league the button opens: the one that is filtered to, one whose playoffs are on, or the first. */
export function firstPlayoffs(tab: SportTab, brackets: readonly BracketView[]): Sport {
  const picked = WITH_PLAYOFFS.find((sport) => tabForSport(sport) === tab);
  return picked ?? brackets[0]?.sport ?? PLAYOFF_LEAGUES[0]!.sport;
}

export interface OpenPlayoffs {
  sport: Sport;
  label: string;
  bracket: BracketView | undefined;
  /** Absent for a bracket that is drawn from the boards (ez-090), which has nothing to add. */
  view: PlayoffView | undefined;
}

/** A league's playoffs as they are now. The boards' own bracket goes first. */
export function playoffsOf(
  { brackets, playoffs }: Pick<UiSnapshot, 'brackets' | 'playoffs'>,
  sport: Sport,
): OpenPlayoffs {
  const label = PLAYOFF_LEAGUES.find((l) => l.sport === sport)?.label ?? '';
  const onBoards = brackets?.find((b) => b.sport === sport);
  if (onBoards) return { sport, label, bracket: onBoards, view: undefined };
  const view = playoffs?.find((p) => p.sport === sport) ?? {
    sport,
    state: 'loading' as const,
    offSeason: false,
    partial: false,
  };
  return { sport, label, bracket: view.bracket, view };
}

const AS_OF: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

/** "From the standings of Jan 1, 8:00 PM", for a projection. */
export function seedsLine({ projected, asOf }: PlayoffView): string | null {
  if (!projected || asOf == null) return null;
  return `${PLAYOFF_TEXT.seeds[projected]} ${dateText(AS_OF, asOf)}`;
}

/** What there is to say over a league's bracket. */
export function playoffNotes(
  { projected, offSeason, asOf, bracket, partial }: PlayoffView,
  games: readonly GameView[],
): string[] {
  const all = bracket?.rounds.flatMap((r) => r.matchups) ?? [];
  const redrawn = all.some((m) => m.slots.some((s) => s.comes === 'lowest_seed'));
  // The scores of a game on the boards are always new. One that is on nowhere else was read once.
  const old = all.some((m) => matchupPhase(m) === 'live' && !games.some((g) => g.id === m.gameId));
  return [
    projected ? PLAYOFF_TEXT.ifItEnded : null,
    offSeason ? PLAYOFF_TEXT.seasonOver : null,
    redrawn ? PLAYOFF_TEXT.drawnAgain : null,
    old && asOf != null ? PLAYOFF_TEXT.scoresFrom(dateText(AS_OF, asOf)) : null,
    partial ? PLAYOFF_TEXT.partial : null,
  ].filter((line) => line != null);
}

export interface BracketPart {
  name: string;
  bracket: BracketView;
}

/** More games than this in one round are too many for one tree. */
const TREE_MAX = 16;

/**
 * A bracket as trees that fit: the whole one, or each region and then the rounds after them, from the
 * regions' last games on.
 */
export function bracketParts(bracket: BracketView): BracketPart[] {
  const { rounds } = bracket;
  if (rounds.every((r) => r.matchups.length <= TREE_MAX)) return [{ name: bracket.title, bracket }];
  const part = (name: string, kept: typeof rounds): BracketPart => {
    const current = kept.findIndex((r) => r.name === rounds[bracket.current]?.name);
    return { name, bracket: { ...bracket, rounds: kept, current: Math.max(0, current) } };
  };
  const groups = new Set(rounds.flatMap((r) => r.matchups.map((m) => m.group)));
  const met = rounds.findIndex((r) => r.matchups.every((m) => !m.group));
  const regions = [...groups].flatMap((group) =>
    group
      ? [
          part(
            group,
            // The picker names the region, so its games do not.
            rounds
              .map((r) => ({
                ...r,
                matchups: r.matchups.flatMap((m) => (m.group === group ? [{ ...m, group: undefined }] : [])),
              }))
              .filter((r) => r.matchups.length > 0),
          ),
        ]
      : [],
  );
  return met > 0 ? [...regions, part(rounds[met]!.name, rounds.slice(met - 1))] : regions;
}

/** The part to start with: one with a game on, the last one when the regions are done, or the first. */
export function partOnNow(parts: readonly BracketPart[], bracket: BracketView): number {
  const on = parts.findIndex((p) =>
    p.bracket.rounds.some((r) => r.matchups.some((m) => matchupPhase(m) === 'live')),
  );
  if (on >= 0) return on;
  const grouped = bracket.rounds[bracket.current]?.matchups.some((m) => m.group) ?? true;
  return grouped ? 0 : parts.length - 1;
}

/** The title over the page: the bracket's own, or the league's while there is none. */
export function playoffTitle({ bracket, label }: OpenPlayoffs): string {
  return bracket?.title ?? BRACKET_TEXT.entry(label);
}
