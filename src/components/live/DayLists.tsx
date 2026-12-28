import type { GameView } from '../../types';
import { dayListCount, type DayList } from '../../lib/dayLists';
import type { FavoriteTeam } from '../../lib/favorites';
import { cardClock } from '../../lib/pageClock';
import { rowLooks } from '../../lib/thumb/looks';
import type { ListScope } from '../../lib/followList';
import type { StartAdds } from '../../lib/useAddAtStart';
import type { ListFollow } from '../../lib/useFollowList';
import type { OpenTile } from './bits';
import { CardRow } from './CardRow';
import { FollowActions } from './FollowActions';
import { GameCard } from './GameCard';

/**
 * Recommended today (ez-021): one row of cards for each part of the day. With one part, its name is for
 * a screen reader and its button is in the section's header (`dayActions`), as the page has room for
 * one header there (ez-067).
 */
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
  follow = null,
  sport = 'all',
  conf = 'all',
  onFollow,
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
  /** Watch a list in the multiview (ez-027). `sport` and `conf` are the page's chips. */
  follow?: ListFollow | null;
  sport?: ListScope['sport'];
  conf?: ListScope['conf'];
  onFollow?: (scope: ListScope) => void;
}) {
  const alone = lists.length === 1;
  return (
    <div className="glist">
      {lists.map((list) => {
        const looks = rowLooks(list.games.map((g) => g.id));
        return (
          <section key={list.id} className="home-league" aria-labelledby={`day-${list.id}`}>
            <div className={alone ? 'day-h sr-only' : 'day-h'}>
              <h3 id={`day-${list.id}`} className="lg-h">
                <b className="lg-slab">{list.title}</b> <span>{dayListCount(list)}</span>
              </h3>
              {!alone && follow && onFollow && (
                <FollowActions
                  scope={{ list: list.id, sport, conf }}
                  title={list.title}
                  follow={follow}
                  onWatch={onFollow}
                  onGoWatch={onGoWatch}
                />
              )}
            </div>
            <CardRow>
              {list.games.map((game, i) => (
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
          </section>
        );
      })}
    </div>
  );
}
