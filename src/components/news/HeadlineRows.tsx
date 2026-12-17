import { ageFrom, localImage, sportGlyph } from '../../lib/newsFormat';
import type { NewsCard } from '../../types';

export type HeadlineVariant = 'lane' | 'rail' | 'phone';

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

/** One headline button: thumbnail or sport strip, SOURCE · age, and the headline. */
export function HeadlineRow({
  card,
  now,
  onOpen,
  meta = true,
}: {
  card: NewsCard;
  now: number;
  onOpen: (id: string) => void;
  /** False drops the visible source and time (narrow phone cells); the name keeps them. */
  meta?: boolean;
}) {
  const age = ageFrom(now, card.at);
  const image = localImage(card.image);
  const yours = card.yourTeam ? ' · Your team' : '';
  return (
    <button
      type="button"
      className="hl-row"
      aria-label={`${card.source}, ${age}${yours}: ${card.headline}. Opens summary`}
      onClick={() => onOpen(card.id)}
    >
      {image ? (
        <img
          className="hl-thumb"
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ) : (
        <span className="hl-strip" aria-hidden="true">
          {sportGlyph(card.sport)}
        </span>
      )}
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
  const list = (
    <ul className="hl-list" role="list">
      {shown.map((card) => (
        <li key={card.id}>
          <HeadlineRow card={card} now={now} onOpen={onOpen} />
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
