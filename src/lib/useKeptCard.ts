import { useEffect, useState } from 'react';

/** How long "Keeping it open" stays up before it shrinks to the FINAL tag. */
export const KEPT_CARD_MS = 6_000;

/** The card a kept final shows first, on the desktop and the phone. `dismiss` shrinks it at once. */
export function useKeptCard(kept: boolean): { open: boolean; dismiss: () => void } {
  const [open, setOpen] = useState(kept);
  useEffect(() => {
    if (!kept) {
      setOpen(false);
      return;
    }
    setOpen(true);
    const id = window.setTimeout(() => setOpen(false), KEPT_CARD_MS);
    return () => window.clearTimeout(id);
  }, [kept]);
  return { open, dismiss: () => setOpen(false) };
}
