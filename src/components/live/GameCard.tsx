import { memo, type KeyboardEvent } from 'react';
import type { GameView } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import { beforeStart } from '../../lib/beforeStart';
import type { FavoriteTeam } from '../../lib/favorites';
import { padSkip } from '../../lib/input/focusNav';
import { cardLine } from '../../lib/thumb/copy';
import { paintGame } from '../../lib/thumb/paint';
import { DESK_ART, type ArtBox } from '../../lib/thumb/sizes';
import type { StartAdds } from '../../lib/useAddAtStart';
import { SelectMark } from '../Hero';
import { useItemMenu } from '../useItemMenu';
import { MenuButton } from '../MenuButton';
import { MarqueeArt, MarqueeMeta } from './MarqueeArt';
import { gameMenu } from './menus';
import { Star, WatchButton, matchName, sportIdOf, starred, teamVars, type OpenTile } from './bits';

/**
 * One TV card. Enter on the card watches the game. A final, and a game before its scheduled start
 * (ez-035), opens its page instead. It is drawn again only when its own props change, so a list passes
 * it `cardClock` and handlers that stay the same (ez-039).
 */
export const GameCard = memo(function GameCard({
  game,
  tile,
  selected,
  pending,
  favorites,
  col,
  look,
  art = DESK_ART,
  now,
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
  /** Index in the row. Arrow keys use it. */
  col?: number;
  /** Look after the row rule. Omitted: the game's base look. */
  look?: number;
  art?: ArtBox;
  /** The page clock ("Tonight", the start time). Omitted: the wall clock. */
  now?: number;
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen: (game: GameView) => void;
  startAdds?: StartAdds | null;
}) {
  const over = game.status === 'final' || game.status === 'postponed';
  const upcoming = game.status === 'scheduled';
  const paused = game.status === 'halftime' || game.status === 'intermission' || game.status === 'delayed';
  const early = tile == null && beforeStart(game, now ?? Date.now());
  const sportId = sportIdOf(game);
  const title = matchName(game);
  const tone = over ? ' is-final' : paused ? ' is-paused' : upcoming ? ' is-soon' : '';
  const line = cardLine(game, now);
  const paint = paintGame(game, art, { look, favorites });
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
  const menu = menuProps(build);
  const act = () => {
    if (over || early) onOpen(game);
    else onPlay(game);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    menu.onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      act();
    }
  };
  const star = (side: 'away' | 'home') => {
    const t = side === 'away' ? game.away : game.home;
    return <Star team={t} sportId={sportId} on={starred(favorites, sportId, t.id)} onToggle={onToggleTeam} />;
  };
  return (
    <li
      className={`gc home-card marquee${tone}${selected ? ' is-picked' : ''}${paint.fav !== 'none' ? ' is-fav' : ''}`}
      style={teamVars(game)}
      tabIndex={0}
      data-focus-card=""
      data-col={col}
      data-look={paint.lookIndex}
      aria-label={title}
      {...menu}
      onKeyDown={onKeyDown}
    >
      <div className="mq-hit" onClick={act}>
        <MarqueeArt game={game} paint={paint} now={now} />
      </div>
      <div className="mq-info">
        <div className="mq-title">
          <button
            type="button"
            className="mq-open"
            aria-label={`Open ${title}`}
            title={title}
            onClick={() => onOpen(game)}
          >
            {game.fightCard ? (
              <span className="mq-nm">{title}</span>
            ) : (
              <>
                <span className="mq-nm">
                  {game.away.rank ? <sup>{game.away.rank}</sup> : null}
                  <span>{game.away.name}</span>
                </span>
                <span className="at"> at </span>
                <span className="mq-nm">
                  {game.home.rank ? <sup>{game.home.rank}</sup> : null}
                  <span>{game.home.name}</span>
                </span>
              </>
            )}
          </button>
        </div>
        <div className="mq-sub">
          <MarqueeMeta game={game} paint={paint} />
          {line.reason ? <span className="mq-reason">{line.reason}</span> : null}
          <span className="mq-rest">
            {line.rest}
            {line.time ? (
              <>
                {line.rest ? ' ' : null}
                <time dateTime={game.startsAt != null ? new Date(game.startsAt).toISOString() : undefined}>
                  {line.time}
                </time>
              </>
            ) : null}
          </span>
          {atStart?.on ? <span className="mq-start">{ADD_AT_START.tag}</span> : null}
          <span className="mq-hover" {...padSkip}>
            {!over ? (
              <WatchButton
                game={game}
                watching={tile != null}
                pending={pending}
                now={now}
                onPlay={onPlay}
                onGoWatch={onGoWatch}
              />
            ) : null}
            {!over && !early ? (
              <SelectMark title={title} selected={selected} onToggle={() => onToggleSelect(game)} />
            ) : null}
            <MenuButton title={title} build={build} />
          </span>
          <span className="mq-stars">
            {star('away')}
            {star('home')}
          </span>
        </div>
      </div>
      <p className="mq-hints" aria-hidden="true">
        <span>{early ? 'A Details' : 'A Watch'}</span>
        <span>Hold A</span>
        <span>Options</span>
        <span>R3 Pin</span>
      </p>
    </li>
  );
});
