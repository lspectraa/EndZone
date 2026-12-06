import type { GameView, LinearChannel } from '../../types';
import { Dialog } from '../Dialog';
import { matchName, statusWord } from './bits';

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
            <button type="button" aria-pressed={pinned} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${channel.name}`} onClick={onPin}>
              {pinned ? 'Pinned' : 'Pin'}
            </button>
          ) : null}
        </p>
      ) : (
        <p>{game.broadcasts?.[0] ?? 'No channel listed'}</p>
      )}
    </Dialog>
  );
}
