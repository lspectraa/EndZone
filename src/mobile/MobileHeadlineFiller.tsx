import { useEffect, useRef, useState } from 'react';
import { ageFrom, localImage, sportGlyph } from '../lib/newsFormat';
import { useRowFit, type RowSpec } from '../lib/useRowFit';
import type { NewsCard } from '../types';

interface Props {
  /** This cell's own stories (disjoint from the other cells). */
  cards: NewsCard[];
  /** Index of `cards[0]` in the full list, and the list's length, for the region's name. */
  offset?: number;
  total?: number;
  now: number;
  onOpen: (id: string) => void;
  /** Measured cell width. Under 150 CSS px drops the source and the time. */
  width?: number;
  /** Fallback height until the cell is measured. */
  height?: number;
  /** The multiview controls are on screen: header hidden, one whole row. */
  controls?: boolean;
  /** CSS order so the cell sits in an empty wall slot. */
  order?: number;
}

function specFor(narrow: boolean, controls: boolean): RowSpec {
  return {
    header: controls ? 0 : 22,
    footer: 0,
    row: narrow ? 44 : 64,
    gap: 6,
    padY: 8,
    max: controls ? 1 : narrow ? 2 : 3,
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
}: Props) {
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
  const fit = useRowFit(ref, specFor(narrow, controls), height);
  const shown = fit.rows > 0 ? cards.slice(0, fit.rows) : [];
  return (
    <section
      ref={ref}
      className={`m-hfill${narrow ? ' narrow' : ''}${controls ? ' ctl' : ''}`}
      data-filler="true"
      aria-label={
        shown.length > 0
          ? `Headlines, ${offset + 1} to ${offset + shown.length} of ${total}, no sound`
          : 'Headlines, no sound'
      }
      style={order == null ? undefined : { order }}
    >
      {fit.showHeader && (
        <header>
          <span className="m-hfill-k">Headlines</span>
          {shown.length > 0 && !narrow && (
            <span className="m-hfill-of" aria-hidden="true">
              {offset + 1}–{offset + shown.length} of {total}
            </span>
          )}
          <span className="news-nosound">No sound</span>
        </header>
      )}
      <ul>
        {shown.map((card) => {
          const image = localImage(card.image);
          const age = ageFrom(now, card.at);
          return (
            <li key={card.id}>
              <button
                type="button"
                aria-label={`${card.source}, ${age}: ${card.headline}. Opens summary`}
                onClick={() => onOpen(card.id)}
              >
                {image ? (
                  <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                ) : (
                  <span className="m-hfill-g" aria-hidden="true">
                    {sportGlyph(card.sport)}
                  </span>
                )}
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
    </section>
  );
}
