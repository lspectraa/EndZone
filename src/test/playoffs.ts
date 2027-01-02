import { demoPlayoffs, type DemoPlayoffs } from '../bridge/demoPlayoffs';
import type { PlayoffsPreview } from '../bridge/preview';
import made from '../demo/playoffs.json';
import type { GameView, PlayoffView, Sport, UiSnapshot } from '../types';
import { snapshot } from './fixtures';

const MADE = made as unknown as DemoPlayoffs;

/** The series game that is on in the made-up NBA playoffs (ez-091). No start time, like the others. */
export const SERIES_GAME: GameView = { ...MADE.game, startsAt: undefined };

/** A league's playoffs as the core draws them, with fictional teams. */
export function playoffs(sport: Sport, preview: PlayoffsPreview = 'demo', now = MADE.now): PlayoffView {
  return demoPlayoffs(MADE, preview, sport, now);
}

/** A snapshot after these leagues were opened. The series game is on the board and has no tile. */
export function playoffsSnapshot(opened: PlayoffView[] = [], over: Partial<UiSnapshot> = {}): UiSnapshot {
  const base = snapshot();
  return { ...base, games: [...base.games, SERIES_GAME], playoffs: opened, ...over };
}
