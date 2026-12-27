import type { FavoriteSides } from '../../lib/favorites';
import { FAVORITE_TAG } from '../../lib/thumb/copy';

/**
 * The two marks of ez-053: the gold tag of a championship game and the pill of a starred team. They are
 * HTML over or under the art, so the art's state filter never dims them. `styles/cards.css` draws them.
 */

/** "NATIONAL TITLE". The words are the core's (`GameView.champLabel`, at most 16 characters). */
export function ChampTag({ label }: { label: string }) {
  return (
    <span className="gt-champ">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 2h8v3.5c0 2.1-1.4 3.8-3.3 4.2V12h2.6v1.8H4.7V12h2.6V9.7C5.4 9.3 4 7.6 4 5.5V2zm-2.2.8h1.5v2.4c0 .9.3 1.7.8 2.3-1.4-.3-2.3-1.4-2.3-2.8V2.8zm12.4 0v1.9c0 1.4-.9 2.5-2.3 2.8.5-.6.8-1.4.8-2.3V2.8h1.5z" />
      </svg>
      {label}
    </span>
  );
}

/** "★ YOUR TEAM", or the phone card's "★ FAV". Nothing when neither side is starred. */
export function FavTag({ sides, short = false }: { sides: FavoriteSides; short?: boolean }) {
  if (sides === 'none') return null;
  const words = sides === 'both' ? FAVORITE_TAG.both : FAVORITE_TAG.one;
  return (
    <span className="gt-fav">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.2l2.05 4.35 4.75.62-3.48 3.3.88 4.73L8 11.9 3.8 14.2l.88-4.73-3.48-3.3 4.75-.62z" />
      </svg>
      {short ? (
        <>
          <span aria-hidden="true">{words.short}</span>
          <span className="sr-only">{words.full}</span>
        </>
      ) : (
        words.full
      )}
    </span>
  );
}
