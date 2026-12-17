import { ageFrom } from '../../lib/newsFormat';
import { listLooks } from '../../lib/thumb/looks';
import {
  HEADLINE_GRID_COLS,
  HEADLINE_THUMB,
  headlineThumb,
  type HeadlineVariant,
} from '../../lib/thumb/newsSizes';
import type { NewsCard } from '../../types';
import { NewsThumb } from './NewsThumb';

export type { HeadlineVariant };

interface Props {
  cards: NewsCard[];
  /** How many rows to render. The rest stay off the page. */
  count: number;
  variant: HeadlineVariant;
  now: number;
  onOpen: (id: string) => void;
  onAll: () => void;
  /** Six compact cards under the empty-hero note. */
  layout?: 'list' | 'grid';
  /** False when the page draws its own section header. */
  header?: boolean;
}

/** One headline button: the B2 thumbnail, SOURCE · age, and the headline. */
export function HeadlineRow({
  card,
  now,
  onOpen,
  meta = true,
  thumb = HEADLINE_THUMB.lane,
  look,
}: {
  card: NewsCard;
  now: number;
  onOpen: (id: string) => void;
  /** False drops the visible source and time (narrow phone cells); the name keeps them. */
  meta?: boolean;
  /** Rendered thumbnail width in px; the small-size rules follow it. */
  thumb?: number;
  /** List-adjusted look (`listLooks`). */
  look?: number;
}) {
  const age = ageFrom(now, card.at);
  const yours = card.yourTeam ? ' · Your team' : '';
  return (
    <button
      type="button"
      className="hl-row"
      aria-label={`${card.source}, ${age}${yours}: ${card.headline}. Opens summary`}
      onClick={() => onOpen(card.id)}
    >
      <NewsThumb story={card} width={thumb} look={look} className="hl-nthumb" />
      <span className="hl-copy">
        {meta && (
          <span className="hl-meta">
            {card.source} · {age}
            {yours}
          </span>
        )}
        <span className="hl-title">{card.headline}</span>
      </span>
    </button>
  );
}

/** Shared headline rows for the Home story lane, the Rail, and the phone. */
export function HeadlineRows({
  cards,
  count,
  variant,
  now,
  onOpen,
  onAll,
  layout = 'list',
  header = true,
}: Props) {
  const shown = cards.slice(0, Math.max(0, count));
  if (shown.length === 0) return null;
  const showHeader = header && variant !== 'rail';
  const thumb = headlineThumb(variant, layout);
  const looks = listLooks(
    shown.map((card) => card.id),
    layout === 'grid' ? HEADLINE_GRID_COLS : 1,
  );
  const list = (
    <ul className="hl-list" role="list">
      {shown.map((card, i) => (
        <li key={card.id}>
          <HeadlineRow card={card} now={now} onOpen={onOpen} thumb={thumb} look={looks[i]} />
        </li>
      ))}
    </ul>
  );
  if (!showHeader) return <div className={`hl hl-${variant}`}>{list}</div>;
  return (
    <section className={`hl hl-${variant}${layout === 'grid' ? ' hl-grid' : ''}`} aria-label="Headlines">
      <div className="hl-h">
        <span className="hl-k">Headlines</span>
        <button type="button" className="hl-all" onClick={onAll}>
          All news <span aria-hidden="true">›</span>
        </button>
      </div>
      {list}
    </section>
  );
}
