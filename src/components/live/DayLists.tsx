import type { GameView } from '../../types';
import { dayListCount, type DayList } from '../../lib/dayLists';
import type { FavoriteTeam } from '../../lib/favorites';
import { rowLooks } from '../../lib/thumb/looks';
import type { StartAdds } from '../../lib/useAddAtStart';
import type { OpenTile } from './bits';
import { CardRow } from './CardRow';
import { GameCard } from './GameCard';

/** Recommended today (ez-021): one row of cards for each part of the day. */
export function DayLists({
  lists,
  favorites,
  tiles,
  pendingId,
  selected,
  now,
  onPlay,
  onGoWatch,
  onToggleSelect,
  onToggleTeam,
  onOpen,
  startAdds = null,
}: {
  lists: readonly DayList[];
  favorites: readonly FavoriteTeam[];
  tiles: readonly OpenTile[];
  pendingId: string | null;
  selected: Set<string>;
  /** The page clock, for the start times. */
  now: number;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleSelect: (game: GameView) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
  startAdds?: StartAdds | null;
}) {
  return (
    <div className="glist">
      {lists.map((list) => {
        const looks = rowLooks(list.games.map((g) => g.id));
        return (
          <section key={list.id} className="home-league" aria-labelledby={`day-${list.id}`}>
            <h3 id={`day-${list.id}`} className="lg-h">
              <b className="lg-slab">{list.title}</b> <span>{dayListCount(list)}</span>
            </h3>
            <CardRow>
              {list.games.map((game, i) => (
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
                  startAdds={startAdds}
                />
              ))}
            </CardRow>
          </section>
        );
      })}
    </div>
  );
}
