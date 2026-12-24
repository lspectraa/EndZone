import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { GameStory } from '../components/live/GameNumbers';
import { barShare, hasNumbers } from '../lib/matchup';
import type { GameDetail, GameTimeline, NewsCard } from '../types';

type TabId = 'box' | 'leaders' | 'scoring';

function scoringLabel(timeline: Exclude<GameTimeline, { kind: 'none' }>): string {
  switch (timeline.kind) {
    case 'scoringPlays':
      return 'SCORING';
    case 'runs':
      return 'RUNS';
    case 'goals':
      return 'GOALS';
    default: {
      const never: never = timeline;
      return never;
    }
  }
}

function When({ period, clock }: { period: string; clock: string }) {
  return (
    <span className="gn-when">
      {period} {clock}
    </span>
  );
}

function Timeline({ timeline }: { timeline: GameTimeline }) {
  switch (timeline.kind) {
    case 'scoringPlays':
      return (
        <ul className="m-gt-tl">
          {timeline.plays.map((play) => (
            <li key={`${play.period}-${play.clock}-${play.text}`}>
              <When period={play.period} clock={play.clock} />
              <span>{play.text}</span>
              <b>
                {play.away}–{play.home}
              </b>
            </li>
          ))}
        </ul>
      );
    case 'runs':
      return (
        <div>
          <p>
            Lead changes {timeline.leadChanges}
            {timeline.ties > 0 ? ` · Ties ${timeline.ties}` : ''}
          </p>
          <ul className="m-gt-tl">
            {timeline.runs.map((run) => (
              <li key={`${run.startPeriod}-${run.startClock}`}>
                <When period={run.startPeriod} clock={`${run.startClock}–${run.endClock}`} />
                <span />
                <b>
                  {run.pointsFor}–{run.pointsAgainst}
                </b>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'goals':
      return timeline.goals.length === 0 ? (
        <p>No goals.</p>
      ) : (
        <ul className="m-gt-tl">
          {timeline.goals.map((goal) => (
            <li key={`${goal.period}-${goal.clock}-${goal.text}`}>
              <When period={goal.period} clock={goal.clock} />
              <span>
                {goal.text} {goal.strength}
              </span>
              {/* A shootout is not in the running score. */}
              {goal.period === 'SO' ? null : (
                <b>
                  {goal.away}–{goal.home}
                </b>
              )}
            </li>
          ))}
        </ul>
      );
    case 'none':
      return null;
    default: {
      const never: never = timeline;
      return never;
    }
  }
}

function BoxScore({ detail }: { detail: GameDetail }) {
  const lined = detail.periodLabels.length > 0 || detail.linescore.some((row) => row.total !== '');
  return (
    <>
      {lined ? (
        // Extra innings are wider than a phone: the table scrolls in its own box.
        <div className="m-gt-box">
          <table>
            <caption className="sr-only">Linescore</caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Team</span>
                </th>
                {detail.periodLabels.map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
                <th scope="col">T</th>
              </tr>
            </thead>
            <tbody>
              {detail.linescore.map((row) => (
                <tr key={row.teamId}>
                  <th scope="row">{row.abbr}</th>
                  {row.periods.map((cell, i) => (
                    <td key={`${row.teamId}-${detail.periodLabels[i] ?? i}`}>{cell}</td>
                  ))}
                  <td>
                    <b>{row.total}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <ul className="mu-stats">
        {detail.teamStats.map((row) => {
          const share = barShare(row);
          return (
            <li key={row.key}>
              <b>{row.away}</b>
              <span>{row.label}</span>
              <b>{row.home}</b>
              {share != null ? (
                <span className="mu-bar" aria-hidden="true">
                  <i style={{ width: `${share}%` }} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Leaders({ detail }: { detail: GameDetail }) {
  return (
    <ul className="mu-leaders">
      {detail.leaders.map((row) => (
        <li key={row.key}>
          <span className="mu-cat">{row.label}</span>
          {[row.away, row.home].map((l, i) => (
            <span key={i === 0 ? 'away' : 'home'}>
              {l ? (
                <>
                  <b>{l.name}</b> <em>{l.line}</em>
                </>
              ) : null}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/**
 * Phone stats: box score, leaders, and the scoring timeline on separate tabs. A tab the summary has
 * nothing for is not there. The arrow keys move between the tabs, and Down goes to the panel.
 */
export function GameNumbersTabs({
  detail,
  headlines = [],
}: {
  detail: GameDetail | null;
  headlines?: readonly NewsCard[];
}) {
  const [picked, setPicked] = useState<TabId>('box');
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (!hasNumbers(detail)) return null;
  const tabs: { id: TabId; label: string }[] = [
    { id: 'box', label: 'BOX SCORE' },
    ...(detail.leaders.length > 0 ? [{ id: 'leaders' as const, label: 'LEADERS' }] : []),
    ...(detail.timeline.kind !== 'none'
      ? [{ id: 'scoring' as const, label: scoringLabel(detail.timeline) }]
      : []),
  ];
  const tab = tabs.some((t) => t.id === picked) ? picked : 'box';
  const onKey = (e: KeyboardEvent, i: number) => {
    const to =
      e.key === 'ArrowRight'
        ? (i + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (i - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : null;
    const next = to == null ? undefined : tabs[to];
    if (to == null || !next) return;
    e.preventDefault();
    setPicked(next.id);
    refs.current[to]?.focus();
  };
  return (
    <div className="m-card m-gtabs">
      <div role="tablist" aria-label="The game in numbers" aria-orientation="horizontal">
        {tabs.map((item, i) => (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${id}-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`${id}-panel`}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setPicked(item.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        <p className="mu-sides" aria-hidden="true">
          <span data-side="away">{detail.linescore[0].abbr}</span>
          <span data-side="home">{detail.linescore[1].abbr}</span>
        </p>
        {tab === 'box' && <BoxScore detail={detail} />}
        {tab === 'leaders' && <Leaders detail={detail} />}
        {tab === 'scoring' && <Timeline timeline={detail.timeline} />}
      </div>
      <GameStory gameId={detail.gameId} headlines={headlines} />
    </div>
  );
}
