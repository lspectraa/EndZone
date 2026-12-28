import { useDeferredValue } from 'react';

/**
 * False while a page is drawn for the first time, and true right after that is on screen. A page leaves
 * out what is under the window until then, so it opens as soon as the part one can see is ready. React
 * draws the rest in small steps, and a press goes before them (ez-039).
 *
 * `whole`: all of it at once, for a page that opens scrolled down.
 */
export function useLater(whole = false): boolean {
  return useDeferredValue(true, whole);
}
