import type { GameView } from '../../types';
import { kickoffLabel } from '../../lib/format';
import { clockParts, dayPill, finalExtra, leagueTag } from '../../lib/thumb/copy';
import { paintGame, type ThumbPaint } from '../../lib/thumb/paint';
import { statusClass, statusWord } from './bits';
import { CardSlot } from './FightCard';
import { GameThumb } from './GameThumb';

type MarqueeArtProps = {
  game: GameView;
  chrome?: boolean;
  /**
   * The phone's half-width card (ez-033): the marks stand over the scores at the sides, the period is
   * beside the status and the running clock is on its own between the scores.
   */
  phone?: boolean;
  /** The page clock (the day pill, the start time). Omitted: the wall clock. */
  now?: number;
} & (
  | {
      /** Painted by the caller (the TV card keeps it for its `data-look`). */
      paint: ThumbPaint;
    }
  | {
      /** Row-adjusted look. Omitted: the game's own base look (the billboard). */
      look?: number;
      width: number;
      height: number;
    }
);

/**
 * The picture plus the chrome that stays full colour (league, status, clock, scores).
 * `chrome` is off on the billboard, where the scores are set in type beside the art.
 */
export function MarqueeArt(props: MarqueeArtProps) {
  const { game, chrome = true, phone = false, now = Date.now() } = props;
  const paint = 'paint' in props ? props.paint : paintGame(game, props.width, props.height, props.look);
  const upcoming = game.status === 'scheduled';
  const over = game.status === 'final';
  const hide = !!game.scorePending;
  const extra = finalExtra(game);
  const dh = game.baseball?.doubleheaderGame;
  // A finished game already wears a Final chip. The clock would only repeat it,
  // unless the game went long ("Final / OT") or is one game of a doubleheader. An MMA card has its
  // round and clock where the scores go.
  const label = over ? extra : upcoming || game.fightCard ? '' : game.clockLabel;
  // On the phone a paused game's status says it all, and a long game wears one pill ("Final / OT").
  const quiet = phone && game.status !== 'in_progress';
  const { period: clock, time } = quiet
    ? { period: '', time: null }
    : phone
      ? clockParts(label)
      : { period: label, time: null };
  const showClock = dh != null || clock !== '';
  return (
    <div className="mq-frame">
      <GameThumb paint={paint} corners={phone} />
      {chrome ? (
        <div className="mq-ov">
          <div className="mq-top">
            <span className="mq-lg">{leagueTag(game, phone)}</span>
            {upcoming ? (
              <span className="mq-pill is-soon">{dayPill(game.startsAt, now)}</span>
            ) : (
              <span className={`mq-pill ${statusClass(game.status)}`}>
                {(phone && extra) || statusWord(game.status)}
              </span>
            )}
            {showClock ? (
              <span className="mq-clk">
                {dh != null ? <span className="hm-dh">Game {dh}</span> : null}
                {dh != null && clock ? ' · ' : null}
                {clock}
              </span>
            ) : null}
          </div>
          {upcoming ? (
            <time
              className="mq-when"
              dateTime={game.startsAt != null ? new Date(game.startsAt).toISOString() : undefined}
            >
              {kickoffLabel(game.startsAt, now)}
            </time>
          ) : game.fightCard ? (
            <CardSlot game={game} className="mq-bout" />
          ) : (
            <>
              <Score side="l" n={game.awayScore} other={game.homeScore} hide={hide} lose={over && !hide} />
              <Score side="r" n={game.homeScore} other={game.awayScore} hide={hide} lose={over && !hide} />
              {time ? <span className="mq-time">{time}</span> : null}
            </>
          )}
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
