import type { GameView } from '../../types';
import { favoriteKey, type FavoriteTeam } from '../../lib/favorites';
import { kickoffLabel } from '../../lib/format';
import { TeamLogo } from '../TeamLogo';
import type { OpenTile } from './bits';
import { Score, WatchButton, gameForTeam } from './bits';

/** Starred teams and the game they are in today. */
export function YourTeams({
  favorites,
  games,
  tiles,
  pendingId,
  spoilerFree,
  onPlay,
  onGoWatch,
}: {
  favorites: readonly FavoriteTeam[];
  games: readonly GameView[];
  tiles: readonly OpenTile[];
  pendingId: string | null;
  spoilerFree: boolean;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
}) {
  if (favorites.length === 0) return <p className="card-note">Star a team on a game card to follow it here.</p>;
  return (
    <ul className="favs">
      {favorites.map((team) => {
        const game = gameForTeam(team, games);
        const mine = game ? (game.away.id === team.id ? game.away : game.home) : null;
        const short = game ? `${game.away.abbr} at ${game.home.abbr}` : '';
        const onTile = game ? tiles.some((t) => t.gameId === game.id) : false;
        return (
          <li key={favoriteKey(team.sport, team.id)} className="fav">
            <TeamLogo team={mine ?? { abbr: team.abbr, color: 'var(--surf-3)' }} size={38} />
            <div>
              <b>{team.name}</b>
              <small>
                {game ? (
                  <>
                    {game.scorePending
                      ? `${game.away.abbr} at ${game.home.abbr}`
                      : `${game.status === 'final' ? 'Final' : game.clockLabel} · ${game.away.abbr} `}
                    {game.scorePending ? null : (
                      <>
                        <Score n={game.awayScore} spoilerFree={spoilerFree} />–
                        <Score n={game.homeScore} spoilerFree={spoilerFree} /> {game.home.abbr}
                      </>
                    )}
                  </>
                ) : (
                  `${team.abbr} · no game today`
                )}
              </small>
            </div>
            {game?.status === 'final' ? (
              <span className="off">Final</span>
            ) : game?.status === 'scheduled' ? (
              <span className="off">Starts {kickoffLabel(game.startsAt)}</span>
            ) : game ? (
              onTile ? (
                <WatchButton game={game} watching pending={false} onPlay={onPlay} onGoWatch={onGoWatch} />
              ) : (
                <button
                  type="button"
                  className="fbtn sm pri"
                  aria-label={pendingId === game.id ? `Finding a stream for ${short}` : `Watch ${short}`}
                  disabled={pendingId === game.id}
                  onClick={() => onPlay(game)}
                >
                  {pendingId === game.id ? 'Finding a stream' : 'Watch'}
                </button>
              )
            ) : (
              <span className="off">Not on now</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
