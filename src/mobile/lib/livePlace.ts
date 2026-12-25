/** Where the user was on Live. It outlives the page, so Back from the player returns to it (ez-033). */
export interface LivePlace {
  /** All games is open. */
  games: boolean;
  /** How far each of the two views is scrolled. */
  scroll: { live: number; games: number };
}

export function newLivePlace(): LivePlace {
  return { games: false, scroll: { live: 0, games: 0 } };
}
