import { useState } from 'react';
import type { DataAdapterId, GameView, UserSource } from '../types';
import { boardFor, sportSections, type LeagueGroup } from '../lib/boards';
import { favoriteKey, type FavoriteTeam } from '../lib/favorites';
import { bestSource, sourceFits, sourceText } from '../lib/matchGame';

function Mark({ team }: { team: GameView['home'] }) {
  return (
    <span className="hm-mark">
      <i style={{ background: team.color }} aria-hidden="true" />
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

function streamName(s: UserSource): string {
  const cut = s.label.indexOf(' · ');
  return cut >= 0 ? s.label.slice(cut + 3) : s.label;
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
  sources,
  games,
  open,
  favorites,
  onOpen,
  onSources,
  onToggleTeam,
}: {
  game: GameView;
  sources: UserSource[];
  games: GameView[];
  open: { gameId: string | null; sourceId: string | null }[];
  favorites: FavoriteTeam[];
  onOpen: (game: GameView, source: UserSource) => void;
  onSources: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
}) {
  const playingId = open.find((t) => t.gameId === game.id)?.sourceId;
  const playing = sources.find((s) => s.id === playingId);
  const src =
    playing && sourceFits(sourceText(playing), game, games) ? playing : bestSource(game, sources, games);
  const paused = pausedLabel(game.status);
  const over = game.status === 'final' || game.status === 'postponed';
  const dh = game.baseball?.doubleheaderGame;
  const sportId = boardFor(game.sport).favoriteId;
  const starred = (id: string) =>
    favorites.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(sportId, id));
  return (
    <li className={over ? 'home-card is-final' : 'home-card'}>
      <div className="hm-top">
        <span className={statusClass(game.status)}>
          <i aria-hidden="true" />
          {statusWord(game.status)}
        </span>
        <span className="hm-clock">
          {dh ? <span className="hm-dh">Game {dh}</span> : null}
          {game.clockLabel}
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
      {game.status === 'final' ? (
        <p className="hm-wait">Final score</p>
      ) : game.status === 'postponed' ? (
        <p className="hm-wait">Postponed · not played today</p>
      ) : src && !paused ? (
        <button type="button" className="btn primary" onClick={() => onOpen(game, src)}>
          Open · {streamName(src)}
        </button>
      ) : src ? (
        <p className="hm-wait">
          {paused}
          <span>{streamName(src)}</span>
        </p>
      ) : game.status === 'scheduled' ? null : (
        <button type="button" className="btn" onClick={onSources}>
          No saved stream
        </button>
      )}
    </li>
  );
}

function League({
  group,
  sources,
  games,
  open,
  favorites,
  onOpen,
  onSources,
  onToggleTeam,
}: {
  group: LeagueGroup;
  sources: UserSource[];
  games: GameView[];
  open: { gameId: string | null; sourceId: string | null }[];
  favorites: FavoriteTeam[];
  onOpen: (game: GameView, source: UserSource) => void;
  onSources: () => void;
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
              sources={sources}
              games={games}
              open={open}
              favorites={favorites}
              onOpen={onOpen}
              onSources={onSources}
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
              sources={sources}
              games={games}
              open={open}
              favorites={favorites}
              onOpen={onOpen}
              onSources={onSources}
              onToggleTeam={onToggleTeam}
            />
          ))}
        </ul>
      )}
      {soon.length > 0 && (
        <ul className="home-soon">
          {soon.map((g) => (
            <li key={g.id}>
              <span>
                {g.away.abbr} at {g.home.abbr}
                {g.baseball?.doubleheaderGame ? ` · Game ${g.baseball.doubleheaderGame}` : ''}
              </span>
              <span>{g.clockLabel}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Games that are on, grouped by sport and league, with a saved stream when one names the matchup. */
export function Home({
  games,
  sources,
  open = [],
  adapter,
  favorites = [],
  onOpen,
  onSources,
  onWatch,
  onToggleTeam,
}: {
  games: GameView[];
  sources: UserSource[];
  /** Stream currently on a tile, so a mirror swap shows up here. */
  open?: { gameId: string | null; sourceId: string | null }[];
  adapter: DataAdapterId;
  favorites?: FavoriteTeam[];
  onOpen: (game: GameView, source: UserSource) => void;
  onSources: () => void;
  onWatch: () => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
}) {
  const [filter, setFilter] = useState('all');
  const sections = sportSections(games);
  const sports = sections.map((s) => s.sport);
  const shown =
    filter === 'all' || !sports.includes(filter) ? sections : sections.filter((s) => s.sport === filter);
  const onCount = shown.reduce((n, s) => n + s.leagues.reduce((m, l) => m + l.on.length, 0), 0);
  return (
    <main id="stage" className="home" aria-label="Games on now">
      <header className="home-h">
        <div>
          <p className="home-kicker">Scoreboard</p>
          <h1>On now</h1>
        </div>
        <div className="home-h-side">
          <p className="home-count">{onCount === 0 ? 'None live' : `${onCount} live`}</p>
          <button type="button" className="btn" onClick={onWatch}>
            Multiview
          </button>
        </div>
      </header>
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
        <p className="empty-note">
          Nothing is on in the data feed. Add a source for a game, or open the multiview.
        </p>
      ) : onCount === 0 &&
        shown.every((s) => s.leagues.every((l) => l.on.length === 0 && l.soon.length === 0)) ? (
        <p className="empty-note">Nothing is still in progress.</p>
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
                sources={sources}
                games={games}
                open={open}
                favorites={favorites}
                onOpen={onOpen}
                onSources={onSources}
                onToggleTeam={onToggleTeam}
              />
            ))}
          </section>
        );
      })}
    </main>
  );
}
