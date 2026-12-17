import { useEffect, useRef, useState } from 'react';
import type { Rect } from '../../lib/slots';
import { useRowFit, type RowSpec } from '../../lib/useRowFit';
import { listLooks } from '../../lib/thumb/looks';
import type { NewsCard } from '../../types';
import { HEADLINE_THUMB } from '../../lib/thumb/newsSizes';
import { HeadlineRow } from './HeadlineRows';

// Matches news.css: a 24 px header and 6 px gaps, 88 px rows (the 150 px B2 thumbnail is 84 px
// tall, plus 2 px padding and 1 px borders), 8 px padding plus 1 px borders. The footer is only
// the 44 px Next set button when motion is reduced.
const SPEC: RowSpec = { header: 30, footer: 0, row: 88, gap: 6, padY: 18, max: 24 };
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
  /** Which spare this is, so neighbouring panels start further down the list. */
  stagger?: number;
}

/** Stories that fill `rows`, starting further along the list for each spare panel. */
export function fillerWindow<T>(cards: readonly T[], rows: number, stagger: number, turn: number): T[] {
  if (rows < 1 || cards.length === 0) return [];
  const count = Math.min(rows, cards.length);
  const origin = ((Math.max(0, stagger) + Math.max(0, turn)) * rows) % cards.length;
  return Array.from({ length: count }, (_, i) => cards[(origin + i) % cards.length]!);
}

/** A spare multiview rectangle filled with headlines. It is not a tile and it has no audio. */
export function HeadlineFiller({
  rect,
  cards,
  offset,
  total,
  now,
  reducedMotion,
  onOpen,
  stagger = 0,
}: Props) {
  const ref = useRef<HTMLElement>(null);
  const fit = useRowFit(ref, reducedMotion ? SPEC_REDUCED : SPEC, rect.h);
  const rows = fit.rows;
  const pages = rows > 0 && cards.length > rows ? Math.ceil(cards.length / rows) : 1;
  const [turn, setTurn] = useState(0);
  const [paused, setPaused] = useState(false);
  // The list or the room can shrink between snapshots; the page wraps instead of going blank.
  const page = turn % pages;
  const shown = fillerWindow(cards, rows, stagger, page);
  const looks = listLooks(shown.map((card) => card.id));

  useEffect(() => {
    if (reducedMotion || paused || rows < 1 || pages < 2) return;
    const id = window.setInterval(() => setTurn((current) => current + 1), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [reducedMotion, paused, rows, pages]);

  const origin = cards.length === 0 ? 0 : ((Math.max(0, stagger) + page) * rows) % cards.length;
  const wraps = shown.length > 0 && origin + shown.length > cards.length;
  const start = offset + origin + 1;
  const end = start + shown.length - 1;
  const style = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
  const label =
    shown.length === 0
      ? 'Headlines, no sound'
      : wraps
        ? `Headlines, ${shown.length} of ${total}, no sound`
        : `Headlines, ${start} to ${end} of ${total}, no sound`;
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
                {wraps ? (
                  <>
                    Headlines · {shown.length} <span className="hl-fill-of">of {total}</span>
                  </>
                ) : (
                  <>
                    Headlines {start}–{end} <span className="hl-fill-of">of {total}</span>
                  </>
                )}
              </span>
              <span className="news-nosound">No sound</span>
            </header>
          )}
          <ul role="list">
            {shown.map((card, i) => (
              <li key={card.id}>
                <HeadlineRow
                  card={card}
                  now={now}
                  onOpen={onOpen}
                  thumb={HEADLINE_THUMB.filler}
                  look={looks[i]}
                />
              </li>
            ))}
          </ul>
          {pages > 1 && fit.showFooter && reducedMotion && (
            <button type="button" className="hl-fill-next" onClick={() => setTurn((current) => current + 1)}>
              Next set ›
            </button>
          )}
        </>
      )}
    </section>
  );
}
