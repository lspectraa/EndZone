import { demoPlayoff } from '../bridge/demoPlayoff';
import type { PlayoffMoment } from '../bridge/preview';
import type { BracketView, UiSnapshot } from '../types';
import { game, snapshot } from './fixtures';

/**
 * A snapshot with a playoff on the board (ez-090): the first round is over, and Quarry Hill at Juniper
 * Flats is the quarterfinal that is on. It has no tile. Every team is fictional.
 */
export function playoffSnapshot(
  moment: PlayoffMoment = 'demo',
  over: Partial<UiSnapshot> = {},
): UiSnapshot & { brackets: BracketView[] } {
  const base = snapshot();
  const on = game('g6', {
    sport: 'college_football',
    away: { id: 'qhu', abbr: 'QHU', name: 'Quarry Hill', color: '#9ac04a', rank: null },
    home: { id: 'jfs', abbr: 'JFS', name: 'Juniper Flats', color: '#b45ad0', rank: null },
    awayScore: 23,
    homeScore: 14,
    clockLabel: 'Q3 4:56',
  });
  const { games, bracket } = demoPlayoff([...base.games, on], base.now, moment);
  return { ...base, games, ...over, brackets: over.brackets ?? [bracket] };
}
