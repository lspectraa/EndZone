import { useEffect, useRef, useState } from 'react';
import { NewsThumb } from '../components/news/NewsThumb';
import { ageFrom } from '../lib/newsFormat';
import { listLooks } from '../lib/thumb/looks';
import { fillerStacked, fillerThumb } from '../lib/thumb/newsSizes';
import { useRowFit, type RowSpec } from '../lib/useRowFit';
import type { NewsCard } from '../types';

/** Two lines of the 12 px headline under a stacked thumbnail, the gap above them and the padding. */
const STACKED_TITLE = 36;
/** The source and time line a stacked row keeps when the cell is 150 px or wider. */
const STACKED_META = 16;

interface Props {
  /** This cell's own stories (disjoint from the other cells). */
  cards: NewsCard[];
  /** Index of `cards[0]` in the full list, and the list's length, for the region's name. */
  offset?: number;
  total?: number;
  now: number;
  onOpen: (id: string) => void;
  /**
   * Measured cell width. Under 150 CSS px drops the source and the time; under 273 the
   * thumbnail stacks over the headline (`FILLER_STACK_BELOW`).
   */
  width?: number;
  /** Fallback height until the cell is measured. */
  height?: number;
  /** The multiview controls are on screen: header hidden, one whole row. */
  controls?: boolean;
  /** CSS order so the cell sits in an empty wall slot. */
  order?: number;
  /** No auto-rotation; a Next set button instead. Defaults to the system setting. */
  reducedMotion?: boolean;
}

/** As the desktop's filler (news/HeadlineFiller.tsx): a new set every 20 s. */
export const ROTATE_MS = 20_000;

function prefersReduced(): boolean {
  return (
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface Fit {
  /** Under 150 px: no source and time line, no count in the header. */
  narrow: boolean;
  /** Too narrow for the thumbnail beside the headline: the thumbnail sits on top. */
  stacked: boolean;
  thumb: number;
}

function specFor({ narrow, stacked, thumb }: Fit, controls: boolean, reduced: boolean): RowSpec {
  const thumbH = Math.ceil((thumb * 9) / 16);
  // A row is the thumbnail plus 2 px padding and the borders; a stacked row adds the headline
  // under it, and its source line when the cell keeps one.
  const row = stacked ? thumbH + 4 + STACKED_TITLE + (narrow ? 0 : STACKED_META) : thumbH + 4;
  return {
    header: controls ? 0 : 22,
    // The 44 px Next set button and its gap, only when motion is reduced (as on the desktop).
    footer: reduced ? 50 : 0,
    row,
    gap: 6,
    padY: 8,
    max: controls ? 1 : stacked ? 2 : 3,
  };
}

/** Headlines in an empty phone wall cell. It is not a tile and it has no audio. */
export function MobileHeadlineFiller({
  cards,
  offset = 0,
  total = cards.length,
  now,
  onOpen,
  width = 180,
  height = 220,
  controls = false,
  order,
  reducedMotion,
}: Props) {
  const reduced = reducedMotion ?? prefersReduced();
  const ref = useRef<HTMLElement>(null);
  const [measured, setMeasured] = useState(width);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const next = el.getBoundingClientRect().width;
      if (next > 0) setMeasured(next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const narrow = measured < 150;
  const stacked = fillerStacked(measured);
  const thumb = fillerThumb(measured, stacked);
  const fit = useRowFit(ref, specFor({ narrow, stacked, thumb }, controls, reduced), height);
  const rows = fit.rows;
  const pages = rows > 0 ? Math.max(1, Math.ceil(cards.length / rows)) : 1;
  const [turn, setTurn] = useState(0);
  const [held, setHeld] = useState(false);
  // The list or the room can shrink between snapshots; the page wraps instead of going blank.
  const page = turn % pages;
  const shown = rows > 0 ? cards.slice(page * rows, page * rows + rows) : [];
  const looks = listLooks(shown.map((card) => card.id));
  useEffect(() => {
    if (reduced || held || rows < 1 || pages < 2) return;
    const id = window.setInterval(() => setTurn((n) => n + 1), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [reduced, held, rows, pages]);
  const start = offset + page * rows + 1;
  const end = offset + page * rows + shown.length;
  return (
    <section
      ref={ref}
      className={`m-hfill${stacked ? ' stacked' : ''}${narrow ? ' narrow' : ''}${controls ? ' ctl' : ''}${reduced ? ' rm' : ''}`}
      data-filler="true"
      aria-label={
        shown.length > 0 ? `Headlines, ${start} to ${end} of ${total}, no sound` : 'Headlines, no sound'
      }
      style={order == null ? undefined : { order }}
      // Held while focused or pressed, as the desktop pauses while you point at it.
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onPointerDown={() => setHeld(true)}
      onPointerUp={() => setHeld(false)}
      onPointerCancel={() => setHeld(false)}
    >
      {fit.showHeader && (
        <header>
          <span className="m-hfill-k">Headlines</span>
          {shown.length > 0 && !narrow && (
            <span className="m-hfill-of" aria-hidden="true">
              {start}–{end} of {total}
            </span>
          )}
          <span className="news-nosound">No sound</span>
        </header>
      )}
      <ul>
        {shown.map((card, i) => {
          const age = ageFrom(now, card.at);
          return (
            <li key={card.id}>
              <button
                type="button"
                aria-label={`${card.source}, ${age}: ${card.headline}. Opens summary`}
                onClick={() => onOpen(card.id)}
              >
                <NewsThumb story={card} width={thumb} look={looks[i]} className="m-hfill-t" />
                {!narrow && (
                  <span className="m-hfill-m">
                    {card.source} · {age}
                  </span>
                )}
                <strong>{card.headline}</strong>
              </button>
            </li>
          );
        })}
      </ul>
      {reduced && pages > 1 && fit.showFooter && (
        <button type="button" className="m-hfill-next" onClick={() => setTurn((n) => n + 1)}>
          Next set ›
        </button>
      )}
    </section>
  );
}
