import { useEffect, useState, type CSSProperties } from 'react';
import type { GameDetail, GameView } from '../types';
import { ADD_AT_START } from '../lib/addAtStart';
import { beforeStart, startsText } from '../lib/beforeStart';
import { cardProgress, cardSlot, recordsNow, sidesNow, versus } from '../lib/fightCard';
import { situationParts } from '../lib/field';
import { gameName, matchup, sportLabel } from '../lib/format';
import type { HeroPick } from '../lib/hero';
import { favoriteSides, type FavoriteTeam } from '../lib/favorites';
import { MATCHUP_TEXT, startParts } from '../lib/matchup';
import { gameReason } from '../lib/recommend';
import { themeFor } from '../lib/sportTheme';
import { BOARD_ART, BOARD_MARKS } from '../lib/thumb/sizes';
import type { StartOption } from '../lib/useAddAtStart';
import { useSwept } from '../lib/useSwept';
import { useItemMenu } from './useItemMenu';
import { ChampTag, FavTag } from './live/GameTags';
import { HERO_NUMBERS_ID, numbersWord } from '../lib/heroNumbers';
import { MarqueeArt } from './live/MarqueeArt';
import { gameMenu } from './live/menus';

/**
 * Show a "Just scored" chip in the hero after a score lands on screen (the mockup's concept chip).
 * Open product call for the owner: set to false to drop it.
 */
export const JUST_SCORED_CHIP = true;
const JUST_SCORED_MS = 12_000;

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
  /** Add at game start (ez-020), for a game that has not started. */
  atStart?: StartOption | null;
  /** The page clock, for the start time. */
  now?: number;
  /** The tray of numbers under the hero (`HeroNumbers`), and its button. */
  numbers?: { open: boolean; toggle: () => void } | null;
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
    <label className="sel">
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

function pausedWord(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime';
  if (status === 'intermission') return 'Intermission';
  if (status === 'delayed') return 'Weather delay';
  return null;
}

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
  const [chipOff, setChipOff] = useState(0);
  useEffect(() => {
    if (seen.key === 0) return;
    const t = window.setTimeout(() => setChipOff(seen.key), JUST_SCORED_MS);
    return () => window.clearTimeout(t);
  }, [seen.key]);
  return { side: seen.side, key: seen.key, justScored: seen.key > 0 && chipOff !== seen.key };
}

/**
 * Featured-game hero (ez-067): a 140px strip. At the left the matchup, the score behind a slanted
 * divider and why it leads; at the right the two teams' art, the situation and the game's buttons. A
 * game that has not started has its start time where the score goes (ez-023). The field, the win
 * probability and the box score are in the tray under it (`HeroNumbers`).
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
  atStart = null,
  now = Date.now(),
  numbers = null,
}: Props) {
  const { game: g, tile, program } = pick;
  const menuProps = useItemMenu();
  const flash = useScoreFlash(g);
  const swept = useSwept(g.id);
  const name = gameName(g);
  const { away, home } = sidesNow(g);
  /** An MMA card has its round and clock where the score goes (ez-038). */
  const slot = cardSlot(g);
  const paused = pausedWord(g.status);
  const upcoming = g.status === 'scheduled';
  /** It can't be watched before its scheduled start (ez-035); Add at game start is still offered. */
  const early = tile == null && beforeStart(g, now);
  const start = upcoming ? startParts(g, now) : null;
  const hide = !!g.scorePending;
  const theme = themeFor(g.sport);
  const zone = hide ? null : g.redZone ? 'Red zone' : g.scoringPosition ? 'Scoring position' : null;
  // A game that has not started is not "Tied".
  const reason = upcoming
    ? ''
    : gameReason(g)
        .split(' · ')
        .filter((b) => b && b !== zone)
        .join(' · ');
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
  const holder = g.detail?.possession ?? g.possession;
  /** The plates on the art: the situation, the clock and who has the ball. A pause has its own tag. */
  const chips = [
    ...new Set(
      upcoming
        ? [g.broadcasts?.[0]]
        : hide
          ? []
          : slot
            ? [cardProgress(g)]
            : [
                situationParts(g.situationLabel).head,
                g.clockLabel,
                g.status === 'in_progress' && holder ? `${(holder === 'home' ? home : away).abbr} ball` : '',
              ],
    ),
  ].filter((chip): chip is string => !!chip && chip !== paused);
  const going = recordsNow(g) ?? (upcoming ? records?.map((r) => r?.overall) : null);
  const headingId = `hero-${g.id}`;
  const fav = favoriteSides(g, favorites);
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
          <p className="bb-match" aria-hidden="true">
            <b>{away.abbr}</b>
            <span>{versus(g)}</span>
            <b>{home.abbr}</b>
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
        </div>
        <i className="bb-div" aria-hidden="true" />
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
            <span className="bb-dash">–</span>
            {score('home')}
          </div>
        )}
        <div className="hd">
          <span className="spk">{sportLabel(g.sport)}</span>
          {zone ? <span className="tag">▲ {zone}</span> : null}
          {reason ? <span className="tag amber">{reason}</span> : null}
          {paused ? <span className="tag paper">{paused}</span> : null}
          {JUST_SCORED_CHIP && flash.justScored && !hide ? (
            <span className="tag concept">Just scored</span>
          ) : null}
        </div>
      </div>
      <div className="bb-art">
        <MarqueeArt game={g} art={BOARD_ART} marks={BOARD_MARKS} favorites={favorites} chrome={false} />
        {g.champLabel ? <ChampTag label={g.champLabel} /> : null}
        {chips.length > 0 ? (
          <p className="bb-situ">
            {chips.map((chip) => (
              <span key={chip}>{chip}</span>
            ))}
          </p>
        ) : null}
        <div className="act">
          {numbers ? (
            <button
              type="button"
              className="fbtn sm"
              aria-expanded={numbers.open}
              aria-controls={HERO_NUMBERS_ID}
              onClick={numbers.toggle}
            >
              {numbersWord(g)} <span aria-hidden="true">{numbers.open ? '▴' : '▾'}</span>
            </button>
          ) : null}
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
    </article>
  );
}
