import { useMemo } from 'react';
import type { GameView, Moment } from '../../types';
import { canShow, latestMoments, momentPlace, momentTime, MOMENTS_TEXT as TEXT } from '../../lib/moments';

/** What a row can do. The same for every place the list is on. */
export interface MomentActions {
  games: readonly GameView[];
  /** The game has a stream on a tile. */
  isOpen: (gameId: string) => boolean;
  /** Its stream is being looked up. */
  isFinding: (gameId: string) => boolean;
  /** Put the game on the multiview, or make it the main one when it is there. */
  show: (game: GameView) => void;
  /** Its page, at the scoring plays. */
  openPlays: (game: GameView) => void;
}

/**
 * The Moments timeline (ez-056), newest first, for the desktop and the phone. A game that has left the
 * board keeps its rows, without buttons.
 */
export function MomentList({
  moments,
  limit,
  actions = null,
}: {
  moments: readonly Moment[];
  limit?: number;
  /** Without them the rows are only to read. */
  actions?: MomentActions | null;
}) {
  const rows = useMemo(() => latestMoments(moments, limit), [moments, limit]);
  return (
    <ul className="mo-list" role="list">
      {rows.map((m) => (
        <li key={m.id} className="mo" data-tier={m.tier}>
          <time className="mo-t" dateTime={new Date(m.at).toISOString()}>
            {momentTime(m)}
          </time>
          <div className="mo-b">
            <p className="mo-l">
              <b>{m.label}</b>
              {m.team ? <span>{m.team}</span> : null}
            </p>
            <p className="mo-p">{momentPlace(m)}</p>
          </div>
          {actions ? <Buttons moment={m} actions={actions} /> : null}
        </li>
      ))}
    </ul>
  );
}

function Buttons({
  moment: { gameId, matchup, sport },
  actions: { games, isOpen, isFinding, show, openPlays },
}: {
  moment: Moment;
  actions: MomentActions;
}) {
  const game = games.find((g) => g.id === gameId);
  if (!game) return null;
  const showText = isFinding(gameId) ? TEXT.finding : TEXT.show;
  const playsText = sport === 'mma' ? TEXT.card : TEXT.plays;
  return (
    <div className="mo-a">
      {canShow(game, isOpen(gameId)) ? (
        <button
          type="button"
          className="mo-btn"
          disabled={isFinding(gameId)}
          aria-label={`${showText}: ${matchup}`}
          onClick={() => show(game)}
        >
          {showText}
        </button>
      ) : null}
      <button
        type="button"
        className="mo-btn"
        aria-label={`${playsText}: ${matchup}`}
        onClick={() => openPlays(game)}
      >
        {playsText}
      </button>
    </div>
  );
}
