import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { GAME_LIST_CAP } from '../../lib/liveConfig';
import { capGroup, groupBy, groupControlLabel, type GroupMode } from '../../lib/groupGames';
import type { SportTab } from '../../lib/sportTabs';
import type { OpenTile } from './bits';
import { GameCard } from './GameCard';
import { GameRow } from './GameRow';

export interface GamesView {
  group: GroupMode;
  density: 'cards' | 'rows';
  mineFirst: boolean;
}

/** Grouped games, cards or rows, with a per-group cap. */
export function GamesList({
  games,
  view,
  favorites,
  sport,
  now,
  tiles,
  selected,
  pendingId,

  expanded,
  onView,
  onToggleExpand,
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
  onOpen,
  onClear,
  filtered,
}: {
  games: readonly GameView[];
  view: GamesView;
  favorites: readonly FavoriteTeam[];
  sport: SportTab;
  now: number;
  tiles: readonly OpenTile[];
  selected: Set<string>;
  pendingId: string | null;
  expanded: ReadonlySet<string>;
  onView: (next: GamesView) => void;
  onToggleExpand: (key: string) => void;
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
  onClear: () => void;
  filtered: boolean;
}) {
  const control = groupControlLabel(games);
  const groups = groupBy(games, view.group, { mineFirst: view.mineFirst, sport, favorites, now });
  const cap = view.density === 'rows' ? GAME_LIST_CAP.desktopRows : GAME_LIST_CAP.desktopCards;
  const modes: { id: GroupMode; label: string }[] = [
    { id: 'status', label: 'Status' },
    { id: 'conf', label: control },
    { id: 'time', label: 'Start time' },
  ];
  return (
    <div className="glist">
      <div className="gtool">
        <div role="group" aria-label="Group by">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={view.group === m.id}
              onClick={() => onView({ ...view, group: m.id })}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={view.mineFirst}
          onClick={() => onView({ ...view, mineFirst: !view.mineFirst })}
        >
          Your teams first
        </button>
        <div role="group" aria-label="Density">
          <button
            type="button"
            aria-pressed={view.density === 'cards'}
            onClick={() => onView({ ...view, density: 'cards' })}
          >
            Cards
          </button>
          <button
            type="button"
            aria-pressed={view.density === 'rows'}
            onClick={() => onView({ ...view, density: 'rows' })}
          >
            Rows
          </button>
        </div>
      </div>
      {games.length === 0 ? (
        filtered ? (
          <p className="empty-note">
            No games match
            <button type="button" onClick={onClear}>
              Clear filters
            </button>
          </p>
        ) : (
          <p className="empty-note">
            Nothing is on in the data feed. Open the multiview for streams already up.
          </p>
        )
      ) : view.density === 'rows' ? (
        <div role="table" aria-label="Games">
          {groups.map((g) => {
            const open = expanded.has(g.key);
            const { shown, rest } = GAME_LIST_CAP.enabled
              ? capGroup(g.games, cap, open)
              : { shown: g.games, rest: 0 };
            return (
              <div key={g.key} role="rowgroup">
                <h3>
                  {g.title} <span>{g.games.length}</span>
                </h3>
                {shown.map((game) => (
                  <GameRow
                    key={game.id}
                    game={game}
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
                {rest > 0 ? (
                  <button type="button" className="fbtn sm gmore" onClick={() => onToggleExpand(g.key)}>
                    Show {rest} more · {g.title}
                  </button>
                ) : null}
                {open && g.games.length > cap ? (
                  <button type="button" className="fbtn sm gmore" onClick={() => onToggleExpand(g.key)}>
                    Show fewer
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        groups.map((g) => {
          const open = expanded.has(g.key);
          const { shown, rest } = GAME_LIST_CAP.enabled
            ? capGroup(g.games, cap, open)
            : { shown: g.games, rest: 0 };
          const hid = `grp-${g.key.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
          return (
            <section key={g.key} className="home-league" aria-labelledby={hid}>
              <h3 id={hid}>
                {g.title} <span>{g.games.length}</span>
              </h3>
              <ul className="grid home-grid">
                {shown.map((game) => (
                  <GameCard
                    key={game.id}
                    game={game}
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
              </ul>
              {rest > 0 ? (
                <button type="button" className="fbtn sm gmore" onClick={() => onToggleExpand(g.key)}>
                  Show {rest} more · {g.title}
                </button>
              ) : null}
              {open && g.games.length > cap ? (
                <button type="button" className="fbtn sm gmore" onClick={() => onToggleExpand(g.key)}>
                  Show fewer
                </button>
              ) : null}
            </section>
          );
        })
      )}
    </div>
  );
}
