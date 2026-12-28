import { memo, type ReactNode } from 'react';
import { MarqueeArt, MarqueeMeta } from '../../components/live/MarqueeArt';
import { matchName, sportIdOf, starred, statusWord } from '../../components/live/bits';
import { TeamLogo } from '../../components/TeamLogo';
import type { FavoriteTeam } from '../../lib/favorites';
import { sidesNow, winnerSide } from '../../lib/fightCard';
import { kickoffLabel, matchup } from '../../lib/format';
import { cardClock } from '../../lib/pageClock';
import { isTagged, paintGame } from '../../lib/thumb/paint';
import { PHONE_ART } from '../../lib/thumb/sizes';
import type { StartOption } from '../../lib/useAddAtStart';
import type { GameView, UiSnapshot } from '../../types';
import { isCommercial, selectable, statusLine } from '../lib/view';
import { tileOf, watchOff, watchState, watchWords, type WatchState } from '../lib/watch';
import { Icon, Sheet, type IconName } from '../parts';

/** What a game on Live can do on the phone. */
export interface LiveActions {
  /** Watch a tile on the Multiview tab. */
  onOpenTile: (tile: number) => void;
  /** Find a stream and watch it (the one tap on Watch). */
  onPlay: (g: GameView) => void;
  /** Open the game page (ez-032). */
  onDetails: (g: GameView) => void;
  /** Open the game's `…` menu. */
  onMore: (g: GameView) => void;
}

/** The phone's own Live context: what is on screen and which games are being looked up. */
export interface LiveCtx {
  snap: UiSnapshot;
  shown: number[];
  finding: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  favorites: readonly FavoriteTeam[];
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: (g: GameView) => StartOption | null;
  a: LiveActions;
}

/**
 * The one button on a game (ez-033): Watch, Auto-find, Finding, Add feed or Box score, whichever fits
 * (`watchState`). `wide` is the hero's and the game page's one-line shape. `start` is off where Add
 * at game start has its own control, so the button then only says when the game starts.
 */
export function WatchButton({
  g,
  c,
  wide = false,
  start = true,
}: {
  g: GameView;
  c: LiveCtx;
  wide?: boolean;
  start?: boolean;
}) {
  const option = start ? (c.atStart?.(g) ?? null) : null;
  const state = watchState(g, {
    tiles: c.snap.tiles,
    now: c.snap.now,
    shown: c.shown,
    finding: c.finding,
    atStart: option,
  });
  const words = watchWords(state, g, c.snap.now);
  const run = (s: WatchState) => {
    if (s.kind === 'watch') c.a.onOpenTile(s.tile);
    else if (s.kind === 'find') c.a.onPlay(g);
    else if (s.kind === 'add_feed') option?.toggle();
    else if (s.kind === 'details') c.a.onDetails(g);
  };
  // The hero says "Watch" alone. Its other states keep their small words beside it.
  const small = wide && state.kind === 'watch' ? null : words.sub;
  return (
    <button
      type="button"
      className={`m-watch${wide ? ' wide' : ''}`}
      data-state={state.kind}
      aria-label={words.name}
      aria-pressed={state.kind === 'add_feed' ? state.on : undefined}
      disabled={watchOff(state)}
      onClick={() => run(state)}
    >
      <span className="m-watch-l">
        {words.icon ? <Icon name={words.icon} /> : null}
        {wide ? words.wide : words.main}
      </span>
      {small ? <small>{small}</small> : null}
    </button>
  );
}

/** The `…` beside it. */
export function MoreButton({ g, c }: { g: GameView; c: LiveCtx }) {
  return (
    <button
      type="button"
      className="m-more"
      aria-haspopup="dialog"
      aria-label={`More for ${matchup(g)}`}
      onClick={() => c.a.onMore(g)}
    >
      <Icon name="more" />
    </button>
  );
}

/** Both names, and a tap anywhere over the footer opens the game page. */
function OpenGame({ g, c, children }: { g: GameView; c: LiveCtx; children: ReactNode }) {
  return (
    <button type="button" className="m-tv-open" onClick={() => c.a.onDetails(g)}>
      <span className="sr-only">Details for {matchup(g)}: </span>
      <span className="m-tv-n">{children}</span>
    </button>
  );
}

function Name({ team }: { team: GameView['home'] }) {
  return (
    <>
      {team.rank ? <sup>{team.rank}</sup> : null}
      {team.name}
    </>
  );
}

interface CardProps {
  g: GameView;
  c: LiveCtx;
  look?: number;
}

/**
 * The page is drawn again for a change to any game. A card is not, while what it takes from the
 * page's context is the same for its own game (ez-039). `c` holds more than that, so it is not compared.
 */
