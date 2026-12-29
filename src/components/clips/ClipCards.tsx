import { memo, useState, type KeyboardEvent } from 'react';
import {
  CLIP_FILTER_EMPTY,
  CLIP_FILTERS,
  filterClips,
  gameOfClip,
  type ClipFilter,
} from '../../lib/clipFilters';
import { CLIP_TEXT, clipLine, clipName, type ClipStrip } from '../../lib/clips';
import type { FavoriteTeam } from '../../lib/favorites';
import { ageClock } from '../../lib/pageClock';
import { rowLooks } from '../../lib/thumb/looks';
import { CLIP_CARD_THUMB } from '../../lib/thumb/newsSizes';
import type { Clip, GameView } from '../../types';
import { CardRow } from '../live/CardRow';
import { ClipArt } from './ClipArt';

/** One clip card. Like a game card it is one focus stop: Enter, A or a click plays it. */
const ClipCard = memo(function ClipCard({
  clip,
  game,
  col,
  look,
  now,
  onPlay,
}: {
  clip: Clip;
  game: GameView | undefined;
  col: number;
  look: number | undefined;
  now: number;
  onPlay: (id: string) => void;
}) {
  const play = () => onPlay(clip.id);
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      play();
    }
  };
  return (
    <li
      className="gc home-card marquee clip-card"
      tabIndex={0}
      data-focus-card=""
      data-col={col}
      aria-label={clip.title}
      onKeyDown={onKeyDown}
    >
      <div className="mq-hit" onClick={play}>
        <ClipArt clip={clip} game={game} width={CLIP_CARD_THUMB} look={look} />
      </div>
      <div className="mq-info">
        <div className="mq-title">
          <button
            type="button"
            className="mq-open"
            aria-label={clipName(clip)}
            title={clip.title}
            onClick={play}
          >
            <span className="clip-title">{clip.title}</span>
          </button>
        </div>
        <div className="mq-sub clip-sub">{clipLine(clip, now)}</div>
      </div>
    </li>
  );
});

/** The Clips section on the desktop Live page: a row of cards, or why there are none yet. */
export function ClipCards({
  strip,
  clips,
  games,
  now,
  onPlay,
  onSettings,
  favorites = [],
  wallIds = [],
}: {
  strip: ClipStrip;
  clips: readonly Clip[];
  games: readonly GameView[];
  now: number;
  onPlay: (id: string) => void;
  /** Settings › News & clips. */
  onSettings: () => void;
  favorites?: readonly FavoriteTeam[];
  /** Game ids currently open on the multiview wall. */
  wallIds?: readonly string[];
}) {
  const [filter, setFilter] = useState<ClipFilter>('all');
  if (strip === 'hidden') return null;
  if (strip !== 'list') {
    return (
      <div className="clip-note">
        <p className="card-note">{CLIP_TEXT.empty}</p>
        <button type="button" className="fbtn sm" onClick={onSettings}>
          {CLIP_TEXT.settings}
        </button>
      </div>
    );
  }
  const wall = new Set(wallIds);
  const shown = filterClips(clips, filter, games, favorites, wall);
  const looks = rowLooks(shown.map((c) => c.id));
  return (
    <>
      <div className="clip-filters" role="group" aria-label={CLIP_TEXT.filters}>
        {CLIP_FILTERS.map((row) => (
          <button
            key={row.id}
            type="button"
            aria-pressed={filter === row.id}
            onClick={() => setFilter(row.id)}
          >
            {row.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="card-note">{filter === 'all' ? CLIP_TEXT.filterEmpty : CLIP_FILTER_EMPTY[filter]}</p>
      ) : (
        <CardRow>
          {shown.map((c, i) => (
            <ClipCard
              key={c.id}
              clip={c}
              game={gameOfClip(c, games)}
              col={i}
              look={looks[i]}
              now={ageClock([c], now)}
              onPlay={onPlay}
            />
          ))}
        </CardRow>
      )}
    </>
  );
}
