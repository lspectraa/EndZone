import { beforeStart } from '../../lib/beforeStart';
import { slotLine } from '../../lib/fightCard';
import type { GameView, SlotCandidate, TileView, UiSnapshot } from '../../types';
import { gameFor, stateLine, tileName } from './view';

/** What a game that waits off screen is doing. Its row says it once (ez-033). */
export type BenchTag = 'Live' | 'Likely break' | 'On break' | 'It’s back';

export interface BenchRow {
  tile: TileView;
  game: GameView | undefined;
  /** "CWT–IWS", or the stream's own name. */
  name: string;
  /** "Q3 11:02 · CWT 14–17", "Break · 0:19 · PLC 7–14". */
  line: string;
  tag: BenchTag | null;
  /** Its break is over: the button says Put back. */
  back: boolean;
}

function tagFor(c: SlotCandidate, t: TileView, g: GameView | undefined): BenchTag | null {
  switch (c.phase) {
    case 'returning':
      return 'It’s back';
    case 'break':
      return t.brk.state === 'likely_break' ? 'Likely break' : 'On break';
    case 'live':
      // A final, a game still to come and a channel say what they are in the line.
      return g?.status === 'in_progress' && t.brk.state !== 'final' ? 'Live' : null;
    default: {
      const never: never = c.phase;
      return never;
    }
  }
}

function lineFor(t: TileView, g: GameView | undefined, now: number): string {
  const state = stateLine(g, t, now);
  if (!g || beforeStart(g, now)) return state;
  // An MMA card's bout, or how its main event ended, in the place of a score. Between two bouts the
  // state can have the next one's names already.
  if (g.fightCard) {
    const about = g.status === 'final' ? slotLine(g) : g.situationLabel;
    return state.includes(about) ? state : [state, about].filter(Boolean).join(' · ');
  }
  const score =
    g.status === 'scheduled' || g.status === 'postponed' || g.scorePending
      ? null
      : `${g.away.abbr} ${g.awayScore}–${g.homeScore}`;
  return [state, score].filter(Boolean).join(' · ');
}

/**
 * The bench of the phone's Multiview (ez-033): every stream that can play here and is not on screen,
 * best first. Which tiles are on screen, their order and their phase are the core's
 * (`director/slots.rs`); this only words them.
 */
export function benchRows(snap: UiSnapshot): BenchRow[] {
  const slots = snap.slots;
  if (!slots) return [];
  return slots.candidates
    .filter((c) => !slots.order.includes(c.tile))
    .sort((a, b) => b.score - a.score || a.tile - b.tile)
    .flatMap((c) => {
      const tile = snap.tiles.find((t) => t.index === c.tile);
      if (!tile) return [];
      const game = gameFor(snap, tile);
      return [
        {
          tile,
          game,
          name: tileName(tile, game),
          line: lineFor(tile, game, snap.now),
          tag: tagFor(c, tile, game),
          back: c.phase === 'returning',
        },
      ];
    });
}
