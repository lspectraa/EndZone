import type { Bridge } from '../bridge';
import { DirectorScore } from '../components/live/DirectorScore';
import { matchName, sportIdOf, starred } from '../components/live/bits';
import { ADD_AT_START } from '../lib/addAtStart';
import type { FavoriteTeam } from '../lib/favorites';
import { directorScoreFor } from '../lib/directorScore';
import type { StartOption } from '../lib/useAddAtStart';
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
  atStart = null,
  atStartNote = null,
  onClose,
}: {
  game: GameView;
  snap: UiSnapshot;
  bridge?: Bridge | null;
  headlines?: NewsCard[];
  favorites?: readonly FavoriteTeam[];
  /** Star or unstar a team (as on the desktop's game cards). */
  onToggleTeam?: (team: FavoriteTeam) => void;
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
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
        {atStart && (
          <div className="m-gsheet-start">
            <button
              type="button"
              className={`m-btn sm${atStart.on ? ' pri' : ''}`}
              aria-pressed={atStart.on}
              aria-describedby="m-game-start"
              onClick={atStart.toggle}
            >
              <Icon name={atStart.on ? 'check' : 'plus'} />
              {ADD_AT_START.label}
            </button>
            <small id="m-game-start">{atStart.on ? ADD_AT_START.on : ADD_AT_START.off}</small>
          </div>
        )}
        {atStartNote && <p className="m-gsheet-where">{atStartNote}</p>}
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
