import type { Bridge } from '../bridge';
import { DirectorScore } from '../components/live/DirectorScore';
import { matchName, sportIdOf, starred } from '../components/live/bits';
import type { FavoriteTeam } from '../lib/favorites';
import { directorScoreFor } from '../lib/directorScore';
import { useGameDetail } from '../lib/useGameDetail';
import type { GameView, NewsCard, UiSnapshot } from '../types';
import { GameNumbersTabs } from './GameNumbersTabs';
import { statusLine } from './lib/view';
import { Icon, Sheet } from './parts';

/** The phone's game sheet, opened from a game row on Live: where it is, and the director score. */
export function PhoneGameSheet({
  game,
  snap,
  bridge = null,
  headlines = [],
  favorites = [],
  onToggleTeam,
  onClose,
}: {
  game: GameView;
  snap: UiSnapshot;
  bridge?: Bridge | null;
  headlines?: NewsCard[];
  favorites?: readonly FavoriteTeam[];
  /** Star or unstar a team (as on the desktop's game cards). */
  onToggleTeam?: (team: FavoriteTeam) => void;
  onClose: () => void;
}) {
  const sportId = sportIdOf(game);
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
        {onToggleTeam && (
          <div className="m-row2 m-gsheet-stars">
            {[game.away, game.home].map((t) => {
              const on = starred(favorites, sportId, t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`m-btn xs${on ? ' pri' : ''}`}
                  aria-pressed={on}
                  aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${t.name}`}
                  onClick={() => onToggleTeam({ id: t.id, name: t.name, abbr: t.abbr, sport: sportId })}
                >
                  <Icon name={on ? 'starOn' : 'star'} />
                  {t.abbr}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="m-card">
        <DirectorScore id="m-game-ds" view={directorScoreFor(snap.scores, game)} />
      </div>
      <GameNumbersTabs detail={detail} headlines={headlines} />
    </Sheet>
  );
}
