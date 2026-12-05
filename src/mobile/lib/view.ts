import { boardFor } from '../../lib/boards';
import type { FavoriteTeam } from '../../lib/favorites';
import { matchup, mmss } from '../../lib/format';
import { webPlayable } from '../../players';
import type { GameView, TileView, UiSnapshot } from '../../types';
import type { Promotion } from './tileSlots';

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

/** "MIZ 14 · UGA 20" (scores hidden when spoiler-free or not yet on the stream). */
export function scoreLine(g: GameView, spoilerFree: boolean): string {
  if (g.status === 'scheduled' || spoilerFree || g.scorePending) return `${g.away.abbr} · ${g.home.abbr}`;
  return `${g.away.abbr} ${g.awayScore} · ${g.home.abbr} ${g.homeScore}`;
}

/** Time in the current break, "1:42". */
export function breakClock(t: TileView, now: number): string {
  return mmss(Math.max(0, now - t.brk.since) / 1000);
}

export const isCommercial = (t: TileView): boolean => t.brk.state === 'break' && !t.brk.halftime;

/**
 * The media notification's second line: score and state, no running clock, so the
 * notification only changes when something happens ("TEX 17 · LSU 20 · Live").
 */
export function sessionLine(g: GameView | undefined, t: TileView | undefined, spoilerFree: boolean): string {
  if (!g) return t?.source ? t.source.typeLabel : '';
  const state =
    t && isCommercial(t)
      ? 'Commercial break'
      : g.status === 'in_progress'
        ? 'Live'
        : statusLine(g, undefined, 0);
  return `${scoreLine(g, spoilerFree)} · ${state}`;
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
    case 'intermission':
      return 'Intermission';
    case 'delayed':
      return 'Weather delay';
    case 'scheduled':
      return 'Later';
    default:
      return [g.clockLabel, g.scorePending ? '' : g.situationLabel].filter(Boolean).join(' · ');
  }
}

export type GameFilter = 'all' | 'live' | 'later' | 'final' | 'fav';

export interface GameGroups {
  live: GameView[];
  paused: GameView[];
  later: GameView[];
  final: GameView[];
}

/** Live now, half & delayed, later, final (feed order inside each). */
export function groupGames(games: GameView[]): GameGroups {
  const out: GameGroups = { live: [], paused: [], later: [], final: [] };
  for (const g of games) {
    if (g.status === 'in_progress') out.live.push(g);
    else if (g.status === 'halftime' || g.status === 'intermission' || g.status === 'delayed')
      out.paused.push(g);
    else if (g.status === 'scheduled') out.later.push(g);
    else out.final.push(g);
  }
  return out;
}

/**
 * Same match as the desktop Home: the team's board id, plus teams saved before sports existed
 * (sport "").
 */
export function isFavoriteGame(g: GameView, favorites: readonly FavoriteTeam[]): boolean {
  const sport = boardFor(g.sport).favoriteId;
  const ids = new Set([g.home.id, g.away.id]);
  return favorites.some((f) => ids.has(f.id) && (f.sport === sport || f.sport === ''));
}

export function filterGames(games: GameView[], f: GameFilter, isFav: (g: GameView) => boolean): GameView[] {
  switch (f) {
    case 'live':
      return games.filter((g) => ['in_progress', 'halftime', 'intermission', 'delayed'].includes(g.status));
    case 'later':
      return games.filter((g) => g.status === 'scheduled');
    case 'final':
      return games.filter((g) => g.status === 'final' || g.status === 'postponed');
    case 'fav':
      return games.filter(isFav);
    default:
      return games;
  }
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
  const keepName = outGame ? outGame.away.abbr : name(p.outgoing);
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

/** Score meter fill, 0–100 (scores can pass 100 with playoff multipliers). */
export const meterPct = (score: number): number => Math.max(0, Math.min(100, Math.round(score)));
