import { memo } from 'react';
import { kickoffLabel, sportLabel } from '../../lib/format';
import { categoryOf, newsCategory } from '../../lib/newsCategory';
import { ageFrom } from '../../lib/newsFormat';
import { NEWS_CARD_THUMB } from '../../lib/thumb/newsSizes';
import type { GameView, NewsView } from '../../types';
import { NewsThumb } from './NewsThumb';

interface Props {
  item: NewsView;
  now: number;
  game?: GameView;
  onOpen: (id: string) => void;
  /** List-adjusted look (`listLooks`), so neighbours differ. */
  look?: number;
}

function gameChip(item: NewsView, game: GameView | undefined, now: number): string | null {
  if (item.onTile != null) return `Live · Tile ${item.onTile + 1}`;
  if (!game) return null;
  switch (game.status) {
    case 'final':
      return 'Final';
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'Live';
    case 'scheduled':
    case 'postponed':
      return kickoffLabel(game.startsAt, now);
    default: {
      const never: never = game.status;
      return never;
    }
  }
}

/**
 * One story on the News page. Text only, beside the generated B2 thumbnail (ez-012): the feed
 * picture is not shown on this surface. Drawn again only when its props change: the page passes it a
 * clock that stands still until the words on the card would change (ez-039).
 */
export const NewsCard = memo(function NewsCard({ item, now, game, onOpen, look }: Props) {
  const age = ageFrom(now, item.at);
  const chip = gameChip(item, game, now);
  const extra = item.alsoIn.length;
  const category = newsCategory(categoryOf(item.headline, item.sport));
  return (
    <article className="nc nc-wide" data-cat={category.key}>
      <NewsThumb story={item} width={NEWS_CARD_THUMB} look={look} className="nc-thumb" />
      <div className="nc-body">
        <p className="nc-meta">
          <b className="nc-pub">{item.source}</b>
          <span>{age}</span>
          <span className="nc-cat" style={{ ['--cc' as string]: category.color }}>
            {category.name}
          </span>
          {item.author && <span>By {item.author}</span>}
          {item.yourTeam && <span className="nc-tag">Your team</span>}
        </p>
        <h3 className="nc-h">{item.headline}</h3>
        {item.teaser && <p className="nc-t">{item.teaser}</p>}
        <div className="nc-sub">
          {item.sport && <span className="nc-sp">{sportLabel(item.sport)}</span>}
          {item.teams.map((team) => (
            <span key={team} className="nc-team">
              {team}
            </span>
          ))}
          {chip && <span className="nc-chip">{chip}</span>}
          {extra > 0 && (
            <span className="nc-x">
              +{extra} {extra === 1 ? 'source' : 'sources'}
            </span>
          )}
          <button
            type="button"
            className="nc-open"
            aria-label={`Summary: ${item.headline}`}
            onClick={() => onOpen(item.id)}
          >
            Summary <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    </article>
  );
});
