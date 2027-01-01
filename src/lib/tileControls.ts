/**
 * Showing a multiview tile's own controls (Picture, make main, pin, swap) on a touch screen (ez-082).
 *
 * With a mouse they show while the pointer is over their corner, and with a keyboard or a controller
 * while one of them has focus: both are in `multiview.css`. A finger has no hover, so a tap on the
 * tile shows them for a while.
 */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';

/** How long a tap keeps the controls up, counted from the last tap on the tile. */
export const TILE_CONTROLS_MS = 4000;

/** What the finger that is down found: the controls up, or not. */
type Touch = 'shown' | 'hidden';

export interface TapReveal {
  /** A tap has the controls up. */
  shown: boolean;
  /** For the tile, in the capture phase. */
  onPointerDownCapture: (e: PointerEvent) => void;
  onClickCapture: (e: MouseEvent) => void;
}

/**
 * `tile` is the tile, `area` finds the box of its controls and `skip` says a click is the end of a
 * drag. A tap in the controls' own area while they are hidden only shows them: it never presses a
 * button nobody could see, and it does not switch games.
 */
export function useTapReveal(
  tile: RefObject<HTMLElement | null>,
  area: string,
  skip: () => boolean = () => false,
): TapReveal {
  // Counts up with every tap, so each one starts the time again. 0 is hidden.
  const [taps, setTaps] = useState(0);
  const touch = useRef<Touch | null>(null);
  const shown = taps > 0;

  useEffect(() => {
    if (!taps) return;
    const hide = () => setTaps(0);
    const timer = window.setTimeout(hide, TILE_CONTROLS_MS);
    const elsewhere = (e: Event) => {
      if (!(e.target instanceof Node && tile.current?.contains(e.target))) hide();
    };
    document.addEventListener('pointerdown', elsewhere, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', elsewhere, true);
    };
  }, [taps, tile]);

  return {
    shown,
    onPointerDownCapture: (e) => {
      // Hidden buttons take no pointer, so a finger that lands on one saw it: on a laptop with a
      // touch screen the hover a tap leaves behind can keep them up after the time is over.
      const seen = shown || (e.target instanceof Element && e.target.closest(`${area} button`) != null);
      touch.current = e.pointerType !== 'touch' ? null : seen ? 'shown' : 'hidden';
    },
    onClickCapture: (e) => {
      const from = touch.current;
      touch.current = null;
      // `detail` is 0 for a click made with a key or by a screen reader.
      if (!from || e.detail === 0 || skip()) return;
      setTaps((n) => n + 1);
      if (from === 'hidden' && e.target instanceof Element && e.target.closest(area)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}
