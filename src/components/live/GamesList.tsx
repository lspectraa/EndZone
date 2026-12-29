import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import type { StartAdds } from '../../lib/useAddAtStart';
import { GAME_LIST_CAP } from '../../lib/liveConfig';
import {
  capGroup,
  groupBy,
  groupControlLabel,
  shownGroup,
  type GameGroup,
  type GroupMode,
} from '../../lib/groupGames';
import { statusOf } from '../../lib/liveFilters';
import { cardClock } from '../../lib/pageClock';
import type { LeagueTab, SportTab } from '../../lib/sportTabs';
import { rowLooks } from '../../lib/thumb/looks';
import type { OpenTile } from './bits';
import { CardRow } from './CardRow';
import { GameCard } from './GameCard';
import { GameRow } from './GameRow';

export interface GamesView {
  group: GroupMode;
  density: 'cards' | 'rows';
  mineFirst: boolean;
}

/** A league group's heading line: "NFL · 4 games · 2 live". */
function leagueLine(g: GameGroup): string {
  const n = g.games.length;
  const live = g.games.filter((x) => statusOf(x) === 'live').length;
  return [g.sub, `${n} ${n === 1 ? 'game' : 'games'}`, live ? `${live} live` : null]
    .filter(Boolean)
    .join(' · ');
}

/** A followed league with no games today: one small strip, no cards (Blitz ez-009). */
function OffSeason({ g }: { g: GameGroup }) {
  return (
    <section
      className="home-league is-off"
      aria-label={`${g.title}: off-season`}
      data-focus-row="strip"
      tabIndex={0}
    >
      <p className="offsz">
        <b className="lg-slab">{g.title}</b>
        <span>{[g.sub, 'off-season', 'no games today'].filter(Boolean).join(' · ')}</span>
      </p>
    </section>
  );
}

function GroupHead({ g, id }: { g: GameGroup; id?: string }) {
  if (g.key.startsWith('league-')) {
    return (
      <h3 id={id} className="lg-h">
        <b className="lg-slab">{g.title}</b> <span>{leagueLine(g)}</span>
      </h3>
    );
  }
  return (
    <h3 id={id}>
      {g.title} <span>{g.games.length}</span>
    </h3>
  );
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
  offSeason = [],
  manyDays = false,
  startAdds = null,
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
  /** Followed leagues with no games today: collapsed strips in League mode. */
  offSeason?: readonly LeagueTab[];
  /** The board has games on more than one day, whatever the filters show: offers Day (ez-070). */
  manyDays?: boolean;
  startAdds?: StartAdds | null;
}) {
  // League is the first level (Blitz ez-009). Conference grouping stays when games carry one;
  // without conferences it would only repeat League.
  const conferences = groupControlLabel(games) === 'Conference';
  const group = shownGroup(games, view.group, manyDays);
  const groups = groupBy(games, group, { mineFirst: view.mineFirst, sport, favorites, now, offSeason });
  const cap = view.density === 'rows' ? GAME_LIST_CAP.desktopRows : GAME_LIST_CAP.desktopCards;
  const modes: { id: GroupMode; label: string }[] = [
    { id: 'league', label: 'League' },
    { id: 'status', label: 'Status' },
    ...(manyDays ? [{ id: 'day' as const, label: 'Day' }] : []),
    { id: 'time', label: 'Start time' },
    ...(conferences ? [{ id: 'conf' as const, label: 'Conference' }] : []),
  ];
  return (
    <div className="glist">
      <div className="gtool">
        <div role="group" aria-label="Group by">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={group === m.id}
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
            if (g.off) {
              return (
                <div key={g.key} role="rowgroup" aria-label={`${g.title}: off-season`} className="is-off">
                  <div role="row" className="offsz">
                    <span role="cell">
                      <b className="lg-slab">{g.title}</b>{' '}
                      <span>{[g.sub, 'off-season', 'no games today'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </div>
                </div>
              );
            }
            const open = expanded.has(g.key);
            const { shown, rest } = GAME_LIST_CAP.enabled
              ? capGroup(g.games, cap, open)
              : { shown: g.games, rest: 0 };
            return (
              <div key={g.key} role="rowgroup">
                <GroupHead g={g} />
                {shown.map((game) => (
                  <GameRow
                    key={game.id}
                    game={game}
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
          if (g.off) return <OffSeason key={g.key} g={g} />;
          const open = expanded.has(g.key);
          const { shown, rest } = GAME_LIST_CAP.enabled
            ? capGroup(g.games, cap, open)
            : { shown: g.games, rest: 0 };
          const hid = `grp-${g.key.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
          const looks = rowLooks(shown.map((game) => game.id));
          return (
            <section key={g.key} className="home-league" aria-labelledby={hid}>
              <GroupHead g={g} id={hid} />
              <CardRow>
                {shown.map((game, i) => (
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
