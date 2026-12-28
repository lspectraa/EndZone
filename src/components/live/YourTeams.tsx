import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import type { StartAdds } from '../../lib/useAddAtStart';
import { cardClock } from '../../lib/pageClock';
import { rowLooks } from '../../lib/thumb/looks';
import type { OpenTile } from './bits';
import { gameForTeam } from './bits';
import { CardRow } from './CardRow';
import { GameCard } from './GameCard';

/** Starred teams with a game today, as the same TV cards as the league rows. */
export function YourTeams({
  favorites,
  games,
  tiles,
  pendingId,
  selected,
  now = Date.now(),
  onPlay,
  onGoWatch,
  onToggleSelect,
  onToggleTeam,
  onOpen,
  startAdds = null,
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
  startAdds?: StartAdds | null;
}) {
  if (favorites.length === 0)
    return <p className="card-note">Star a team on a game card to follow it here.</p>;
  const cards: GameView[] = [];
  const seen = new Set<string>();
  for (const team of favorites) {
    const game = gameForTeam(team, games);
    if (!game || seen.has(game.id)) continue;
    seen.add(game.id);
    cards.push(game);
  }
  if (cards.length === 0) return null;
  const looks = rowLooks(cards.map((g) => g.id));
  return (
    <CardRow>
      {cards.map((game, i) => (
        <GameCard
          key={game.id}
          game={game}
          col={i}
          look={looks[i]}
          now={cardClock(game, now)}
          tile={tiles.find((t) => t.gameId === game.id)}
          selected={selected.has(game.id)}
          pending={pendingId === game.id}
          favorites={favorites}
          onPlay={onPlay}
          onToggleSelect={onToggleSelect}
          onGoWatch={onGoWatch}
          onToggleTeam={onToggleTeam}
          onOpen={onOpen}
          startAdds={startAdds}
        />
      ))}
    </CardRow>
  );
}
