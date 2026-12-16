import type { GameView } from '../../types';
import { favoriteKey, type FavoriteTeam } from '../../lib/favorites';
import { rowLooks } from '../../lib/thumb/looks';
import { TeamLogo } from '../TeamLogo';
import type { OpenTile } from './bits';
import { gameForTeam } from './bits';
import { CardRow } from './CardRow';
import { GameCard } from './GameCard';

/** Starred teams, as the same TV cards as the league rows. A team with no game stays a line. */
export function YourTeams({
  favorites,
  games,
  tiles,
  pendingId,
  selected,
  now,
  onPlay,
  onGoWatch,
  onToggleSelect,
  onToggleTeam,
  onOpen,
}: {
  favorites: readonly FavoriteTeam[];
  games: readonly GameView[];
  tiles: readonly OpenTile[];
  pendingId: string | null;
  selected: Set<string>;
  /** The page clock ("Tonight", the start time). */
  now?: number;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleSelect: (game: GameView) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
}) {
  if (favorites.length === 0)
    return <p className="card-note">Star a team on a game card to follow it here.</p>;
  const cards: GameView[] = [];
  const idle: FavoriteTeam[] = [];
  const seen = new Set<string>();
  for (const team of favorites) {
    const game = gameForTeam(team, games);
    if (!game) {
      idle.push(team);
      continue;
    }
    if (seen.has(game.id)) continue;
    seen.add(game.id);
    cards.push(game);
  }
  const looks = rowLooks(cards.map((g) => g.id));
  return (
    <>
      {cards.length > 0 ? (
        <CardRow>
          {cards.map((game, i) => (
            <GameCard
              key={game.id}
              game={game}
              col={i}
              look={looks[i]}
              now={now}
              tile={tiles.find((t) => t.gameId === game.id)}
              selected={selected.has(game.id)}
              pending={pendingId === game.id}
              favorites={[...favorites]}
              onPlay={onPlay}
              onToggleSelect={onToggleSelect}
              onGoWatch={onGoWatch}
              onToggleTeam={onToggleTeam}
              onOpen={onOpen}
            />
          ))}
        </CardRow>
      ) : null}
      {idle.map((team) => (
        <p key={favoriteKey(team.sport, team.id)} className="fav-idle">
          <TeamLogo team={{ abbr: team.abbr, color: 'var(--surf-3)' }} size={28} />
          <span>{team.name}</span>
          <small>{team.abbr} · no game today</small>
        </p>
      ))}
    </>
  );
}
