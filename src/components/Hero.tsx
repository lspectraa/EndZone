import { useState, type CSSProperties } from 'react';
import type { GameDetail, GameView } from '../types';
import { ADD_AT_START } from '../lib/addAtStart';
import { beforeStart, startsText } from '../lib/beforeStart';
import { cardSlot, recordsNow, sidesNow, versus } from '../lib/fightCard';
import { gameName, matchup } from '../lib/format';
import type { HeroPick } from '../lib/hero';
import { favoriteSides, type FavoriteTeam } from '../lib/favorites';
import { MATCHUP_TEXT, startParts } from '../lib/matchup';
import { themeFor } from '../lib/sportTheme';
import { clockLines, widest } from '../lib/thumb/copy';
import { BOARD_ART, BOARD_MARKS, BOARD_MARKS_LEVEL } from '../lib/thumb/sizes';
import type { StartOption } from '../lib/useAddAtStart';
import { useSwept } from '../lib/useSwept';
import { useItemMenu } from './useItemMenu';
import { ChampTag, FavTag } from './live/GameTags';
import { MarqueeArt } from './live/MarqueeArt';
import { gameMenu } from './live/menus';

interface Props {
  pick: HeroPick;
  pending: boolean;
  /** Included in the home selection, so this game can go to the multiview with others. */
  selected?: boolean;
  onPlay: (game: GameView) => void;
  onWatch: () => void;
  onToggleSelect?: (game: GameView) => void;
  /** For the card's menu (right-click, the ContextMenu key, hold A): the teams' stars. */
  favorites?: readonly FavoriteTeam[];
  onToggleTeam?: (team: FavoriteTeam) => void;
  /** The card's menu: the game sheet. */
  onOpen?: (game: GameView) => void;
  /** Each team's record going in, shown before the start (ez-023). */
  records?: NonNullable<GameDetail['matchup']>['records'] | null;
  /** Stadium and city, under the game name. */
  place?: string | null;
  /** Add at game start (ez-020), for a game that has not started. */
  atStart?: StartOption | null;
  /** The page clock, for the start time. */
  now?: number;
}

/** Checkbox a home surface uses to add a game to the multiview batch. */
export function SelectMark({
  title,
  selected,
  onToggle,
}: {
  title: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <label className={`sel fbtn sm${selected ? ' on' : ''}`}>
      {/* A, Enter and Space all tick it (useControllerInput); the card's menu has it too. */}
      <input type="checkbox" checked={selected} aria-label={`Select ${title}`} onChange={onToggle} />
      {/* Both words stay in the layout so the control is always as wide as "Selected". */}
      <span className="sel-word" aria-hidden="true">
        <span>Select</span>
        <span>Selected</span>
      </span>
    </label>
  );
}

type Side = 'away' | 'home';

/** Remembers the last scores seen for a game and which side just went up. */
function useScoreFlash(game: GameView) {
  const [seen, setSeen] = useState({
    id: game.id,
    away: game.awayScore,
    home: game.homeScore,
    side: null as Side | null,
    key: 0,
  });
  if (seen.id !== game.id || seen.away !== game.awayScore || seen.home !== game.homeScore) {
    const same = seen.id === game.id;
    const side: Side | null = !same
      ? null
      : game.awayScore > seen.away
        ? 'away'
        : game.homeScore > seen.home
          ? 'home'
          : null;
    setSeen({
      id: game.id,
      away: game.awayScore,
      home: game.homeScore,
      side: side ?? (same ? seen.side : null),
      key: side ? seen.key + 1 : same ? seen.key : 0,
    });
  }
  return { side: seen.side, key: seen.key };
}

/**
 * Featured-game hero (ez-067): a tall strip. The banner copy holds the ranked matchup, the stadium
 * under the name, and Watch and Select. The hero is the art with the team logos, each score under
 * its logo and the clock in the middle. A game that has not started has its start time there too
 * (ez-023). The tab under the card opens the numbers, which extend the same card (`HeroNumbers`).
 */
