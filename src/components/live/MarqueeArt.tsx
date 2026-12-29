import { Fragment, type CSSProperties } from 'react';
import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { kickoffLabel } from '../../lib/format';
import {
  clockLines,
  dayPill,
  finalExtra,
  leagueTag,
  OVERTIME,
  startLines,
  statusShort,
  widest,
  type WhenLine,
} from '../../lib/thumb/copy';
import { isTagged, paintGame, type ThumbPaint } from '../../lib/thumb/paint';
import { CARD_MARKS, PHONE_MARKS, type ArtBox, type MarkPlace } from '../../lib/thumb/sizes';
import { statusClass, statusWord } from './bits';
import { CardSlot } from './FightCard';
import { ChampTag, FavTag } from './GameTags';
import { GameThumb } from './GameThumb';

type MarqueeArtProps = {
  game: GameView;
  chrome?: boolean;
  /** The phone's half-width card (ez-033): shorter words, and its own small clock under the art's middle. */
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

/** One game of a doubleheader says which, whatever its clock. */
function doubleheader(game: GameView): string {
  const dh = game.baseball?.doubleheaderGame;
  return dh != null ? `Game ${dh}` : '';
}

/** The lines of the time in the middle of a desktop card, each with its length for the stylesheet. */
function Lines({ lines, dh = false }: { lines: readonly WhenLine[]; dh?: boolean }) {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {line.sep === ' ' ? ' ' : line.sep ? <span className="sr-only">{line.sep}</span> : null}
      <span
        className={dh && i === 0 ? 'mq-ln hm-dh' : 'mq-ln'}
        style={{ ['--chars' as string]: line.text.length } as CSSProperties}
      >
        {line.text}
      </span>
    </Fragment>
  ));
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
 * `chrome` is off on the billboard, where the scores are set in type on the art.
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
  // The phone's clock is under the art's middle. The desktop's takes the place of the start time in the
  // middle, and is read from `game` on every render, so each new snapshot moves it.
  const dh = doubleheader(game);
  const under = phone ? [dh, quiet ? tagged && extra && OVERTIME : label].filter(Boolean).join(' · ') : '';
  const when = upcoming ? kickoffLabel(game.startsAt, now) : '';
  const lines =
    phone || !chrome ? [] : upcoming ? startLines(when) : clockLines([dh, label].filter(Boolean).join(' · '));
  // How wide a score and the time are, so the stylesheet can keep them apart on a narrow card.
  const digits = hide ? 1 : Math.max(String(game.awayScore).length, String(game.homeScore).length);
  const place = marks ?? (chrome ? (phone ? PHONE_MARKS : CARD_MARKS) : undefined);
  return (
    <div
      className="mq-frame"
      style={
        place
          ? ({
              ['--mk-away' as string]: `${place.x[0]}%`,
              ['--mk-home' as string]: `${place.x[1]}%`,
              ['--mk-y' as string]: `${place.y}%`,
              ['--mk-size' as string]: `${place.size}px`,
              ['--mk-inset' as string]: place.x[0],
              ['--sc-digits' as string]: digits,
              ['--when-chars' as string]: widest(lines),
            } as CSSProperties)
          : undefined
      }
    >
      <GameThumb paint={paint} marks={place} />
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
            ) : upcoming && !phone && dh ? (
              <span className="mq-clk">
                <span className="hm-dh">{dh}</span>
              </span>
            ) : null}
          </div>
          {upcoming ? (
            <time
              className="mq-when"
              dateTime={game.startsAt != null ? new Date(game.startsAt).toISOString() : undefined}
            >
              {phone ? when : <Lines lines={lines} />}
            </time>
          ) : game.fightCard ? (
            <CardSlot game={game} className="mq-bout" />
          ) : (
            <>
              <Score side="l" n={game.awayScore} other={game.homeScore} hide={hide} lose={over && !hide} />
              <Score side="r" n={game.homeScore} other={game.awayScore} hide={hide} lose={over && !hide} />
              {phone ? (
                under ? (
                  <span className="mq-time">{under}</span>
                ) : null
              ) : lines.length > 0 ? (
                <span className="mq-when mq-live">
                  <Lines lines={lines} dh={dh !== ''} />
                </span>
              ) : null}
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
