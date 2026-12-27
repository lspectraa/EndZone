import { useLayoutEffect } from 'react';

/** The locked look of the cards (ez-041, Hybrid CB). It is not a choice in Settings. */
export const CARDS = 'hybrid-cb';

/** A section's tone: amber for the pinned ones, slate for the rest (docs/ARCHITECTURE.md). */
export type CardTone = 'primary' | 'secondary';

/** Turns the card tokens on (theme/cards.css), for either UI. On <html> only: see that file. */
export function applyCards(root: HTMLElement = document.documentElement): void {
  root.dataset.cards = CARDS;
}

/** While the phone's battery saver is on, the slabs are 92% solid and nothing is blurred. */
export function useCardsBatterySaver(on: boolean): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!on) return;
    root.dataset.batterySaver = 'true';
    return () => {
      delete root.dataset.batterySaver;
    };
  }, [on]);
}
