import type { Bridge } from '../bridge';
import { DirectorScore } from '../components/live/DirectorScore';
import { matchName } from '../components/live/bits';
import { directorScoreFor } from '../lib/directorScore';
import { useGameDetail } from '../lib/useGameDetail';
import type { GameView, NewsCard, UiSnapshot } from '../types';
import { GameNumbersTabs } from './GameNumbersTabs';
import { statusLine } from './lib/view';
import { Sheet } from './parts';

/** The phone's game sheet, opened from a game row on Live: where it is, and the director score. */
export function PhoneGameSheet({
  game,
  snap,
  bridge = null,
  headlines = [],
  onClose,
}: {
  game: GameView;
  snap: UiSnapshot;
  bridge?: Bridge | null;
  headlines?: NewsCard[];
  onClose: () => void;
}) {
  const detail = useGameDetail(bridge, game.id, snap.detailRev ?? 0);
  const tile = snap.tiles.find((t) => t.gameId === game.id && t.source);
  const where = tile ? `On tile ${tile.index + 1}` : (game.broadcasts?.[0] ?? 'No channel listed');
  return (
    <Sheet
      id="m-game"
      title={matchName(game)}
      kicker={statusLine(game, tile, snap.now) || 'Game'}
      onClose={onClose}
      className="m-gsheet"
    >
      <div className="m-card">
        <p className="m-gsheet-where">{where}</p>
      </div>
      <div className="m-card">
        <DirectorScore id="m-game-ds" view={directorScoreFor(snap.scores, game)} />
      </div>
      <GameNumbersTabs detail={detail} headlines={headlines} />
    </Sheet>
  );
}
