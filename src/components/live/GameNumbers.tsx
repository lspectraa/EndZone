import type { GameDetail, GameTimeline, NewsCard, StatRow } from '../../types';

function share(row: StatRow): number {
  const a = row.awayV ?? 0;
  const b = row.homeV ?? 0;
  if (a + b <= 0) return 50;
  const awayShare = a / (a + b);
  const shown = row.lowerIsBetter ? 1 - awayShare : awayShare;
  return Math.round(shown * 100);
}

function venueText(detail: GameDetail): string | null {
  const venue = detail.venue;
  if (!venue) return null;
  const place = [venue.name, venue.place].filter((part) => part.length > 0).join(' · ');
  const attend =
    venue.attendance != null ? ` · ${venue.attendance.toLocaleString('en-US')}` : '';
  return `${place}${attend} · from the game summary`;
}

function TimelineBlock({ timeline }: { timeline: GameTimeline }) {
  switch (timeline.kind) {
    case 'scoringPlays':
      return (
        <ul className="gn-tl">
          {timeline.plays.map((play) => (
            <li key={`${play.period}-${play.clock}-${play.text}`}>
              <span>
                {play.period} {play.clock}
              </span>
              <span>{play.text}</span>
              <span>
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
                {run.pointsFor}–{run.pointsAgainst}
                <span>
                  {run.startPeriod} {run.startClock}–{run.endClock}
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
              <span>
                {goal.period} {goal.clock}
              </span>
              <span>{goal.text}</span>
              <span>{goal.strength}</span>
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

/** Box score, leaders and the scoring timeline from one ESPN summary. */
export function GameNumbers({
  detail,
  headlines = [],
}: {
  detail: GameDetail | null;
  headlines?: NewsCard[];
}) {
  if (!detail) return null;
  const [away, home] = detail.linescore;
  const story = headlines.find((card) => card.gameId === detail.gameId);
  const venue = venueText(detail);
  return (
    <div className="gn">
      <h3>The game in numbers</h3>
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
              <td>{row.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {detail.teamStats.length > 0 && (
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
      )}
      {detail.leaders.length > 0 && (
        <ul className="gn-lead">
          {detail.leaders.map((row) => (
            <li key={row.key}>
              <span>{row.label}</span>
              <span>{row.away ? `${row.away.name} ${row.away.line}` : '—'}</span>
              <span>{row.home ? `${row.home.name} ${row.home.line}` : '—'}</span>
            </li>
          ))}
        </ul>
      )}
      <TimelineBlock timeline={detail.timeline} />
      {venue ? <p className="gn-venue">{venue}</p> : null}
      {story ? <p className="gn-story">{story.headline}</p> : null}
    </div>
  );
}
