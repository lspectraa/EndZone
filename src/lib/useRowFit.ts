import { useLayoutEffect, useState, type RefObject } from 'react';

/** Sizes for the row-fit rule. Heights are CSS pixels. */
export interface RowSpec {
  header: number;
  footer: number;
  row: number;
  gap: number;
  padY: number;
  max: number;
}

export interface RowFit {
  rows: number;
  showHeader: boolean;
  showFooter: boolean;
  /** No whole row fits. The filler becomes a single Headlines button. */
  collapsed: boolean;
}

function rawRows(height: number, header: number, footer: number, spec: RowSpec): number {
  const denom = spec.row + spec.gap;
  if (denom <= 0 || height <= 0) return 0;
  const n = Math.floor((height - header - footer - spec.padY + spec.gap) / denom);
  return Math.max(0, Math.min(spec.max, n));
}

/**
 * How many whole headline rows fit in `height`. A partial row is never a result: the footer
 * drops first, then the header, and a height that still cannot hold one row collapses.
 */
export function fitRows(height: number, spec: RowSpec): RowFit {
  let showHeader = spec.header > 0;
  let showFooter = spec.footer > 0;
  let rows = rawRows(height, showHeader ? spec.header : 0, showFooter ? spec.footer : 0, spec);
  if (rows < 1 && showFooter) {
    showFooter = false;
    rows = rawRows(height, showHeader ? spec.header : 0, 0, spec);
  }
  if (rows < 1 && showHeader) {
    showHeader = false;
    rows = rawRows(height, 0, 0, spec);
  }
  return { rows, showHeader, showFooter, collapsed: rows < 1 };
}

/** Measure an element and fit whole rows. `fallback` is used until the observer reports a height. */
export function useRowFit(ref: RefObject<HTMLElement | null>, spec: RowSpec, fallback: number): RowFit {
  const [height, setHeight] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = (next: number) => {
      if (next > 0) setHeight(next);
    };
    // Always the border box: `padY` in the spec already counts the padding and borders, and the
    // observer's contentRect would leave them out a second time.
    read(el.getBoundingClientRect().height);
    const observer = new ResizeObserver(() => {
      read(el.getBoundingClientRect().height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return fitRows(height, spec);
}
