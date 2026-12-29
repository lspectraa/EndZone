import { useState } from 'react';
import { markFor, teamsFor, useNewsArt } from '../../lib/newsArtStore';
import { categoryOf, newsCategory } from '../../lib/newsCategory';
import { ageFrom } from '../../lib/newsFormat';
import { listLooks } from '../../lib/thumb/looks';
import { HEADLINE_COLS, HEADLINE_THUMB, type HeadlineVariant } from '../../lib/thumb/newsSizes';
import { newsSportTag } from '../../lib/thumb/newsArt';
import { safeLogoSrc } from '../../lib/teamLogo';
import type { NewsCard } from '../../types';
import { FillNewsThumb, NewsThumb } from './NewsThumb';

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
  thumb = HEADLINE_THUMB.rail,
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

/**
 * A story's round 28px mark (ez-067): its team's logo or letters, else the league's. The story carries
 * no picture here, so the mark is all there is to draw.
 */
function StoryMark({ card, league }: { card: NewsCard; league: string }) {
  const data = useNewsArt();
  const [team] = teamsFor(data, card.teamsConfident ?? [], card.sport);
  const url = safeLogoSrc(team ? team.logo : markFor(data, card.sport)?.logo);
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="hl-mark" aria-hidden="true">
      {url && broken !== url ? (
        <img src={url} alt="" decoding="async" onError={() => setBroken(url)} />
      ) : (
        <b>{team?.abbr ?? league}</b>
      )}
    </span>
  );
}

/** One headline card on the desktop's Live: the News page's picture, the headline, source and age. */
function LaneCard({
  card,
  now,
  onOpen,
  look,
}: {
  card: NewsCard;
  now: number;
  onOpen: (id: string) => void;
  look: number | undefined;
}) {
  const age = ageFrom(now, card.at);
  return (
    <button
      type="button"
      className="hl-row hl-card"
      aria-label={`${card.source}, ${age}${card.yourTeam ? ' · Your team' : ''}: ${card.headline}. Opens summary`}
      title={`${card.headline} (${card.source})`}
      onClick={() => onOpen(card.id)}
    >
      <FillNewsThumb story={card} width={HEADLINE_THUMB.lane} look={look} className="hl-art" />
      <span className="hl-copy">
        <span className="hl-title">{card.headline}</span>
        <span className="hl-meta">
          <span>{card.source}</span>
          <time>{age}</time>
        </span>
      </span>
    </button>
  );
}

/** One headline card on the phone's Live (ez-067): the mark, the headline, then league · kind and the age. */
function HeadlineCard({ card, now, onOpen }: { card: NewsCard; now: number; onOpen: (id: string) => void }) {
  const age = ageFrom(now, card.at);
  const league = newsSportTag(card.sport);
  const kind = newsCategory(categoryOf(card.headline, card.sport)).word;
  return (
    <button
      type="button"
      className="hl-row hl-card"
      aria-label={`${card.source}, ${age}${card.yourTeam ? ' · Your team' : ''}: ${card.headline}. Opens summary`}
      title={`${card.headline} (${card.source})`}
      onClick={() => onOpen(card.id)}
    >
      <StoryMark card={card} league={league || 'EZ'} />
      <span className="hl-copy">
        <span className="hl-title">{card.headline}</span>
        <span className="hl-meta">
          <span>{[league, kind].filter(Boolean).join(' · ')}</span>
          <time>{age}</time>
        </span>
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
  // The side panel and the desktop's Live draw the generated picture. The phone's Live has a round mark (ez-067).
  const looks =
    variant === 'phone'
      ? []
      : listLooks(
          shown.map((card) => card.id),
          variant === 'lane' ? HEADLINE_COLS : 1,
        );
  const list = (
    <ul className="hl-list" role="list">
      {shown.map((card, i) => (
        <li key={card.id}>
          {variant === 'rail' ? (
            <HeadlineRow card={card} now={now} onOpen={onOpen} thumb={HEADLINE_THUMB.rail} look={looks[i]} />
          ) : variant === 'lane' ? (
            <LaneCard card={card} now={now} onOpen={onOpen} look={looks[i]} />
          ) : (
            <HeadlineCard card={card} now={now} onOpen={onOpen} />
          )}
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
