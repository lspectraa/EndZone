import { useState } from 'react';

/** True once the hero has changed games: the first one comes in with the page, not with the sweep. */
export function useSwept(id: string): boolean {
  const [seen, setSeen] = useState({ id, swept: false });
  if (seen.id !== id) setSeen({ id, swept: true });
  return seen.swept || seen.id !== id;
}
