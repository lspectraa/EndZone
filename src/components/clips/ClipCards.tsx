import type { KeyboardEvent } from 'react';
import { CLIP_TEXT, clipLine, clipName, type ClipStrip } from '../../lib/clips';
import { rowLooks } from '../../lib/thumb/looks';
import { DESK_ART } from '../../lib/thumb/sizes';
import type { Clip, GameView } from '../../types';
import { CardRow } from '../live/CardRow';
import { ClipArt } from './ClipArt';

/** One clip card. Like a game card it is one focus stop: Enter, A or a click plays it. */
function ClipCard({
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
        <ClipArt clip={clip} game={game} width={DESK_ART.w} look={look} />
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
}

/** The Clips section on the desktop Live page: a row of cards, or why there are none yet. */
export function ClipCards({
  strip,
  clips,
  games,
  now,
  onPlay,
  onSettings,
}: {
  strip: ClipStrip;
  clips: readonly Clip[];
  games: readonly GameView[];
  now: number;
  onPlay: (id: string) => void;
  /** Settings › News & clips. */
  onSettings: () => void;
}) {
  if (strip === 'hidden') return null;
  if (strip !== 'list') {
    return (
      <div className="clip-note">
        <p className="card-note">{strip === 'no_key' ? CLIP_TEXT.noKey : CLIP_TEXT.empty}</p>
        {strip === 'no_key' ? (
          <button type="button" className="fbtn sm" onClick={onSettings}>
            {CLIP_TEXT.settings}
          </button>
        ) : null}
      </div>
    );
  }
  const looks = rowLooks(clips.map((c) => c.id));
  return (
    <CardRow>
      {clips.map((c, i) => (
        <ClipCard
          key={c.id}
          clip={c}
          game={games.find((g) => g.id === c.gameId)}
          col={i}
          look={looks[i]}
          now={now}
          onPlay={onPlay}
        />
      ))}
    </CardRow>
  );
}
