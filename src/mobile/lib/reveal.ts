/** The nearest ancestor that scrolls on its own (`overflow-y: auto | scroll`). */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const y = getComputedStyle(box).overflowY;
    if (y === 'auto' || y === 'scroll') return box;
  }
  return null;
}

/**
 * Scroll `el` into view inside its own scrolling page only. `scrollIntoView` (and a plain
 * `focus()`) also scroll the phone's `overflow: hidden` app shell, which moves the nav off the
 * bottom of the screen. `start` honours the element's `scroll-margin-top` (room for a sticky bar).
 */
export function reveal(el: HTMLElement | null, block: 'start' | 'center' = 'start', smooth = false): void {
  if (!el) return;
  const box = scroller(el);
  if (!box) return;
  const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const top = block === 'center' ? offset - (box.clientHeight - el.offsetHeight) / 2 : offset - margin;
  box.scrollTo?.({ top: Math.max(0, Math.round(top)), behavior: smooth ? 'smooth' : 'auto' });
}
