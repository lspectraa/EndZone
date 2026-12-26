import { beforeStart, startsText } from '../../lib/beforeStart';
import { liveDown } from '../../lib/field';
import { CARD_TEXT, boutNow, boutName } from '../../lib/fightCard';
import { matchup, mmss } from '../../lib/format';
import { breakKind, BREAK_KINDS } from '../../lib/multiview';
import { directorLine } from '../../lib/reasons';
import { statusOf } from '../../lib/liveFilters';
import { webPlayable } from '../../players';
import type { GameView, Promotion, TileView, UiSnapshot } from '../../types';

export {
  filterGames,
  groupGames,
  isFavoriteGame,
  type GameFilter,
  type GameGroups,
} from '../../lib/liveFilters';

/** Why a tile's stream can't play on the phone (null: it can). */
export type Unplayable = 'no_source' | 'desktop_only' | 'needs_mpv';

/**
 * Provider windows (sign-in services) are desktop-only (Spectra's decision 1). Raw MPEG-TS needs
 * mpv on the desktop too, so it doesn't play here either. Every stream the desktop's built-in
 * player takes (HLS and progressive over http or https, tuners, M3U, add-ons) plays the same.
 */
export function unplayable(t: TileView): Unplayable | null {
  const k = t.source?.kind;
  if (!k) return 'no_source';
  if (k.kind === 'provider_window') return 'desktop_only';
  if ((k.kind === 'stream_url' || k.kind === 'tuner') && !webPlayable(k.url)) return 'needs_mpv';
  return null;
}

export const playableHere = (t: TileView): boolean => unplayable(t) === null;

export const UNPLAYABLE_TEXT: Record<Unplayable, string> = {
  no_source: 'No stream yet',
  desktop_only: 'Opens on the desktop',
  needs_mpv: 'Needs mpv on the desktop',
};

export function gameFor(snap: Pick<UiSnapshot, 'games'>, t: TileView | undefined): GameView | undefined {
  return t?.gameId ? snap.games.find((g) => g.id === t.gameId) : undefined;
}

/** "TEX–LSU", or the stream's label, or "Tile 3". */
export function tileName(t: TileView, g: GameView | undefined): string {
  if (g) return matchup(g);
  return t.source?.label || `Tile ${t.index + 1}`;
}

/**
 * "MIZ 14 · UGA 20" (a scheduled game, or a score the stream has not shown yet, omits the numbers). An
 * MMA card has no score: "UFC 336", and the bout it is at is in its status.
 */
export function scoreLine(g: GameView): string {
  if (g.fightCard) return matchup(g);
  if (g.status === 'scheduled' || g.scorePending) return `${g.away.abbr} · ${g.home.abbr}`;
  return `${g.away.abbr} ${g.awayScore} · ${g.home.abbr} ${g.homeScore}`;
}

/** Time in the current break, "1:42". */
export function breakClock(t: TileView, now: number): string {
  return mmss(Math.max(0, now - t.brk.since) / 1000);
}

export const isCommercial = (t: TileView): boolean => t.brk.state === 'break' && !t.brk.halftime;

/**
 * The media notification's second line: score and state, no running clock, so the
 * notification only changes when something happens ("TEX 17 · LSU 20 · Live"). An MMA card is named on the
 * first line, so this is its bout: "Allen vs. Costa · Live".
 */
export function sessionLine(g: GameView | undefined, t: TileView | undefined): string {
  if (!g) return t?.source ? t.source.typeLabel : '';
  const state =
    t && isCommercial(t)
      ? 'Commercial break'
      : g.status === 'in_progress'
        ? 'Live'
        : statusLine(g, undefined, 0);
  const lead = g.fightCard ? (g.status === 'in_progress' ? g.situationLabel : '') : scoreLine(g);
  return [lead, state].filter(Boolean).join(' · ');
}

