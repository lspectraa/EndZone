import { useState } from 'react';
import type { GameDetail, GameTimeline, NewsCard } from '../types';

type TabId = 'box' | 'leaders' | 'scoring';

function scoringLabel(detail: GameDetail): string {
  switch (detail.timeline.kind) {
    case 'scoringPlays':
      return 'SCORING';
    case 'runs':
      return 'RUNS';
    case 'goals':
      return 'GOALS';
    case 'none':
      switch (detail.sport) {
        case 'hockey':
          return 'GOALS';
        case 'basketball':
        case 'college_basketball':
          return 'RUNS';
        case 'college_football':
        case 'pro_football':
        case 'baseball':
        case 'soccer':
          return 'SCORING';
        default: {
          const never: never = detail.sport;
          return never;
        }
      }
    default: {
      const never: never = detail.timeline;
      return never;
    }
  }
}

function Timeline({ timeline }: { timeline: GameTimeline }) {
  switch (timeline.kind) {
    case 'scoringPlays':
      return (
        <ul>
          {timeline.plays.map((play) => (
            <li key={`${play.period}-${play.clock}-${play.text}`}>{play.text}</li>
          ))}
        </ul>
      );
    case 'runs':
      return (
        <div>
          <p>Lead changes {timeline.leadChanges}</p>
          <ul>
            {timeline.runs.map((run) => (
              <li key={`${run.startPeriod}-${run.startClock}`}>
                {run.pointsFor}–{run.pointsAgainst}
              </li>
            ))}
          </ul>
        </div>
      );
    case 'goals':
      return (
        <ul>
          {timeline.goals.map((goal) => (
            <li key={`${goal.period}-${goal.clock}-${goal.text}`}>
              {goal.text} {goal.strength}
            </li>
          ))}
        </ul>
      );
    case 'none':
      return <p>No scoring plays in this summary.</p>;
    default: {
      const never: never = timeline;
      return never;
    }
  }
}

/** Phone stats: box score, leaders, and the scoring timeline on separate tabs. */
export function GameNumbersTabs({
  detail,
  headlines = [],
}: {
  detail: GameDetail | null;
  headlines?: NewsCard[];
}) {
  const [tab, setTab] = useState<TabId>('box');
  if (!detail) return null;
  const third = scoringLabel(detail);
  const tabs: { id: TabId; label: string }[] = [
    { id: 'box', label: 'BOX SCORE' },
    { id: 'leaders', label: 'LEADERS' },
    { id: 'scoring', label: third },
  ];
  const story = headlines.find((card) => card.gameId === detail.gameId);
  return (
    <div className="m-gtabs">
      <div role="tablist" aria-label="The game in numbers">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === 'box' && (
        <div role="tabpanel">
          <table>
            <caption className="sr-only">Linescore</caption>
            <tbody>
              {detail.linescore.map((row) => (
                <tr key={row.teamId}>
                  <th scope="row">{row.abbr}</th>
                  <td>{row.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul>
            {detail.teamStats.map((row) => (
              <li key={row.key}>
                {row.label} {row.away} {row.home}
              </li>
            ))}
          </ul>
        </div>
      )}
      {tab === 'leaders' && (
        <ul role="tabpanel">
          {detail.leaders.map((row) => (
            <li key={row.key}>
              {row.label}
              {row.away ? ` ${row.away.name}` : ''}
              {row.home ? ` ${row.home.name}` : ''}
            </li>
          ))}
        </ul>
      )}
      {tab === 'scoring' && (
        <div role="tabpanel">
          <Timeline timeline={detail.timeline} />
        </div>
      )}
      {story ? <p>{story.headline}</p> : null}
    </div>
  );
}
