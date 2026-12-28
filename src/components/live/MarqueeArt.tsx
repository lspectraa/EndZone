import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { kickoffLabel } from '../../lib/format';
import { dayPill, finalExtra, leagueTag, OVERTIME, statusShort } from '../../lib/thumb/copy';
import { isTagged, paintGame, type ThumbPaint } from '../../lib/thumb/paint';
import { CARD_MARKS, PHONE_MARKS, type ArtBox, type MarkPlace } from '../../lib/thumb/sizes';
import { statusClass, statusWord } from './bits';
import { CardSlot } from './FightCard';
import { ChampTag, FavTag } from './GameTags';
import { GameThumb } from './GameThumb';

type MarqueeArtProps = {
  game: GameView;
  chrome?: boolean;
  /** The phone's half-width card (ez-033): shorter words, and the clock is always under the art's middle. */
  phone?: boolean;
  /** Where the marks stand, on the billboards. A card has its own (`CARD_MARKS`). */
  marks?: MarkPlace;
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
 * The line under a championship card's art (ez-053): the league and the pill, whose places on the art
 * the gold tag has. Every other card has both on the art (ez-067).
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
  if (!paint.champ) return null;
  return (
    <span className="mq-meta">
      <span className="mq-lg">{leagueTag(game, true)}</span>
      <FavTag sides={paint.fav} short={phone} />
    </span>
  );
}

/**
 * The picture plus the chrome that stays full colour (league, status, clock, scores).
 * `chrome` is off on the billboard, where the scores are set in type beside the art.
 */
export function MarqueeArt(props: MarqueeArtProps) {
  const { game, chrome = true, phone = false, marks, now = Date.now() } = props;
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
  // The clock has the corner until a tag does. Then it is under the art's middle, between the scores.
  const dh = game.baseball?.doubleheaderGame;
  const under =
    tagged || phone
      ? [dh != null ? `Game ${dh}` : '', quiet ? tagged && extra && OVERTIME : label]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <div className="mq-frame">
      <GameThumb paint={paint} marks={marks ?? (chrome ? (phone ? PHONE_MARKS : CARD_MARKS) : undefined)} />
      {chrome ? (
        <div className="mq-ov">
          <div className="mq-top">
            {paint.champ ? null : <span className="mq-lg">{leagueTag(game, true)}</span>}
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
            ) : phone ? null : (
              <Clock game={game} words={label} />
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
              {under ? <span className="mq-time">{under}</span> : null}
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
  const behind = !hide && n < other;
  return (
    <span className={`mq-sc ${side}${behind ? (lose ? ' lose' : ' trail') : ''}`}>{hide ? '–' : n}</span>
  );
}