/** One status line for a row: clock and down, or what the game is doing instead. */
export function statusLine(g: GameView | undefined, t: TileView | undefined, now: number): string {
  if (t && isCommercial(t)) return `Commercial · ${breakClock(t, now)}`;
  if (!g) return t?.source ? t.source.typeLabel : '';
  switch (g.status) {
    case 'final':
      return 'Final';
    case 'postponed':
      return 'Postponed';
    case 'halftime':
      return 'Halftime';
    case 'intermission': {
      const next = boutNow(g);
      return next ? `Intermission · ${CARD_TEXT.next} ${boutName(next)}` : 'Intermission';
    }
    case 'delayed':
      return 'Weather delay';
    case 'scheduled':
      return 'Later';
    default:
      return [g.clockLabel, g.scorePending ? '' : g.situationLabel].filter(Boolean).join(' · ');
  }
}

/**
 * What a game is doing, without its score or its down, which have their own place beside it (ez-033):
 * "Q3 4:21", "Break · 0:19", "Starts 7:00 PM", "Final". A channel says what it is.
 */
export function stateLine(g: GameView | undefined, t: TileView, now: number): string {
  const kind = breakKind(t);
  if (kind) {
    const words = BREAK_KINDS[kind];
    return `${kind === 'commercial' ? words.short : words.long} · ${breakClock(t, now)}`;
  }
  if (g && beforeStart(g, now)) return startsText(g, now);
  // The clock on the picture, when it can be read: it runs with what is shown.
  return g?.status === 'in_progress' ? t.screenClock || g.clockLabel : statusLine(g, t, now);
}

/**
 * "4th & 2 · LKS ball": the down and who has it, for a small pill (ez-033). Without a team in
 * possession it is the feed's own line. Null for a kickoff, a try and every other sport.
 */
export function downLine(g: GameView): string | null {
  const down = g.scorePending || g.status !== 'in_progress' ? null : liveDown(g.situationLabel);
  if (!down) return null;
  const team = g.possession === 'home' ? g.home : g.possession === 'away' ? g.away : null;
  return team ? `${down.down} & ${down.distance} · ${team.abbr} ball` : g.situationLabel;
}

/** Toast copy for a promotion: "Director: UTAH–ARIZ in, MICH–ORE out" and "Keep MICH". */
export function promotionText(
  p: Promotion,
  snap: Pick<UiSnapshot, 'games' | 'tiles'>,
): { text: string; keep: string | null } {
  const name = (i: number) => {
    const t = snap.tiles.find((x) => x.index === i);
    return t ? tileName(t, gameFor(snap, t)) : `Tile ${i + 1}`;
  };
  const outTile = snap.tiles.find((x) => x.index === p.outgoing);
  const outGame = gameFor(snap, outTile);
  const keepName = outGame && !outGame.fightCard ? outGame.away.abbr : name(p.outgoing);
  const lead =
    p.kind === 'manual'
      ? 'On screen:'
      : p.kind === 'listening'
        ? 'Audio pick:'
        : p.kind === 'program'
          ? 'Director cut:'
          : 'Director:';
  return {
    text: `${lead} ${name(p.incoming)} in, ${name(p.outgoing)} out`,
    keep: p.kind === 'manual' ? null : `Keep ${keepName}`,
  };
}

/**
 * A game can join the multiview in a batch (the desktop's select mark on Live): it is in play, it
 * isn't on screen yet, and its stream plays here (or it has none yet, so one is looked up, which
 * waits for the scheduled start, ez-035).
 */
export function selectable(
  g: GameView,
  c: { snap: Pick<UiSnapshot, 'tiles' | 'now'>; shown: readonly number[] },
): boolean {
  if (statusOf(g) !== 'live') return false;
  const t = c.snap.tiles.find((x) => x.gameId === g.id && x.source);
  if (!t) return !beforeStart(g, c.snap.now);
  return !c.shown.includes(t.index) && unplayable(t) === null;
}

/** "Pictures on mobile data" (plan S5, docs/android.md), shown in Manage feeds and Settings › Playback. */
export const METERED_SUB =
  'When off, no new feed pictures download on mobile data. Saved ones still show, and Wi-Fi always loads them.';

/** Why the director has this tile where it is, in words (no director score is shown). */
export function reasonFor(snap: UiSnapshot, tile: number): string {
  const row = snap.scores.find((r) => r.tile === tile);
  return row ? directorLine(row) : '';
}
