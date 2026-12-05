import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { DataAdapterId, EngineMode, GameView, LinearChannel } from '../types';
import { boardFor, showsOnBoard, sportSections, type LeagueGroup } from '../lib/boards';
import { favoriteKey, type FavoriteTeam } from '../lib/favorites';
import { kickoffLabel } from '../lib/format';
import { fieldSpot, liveSummary, pickHero } from '../lib/hero';
import { recommendGames } from '../lib/recommend';
import { Heading } from './Heading';
import { Hero, SelectMark } from './Hero';
import { SportIcon } from './SportIcon';
import { TeamLogo } from './TeamLogo';

export interface OpenTile {
  index: number;
  gameId: string | null;
  sourceId: string | null;
  label: string | null;
  /** The program tile (the director's featured game). */
  featured?: boolean;
  audible?: boolean;
  /** Commercial break, halftime or delay: the tile is dimmed and muted. */
  inBreak?: boolean;
}

/** How many Picks cards Home shows (the mockup draws three). Open product call. */
export const PICKS_SHOWN = 3;

function matchName(game: GameView): string {
  return `${game.away.name} at ${game.home.name}`;
}

function pausedLabel(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime · back when play resumes';
  if (status === 'intermission') return 'Intermission · back when play resumes';
  if (status === 'delayed') return 'Weather delay · back when play resumes';
  return null;
}

function statusClass(status: GameView['status']): string {
  switch (status) {
    case 'in_progress':
      return 'hm-status';
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'hm-status is-paused';
    case 'final':
    case 'postponed':
      return 'hm-status is-final';
    case 'scheduled':
      return 'hm-status is-final';
    default: {
      const never: never = status;
      return never;
    }
  }
}

function statusWord(status: GameView['status']): string {
  switch (status) {
    case 'in_progress':
      return 'Live';
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      return 'Intermission';
    case 'final':
      return 'Final';
    case 'delayed':
      return 'Delayed';
    case 'postponed':
      return 'Postponed';
    case 'scheduled':
      return 'Upcoming';
    default: {
      const never: never = status;
      return never;
    }
  }
}

/** A score, or a dash when spoiler-free is on. The number never reaches the page then. */
function Score({ n, spoilerFree, className }: { n: number; spoilerFree: boolean; className?: string }) {
  return (
    <span className={className} data-spoiler="score">
      {spoilerFree ? '–' : n}
    </span>
  );
}

const teamVars = (game: GameView) =>
  ({ ['--a' as string]: game.away.color, ['--h' as string]: game.home.color }) as CSSProperties;

