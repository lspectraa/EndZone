/** Where the user was on the game board. It outlives the board, so News and back returns to it. */
export interface LivePlace {
  /** All games is open. */
  games: boolean;
  /** How far the page is scrolled in each of the two views. Null: at the top of the list. */
  scroll: { live: number; games: number | null };
}

export function newLivePlace(): LivePlace {
  return { games: false, scroll: { live: 0, games: null } };
}
