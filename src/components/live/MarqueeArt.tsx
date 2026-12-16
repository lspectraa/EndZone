import type { GameView } from '../../types';
import { kickoffLabel } from '../../lib/format';
import { dayPill, finalExtra, leagueTag, startWord } from '../../lib/thumb/copy';
import { paintGame } from '../../lib/thumb/paint';
import { statusClass, statusWord } from './bits';
import { GameThumb } from './GameThumb';

/**
 * The picture plus the chrome that stays full colour (league, status, clock, scores).
 * `chrome` is off on the billboard, where the scores are set in type beside the art.
 */
export function MarqueeArt({
  game,
  look,
  width,
  height,
  chrome = true,
  now = Date.now(),
}: {
  game: GameView;
  /** Row-adjusted look. Omitted: the game's own base look (the billboard). */
  look?: number;
  width: number;
  height: number;
  chrome?: boolean;
  now?: number;
}) {
  const paint = paintGame(game, width, height, look);
  const upcoming = game.status === 'scheduled';
  const over = game.status === 'final';
  const hide = !!game.scorePending || upcoming;
  const extra = finalExtra(game);
  const dh = game.baseball?.doubleheaderGame;
  const clock = over && extra ? extra : upcoming ? '' : game.clockLabel;
  const showClock = dh != null || clock !== '';
  return (
    <div className="mq-frame">
      <GameThumb paint={paint} />
      {chrome ? (
        <div className="mq-ov">
          <div className="mq-top">
            <span className="mq-lg">{leagueTag(game)}</span>
            {upcoming ? (
              <span className="mq-pill is-soon">{dayPill(game.startsAt, now)}</span>
            ) : (
              <span className={`mq-pill ${statusClass(game.status)}`}>{statusWord(game.status)}</span>
            )}
            {showClock ? (
              <span className="mq-clk">
                {dh != null ? <span className="hm-dh">Game {dh}</span> : null}
                {dh != null && clock ? ' · ' : null}
                {clock}
              </span>
            ) : null}
          </div>
          <Score side="l" n={game.awayScore} other={game.homeScore} hide={hide} lose={over && !hide} />
          <Score side="r" n={game.homeScore} other={game.awayScore} hide={hide} lose={over && !hide} />
          {upcoming ? (
            <div className="mq-kick">
              <small>{startWord(game.sport)}</small>
              <b>{game.startsAt != null ? kickoffLabel(game.startsAt, now) : 'Soon'}</b>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Score({
  side,
  n,
  other,
  hide,
  lose,
}: {
  side: 'l' | 'r';
  n: number;
  other: number;
  hide: boolean;
  lose: boolean;
}) {
  const trail = lose && n < other;
  return <span className={`mq-sc ${side}${trail ? ' lose' : ''}`}>{hide ? '–' : n}</span>;
}
