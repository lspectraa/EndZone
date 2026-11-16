import { useState } from 'react';
import type { DataAdapterId, GameView, UserSource } from '../types';
import { sportLabel } from '../lib/format';
import { bestSource, sourceFits, sourceText } from '../lib/matchGame';

function Mark({ team }: { team: GameView['home'] }) {
  const [bad, setBad] = useState(false);
  const logo = !bad && team.logo?.startsWith('https://') ? team.logo : null;
  return (
    <span className="hm-mark">
      {logo ? (
        <img
          src={logo}
          alt=""
          width={28}
          height={28}
          referrerPolicy="no-referrer"
          onError={() => setBad(true)}
        />
      ) : (
        <i style={{ background: team.color }} aria-hidden="true" />
      )}
      <span>
        {team.rank ? <sup>{team.rank}</sup> : null}
        {team.abbr}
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
  return null;
}

/** Games that are on, with a saved stream when one of the user's sources names the matchup. */
export function Home({
  games,
  sources,
  open = [],
  adapter,
  onOpen,
  onSources,
  onWatch,
}: {
  games: GameView[];
  sources: UserSource[];
  /** Stream currently on a tile, so a mirror swap shows up here. */
  open?: { gameId: string | null; sourceId: string | null }[];
  adapter: DataAdapterId;
  onOpen: (game: GameView, source: UserSource) => void;
  onSources: () => void;
  onWatch: () => void;
}) {
  const on = games.filter(
    (g) => g.status === 'in_progress' || g.status === 'halftime' || g.status === 'intermission',
  );
  const finals = games.filter((g) => g.status === 'final');
  const soon = games.filter((g) => g.status === 'scheduled');
  return (
    <main id="stage" className="home" aria-label="Games on now">
      <header className="home-h">
        <h1>On now</h1>
        <button type="button" className="btn" onClick={onWatch}>
          Multiview
        </button>
      </header>
      {adapter !== 'espn' && (
        <p className="empty-note">
          This feed is college football. Pro football, hockey and basketball use the personal-use scoreboard
          in Settings.
        </p>
      )}
      {on.length === 0 ? (
        <p className="empty-note">
          {finals.length > 0
            ? 'Nothing is still in progress.'
            : 'Nothing is on in the data feed. Add a source for a game, or open the multiview.'}
        </p>
      ) : (
        <ul className="home-grid">
          {on.map((g) => {
            const playingId = open.find((t) => t.gameId === g.id)?.sourceId;
            const playing = sources.find((s) => s.id === playingId);
            const src =
              playing && sourceFits(sourceText(playing), g, games)
                ? playing
                : bestSource(g, sources, games);
            return (
              <li key={g.id} className="home-card">
                <div className="hm-top">
                  <span className="hm-sport">{sportLabel(g.sport)}</span>
                  <span className="hm-clock">{g.clockLabel}</span>
                </div>
                <div className="hm-teams">
                  <span>
                    <Mark team={g.away} />
                    <b>{g.awayScore}</b>
                  </span>
                  <span>
                    <Mark team={g.home} />
                    <b>{g.homeScore}</b>
                  </span>
                </div>
                <p className="hm-sit">{g.situationLabel}</p>
                {src && !pausedLabel(g.status) ? (
                  <button type="button" className="btn primary" onClick={() => onOpen(g, src)}>
                    Open · {streamName(src)}
                  </button>
                ) : src ? (
                  <p className="hm-wait">
                    {pausedLabel(g.status)}
                    <span>{streamName(src)}</span>
                  </p>
                ) : (
                  <button type="button" className="btn" onClick={onSources}>
                    No saved stream
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {finals.length > 0 && (
        <section className="home-final" aria-label="Final">
          <h2>Final</h2>
          <ul className="home-grid">
            {finals.map((g) => (
              <li key={g.id} className="home-card">
                <div className="hm-top">
                  <span className="hm-sport">{sportLabel(g.sport)}</span>
                  <span className="hm-clock">{g.clockLabel}</span>
                </div>
                <div className="hm-teams">
                  <span>
                    <Mark team={g.away} />
                    <b>{g.awayScore}</b>
                  </span>
                  <span>
                    <Mark team={g.home} />
                    <b>{g.homeScore}</b>
                  </span>
                </div>
                <p className="hm-wait">Final score</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {soon.length > 0 && (
        <section className="home-soon" aria-label="Coming up">
          <h2>Coming up</h2>
          <ul>
            {soon.map((g) => (
              <li key={g.id}>
                <span>{sportLabel(g.sport)}</span>
                {g.away.abbr} at {g.home.abbr}
                <span>{g.clockLabel}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
