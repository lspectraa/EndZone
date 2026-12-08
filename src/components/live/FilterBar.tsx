import type { Ref } from 'react';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { LiveFilters } from '../../lib/liveFilters';
import type { SportTab } from '../../lib/sportTabs';

const JUMPS: { id: string; label: string }[] = [
  { id: 'sec-channels', label: 'Channels' },
  { id: 'sec-worth', label: 'Worth a look' },
  { id: 'sec-teams', label: 'Your teams' },
  { id: 'sec-games', label: 'All games' },
];

function chipLabel(id: string): string {
  if (id === 'all') return 'All';
  if (id === 'top25') return 'Top 25';
  if (id === 'mine') return '★ My teams';
  return id;
}

/** Sticky sport, status and conference chips, plus jump links. */
export function FilterBar({
  barRef,
  stuck,
  tabs,
  filters,
  counts,
  conferences,
  onChange,
  onJump,
}: {
  barRef: Ref<HTMLElement>;
  stuck: boolean;
  tabs: readonly SportTab[];
  filters: LiveFilters;
  counts: { all: number; live: number; later: number; final: number };
  conferences: readonly string[];
  onChange: (next: LiveFilters) => void;
  onJump: (id: string) => void;
}) {
  const status: { id: LiveFilters['status']; name: string }[] = [
    { id: 'all', name: `All ${counts.all}` },
    { id: 'live', name: `Live ${counts.live}` },
    { id: 'later', name: `Later ${counts.later}` },
    { id: 'final', name: `Final ${counts.final}` },
  ];
  return (
    <section ref={barRef} className={stuck ? 'fbar stuck' : 'fbar'} aria-label="Filters for this page">
      <div className="fbar-row" role="group" aria-label="Sport">
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={filters.sport === tab}
            onClick={() => onChange({ ...filters, sport: tab, conf: 'all' })}
          >
            {SPORT_TAB_LABELS[tab]}
          </button>
        ))}
      </div>
      <div className="fbar-row" role="group" aria-label="Status">
        {status.map((row) => (
          <button
            key={row.id}
            type="button"
            aria-pressed={filters.status === row.id}
            onClick={() => onChange({ ...filters, status: row.id })}
          >
            {row.name}
          </button>
        ))}
      </div>
      <div className="fbar-row" role="group" aria-label="League or conference">
        {conferences.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={filters.conf === id}
            onClick={() => onChange({ ...filters, conf: id })}
          >
            {chipLabel(id)}
          </button>
        ))}
      </div>
      <nav aria-label="Jump to a section">
        {JUMPS.map((j) => (
          <button key={j.id} type="button" onClick={() => onJump(j.id)}>
            {j.label}
          </button>
        ))}
      </nav>
    </section>
  );
}