function sameCard(a: CardProps, b: CardProps): boolean {
  if (a.g !== b.g || a.look !== b.look || a.c.a !== b.c.a || a.c.favorites !== b.c.favorites) return false;
  const { id } = b.g;
  const tile = tileOf(b.c.snap.tiles, b.g);
  return (
    tileOf(a.c.snap.tiles, a.g) === tile &&
    (!tile || a.c.shown.includes(tile.index) === b.c.shown.includes(tile.index)) &&
    a.c.selected.has(id) === b.c.selected.has(id) &&
    a.c.finding.has(id) === b.c.finding.has(id) &&
    (a.c.atStart === b.c.atStart || (!a.c.atStart?.(a.g) && !b.c.atStart?.(b.g))) &&
    cardClock(a.g, a.c.snap.now) === cardClock(b.g, b.c.snap.now)
  );
}

/** A row also has the time in the commercial. */
function sameRow(a: CardProps, b: CardProps): boolean {
  const tile = tileOf(b.c.snap.tiles, b.g);
  return sameCard(a, b) && (!tile || !isCommercial(tile) || a.c.snap.now === b.c.snap.now);
}

/** Half-width card: the artwork, both names, one button and `…`. */
export const PhoneGameCard = memo(function PhoneGameCard({
  g,
  c,
  look,
}: {
  g: GameView;
  c: LiveCtx;
  look: number;
}) {
  const paint = paintGame(g, PHONE_ART, { look, favorites: c.favorites });
  return (
    <li
      className={`m-tv${c.selected.has(g.id) ? ' picked' : ''}${paint.fav !== 'none' ? ' is-fav' : ''}`}
      data-look={look}
      data-status={g.status}
    >
      <MarqueeArt phone game={g} paint={paint} now={c.snap.now} />
      <OpenGame g={g} c={c}>
        {g.fightCard ? (
          matchName(g)
        ) : (
          <>
            <Name team={g.away} /> <i>at</i> <Name team={g.home} />
          </>
        )}
      </OpenGame>
      {isTagged(paint) ? <MarqueeMeta phone game={g} paint={paint} /> : null}
      <div className="m-tv-f">
        <WatchButton g={g} c={c} />
        <MoreButton g={g} c={c} />
      </div>
    </li>
  );
}, sameCard);

/** The same game on one line, for the Rows view of All games. */
export const PhoneGameRow = memo(function PhoneGameRow({ g, c }: { g: GameView; c: LiveCtx }) {
  const tile = tileOf(c.snap.tiles, g);
  const hide = g.status === 'scheduled' || !!g.scorePending;
  const { away, home } = sidesNow(g);
  const won = winnerSide(g);
  const team = (side: 'away' | 'home', tm: GameView['home'], s: number, o: number) => (
    <span className={`tm${(!hide && s < o) || (won != null && won !== side) ? ' trail' : ''}`}>
      <TeamLogo team={tm} size={22} />
      {tm.rank ? <sup>{tm.rank}</sup> : null}
      <b>{tm.abbr}</b>
      <s>{hide || g.fightCard ? '' : s}</s>
    </span>
  );
  const tag = g.redZone ? 'Red zone' : g.breakState === 'break' ? 'Break' : null;
  const state =
    g.status === 'scheduled'
      ? kickoffLabel(g.startsAt, c.snap.now)
      : !g.fightCard
        ? statusLine(g, tile, c.snap.now)
        : g.status === 'in_progress'
          ? g.clockLabel
          : statusWord(g.status);
  return (
    <li className={`m-grow${c.selected.has(g.id) ? ' picked' : ''}`}>
      <button type="button" className="m-grow-teams" onClick={() => c.a.onDetails(g)}>
        <span className="sr-only">Details for {matchup(g)}: </span>
        <span className="m-grow-tms">
          {team('away', away, g.awayScore, g.homeScore)}
          {team('home', home, g.homeScore, g.awayScore)}
        </span>
        {tag && <span className={`m-tag${tag === 'Break' ? ' ghost' : ''}`}>{tag}</span>}
        {/* A card's two names are the bout it is at, so the line says which card that is. */}
        <span className="m-grow-st">
          {g.fightCard ? [state, matchup(g)].filter(Boolean).join(' · ') : state}
        </span>
      </button>
      <WatchButton g={g} c={c} />
      <MoreButton g={g} c={c} />
    </li>
  );
}, sameRow);

interface MoreItem {
  id: string;
  label: string;
  sub: string;
  icon: IconName;
  run: () => void;
  /** A choice that is on or off. */
  on?: boolean;
  disabled?: boolean;
  /** Stays open: starring both teams is two taps. */
  stay?: boolean;
}

