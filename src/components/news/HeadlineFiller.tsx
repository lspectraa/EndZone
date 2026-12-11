import { useEffect, useRef, useState } from 'react';
import { ageFrom, sportGlyph } from '../../lib/newsFormat';
import type { Rect } from '../../lib/slots';
import { useRowFit, type RowSpec } from '../../lib/useRowFit';
import type { NewsCard } from '../../types';

const SPEC: RowSpec = { header: 28, footer: 22, row: 56, gap: 6, padY: 12, max: 3 };
const ROTATE_MS = 20_000;

interface Props {
  rect: Rect;
  cards: NewsCard[];
  offset: number;
  total: number;
  now: number;
  reducedMotion: boolean;
  onOpen: (id: string) => void;
}

/** A spare multiview rectangle filled with headlines. It is not a tile and it has no audio. */
export function HeadlineFiller({ rect, cards, offset, total, now, reducedMotion, onOpen }: Props) {
  const ref = useRef<HTMLElement>(null);
  const fit = useRowFit(ref, SPEC, rect.h);
  const rows = fit.rows;
  const pages = rows > 0 ? Math.max(1, Math.ceil(cards.length / rows)) : 1;
  const [page, setPage] = useState(0);
  const [paused, setPaused] = useState(false);
  const shown = rows > 0 ? cards.slice(page * rows, page * rows + rows) : [];

  useEffect(() => {
    if (reducedMotion || paused || rows < 1 || pages < 2) return;
    const id = window.setInterval(() => setPage((current) => (current + 1) % pages), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [reducedMotion, paused, rows, pages]);

  const start = offset + page * rows + 1;
  const end = offset + page * rows + shown.length;
  const style = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };

  return (
    <section
      ref={ref}
      className="hl-fill"
      style={style}
      data-filler="true"
      aria-label="Headlines, no sound"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {fit.collapsed ? (
        <button type="button" onClick={() => onOpen(cards[0]?.id ?? '')}>
          Headlines · {total}
        </button>
      ) : (
        <>
          {fit.showHeader && (
            <header>
              <span>
                Headlines {start}–{end} of {total}
              </span>
              <span className="news-nosound">No sound</span>
            </header>
          )}
          <ul>
            {shown.map((card) => (
              <li key={card.id}>
                <button type="button" onClick={() => onOpen(card.id)}>
                  <span className="hl-strip" aria-hidden="true">
                    {sportGlyph(card.sport)}
                  </span>
                  <span>
                    {card.source} · {ageFrom(now, card.at)}
                  </span>
                  <strong>{card.headline}</strong>
                </button>
              </li>
            ))}
          </ul>
          {reducedMotion ? (
            <button type="button" onClick={() => setPage((current) => (current + 1) % pages)}>
              Next set
            </button>
          ) : (
            fit.showFooter && <p>A new set every 20 s · paused while you point at it</p>
          )}
        </>
      )}
    </section>
  );
}
