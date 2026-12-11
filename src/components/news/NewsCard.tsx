import { kickoffLabel, sportLabel } from '../../lib/format';
import { ageFrom, sportGlyph } from '../../lib/newsFormat';
import type { GameView, NewsView } from '../../types';

interface Props {
  item: NewsView;
  now: number;
  game?: GameView;
  onOpen: (id: string) => void;
}

function localImage(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('ezimg:') || url.startsWith('http://ezimg.localhost')) return url;
  return null;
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

/** One story on the News page. Text only; the picture is a local cache URL. */
export function NewsCard({ item, now, game, onOpen }: Props) {
  const image = localImage(item.image);
  const age = ageFrom(now, item.at);
  const chip = gameChip(item, game, now);
  const extra = item.alsoIn.length;
  return (
    <article className={`nc${image ? ' nc-wide' : ' nc-text'}`}>
      {image ? (
        <img className="nc-img" src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      ) : (
        <span className="nc-strip" aria-hidden="true">
          {sportGlyph(item.sport)}
        </span>
      )}
      <div className="nc-body">
        <p className="nc-meta">
          {item.source} · {age}
          {item.author ? ` · By ${item.author}` : ''}
        </p>
        <h3 className="nc-h">{item.headline}</h3>
        {item.teaser && <p className="nc-t">{item.teaser}</p>}
        <p className="nc-sub">
          {item.sport && <span>{sportLabel(item.sport)}</span>}
          {item.teams.map((team) => (
            <span key={team}>{team}</span>
          ))}
          {chip && <span className="nc-chip">{chip}</span>}
          {extra > 0 && (
            <span>
              +{extra} {extra === 1 ? 'source' : 'sources'}
            </span>
          )}
        </p>
        <button type="button" className="nc-open" onClick={() => onOpen(item.id)}>
          Summary
        </button>
      </div>
    </article>
  );
}