/**
 * The `…` menu of a game (ez-033): everything the card used to carry beside its button. Switch stream
 * and the two stars, the multiview without leaving Live, picking several games, and the game page.
 */
export function GameMore({
  g,
  c,
  full,
  onSwitch,
  onAdd,
  onRemove,
  onFind,
  onSelect,
  onToggleTeam,
  onClose,
}: {
  g: GameView;
  c: LiveCtx;
  /** The selection fills every free screen, so no other game can be picked. */
  full: boolean;
  /** Another stream for the game on this tile. */
  onSwitch: (tile: number) => void;
  /** Put a tile on screen, or take it off, without leaving Live. */
  onAdd: (tile: number) => void;
  onRemove: (tile: number) => void;
  /** Find a stream and put it on screen, without leaving Live. */
  onFind: (g: GameView) => void;
  onSelect: (g: GameView) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onClose: () => void;
}) {
  const tile = tileOf(c.snap.tiles, g);
  const state = watchState(g, { tiles: c.snap.tiles, now: c.snap.now, finding: c.finding });
  const on = tile ? c.shown.includes(tile.index) : false;
  const items: MoreItem[] = [];
  // A linear channel's tile has one stream, as in the tile's own menu.
  if (tile && !tile.linear && state.kind !== 'details')
    items.push({
      id: 'switch',
      label: 'Switch stream',
      sub: 'Look for another stream of this game',
      icon: 'swap',
      run: () => onSwitch(tile.index),
    });
  else if (state.kind === 'find' || state.kind === 'finding')
    items.push({
      id: 'switch',
      label: 'Switch stream',
      sub: 'No stream yet',
      icon: 'swap',
      run: () => undefined,
      disabled: true,
    });
  if (tile && on)
    items.push({
      id: 'remove',
      label: 'Remove from Multiview',
      sub: 'Takes it off screen',
      icon: 'remove',
      run: () => onRemove(tile.index),
    });
  else if (tile && state.kind === 'watch')
    items.push({
      id: 'add',
      label: 'Add to Multiview',
      sub: 'Puts it on screen · you stay on Live',
      icon: 'plus',
      run: () => onAdd(tile.index),
    });
  else if (state.kind === 'find' || state.kind === 'finding')
    items.push({
      id: 'add',
      label: 'Add to Multiview',
      sub: state.kind === 'finding' ? 'Finding a stream…' : 'Finds a stream · you stay on Live',
      icon: 'plus',
      run: () => onFind(g),
      disabled: state.kind === 'finding',
    });
  if (selectable(g, c)) {
    const picked = c.selected.has(g.id);
    items.push({
      id: 'select',
      label: 'Select for Multiview',
      sub: picked
        ? 'Picked · tap to leave it out'
        : full
          ? 'No other screen is free'
          : 'Pick several games, then add them together',
      icon: picked ? 'check' : 'grid',
      on: picked,
      run: () => onSelect(g),
    });
  }
  if (onToggleTeam)
    // A fighter who is not announced yet has no id. The rest of a card is on its page.
    for (const team of [g.away, g.home].filter((t) => t.id)) {
      const sport = sportIdOf(g);
      const star = starred(c.favorites, sport, team.id);
      items.push({
        id: `star-${team.id}`,
        label: `Favorite ${team.name}`,
        sub: g.fightCard
          ? star
            ? 'On · their cards lead in Your teams'
            : 'Follow them in Your teams'
          : star
            ? 'On · its games lead in Your teams'
            : 'Follow it in Your teams',
        icon: star ? 'starOn' : 'star',
        on: star,
        stay: true,
        run: () => onToggleTeam({ id: team.id, name: team.name, abbr: team.abbr, sport }),
      });
    }
  items.push({
    id: 'details',
    label: 'Game details',
    sub: 'Opens the game page',
    icon: 'list',
    run: () => c.a.onDetails(g),
  });
  return (
    <Sheet
      id="m-more"
      title={`More for ${matchup(g)}`}
      kicker={matchName(g)}
      onClose={onClose}
      className="m-insheet"
    >
      <ul className="m-moremenu">
        {items.map((it) => (
          <li key={it.id}>
            <button
              type="button"
              className="m-moreitem"
              data-item={it.id}
              aria-pressed={it.on}
              disabled={it.disabled}
              onClick={() => {
                if (!it.stay) onClose();
                it.run();
              }}
            >
              <Icon name={it.icon} />
              <span>
                <b>{it.label}</b>
                <small>{it.sub}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
