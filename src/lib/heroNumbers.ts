import type { GameView } from '../types';

/** The tray's id, for the hero's button that opens it. */
export const HERO_NUMBERS_ID = 'hero-numbers';

/** What the hero calls it: bouts on an MMA card, the matchup before a game starts, else the numbers. */
export function numbersWord(game: GameView): string {
  if (game.fightCard) return 'Bouts';
  return game.status === 'scheduled' ? 'Matchup' : 'Numbers';
}
