import { useState } from 'react';

/** Why the multiview just became empty: a counting final closed, or the last game left. */
export type NoGamesCause = 'finalClosed' | 'emptied';

/**
 * The cause of the most recent switch to the empty multiview, kept while it stays empty.
 * Undefined on the first render (the user navigated there) and once games are back.
 * `empty` is null while the board is not known yet (boot), which is never a switch.
 * `countingFinal` is whether a final with a countdown is on the grid right now.
 */
export function useNoGamesCause(empty: boolean | null, countingFinal: boolean): NoGamesCause | undefined {
  const [prev, setPrev] = useState({ empty, countingFinal });
  const [cause, setCause] = useState<NoGamesCause | undefined>(undefined);
  if (prev.empty !== empty || prev.countingFinal !== countingFinal) {
    setPrev({ empty, countingFinal });
    if (!empty) setCause(undefined);
    else if (prev.empty === false) setCause(prev.countingFinal ? 'finalClosed' : 'emptied');
  }
  return cause;
}
