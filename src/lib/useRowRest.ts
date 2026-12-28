import { useEffect, type RefObject } from 'react';

/**
 * What a row of cards costs while nobody sees it (ez-039). The page opens with only the cards in the
 * window drawn (`content-visibility` in floodlight.css and mobile.css), and the other rows are drawn
 * one by one once the app has nothing else to do, so they are ready before the page is scrolled:
 * `data-drawn`. In a row that is out of the window the Live dots do not pulse: `data-off`. Starting
 * them takes a frame's time, so that waits until the page has stopped moving.
 */

const rows = new Set<HTMLElement>();
const waiting = new Set<HTMLElement>();
let asked = false;

/** `setTimeout` is for WebKit, which has no `requestIdleCallback`. */
function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run);
  else window.setTimeout(run, 50);
}

function drawNext() {
  asked = false;
  const [row] = waiting;
  if (!row) return;
  waiting.delete(row);
  row.toggleAttribute('data-drawn', true);
  askToDraw();
}

function askToDraw() {
  if (asked || waiting.size === 0) return;
  asked = true;
  whenIdle(drawNext);
}

const SETTLE_MS = 200;
let settle: number | undefined;

function look() {
  const seen = [...rows].map((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return { row, off: bottom <= Math.max(0, top) || top >= window.innerHeight };
  });
  for (const { row, off } of seen) row.toggleAttribute('data-off', off);
}

function lookSoon() {
  window.clearTimeout(settle);
  settle = window.setTimeout(look, SETTLE_MS);
}

export function useRowRest(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    if (rows.size === 0) {
      window.addEventListener('scroll', lookSoon, { capture: true, passive: true });
      window.addEventListener('resize', lookSoon);
    }
    rows.add(row);
    waiting.add(row);
    askToDraw();
    return () => {
      rows.delete(row);
      waiting.delete(row);
      if (rows.size > 0) return;
      window.clearTimeout(settle);
      window.removeEventListener('scroll', lookSoon, { capture: true });
      window.removeEventListener('resize', lookSoon);
    };
  }, [ref]);
  // The rows move when a section opens or a game comes or goes, and then they are drawn again.
  useEffect(lookSoon);
}
