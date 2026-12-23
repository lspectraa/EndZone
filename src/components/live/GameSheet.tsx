import type { GameView, LinearChannel, TileScore } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import { directorScoreFor } from '../../lib/directorScore';
import type { StartOption } from '../../lib/useAddAtStart';
import { Dialog } from '../Dialog';
import { BACK } from '../../lib/backStack';
import { PinIcon, PinOutlineIcon } from '../icons';
import { matchName, statusWord } from './bits';
import { DirectorScore } from './DirectorScore';

/** The game drawer. Catch me up arrives with a later section. */
export function GameSheet({
  game,
  watching,
  pending,
  channel,
  pinned,
  onClose,
  onPlay,
  onGoWatch,
  onPin,
  scores = [],
  atStart = null,
  atStartNote = null,
}: {
  game: GameView;
  watching: boolean;
  pending: boolean;
  channel: LinearChannel | null;
  pinned: boolean;
  onClose: () => void;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
  onPin: (() => void) | null;
  /** The snapshot's director rows. The sheet shows the score with its factors. */
  scores?: readonly TileScore[];
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
}) {
  const title = matchName(game);
  return (
    <Dialog labelledBy="game-sheet-t" onClose={onClose} surface="panel live-sheet" backLayer={BACK.gameSheet}>
      <h2 id="game-sheet-t">{title}</h2>
      <p>{statusWord(game.status)}</p>
      {watching ? (
        <button type="button" className="fbtn pri" onClick={onGoWatch}>
          Watching
        </button>
      ) : (
        <button type="button" className="fbtn pri" disabled={pending} onClick={() => onPlay(game)}>
          {pending ? 'Finding a stream' : 'Watch'}
        </button>
      )}
      {atStart ? (
        <>
          <button
            type="button"
            className={`fbtn${atStart.on ? ' on' : ''}`}
            aria-pressed={atStart.on}
            aria-describedby="game-sheet-start"
            onClick={atStart.toggle}
          >
            {ADD_AT_START.label}
          </button>
          <p id="game-sheet-start">{atStart.on ? ADD_AT_START.on : ADD_AT_START.off}</p>
        </>
      ) : null}
      {atStartNote ? <p>{atStartNote}</p> : null}
      {channel ? (
        <p>
          {channel.name}
          {onPin ? (
            <button
              type="button"
              className="fbtn sm pin icon"
              aria-pressed={pinned}
              aria-label={`${pinned ? 'Unpin' : 'Pin'} ${channel.name}`}
              onClick={onPin}
            >
              {pinned ? <PinIcon /> : <PinOutlineIcon />}
            </button>
          ) : null}
        </p>
      ) : (
        <p>{game.broadcasts?.[0] ?? 'No channel listed'}</p>
      )}
      <DirectorScore id="game-sheet-ds" view={directorScoreFor(scores, game)} />
    </Dialog>
  );
}
