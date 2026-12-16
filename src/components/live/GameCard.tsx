import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { fieldSpot } from '../../lib/hero';
import { kickoffLabel } from '../../lib/format';
import { SelectMark } from '../Hero';
import { TeamLogo } from '../TeamLogo';
import { useItemMenu } from '../useItemMenu';
import { MenuButton } from '../MenuButton';
import { gameMenu } from './menus';
import {
  Score,
  Star,
  WatchButton,
  matchName,
  pausedLabel,
  sportIdOf,
  starred,
  statusClass,
  statusWord,
  teamVars,
  type OpenTile,
} from './bits';

/** One game card. The "Open" control is the hit area for the game sheet. */
export function GameCard({
  game,
  tile,
  selected,
  pending,
  favorites,

  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
  onOpen,
}: {
  game: GameView;
  tile: OpenTile | undefined;
  selected: boolean;
  pending: boolean;
  favorites: FavoriteTeam[];
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
}) {
  const paused = pausedLabel(game.status);
  const over = game.status === 'final' || game.status === 'postponed';
  const upcoming = game.status === 'scheduled';
  const dh = game.baseball?.doubleheaderGame;
  const sportId = sportIdOf(game);
  const title = matchName(game);
  const hide = !!game.scorePending;
  const tone = over ? ' is-final' : paused ? ' is-paused' : upcoming ? ' is-soon' : '';
  const when = upcoming ? kickoffLabel(game.startsAt) : null;
  const spot = game.status === 'in_progress' ? fieldSpot(game) : null;
  const menuProps = useItemMenu();
  const build = () =>
    gameMenu({
      game,
      live: !over && !upcoming,
      watching: tile != null,
      pending,
      selected,
      favorites,
      onPlay,
      onGoWatch,
      onToggleSelect,
      onToggleTeam,
      onOpen,
    });
  const row = (side: 'away' | 'home') => {
    const t = side === 'away' ? game.away : game.home;
    const n = side === 'away' ? game.awayScore : game.homeScore;
    const other = side === 'away' ? game.homeScore : game.awayScore;
    const nick = t.shortName && t.shortName !== t.name ? t.shortName : null;
    return (
      <div className="tm">
        <TeamLogo team={t} size={34} className="hm-mark" />
        <span className="hm-name">
          <b>
            {t.rank ? <sup>{t.rank}</sup> : null}
            {t.name}
          </b>
          <small>{nick ?? t.abbr}</small>
        </span>
        <Score n={n} pending={hide} className={`s${!hide && n < other ? ' trail' : ''}`} />
        <Star team={t} sportId={sportId} on={starred(favorites, sportId, t.id)} onToggle={onToggleTeam} />
      </div>
    );
  };
  return (
    <li
      className={`gc home-card${tone}${selected ? ' is-picked' : ''}`}
      style={teamVars(game)}
      {...menuProps(build)}
    >
      <div className="st">
        <span className={statusClass(game.status)}>{statusWord(game.status)}</span>
        {tile ? <span className="tag ghost sm">Tile {tile.index + 1}</span> : null}
        {tile?.inBreak ? <span className="tag amber sm">In break</span> : null}
        <span className="clk">
          {dh ? <span className="hm-dh">Game {dh}</span> : null}
          {when != null && game.startsAt != null ? (
            <time dateTime={new Date(game.startsAt).toISOString()}>{when}</time>
          ) : (
            (when ?? game.clockLabel)
          )}
        </span>
        <button type="button" className="live-open" aria-label={`Open ${title}`} onClick={() => onOpen(game)}>
          Details
        </button>
        <MenuButton title={title} build={build} />
      </div>
      {row('away')}
      {row('home')}
      {spot != null ? (
        <div className={`mini${game.redZone ? ' rz' : ''}`} aria-hidden="true">
          <i style={{ left: `${spot}%` }} />
        </div>
      ) : null}
      <div className="line">
        {game.status === 'final' ? (
          <span className="hm-wait">Final score</span>
        ) : game.status === 'postponed' ? (
          <span className="hm-wait">Postponed · not played today</span>
        ) : paused ? (
          <span className="hm-wait">{paused}</span>
        ) : when != null ? (
          <span className="hm-wait">Starts {when}</span>
        ) : (
          <span className="hm-sit">{game.scorePending ? '' : game.situationLabel}</span>
        )}
        {!over && game.status !== 'scheduled' ? (
          <>
            {/* Streams come from what the user added; never a network name (Blitz). */}
            <span className="hm-src">from your sources</span>
            <SelectMark title={title} selected={selected} onToggle={() => onToggleSelect(game)} />
            <WatchButton
              game={game}
              watching={tile != null}
              pending={pending}
              onPlay={onPlay}
              onGoWatch={onGoWatch}
            />
          </>
        ) : null}
      </div>
    </li>
  );
}
