import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { kickoffLabel } from '../../lib/format';
import { clockParts, dayPill, finalExtra, leagueTag, OVERTIME, statusShort } from '../../lib/thumb/copy';
import { isTagged, paintGame, type ThumbPaint } from '../../lib/thumb/paint';
import type { ArtBox } from '../../lib/thumb/sizes';
import { statusClass, statusWord } from './bits';
import { CardSlot } from './FightCard';
import { ChampTag, FavTag } from './GameTags';
import { GameThumb } from './GameThumb';

type MarqueeArtProps = {
  game: GameView;
  chrome?: boolean;
  /**
   * The phone's half-width card (ez-033): the marks stand at the sides with the scores beside them, the
   * period is beside the status and the running clock is on its own under the scores.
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
      art: ArtBox;
      favorites?: readonly FavoriteTeam[];
    }
);

/**
 * Where the game is. A finished game already wears a Final chip. The clock would only repeat it, unless
 * the game went long ("Final / OT"). An MMA card has its round and clock where the scores go.
 */
function clockWords(game: GameView): string {
  if (game.status === 'final') return finalExtra(game);
  return game.status === 'scheduled' || game.fightCard ? '' : game.clockLabel;
}

function Clock({ game, words }: { game: GameView; words: string }) {
  // One game of a doubleheader says which, whatever its clock.
  const dh = game.baseball?.doubleheaderGame;
  if (dh == null && words === '') return null;
  return (
    <span className="mq-clk">
      {dh != null ? <span className="hm-dh">Game {dh}</span> : null}
      {dh != null && words ? ' · ' : null}
      {words}
    </span>
  );
}

/**
 * The line under a tagged card's art (ez-053): the league, the pill when the championship tag has its
 * corner, and the clock. The phone's clock stays on the art.
 */
export function MarqueeMeta({
  game,
  paint,
  phone = false,
}: {
  game: GameView;
  paint: ThumbPaint;
  phone?: boolean;
}) {
  return (
    <span className="mq-meta">
      <span className="mq-lg">{leagueTag(game, phone)}</span>
      {paint.champ ? <FavTag sides={paint.fav} short={phone} /> : null}
      {phone ? null : <Clock game={game} words={clockWords(game)} />}
    </span>
  );
}

/**
 * The picture plus the chrome that stays full colour (league, status, clock, scores).
 * `chrome` is off on the billboard, where the scores are set in type beside the art.
 */
export function MarqueeArt(props: MarqueeArtProps) {
  const { game, chrome = true, phone = false, now = Date.now() } = props;
  const paint =
    'paint' in props
      ? props.paint
      : paintGame(game, props.art, { look: props.look, favorites: props.favorites });
  const tagged = isTagged(paint);
  const upcoming = game.status === 'scheduled';
  const over = game.status === 'final';
  const hide = !!game.scorePending;
  const extra = finalExtra(game);
  const label = clockWords(game);
  // On the phone a paused game's status says it all, and a long game wears one pill ("Final / OT").
  const quiet = phone && game.status !== 'in_progress';
  const { period: clock, time } = quiet
    ? { period: '', time: null }
    : phone
      ? clockParts(label)
      : { period: label, time: null };
  // Beside a tag there is only room for the status, so all of the clock is under the scores.
  const dh = game.baseball?.doubleheaderGame;
  const under = tagged
    ? [dh != null ? `Game ${dh}` : '', quiet ? extra && OVERTIME : label].filter(Boolean).join(' · ')
    : time;
  return (
    <div className="mq-frame">
      <GameThumb paint={paint} corners={phone} />
      {chrome ? (
        <div className="mq-ov">
          <div className="mq-top">
            {tagged ? null : <span className="mq-lg">{leagueTag(game, phone)}</span>}
            {upcoming ? (
              <span className="mq-pill is-soon">{dayPill(game.startsAt, now)}</span>
            ) : (
              <span className={`mq-pill ${statusClass(game.status)}`}>
                {tagged && phone ? (
                  <ShortStatus status={game.status} />
                ) : (
                  (phone && extra) || statusWord(game.status)
                )}
              </span>
            )}
            {paint.champ ? (
              <ChampTag label={paint.champ.label} />
            ) : tagged ? (
              <FavTag sides={paint.fav} short={phone} />
            ) : (
              <Clock game={game} words={clock} />
            )}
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
              {phone && under ? <span className="mq-time">{under}</span> : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** "Half" to the eye, "Halftime" to a screen reader. */
function ShortStatus({ status }: { status: GameView['status'] }) {
  const short = statusShort(status);
  if (!short) return statusWord(status);
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{statusWord(status)}</span>
    </>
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
