import { useState } from 'react';
import type { DataAdapterId, GameView } from '../types';
import { boardFor, showsOnBoard, sportSections, type LeagueGroup } from '../lib/boards';
import { favoriteKey, type FavoriteTeam } from '../lib/favorites';
import { kickoffLabel } from '../lib/format';
import { recommendGames } from '../lib/recommend';

export interface OpenTile {
  index: number;
  gameId: string | null;
  sourceId: string | null;
  label: string | null;
}

function Mark({ team }: { team: GameView['home'] }) {
  const logoUrl = team.logo?.startsWith('https://') ? team.logo : null;
  const [brokenFor, setBrokenFor] = useState<string | null>(null);
  const logo = logoUrl && brokenFor !== logoUrl ? logoUrl : null;
  return (
    <span className="hm-mark">
      {logo ? (
        <img src={logo} alt="" onError={() => setBrokenFor(logo)} />
      ) : (
        <i style={{ background: team.color }} aria-hidden="true" />
      )}
      <span className="hm-name">
        <span>
          {team.rank ? <sup>{team.rank}</sup> : null}
          {team.abbr}
        </span>
        <small>{team.name}</small>
      </span>
    </span>
  );
}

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
          d="M12 3.2l2.4 5.4 5.9.6-4.4 3.9 1.3 5.7L12 16.2 6.8 18.8l1.3-5.7L3.7 9.2l5.9-.6z"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function Card({
  game,
  watching,
  selected,
  pending,
  favorites,
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
}: {
  game: GameView;
  watching: boolean;
  selected: boolean;
  pending: boolean;
  favorites: FavoriteTeam[];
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
  const tone = over ? ' is-final' : paused ? ' is-paused' : upcoming ? ' is-soon' : '';
  const when = upcoming ? kickoffLabel(game.startsAt) : null;
  return (
    <li className={`home-card${tone}${selected ? ' is-picked' : ''}`}>
      <span
        className="hm-rail"
        style={{ background: `linear-gradient(180deg, ${game.away.color}, ${game.home.color})` }}
        aria-hidden="true"
      />
      <div className="hm-top">
        <span className={statusClass(game.status)}>
          <i aria-hidden="true" />
          {statusWord(game.status)}
        </span>
        <span className="hm-clock">
          {dh ? <span className="hm-dh">Game {dh}</span> : null}
          {when != null && game.startsAt != null ? (
            <time dateTime={new Date(game.startsAt).toISOString()}>{when}</time>
          ) : (
            (when ?? game.clockLabel)
          )}
        </span>
      </div>
      <div className="hm-teams">
        <span>
          <Mark team={game.away} />
          <b>{game.awayScore}</b>
          <Star team={game.away} sportId={sportId} on={starred(game.away.id)} onToggle={onToggleTeam} />
        </span>
        <span>
          <Mark team={game.home} />
          <b>{game.homeScore}</b>
          <Star team={game.home} sportId={sportId} on={starred(game.home.id)} onToggle={onToggleTeam} />
        </span>
      </div>
      {!over && game.status !== 'scheduled' ? <p className="hm-sit">{game.situationLabel}</p> : null}
      {paused ? <p className="hm-wait">{paused}</p> : null}
      {game.status === 'final' ? (
        <p className="hm-wait">Final score</p>
      ) : game.status === 'postponed' ? (
        <p className="hm-wait">Postponed · not played today</p>
      ) : when != null ? (
        <p className="hm-wait">Starts {when}</p>
      ) : (
        <div className="hm-actions">
          <label className="hm-select">
            <input
              type="checkbox"
              checked={selected}
              aria-label={`Select ${title}`}
              onChange={() => onToggleSelect(game)}
            />
            <span aria-hidden="true">{selected ? 'Selected' : 'Select'}</span>
          </label>
          {watching ? (
            <button type="button" className="btn" aria-label={`Watching ${title}`} onClick={onGoWatch}>
              Watching
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              aria-label={pending ? `Finding a stream for ${title}` : `Watch ${title}`}
              disabled={pending}
              onClick={() => onPlay(game)}
            >
              {pending ? 'Finding a stream' : 'Watch'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function League({
  group,
  watching,
  selected,
  pendingId,
  favorites,
  onPlay,
  onToggleSelect,
  onGoWatch,
  onToggleTeam,
}: {
  group: LeagueGroup;
  watching: Set<string>;
  selected: Set<string>;
  pendingId: string | null;
  favorites: FavoriteTeam[];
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
  return (
    <section className="home-league" aria-labelledby={heading}>
      <h3 id={heading}>
        <b>{board.league}</b>
        <span>{bits.join(' · ')}</span>
      </h3>
      {on.length > 0 && (
        <ul className="home-grid">
          {on.map((g) => (
            <Card
              key={g.id}
              game={g}
              watching={watching.has(g.id)}
              selected={selected.has(g.id)}
              pending={pendingId === g.id}
              favorites={favorites}
              onPlay={onPlay}
              onToggleSelect={onToggleSelect}
              onGoWatch={onGoWatch}
              onToggleTeam={onToggleTeam}
            />
          ))}
        </ul>
      )}
      {finals.length > 0 && (
        <ul className="home-grid home-finals">
          {finals.map((g) => (
            <Card
              key={g.id}
              game={g}
              watching={watching.has(g.id)}
              selected={selected.has(g.id)}
              pending={pendingId === g.id}
              favorites={favorites}
              onPlay={onPlay}
              onToggleSelect={onToggleSelect}
              onGoWatch={onGoWatch}
              onToggleTeam={onToggleTeam}
            />
          ))}
        </ul>
      )}
      {soon.length > 0 && (
        <ul className="home-grid home-soon">
          {soon.map((g) => (
            <Card
              key={g.id}
              game={g}
              watching={watching.has(g.id)}
              selected={selected.has(g.id)}
              pending={pendingId === g.id}
              favorites={favorites}
              onPlay={onPlay}
              onToggleSelect={onToggleSelect}
              onGoWatch={onGoWatch}
              onToggleTeam={onToggleTeam}
            />
          ))}
        </ul>
      )}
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

/** Games that are on, grouped by sport. A stream is looked up when Watch is pressed. */
export function Home({
  games,
  open = [],
  adapter,
  favorites = [],
  pendingId = null,
  onPlay,
  onWatch,
  onToggleTeam,
}: {
  games: GameView[];
  /** Tiles that already have a stream. */
  open?: OpenTile[];
  adapter: DataAdapterId;
  favorites?: FavoriteTeam[];
  /** The one game whose stream is being looked up. */
  pendingId?: string | null;
  onPlay: (games: GameView[]) => void;
  onWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
}) {
  const [filter, setFilter] = useState('all');
  const [picked, setPicked] = useState<string[]>([]);
  const live = games.filter((g) => showsOnBoard(g));
  const sections = sportSections(live);
  const sports = sections.map((s) => s.sport);
  const shown =
    filter === 'all' || !sports.includes(filter) ? sections : sections.filter((s) => s.sport === filter);
  const onCount = shown.reduce((n, s) => n + s.leagues.reduce((m, l) => m + l.on.length, 0), 0);
  const finalCount = shown.reduce((n, s) => n + s.leagues.reduce((m, l) => m + l.finals.length, 0), 0);
  const soonCount = shown.reduce((n, s) => n + s.leagues.reduce((m, l) => m + l.soon.length, 0), 0);
  const watching = new Set(open.map((t) => t.gameId).filter((id): id is string => id != null));
  const selected = new Set(picked);
  const toggle = (game: GameView) =>
    setPicked((cur) => (cur.includes(game.id) ? cur.filter((id) => id !== game.id) : [...cur, game.id]));
  const chosen = live.filter((g) => selected.has(g.id));
  const playing = open.filter((t) => t.sourceId || t.label);
  const boardGames = shown.flatMap((section) => section.leagues.flatMap((group) => group.on));
  const recommended = recommendGames(boardGames);
  return (
    <main id="stage" className="home" aria-label="Scoreboard">
      <header className="home-h">
        <div>
          <p className="home-kicker">Scoreboard</p>
          <h1>On now</h1>
        </div>
        <div className="home-h-side">
          <p className="home-count">
            {onCount === 0 ? 'None live' : `${onCount} live`}
            {finalCount > 0 ? ` · ${finalCount} final` : ''}
            {soonCount > 0 ? ` · ${soonCount} upcoming` : ''}
          </p>
          <button type="button" className="btn" onClick={onWatch}>
            Multiview
          </button>
        </div>
      </header>
      {playing.length > 0 && (
        <section className="home-now" aria-label="On the multiview">
          <h2>On the multiview</h2>
          <ul>
            {playing.map((t) => {
              const game = games.find((g) => g.id === t.gameId);
              const name = game ? matchName(game) : (t.label ?? `Tile ${t.index + 1}`);
              return (
                <li key={t.index}>
                  <button type="button" onClick={onWatch}>
                    <span>Tile {t.index + 1}</span>
                    <b>{name}</b>
                    {t.label ? <small>{t.label}</small> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {recommended.length > 0 && (
        <section className="home-rec" aria-label="Recommended">
          <header>
            <h2>Recommended</h2>
            <p>Close games and ranked matchups, while they are in play.</p>
          </header>
          <ul>
            {recommended.map((pick) => {
              const title = matchName(pick.game);
              const onTile = watching.has(pick.game.id);
              return (
                <li key={pick.game.id}>
                  <span className="hm-reason">{pick.reason}</span>
                  <b>
                    {pick.game.away.abbr}
                    <span>{pick.game.awayScore}</span>
                  </b>
                  <b>
                    {pick.game.home.abbr}
                    <span>{pick.game.homeScore}</span>
                  </b>
                  <small>
                    {pick.game.clockLabel}
                    {pick.game.situationLabel ? ` · ${pick.game.situationLabel}` : ''}
                  </small>
                  {onTile ? (
                    <button type="button" className="btn" aria-label={`Watching ${title}`} onClick={onWatch}>
                      Watching
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn primary"
                      aria-label={
                        pendingId === pick.game.id ? `Finding a stream for ${title}` : `Watch ${title}`
                      }
                      disabled={pendingId === pick.game.id}
                      onClick={() => onPlay([pick.game])}
                    >
                      {pendingId === pick.game.id ? 'Finding a stream' : 'Watch'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {favorites.length > 0 && (
        <section className="home-favs" aria-label="Your teams">
          <h2>Your teams</h2>
          <ul>
            {favorites.map((team) => {
              const game = gameForTeam(team, games);
              return (
                <li key={favoriteKey(team.sport, team.id)}>
                  <b>
                    {team.abbr} · {team.name}
                  </b>
                  {game?.status === 'final' ? (
                    <span>
                      Final {game.awayScore}–{game.homeScore}
                    </span>
                  ) : game?.status === 'scheduled' ? (
                    <span>Starts {kickoffLabel(game.startsAt)}</span>
                  ) : game ? (
                    <button
                      type="button"
                      className="btn"
                      aria-label={
                        pendingId === game.id
                          ? `Finding a stream for ${game.away.abbr} at ${game.home.abbr}`
                          : `Watch ${game.away.abbr} at ${game.home.abbr}`
                      }
                      disabled={pendingId === game.id}
                      onClick={() => onPlay([game])}
                    >
                      {pendingId === game.id
                        ? 'Finding a stream'
                        : `Watch ${game.away.abbr} at ${game.home.abbr}`}
                    </button>
                  ) : (
                    <span>Not on now</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {sports.length > 1 && (
        <div className="home-filters" role="group" aria-label="Sport">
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
      {adapter !== 'espn' && (
        <p className="empty-note">
          This feed is college football. Pro football, hockey, basketball and baseball use the personal-use
          scoreboard in Settings.
        </p>
      )}
      {shown.length === 0 ? (
        <p className="empty-note">Nothing is on in the data feed. Open the multiview for streams already up.</p>
      ) : null}
      {shown.map((section) => {
        const id = `home-sport-${section.sport.replace(/\s+/g, '-').toLowerCase()}`;
        return (
          <section key={section.sport} className="home-sport" aria-labelledby={id}>
            <header>
              <h2 id={id}>{section.sport}</h2>
            </header>
            {section.leagues.map((group) => (
              <League
                key={group.board.league}
                group={group}
                watching={watching}
                selected={selected}
                pendingId={pendingId}
                favorites={favorites}
                onPlay={(game) => onPlay([game])}
                onToggleSelect={toggle}
                onGoWatch={onWatch}
                onToggleTeam={onToggleTeam}
              />
            ))}
          </section>
        );
      })}
      {chosen.length > 0 && (
        <div className="home-pick" role="region" aria-label="Selected games">
          <p>
            {chosen.length} selected
          </p>
          <ul>
            {chosen.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => toggle(g)} aria-label={`Remove ${matchName(g)}`}>
                  {g.away.abbr}–{g.home.abbr}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn primary" disabled={pendingId != null} onClick={() => onPlay(chosen)}>
            Add to multiview
          </button>
          <button type="button" className="btn ghost" onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
      )}
    </main>
  );
}
