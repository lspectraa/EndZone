import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { LeaderRows, PageSection, Sides, StatBars } from '../components/live/MatchupSections';
import { LineScore, Timeline } from '../components/live/PageNumbers';
import { sportLabel } from '../lib/format';
import { hasLineScore, hasNumbers, hasTimeline, MATCHUP_TEXT as TEXT, timelineTitle } from '../lib/matchup';
import type { GameDetail, GameTimeline } from '../types';

type TabId = 'box' | 'leaders' | 'scoring';

function scoringLabel(kind: Exclude<GameTimeline['kind'], 'none'>): string {
  switch (kind) {
    case 'scoringPlays':
      return 'SCORING';
    case 'runs':
      return 'RUNS';
    case 'goals':
      return 'GOALS';
    default: {
      const never: never = kind;
      return never;
    }
  }
}

function tabsOf(detail: GameDetail): { id: TabId; label: string }[] {
  const tabs: { id: TabId; label: string }[] = [];
  if (hasLineScore(detail) || detail.teamStats.length > 0) tabs.push({ id: 'box', label: 'BOX SCORE' });
  if (detail.leaders.length > 0) tabs.push({ id: 'leaders', label: 'LEADERS' });
  if (detail.timeline.kind !== 'none' && hasTimeline(detail))
    tabs.push({ id: 'scoring', label: scoringLabel(detail.timeline.kind) });
  return tabs;
}

/**
 * Phone stats: box score, leaders, and the scoring timeline on separate tabs. A tab the summary has
 * nothing for is not there. The arrow keys move between the tabs, and Down goes to the tab's cards.
 */
export function GameNumbersTabs({
  detail,
  start = 'box',
}: {
  detail: GameDetail | null;
  /** The tab that is open first. */
  start?: TabId;
}) {
  const [picked, setPicked] = useState<TabId>(start);
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (!hasNumbers(detail)) return null;
  const tabs = tabsOf(detail);
  const tab = tabs.find((t) => t.id === picked)?.id ?? tabs[0]?.id;
  const [away, home] = detail.linescore;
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
    <div className="m-gtabs">
      <div role="tablist" aria-label={TEXT.numbers} aria-orientation="horizontal">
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
      {/* Its cards are stops themselves, so the panel is not one more. */}
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'box' && (
          <>
            {hasLineScore(detail) ? (
              <PageSection title={TEXT.boxScore} meta={sportLabel(detail.sport)} tone="primary">
                <LineScore detail={detail} />
              </PageSection>
            ) : null}
            {detail.teamStats.length > 0 ? (
              <PageSection title={TEXT.teamStats} meta={`${away.abbr} vs ${home.abbr}`}>
                <StatBars rows={detail.teamStats} />
              </PageSection>
            ) : null}
          </>
        )}
        {tab === 'leaders' && (
          <PageSection title={TEXT.gameLeaders} meta={`${away.abbr} · ${home.abbr}`}>
            <Sides game={{ away, home }} />
            <LeaderRows rows={detail.leaders} />
          </PageSection>
        )}
        {tab === 'scoring' && detail.timeline.kind !== 'none' && (
          <PageSection title={timelineTitle(detail.timeline.kind)} meta={TEXT.inOrder}>
            <Timeline detail={detail} />
          </PageSection>
        )}
      </div>
    </div>
  );
}
