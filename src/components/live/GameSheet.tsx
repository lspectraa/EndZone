import type { GameView, LinearChannel, TileScore } from '../../types';
import { directorScoreFor } from '../../lib/directorScore';
import { Dialog } from '../Dialog';
import { PinIcon, PinOutlineIcon } from '../icons';
import { matchName, statusWord } from './bits';
import { DirectorScore } from './DirectorScore';

/** The game drawer. Catch me up and Watch later arrive with the later sections. */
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
  spoilerFree = false,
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
  /** The snapshot's director rows. The sheet is the one place the score itself shows. */
  scores?: readonly TileScore[];
  spoilerFree?: boolean;
}) {
  const title = matchName(game);
  return (
    <Dialog labelledBy="game-sheet-t" onClose={onClose} surface="panel live-sheet">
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
      <DirectorScore id="game-sheet-ds" view={directorScoreFor(scores, game, spoilerFree)} />
    </Dialog>
  );
}