/** Card header with the amber shard plate (On the multiview, Your teams). */
function CardHead({ id, title, note }: { id: string; title: string; note?: ReactNode }) {
  return (
    <div className="sec">
      <h2 id={id}>{title}</h2>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function Star({
  team,
  sportId,
  on,
  onToggle,
}: {
  team: GameView['home'];
  sportId: string;
  on: boolean;
  onToggle?: (team: FavoriteTeam) => void;
}) {
  return (
    <button
      type="button"
      className="hm-star"
      aria-pressed={on}
      aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${team.name}`}
      onClick={() => onToggle?.({ id: team.id, name: team.name, abbr: team.abbr, sport: sportId })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 2.6l2.6 5.8 6.3.6-4.8 4.2 1.4 6.2L12 16.3 6.5 19.4l1.4-6.2L3.1 9l6.3-.6z"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="miter"
        />
      </svg>
    </button>
  );
}

function WatchButton({
  game,
  watching,
  pending,
  label,
  onPlay,
  onGoWatch,
}: {
  game: GameView;
  watching: boolean;
  pending: boolean;
  /** Visible text when not watching (defaults to "Watch"). */
  label?: string;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
}) {
  const title = matchName(game);
  if (watching) {
    return (
      <button type="button" className="fbtn sm on" aria-label={`Watching ${title}`} onClick={onGoWatch}>
        Watching
      </button>
    );
  }
  return (
    <button
      type="button"
      className="fbtn sm pri"
      aria-label={pending ? `Finding a stream for ${title}` : `Watch ${title}`}
      disabled={pending}
      onClick={() => onPlay(game)}
    >
      {pending ? 'Finding a stream' : (label ?? 'Watch')}
    </button>
  );
}

function Card({
  game,
  tile,
  selected,
  pending,
  favorites,
  spoilerFree,
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
}: {
  game: GameView;
  tile: OpenTile | undefined;
  selected: boolean;
  pending: boolean;
  favorites: FavoriteTeam[];
  spoilerFree: boolean;
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
}) {
  const paused = pausedLabel(game.status);
  const over = game.status === 'final' || game.status === 'postponed';
  const upcoming = game.status === 'scheduled';
  const dh = game.baseball?.doubleheaderGame;
  const sportId = boardFor(game.sport).favoriteId;
  const starred = (id: string) =>
    favorites.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(sportId, id));
  const title = matchName(game);
  const hide = spoilerFree || !!game.scorePending;
  const tone = over ? ' is-final' : paused ? ' is-paused' : upcoming ? ' is-soon' : '';
  const when = upcoming ? kickoffLabel(game.startsAt) : null;
  const spot = game.status === 'in_progress' ? fieldSpot(game) : null;
  const row = (side: 'away' | 'home') => {
    const t = side === 'away' ? game.away : game.home;
    const n = side === 'away' ? game.awayScore : game.homeScore;
    const other = side === 'away' ? game.homeScore : game.awayScore;
    const nick = t.shortName && t.shortName !== t.name ? t.shortName : null;
    return (
      <div className="tm">
        {/* Feed logo kept exactly where main already showed it; the monogram is the fallback. */}
        <TeamLogo team={t} size={34} className="hm-mark" />
        <span className="hm-name">
          <b>
            {t.rank ? <sup>{t.rank}</sup> : null}
            {t.name}
          </b>
          <small>{nick ?? t.abbr}</small>
        </span>
        <Score n={n} spoilerFree={hide} className={`s${!hide && n < other ? ' trail' : ''}`} />
        <Star team={t} sportId={sportId} on={starred(t.id)} onToggle={onToggleTeam} />
      </div>
    );
  };
  return (
    <li className={`gc home-card${tone}${selected ? ' is-picked' : ''}`} style={teamVars(game)}>
      <div className="st">
        <span className={statusClass(game.status)}>{statusWord(game.status)}</span>
        {tile ? <span className="tag ghost sm">Tile {tile.index + 1}</span> : null}
        {tile?.inBreak ? <span className="tag amber sm">In break</span> : null}
        <span className="clk">
          {dh ? <span className="hm-dh">Game {dh}</span> : null}
          {when != null && game.startsAt != null ? (
            <time dateTime={new Date(game.startsAt).toISOString()}>{when}</time>
          ) : (
            (when ?? game.clockLabel)
          )}
        </span>
      </div>
      {row('away')}
      {row('home')}
      {spot != null ? (
        <div className={`mini${game.redZone ? ' rz' : ''}`} aria-hidden="true">
          <i style={{ left: `${spot}%` }} />
        </div>
      ) : null}
      <div className="line">
        {game.status === 'final' ? (
          <span className="hm-wait">Final score</span>
        ) : game.status === 'postponed' ? (
          <span className="hm-wait">Postponed · not played today</span>
        ) : paused ? (
          <span className="hm-wait">{paused}</span>
        ) : when != null ? (
          <span className="hm-wait">Starts {when}</span>
        ) : (
          <span className="hm-sit">{game.scorePending ? '' : game.situationLabel}</span>
        )}
        {!over && game.status !== 'scheduled' ? (
          <>
            <SelectMark title={title} selected={selected} onToggle={() => onToggleSelect(game)} />
            <WatchButton
              game={game}
              watching={tile != null}
              pending={pending}
              onPlay={onPlay}
              onGoWatch={onGoWatch}
            />
          </>
        ) : null}
      </div>
    </li>
  );
}

function League({
  group,
  tiles,
  selected,
  pendingId,
  favorites,
  spoilerFree,
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
}: {
  group: LeagueGroup;
  tiles: OpenTile[];
  selected: Set<string>;
  pendingId: string | null;
  favorites: FavoriteTeam[];
  spoilerFree: boolean;
  onPlay: (game: GameView) => void;
  onToggleSelect: (game: GameView) => void;
  onGoWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
}) {
  const { board, on, finals, soon } = group;
  const bits = [
    on.length > 0 ? `${on.length} on` : null,
    finals.length > 0 ? `${finals.length} final` : null,
    soon.length > 0 ? `${soon.length} upcoming` : null,
  ].filter(Boolean);
  const heading = `${board.sport}-${board.league}`.replace(/\s+/g, '-').toLowerCase();
  const card = (g: GameView) => (
    <Card
      key={g.id}
      game={g}
      tile={tiles.find((t) => t.gameId === g.id)}
      selected={selected.has(g.id)}
      pending={pendingId === g.id}
      favorites={favorites}
      spoilerFree={spoilerFree}
      onPlay={onPlay}
      onToggleSelect={onToggleSelect}
      onGoWatch={onGoWatch}
      onToggleTeam={onToggleTeam}
    />
  );
  return (
    <section className="home-league" aria-labelledby={heading}>
      <div className="lgh">
        <SportIcon sport={board.sport} />
        <h4 id={heading}>
          {board.league} {board.sport.toLowerCase()}
        </h4>
        <span>{bits.join(' · ')}</span>
      </div>
      {on.length + finals.length > 0 && (
        <ul className="grid home-grid">
          {on.map(card)}
          {finals.map(card)}
        </ul>
      )}
      {soon.length > 0 && <ul className="grid home-grid soon home-soon">{soon.map(card)}</ul>}
    </section>
  );
}

function gameForTeam(team: FavoriteTeam, games: GameView[]): GameView | undefined {
  return games.find((g) => {
    if (!showsOnBoard(g)) return false;
    const sport = boardFor(g.sport).favoriteId;
    if (team.sport && sport !== team.sport) return false;
    return g.away.id === team.id || g.home.id === team.id;
  });
}

/** Games that are on come first. Groups that are only upcoming keep their order after those,
 * so a long list of games that have not started does not bury the ones you can add. */
function liveFirst<T extends { on: GameView[] } | { leagues: { on: GameView[] }[] }>(
  items: readonly T[],
): T[] {
  const playing = (item: T) =>
    'on' in item ? item.on.length > 0 : item.leagues.some((l) => l.on.length > 0);
  return [...items].sort((a, b) => Number(playing(b)) - Number(playing(a)));
}

function channelKey(ch: LinearChannel): string {
  return `ch:${ch.manifestUrl}:${ch.id}`;
}

/** A short mark for a network that has no logo yet ("Harbor Network" → "HN"). */
function channelAbbr(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length >= 2) {
    return words
      .map((w) => w[0] ?? '')
      .join('')
      .slice(0, 4)
      .toUpperCase();
  }
  return (words[0] ?? '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || '?';
}

/** Games that are on, grouped by sport. A stream is looked up when Watch is pressed. */
export function Home({
  games,
  open = [],
  adapter,
  mode = 'demo',
  favorites = [],
  pendingId = null,
  channels = [],
  spoilerFree = false,
  animateTitle = false,
  onPlay,
  onWatch,
  onWatchChannel,
  onToggleTeam,
  onTitlePlayed,
}: {
  games: GameView[];
  /** Tiles that already have a stream. */
  open?: OpenTile[];
  adapter: DataAdapterId;
  mode?: EngineMode;
  favorites?: FavoriteTeam[];
  /** The one game or channel whose stream is being looked up. */
  pendingId?: string | null;
  /** Linear networks from a saved add-on, shown when no game is on. */
  channels?: LinearChannel[];
  /** Hide every score and win probability on this page. */
  spoilerFree?: boolean;
  /** Roll the ON NOW title in (first Home render of the session only). */
  animateTitle?: boolean;
  onPlay: (games: GameView[]) => void;
  onWatch: () => void;
  onWatchChannel?: (channel: LinearChannel) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  /** Told once Home has mounted, so the title entrance never replays. */
  onTitlePlayed?: () => void;
}) {
  useEffect(() => {
    onTitlePlayed?.();
    // Mount only: the entrance belongs to the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [filter, setFilter] = useState('all');
  const [picked, setPicked] = useState<string[]>([]);
  const live = games.filter((g) => showsOnBoard(g));
  const sections = sportSections(live);
  const sports = sections.map((s) => s.sport);
  const shown =
    filter === 'all' || !sports.includes(filter) ? sections : sections.filter((s) => s.sport === filter);
  const shownGames = shown.flatMap((s) => s.leagues.flatMap((l) => [...l.on, ...l.finals]));
  const summary = liveSummary(shownGames);
  const soonCount = shown.reduce((n, s) => n + s.leagues.reduce((m, l) => m + l.soon.length, 0), 0);
  const countLine2 = [summary.line2, soonCount > 0 ? `${soonCount} upcoming` : null]
    .filter((b): b is string => b != null && b !== '')
    .join(' · ');
  const selected = new Set(picked);
  const toggle = (game: GameView) =>
    setPicked((cur) => (cur.includes(game.id) ? cur.filter((id) => id !== game.id) : [...cur, game.id]));
  const chosen = live.filter((g) => selected.has(g.id));
  const playing = open.filter((t) => t.sourceId || t.label);
  const tileFor = (id: string) => playing.find((t) => t.gameId === id);
  const boardGames = shown.flatMap((section) => section.leagues.flatMap((group) => group.on));
  const top = recommendGames(boardGames, new Set(), 1, spoilerFree).map((r) => r.game);
  const hero = pickHero(boardGames, playing, top);
  const picks = recommendGames(boardGames, new Set(hero ? [hero.game.id] : []), PICKS_SHOWN, spoilerFree);
  const programTile = playing.find((t) => t.featured);
  const slate = mode === 'live' ? 'live slate' : mode === 'replay' ? 'replay' : 'demo slate';
  const play1 = (game: GameView) => onPlay([game]);
  return (
    <main id="stage" className="home fl-home" aria-label="Scoreboard">
      <section className="hero-row">
        <div className="title rise">
          <Heading
            as="h1"
            lines={['On', 'Now']}
            label="On now"
            tone="amber"
            run={60}
            animate={animateTitle}
            kicker={{ label: 'Scoreboard', stat: slate }}
          />
          <p className="hcount">
            <b aria-hidden="true">{summary.live}</b>
            <span>
              {summary.live === 0 ? summary.line1 : `${summary.live} ${summary.line1}`}
              {countLine2 ? (
                <>
                  <br />
                  {countLine2}
                </>
              ) : null}
            </span>
          </p>
          <div className="actions">
            <button type="button" className="fbtn pri" onClick={onWatch}>
              Open multiview
            </button>
          </div>
        </div>
        {hero ? (
          <div className="feat-wrap rise d1">
            <Hero
              pick={hero}
              spoilerFree={spoilerFree}
              pending={pendingId === hero.game.id}
              selected={selected.has(hero.game.id)}
              onPlay={play1}
              onWatch={onWatch}
              onToggleSelect={toggle}
            />
          </div>
        ) : (
          <div className="feat feat-empty rise d1">
            <p>
              {channels.length > 0
                ? 'Nothing is in play right now. A sports channel from an add-on you saved is below.'
                : 'Nothing is in play right now. Games on the scoreboard show up here when they start.'}
            </p>
          </div>
        )}
      </section>

      <section className="bento">
        <section className="card rise d2 home-now" aria-labelledby="home-mv-t">
          <CardHead
            id="home-mv-t"
            title="On the multiview"
            note={
              playing.length === 0
                ? 'no tiles yet'
                : `${playing.length} ${playing.length === 1 ? 'tile' : 'tiles'}${
                    programTile ? ` · tile ${programTile.index + 1} is program` : ''
                  }`
            }
          />
          {playing.length === 0 ? (
            <p className="card-note">Press Watch on a game, or select a few and add them together.</p>
          ) : (
            <ul className="mv">
              {playing.map((t) => {
                const game = games.find((g) => g.id === t.gameId);
                const name = game ? matchName(game) : (t.label ?? `Tile ${t.index + 1}`);
                const sr = [
                  `Tile ${t.index + 1}: ${name}`,
                  t.inBreak ? 'in break' : null,
                  t.audible ? 'audio' : null,
                  t.label ?? null,
                ]
                  .filter(Boolean)
                  .join(', ');
                return (
                  <li key={t.index}>
                    <button
                      type="button"
                      className={`mvt${t.inBreak ? ' brk' : ''}${t.featured ? ' pgm' : ''}`}
                      style={game ? teamVars(game) : undefined}
                      title={t.label ?? undefined}
                      onClick={onWatch}
                    >
                      <span className="sr-only">{sr}</span>
                      <span aria-hidden="true">
                        <span className="pitch" />
                        <span className="num">
                          {t.featured ? 'PGM ' : ''}
                          {t.index + 1}
                        </span>
                        {t.audible ? <span className="aud">Audio</span> : null}
                        {t.inBreak ? <span className="b">Break</span> : null}
                        {game ? (
                          <span className="logos">
                            <TeamLogo team={game.away} size={30} />
                            <i>at</i>
                            <TeamLogo team={game.home} size={30} />
                          </span>
                        ) : null}
                        <span className="lbl">
                          {game ? (
                            <>
                              {game.away.abbr}{' '}
                              <Score n={game.awayScore} spoilerFree={spoilerFree || !!game.scorePending} /> ·{' '}
                              {game.home.abbr}{' '}
                              <Score n={game.homeScore} spoilerFree={spoilerFree || !!game.scorePending} />
                            </>
                          ) : (
                            (t.label ?? `Tile ${t.index + 1}`)
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card rise d3 home-favs" aria-labelledby="home-fav-t">
          <CardHead id="home-fav-t" title="Your teams" note="starred" />
          {favorites.length === 0 ? (
            <p className="card-note">Star a team on a game card to follow it here.</p>
          ) : (
            <ul className="favs">
              {favorites.map((team) => {
                const game = gameForTeam(team, games);
                const mine = game ? (game.away.id === team.id ? game.away : game.home) : null;
                const short = game ? `${game.away.abbr} at ${game.home.abbr}` : '';
                return (
                  <li key={favoriteKey(team.sport, team.id)} className="fav">
                    <TeamLogo team={mine ?? { abbr: team.abbr, color: 'var(--surf-3)' }} size={38} />
                    <div>
                      <b>{team.name}</b>
                      <small>
                        {game ? (
                          <>
                            {game.scorePending
                              ? game.away.abbr + ' at ' + game.home.abbr
                              : `${game.status === 'final' ? 'Final' : game.clockLabel} · ${game.away.abbr} `}
                            {game.scorePending ? null : (
                              <>
                                <Score n={game.awayScore} spoilerFree={spoilerFree} />–
                                <Score n={game.homeScore} spoilerFree={spoilerFree} /> {game.home.abbr}
                              </>
                            )}
                          </>
                        ) : (
                          `${team.abbr} · no game today`
                        )}
                      </small>
                    </div>
                    {game?.status === 'final' ? (
                      <span className="off">Final</span>
                    ) : game?.status === 'scheduled' ? (
                      <span className="off">Starts {kickoffLabel(game.startsAt)}</span>
                    ) : game ? (
                      tileFor(game.id) ? (
                        <WatchButton
                          game={game}
                          watching
                          pending={false}
                          onPlay={play1}
                          onGoWatch={onWatch}
                        />
                      ) : (
                        <button
                          type="button"
                          className="fbtn sm pri"
                          aria-label={
                            pendingId === game.id ? `Finding a stream for ${short}` : `Watch ${short}`
                          }
                          disabled={pendingId === game.id}
                          onClick={() => onPlay([game])}
                        >
                          {pendingId === game.id ? 'Finding a stream' : 'Watch'}
                        </button>
                      )
                    ) : (
                      <span className="off">Not on now</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </section>

      <section className="home-rec" aria-labelledby="home-ch-t">
        <div className="sh">
          <Heading id="home-ch-t" lines="Channels" label="Channels" run={0} />
          <p>
            {hero == null
              ? 'No game is on. Every sports channel from the add-ons you saved, with the widely carried feeds first.'
              : 'Sports channels from the add-ons you saved. The widely carried feeds come first.'}
          </p>
        </div>
        {channels.length === 0 ? (
          <p className="card-note">Save an add-on in Sources. Its sports channels are listed here.</p>
        ) : (
          <ul className="recs recs-channels">
            {channels.map((ch) => {
              const pending = pendingId === channelKey(ch);
              return (
                <li key={channelKey(ch)} className="rec rec-channel">
                  <span className="why">
                    <span className="tag amber">Sports channel</span>
                  </span>
                  <div className="rows">
                    <span className="ln">
                      <TeamLogo
                        team={{ abbr: channelAbbr(ch.name), color: 'var(--surf-3)', logo: ch.logo }}
                        size={36}
                      />
                      <span>{ch.name}</span>
                    </span>
                  </div>
                  <div className="act">
                    <button
                      type="button"
                      className="fbtn sm pri"
                      aria-label={pending ? `Finding a stream for ${ch.name}` : `Watch ${ch.name}`}
                      disabled={pending || pendingId != null}
                      onClick={() => onWatchChannel?.(ch)}
                    >
                      {pending ? 'Finding a stream' : 'Watch'}
                    </button>
                  </div>
                  <small>{hero == null ? 'On while no game is in play' : 'Watch this channel'}</small>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {picks.length > 0 && (
        <section className="home-rec" aria-labelledby="home-rec-t">
          <div className="sh">
            <Heading id="home-rec-t" lines="Picks" label="Recommended" run={0} />
            <p>Close games and ranked matchups, while they’re in play.</p>
          </div>
          <ul className="recs">
            {picks.map((pick) => {
              const g = pick.game;
              const held = spoilerFree || !!g.scorePending;
              const lead = (mine: number, theirs: number) => (!held && mine < theirs ? ' trail' : '');
              return (
                <li key={g.id} className={`rec${selected.has(g.id) ? ' is-picked' : ''}`} style={teamVars(g)}>
                  <span className="why">
                    {pick.reason ? <span className="tag amber">{pick.reason}</span> : null}
                  </span>
                  <div className="rows">
                    <span className={`ln${lead(g.awayScore, g.homeScore)}`}>
                      <TeamLogo team={g.away} size={26} />
                      {g.away.abbr}
                      <Score n={g.awayScore} spoilerFree={held} className="n" />
                    </span>
                    <span className={`ln${lead(g.homeScore, g.awayScore)}`}>
                      <TeamLogo team={g.home} size={26} />
                      {g.home.abbr}
                      <Score n={g.homeScore} spoilerFree={held} className="n" />
                    </span>
                  </div>
                  <div className="act">
                    <SelectMark
                      title={matchName(g)}
                      selected={selected.has(g.id)}
                      onToggle={() => toggle(g)}
                    />
                    <WatchButton
                      game={g}
                      watching={tileFor(g.id) != null}
                      pending={pendingId === g.id}
                      onPlay={play1}
                      onGoWatch={onWatch}
                    />
                  </div>
                  <small>
                    {g.scorePending ? '' : g.clockLabel}
                    {!g.scorePending && g.situationLabel ? ` · ${g.situationLabel}` : ''}
                  </small>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="home-all" aria-labelledby="home-all-t">
        <div className="sh">
          <Heading id="home-all-t" lines="All games" run={0} />
          {sports.length > 1 && (
            <div className="filters home-filters" role="group" aria-label="Sport">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                All
              </button>
              {sports.map((sport) => (
                <button
                  key={sport}
                  type="button"
                  aria-pressed={filter === sport}
                  onClick={() => setFilter(sport)}
                >
                  {sport}
                </button>
              ))}
            </div>
          )}
        </div>
        {adapter !== 'espn' && (
          <p className="note-in">
            This feed is college football. Pro football, hockey, basketball and baseball use the personal-use
            scoreboard in Settings.
          </p>
        )}
        {shown.length === 0 ? (
          <p className="empty-note">
            Nothing is on in the data feed. Open the multiview for streams already up.
          </p>
        ) : null}
        {liveFirst(shown).map((section) => {
          const id = `home-sport-${section.sport.replace(/\s+/g, '-').toLowerCase()}`;
          return (
            <section key={section.sport} className="home-sport" aria-labelledby={id}>
              <h3 id={id} className="sr-only">
                {section.sport}
              </h3>
              {liveFirst(section.leagues).map((group) => (
                <League
                  key={group.board.league}
                  group={group}
                  tiles={playing}
                  selected={selected}
                  pendingId={pendingId}
                  favorites={favorites}
                  spoilerFree={spoilerFree}
                  onPlay={play1}
                  onToggleSelect={toggle}
                  onGoWatch={onWatch}
                  onToggleTeam={onToggleTeam}
                />
              ))}
            </section>
          );
        })}
      </section>

      {chosen.length > 0 && (
        <div className="tray home-pick" role="region" aria-label="Selected games">
          <p>{chosen.length} selected</p>
          <ul>
            {chosen.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => toggle(g)} aria-label={`Remove ${matchName(g)}`}>
                  <TeamLogo team={g.away} size={18} />
                  {g.away.abbr}–{g.home.abbr}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="fbtn sm pri"
            disabled={pendingId != null}
            onClick={() => onPlay(chosen)}
          >
            Add to multiview
          </button>
          <button type="button" className="fbtn sm" onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
      )}
    </main>
  );
}
