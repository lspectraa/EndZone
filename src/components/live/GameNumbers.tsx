import type { GameDetail, GameTimeline, NewsCard, StatRow } from '../../types';
import { hasTimeline } from '../../lib/matchup';

function share(row: StatRow): number {
  const a = row.awayV ?? 0;
  const b = row.homeV ?? 0;
  if (a + b <= 0) return 50;
  const awayShare = a / (a + b);
  const shown = row.lowerIsBetter ? 1 - awayShare : awayShare;
  return Math.round(shown * 100);
}

/** Stadium and city, for the top-pick banner. */
export function stadiumPlace(detail: GameDetail | null): string | null {
  const venue = detail?.venue;
  if (!venue) return null;
  const parts = [venue.name, venue.place].filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The third column's title, as on the SC1 / SN1 / SH1 frames. */
function timelineTitle(timeline: GameTimeline): string | null {
  switch (timeline.kind) {
    case 'scoringPlays':
      return 'Scoring plays';
    case 'runs':
      return 'Runs and lead changes';
    case 'goals':
      return 'Goals';
    case 'none':
      return null;
    default: {
      const unexpected: never = timeline;
      return unexpected;
    }
  }
}

function TimelineBlock({ timeline }: { timeline: GameTimeline }) {
  switch (timeline.kind) {
    case 'scoringPlays':
      return (
        <ul className="gn-tl">
          {timeline.plays.map((play) => (
            <li key={`${play.period}-${play.clock}-${play.text}`}>
              <span className="gn-when">
                {play.period} {play.clock}
              </span>
              <span>{play.text}</span>
              <span className="gn-score">
                {play.away}–{play.home}
              </span>
            </li>
          ))}
        </ul>
      );
    case 'runs':
      return (
        <div className="gn-tl">
          <p>
            Lead changes {timeline.leadChanges}
            {timeline.ties > 0 ? ` · Ties ${timeline.ties}` : ''}
          </p>
          <ul>
            {timeline.runs.map((run) => (
              <li key={`${run.startPeriod}-${run.startClock}-${run.teamId}`}>
                <span className="gn-when">
                  {run.startPeriod} {run.startClock}–{run.endClock}
                </span>
                <span className="gn-score">
                  {run.pointsFor}–{run.pointsAgainst}
                </span>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'goals':
      return (
        <ul className="gn-tl">
          {timeline.goals.map((goal) => (
            <li key={`${goal.period}-${goal.clock}-${goal.text}`}>
              <span className="gn-when">
                {goal.period} {goal.clock}
              </span>
              <span>
                {goal.text}
                {goal.strength ? (
                  <>
                    {' '}
                    <b className="gn-str">{goal.strength}</b>
                  </>
                ) : null}
              </span>
              {/* A shootout is not in the running score. */}
              {goal.period === 'SO' ? null : (
                <span className="gn-score">
                  {goal.away}–{goal.home}
                </span>
              )}
            </li>
          ))}
        </ul>
      );
    case 'none':
      return null;
    default: {
      const unexpected: never = timeline;
      return unexpected;
    }
  }
}

/** The newest headline tied to this game. */
export function GameStory({ gameId, headlines }: { gameId: string; headlines: readonly NewsCard[] }) {
  const story = headlines.find((card) => card.gameId === gameId);
  return story ? (
    <p className="gn-story">
      <span className="gn-story-k">Headlines for this game</span>
      <span>{story.headline}</span>
    </p>
  ) : null;
}

/**
 * Box score, leaders and the scoring timeline from one ESPN summary, in the three columns of the
 * SC1 frame. In the demo, or before a summary arrives, there is none and nothing shows.
 */
export function GameNumbers({
  detail,
  headlines = [],
}: {
  detail: GameDetail | null;
  headlines?: readonly NewsCard[];
}) {
  if (!detail) return null;
  const [away, home] = detail.linescore;
  // A summary can have stats and no line score yet.
  const lined = detail.periodLabels.length > 0 || detail.linescore.some((row) => row.total !== '');
  const third = hasTimeline(detail) ? timelineTitle(detail.timeline) : null;
  return (
    <div className="gn">
      <header className="gn-h">
        <h3>The game in numbers</h3>
      </header>
      <div className="gn-cols">
        {lined && (
          <section className="gn-col">
            <h4>Box score</h4>
            <table>
              <caption className="sr-only">Linescore</caption>
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  {detail.periodLabels.map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                  <th scope="col">T</th>
                </tr>
              </thead>
              <tbody>
                {[away, home].map((row) => (
                  <tr key={row.teamId}>
                    <th scope="row">{row.abbr}</th>
                    {row.periods.map((cell, i) => (
                      <td key={`${row.teamId}-${detail.periodLabels[i] ?? i}`}>{cell}</td>
                    ))}
                    <td className="gn-total">{row.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {detail.teamStats.length > 0 && (
          <section className="gn-col gn-bars">
            <h4>Team stats</h4>
            <ul className="gn-stats">
              {detail.teamStats.map((row) => (
                <li key={row.key}>
                  <span>{row.away}</span>
                  <span>{row.label}</span>
                  <span>{row.home}</span>
                  <span className="sx-b" aria-hidden="true">
                    <i style={{ width: `${share(row)}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {detail.leaders.length > 0 && (
          <section className="gn-col">
            <h4>Leaders</h4>
            <p className="gn-sides" aria-hidden="true">
              <span>{away.abbr}</span>
              <span>{home.abbr}</span>
            </p>
            <ul className="gn-lead">
              {detail.leaders.map((row) => (
                <li key={row.key}>
                  <span className="gn-cat">{row.label}</span>
                  <span>{row.away ? `${row.away.name} ${row.away.line}` : '—'}</span>
                  <span>{row.home ? `${row.home.name} ${row.home.line}` : '—'}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {third ? (
          <section className="gn-col">
            <h4>{third}</h4>
            <TimelineBlock timeline={detail.timeline} />
          </section>
        ) : null}
      </div>
      <GameStory gameId={detail.gameId} headlines={headlines} />
    </div>
  );
}
