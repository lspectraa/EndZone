import { useEffect, useRef, useState } from 'react';
import type { Rect } from '../../lib/slots';
import { useRowFit, type RowSpec } from '../../lib/useRowFit';
import type { NewsCard } from '../../types';
import { HeadlineRow } from './HeadlineRows';

// Matches news.css: a 24 px header and 6 px gaps, 56 px rows, 8 px padding plus 1 px borders. The
// footer is the one-line note, or the 44 px Next set button when motion is reduced.
const SPEC: RowSpec = { header: 30, footer: 22, row: 56, gap: 6, padY: 18, max: 3 };
const SPEC_REDUCED: RowSpec = { ...SPEC, footer: 50 };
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
  const fit = useRowFit(ref, reducedMotion ? SPEC_REDUCED : SPEC, rect.h);
  const rows = fit.rows;
  const pages = rows > 0 ? Math.max(1, Math.ceil(cards.length / rows)) : 1;
  const [turn, setTurn] = useState(0);
  const [paused, setPaused] = useState(false);
  // The list or the room can shrink between snapshots; the page wraps instead of going blank.
  const page = turn % pages;
  const shown = rows > 0 ? cards.slice(page * rows, page * rows + rows) : [];

  useEffect(() => {
    if (reducedMotion || paused || rows < 1 || pages < 2) return;
    const id = window.setInterval(() => setTurn((current) => current + 1), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [reducedMotion, paused, rows, pages]);

  const start = offset + page * rows + 1;
  const end = offset + page * rows + shown.length;
  const style = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
  const label =
    shown.length > 0 ? `Headlines, ${start} to ${end} of ${total}, no sound` : 'Headlines, no sound';
  const first = cards[0];

  return (
    <section
      ref={ref}
      className="hl-fill"
      style={style}
      data-filler="true"
      aria-label={label}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {fit.collapsed ? (
        first && (
          <button type="button" className="hl-fill-all" onClick={() => onOpen(first.id)}>
            Headlines · {total}
          </button>
        )
      ) : (
        <>
          {fit.showHeader && (
            <header>
              <span className="hl-fill-k">
                Headlines {start}–{end} <span className="hl-fill-of">of {total}</span>
              </span>
              <span className="news-nosound">No sound</span>
            </header>
          )}
          <ul role="list">
            {shown.map((card) => (
              <li key={card.id}>
                <HeadlineRow card={card} now={now} onOpen={onOpen} />
              </li>
            ))}
          </ul>
          {pages > 1 &&
            fit.showFooter &&
            (reducedMotion ? (
              <button
                type="button"
                className="hl-fill-next"
                onClick={() => setTurn((current) => current + 1)}
              >
                Next set ›
              </button>
            ) : (
              <p className="hl-fill-foot">A new set every 20 s · paused while you point at it</p>
            ))}
        </>
      )}
    </section>
  );
}
