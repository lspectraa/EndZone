import type { GameView, PlayoffView, Sport } from '../types';
import type { PlayoffsPreview } from './preview';

/**
 * Made-up playoffs for the browser preview (`?playoffs=demo`, ez-091). The core drew them from
 * recorded seeds and games, with fictional teams in place of the real ones
 * (`export_the_preview` in `crates/endzone-core/src/playoffs/tests.rs`). Only the preview uses this.
 */
export interface DemoPlayoffs {
  /** The time they are drawn for. */
  now: number;
  demo: PlayoffView[];
  projected: PlayoffView[];
  /** The series game that is on, for the board. */
  game: GameView;
}

/** What a league's page shows after the button, `null` for one that has no playoffs. */
export function demoPlayoffs(
  made: DemoPlayoffs | null,
  preview: PlayoffsPreview | null,
  sport: Sport,
  now: number,
): PlayoffView {
  const empty = (state: PlayoffView['state']): PlayoffView => ({
    sport,
    state,
    offSeason: false,
    partial: false,
  });
  if (!made || !preview) return empty('no_feed');
  const view =
    (preview === 'projected' && made.projected.find((p) => p.sport === sport)) ||
    made.demo.find((p) => p.sport === sport);
  switch (preview) {
    case 'loading':
    case 'failed':
    case 'early':
    case 'none':
      return empty(preview);
    case 'demo':
    case 'projected':
    case 'partial':
      return view ? { ...moved(view, now - made.now), partial: preview === 'partial' } : empty('none');
    default: {
      const never: never = preview;
      return never;
    }
  }
}

/** The page with its times moved to the preview's clock. */
function moved(view: PlayoffView, by: number): PlayoffView {
  return {
    ...view,
    asOf: view.asOf == null ? undefined : view.asOf + by,
    bracket: view.bracket && {
      ...view.bracket,
      rounds: view.bracket.rounds.map((r) => ({
        ...r,
        matchups: r.matchups.map((m) => ({ ...m, startsAt: m.startsAt == null ? null : m.startsAt + by })),
      })),
    },
  };
}