export function Hero({
  pick,
  pending,
  selected = false,
  onPlay,
  onWatch,
  onToggleSelect,
  favorites = [],
  onToggleTeam,
  onOpen,
  records = null,
  place = null,
  atStart = null,
  now = Date.now(),
}: Props) {
  const { game: g, tile, program } = pick;
  const menuProps = useItemMenu();
  const flash = useScoreFlash(g);
  const swept = useSwept(g.id);
  const name = gameName(g);
  const { away, home } = sidesNow(g);
  /** An MMA card has its round and clock where the score goes (ez-038). */
  const slot = cardSlot(g);
  const upcoming = g.status === 'scheduled';
  /** It can't be watched before its scheduled start (ez-035); Add at game start is still offered. */
  const early = tile == null && beforeStart(g, now);
  const start = upcoming ? startParts(g, now) : null;
  const hide = !!g.scorePending;
  const theme = themeFor(g.sport);
  const trail = (mine: number, theirs: number) => (!hide && mine < theirs ? ' trail' : '');
  const score = (side: Side) => {
    const n = side === 'away' ? g.awayScore : g.homeScore;
    const other = side === 'away' ? g.homeScore : g.awayScore;
    const flashing = !hide && flash.side === side && flash.key > 0;
    return (
      <div
        key={flashing ? `${side}-${flash.key}` : side}
        className={`score ${side === 'away' ? 'a' : 'h'}${trail(n, other)}${flashing ? ' flash' : ''}`}
      >
        {hide ? '–' : n}
      </div>
    );
  };
  const style = { ['--a' as string]: g.away.color, ['--h' as string]: g.home.color } as CSSProperties;
  const lead = upcoming ? MATCHUP_TEXT.upNext : 'Top pick';
  const on = program && tile ? `On program · tile ${tile}` : tile ? `${lead} · tile ${tile}` : lead;
  /** A fight card is known by its event ("UFC 900"), which its two names do not say. */
  const where = g.fightCard ? `${on} · ${matchup(g)}` : on;
  const going = recordsNow(g) ?? (upcoming ? records?.map((r) => r?.overall) : null);
  const headingId = `hero-${g.id}`;
  const fav = favoriteSides(g, favorites);
  const scored = !upcoming && !slot;
  const marks = scored ? BOARD_MARKS : BOARD_MARKS_LEVEL;
  // How long the words in the middle are, so the stylesheet can fit them between the logos.
  const chars = upcoming
    ? (start?.time.length ?? 0)
    : slot
      ? slot.lead.length
      : widest(clockLines(g.clockLabel));
  return (
    <article
        // Another game is another picture: it wipes in over the strip (ez-067). A score is not.
        key={g.id}
        className={`feat billboard sp-${theme}${fav !== 'none' ? ' is-fav' : ''}`}
        aria-labelledby={headingId}
        style={style}
        data-game={g.id}
        data-swept={swept ? '' : undefined}
        {...menuProps(() =>
          gameMenu({
            game: g,
            live: !upcoming && !early,
            watching: tile != null,
            pending,
            selected,
            favorites,
            onPlay,
            onGoWatch: onWatch,
            onToggleSelect,
            onToggleTeam,
            onOpen,
            atStart,
          }),
        )}
      >
        <div className="bb-copy">
          <h2 className="sr-only" id={headingId}>
            {program ? 'On program' : lead}: {name}
          </h2>
          <p className="bb-where">
            {where}
            <FavTag sides={fav} />
          </p>
          <div className="bb-id">
            <div className="bb-who">
              <p className="bb-match" aria-hidden="true">
                <b>
                  {away.rank ? <sup>{away.rank}</sup> : null}
                  {away.abbr}
                </b>
                <span>{versus(g)}</span>
                <b>
                  {home.rank ? <sup>{home.rank}</sup> : null}
                  {home.abbr}
                </b>
              </p>
              <p className="bb-names">
                {[away, home].map((team, i) => {
                  const record = going?.[i];
                  return (
                    <span key={i === 0 ? 'away' : 'home'}>
                      {team.name} {record ? <b className="bb-rec">{record}</b> : null}
                    </span>
                  );
                })}
              </p>
              {place ? <p className="bb-venue">{place}</p> : null}
            </div>
          </div>
          <div className="bb-foot">
            <div className="act">
              {onToggleSelect && !early ? (
                <SelectMark title={name} selected={selected} onToggle={() => onToggleSelect(g)} />
              ) : null}
              {atStart ? (
                <button
                  type="button"
                  className={`fbtn sm${atStart.on ? ' on' : ''}`}
                  aria-pressed={atStart.on}
                  title={atStart.on ? ADD_AT_START.on : ADD_AT_START.off}
                  onClick={atStart.toggle}
                >
                  {ADD_AT_START.label}
                </button>
              ) : null}
              {tile ? (
                <button type="button" className="fbtn sm on" onClick={onWatch}>
                  Watching · tile {tile}
                  <span className="sr-only">: {name}</span>
                </button>
              ) : early ? (
                <button
                  type="button"
                  className="fbtn sm pri"
                  disabled
                  aria-label={`${startsText(g, now)}: ${name}`}
                >
                  {startsText(g, now)}
                </button>
              ) : (
                <button
                  type="button"
                  className="fbtn sm pri"
                  disabled={pending}
                  aria-label={pending ? `Finding a stream for ${name}` : `Watch ${name}`}
                  onClick={() => onPlay(g)}
                >
                  {pending ? 'Finding a stream' : 'Watch'}
                </button>
              )}
            </div>
          </div>
        </div>
        <div
          className="bb-art"
          style={
            {
              ['--mk-away' as string]: `${marks.x[0]}%`,
              ['--mk-home' as string]: `${marks.x[1]}%`,
              ['--mk-y' as string]: `${marks.y}%`,
              ['--mk-size' as string]: `${marks.size}px`,
              ['--mk-span' as string]: marks.x[1] - marks.x[0],
              ['--when-chars' as string]: Math.max(chars, 1),
            } as CSSProperties
          }
        >
          <MarqueeArt game={g} art={BOARD_ART} marks={marks} favorites={favorites} chrome={false} />
          {g.champLabel ? <ChampTag label={g.champLabel} /> : null}
          {upcoming ? (
            start ? (
              <time className="bb-start" dateTime={new Date(g.startsAt ?? 0).toISOString()}>
                {start.day ? <small>{start.day}</small> : null}
                {start.time}
              </time>
            ) : null
          ) : slot ? (
            slot.lead ? (
              <p className="bb-bout">{slot.lead}</p>
            ) : null
          ) : (
            <div className="bb-score">
              {score('away')}
              {score('home')}
              {!hide && g.clockLabel ? <span className="bb-clock">{g.clockLabel}</span> : null}
            </div>
          )}
        </div>
      </article>
  );
}
