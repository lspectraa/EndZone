import { memo } from 'react';
import type { GameView } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import { beforeStart } from '../../lib/beforeStart';
import type { FavoriteTeam } from '../../lib/favorites';
import { cardSlot, sidesNow, versus } from '../../lib/fightCard';
import { matchup } from '../../lib/format';
import type { StartAdds } from '../../lib/useAddAtStart';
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
  sportIdOf,
  starred,
  statusWord,
  teamVars,
  type OpenTile,
} from './bits';

/** A compact game line inside the rows table. Drawn again only when its props change, like `GameCard`. */
export const GameRow = memo(function GameRow({
  game,
  tile,
  selected,
  pending,
  favorites,
  now = Date.now(),
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
  onOpen,
  startAdds = null,
}: {
  game: GameView;
  tile: OpenTile | undefined;
  selected: boolean;
  pending: boolean;
  favorites: readonly FavoriteTeam[];
  /** The page clock, for a game before its scheduled start. */
  now?: number;
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
  startAdds?: StartAdds | null;
}) {
  const title = matchName(game);
  const { away, home } = sidesNow(game);
  const slot = cardSlot(game);
  const hide = !!game.scorePending;
  const over = game.status === 'final' || game.status === 'postponed';
  const upcoming = game.status === 'scheduled';
  const early = tile == null && beforeStart(game, now);
  const sportId = sportIdOf(game);
  const atStart = startAdds?.option(game, tile != null) ?? null;
  const menuProps = useItemMenu();
  const build = () =>
    gameMenu({
      game,
      live: !over && !upcoming && !early,
      watching: tile != null,
      pending,
      selected,
      favorites,
      onPlay,
      onGoWatch,
      onToggleSelect,
      onToggleTeam,
      onOpen,
      atStart,
    });
  return (
    <div role="row" className="grow" style={teamVars(game)} {...menuProps(build)}>
      <button type="button" aria-label={`Open ${title}`} onClick={() => onOpen(game)}>
        <TeamLogo team={away} size={22} />
        <span>{away.abbr}</span>
        {slot ? (
          <span className="at">{versus(game)}</span>
        ) : (
          <>
            <Score n={game.awayScore} pending={hide} />
            <span aria-hidden="true">–</span>
            <Score n={game.homeScore} pending={hide} />
          </>
        )}
        <span>{home.abbr}</span>
        <TeamLogo team={home} size={22} />
        {slot?.lead ? <span>{slot.lead}</span> : null}
        <small>{statusWord(game.status)}</small>
        {slot ? <small>{matchup(game)}</small> : null}
        {atStart?.on ? <small className="mq-start">{ADD_AT_START.tag}</small> : null}
      </button>
      <span>
        <Star
          team={game.away}
          sportId={sportId}
          on={starred(favorites, sportId, game.away.id)}
          onToggle={onToggleTeam}
        />
        <Star
          team={game.home}
          sportId={sportId}
          on={starred(favorites, sportId, game.home.id)}
          onToggle={onToggleTeam}
        />
      </span>
      {!over && !upcoming ? (
        <span className="grow-act">
          {early ? null : (
            <SelectMark title={title} selected={selected} onToggle={() => onToggleSelect(game)} />
          )}
          <WatchButton
            game={game}
            watching={tile != null}
            pending={pending}
            now={now}
            onPlay={onPlay}
            onGoWatch={onGoWatch}
          />
        </span>
      ) : (
        <span />
      )}
      <MenuButton title={title} build={build} />
    </div>
  );
});
