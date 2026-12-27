import type { Ref } from 'react';
import { CLIP_TEXT } from '../../lib/clips';
import type { LiveFilters } from '../../lib/liveFilters';
import { RECOMMENDED_TODAY } from '../../lib/liveConfig';
import type { LeagueChip } from '../../lib/sportTabs';

const JUMP_TEAMS = 'sec-teams';
const JUMP_TODAY = 'sec-today';
const JUMP_CLIPS = 'sec-clips';
const JUMPS: { id: string; label: string }[] = [
  { id: JUMP_TEAMS, label: 'Your teams' },
  { id: JUMP_TODAY, label: RECOMMENDED_TODAY.title },
  { id: JUMP_CLIPS, label: CLIP_TEXT.title },
  { id: 'sec-games', label: 'All games' },
  { id: 'sec-channels', label: 'Channels' },
];

function chipLabel(id: string): string {
  if (id === 'all') return 'All';
  if (id === 'top25') return 'Top 25';
  if (id === 'mine') return '★ My teams';
  return id;
}

function chipName(c: LeagueChip): string {
  const games = `${c.count} ${c.count === 1 ? 'game' : 'games'}`;
  return `${c.label}, ${games}${c.live ? `, ${c.live} live` : ''}`;
}

/** Sticky league, status and conference chips, plus jump links. */
export function FilterBar({
  barRef,
  stuck,
  chips,
  filters,
  counts,
  conferences,
  today = false,
  clips = false,
  teams = true,
  onChange,
  onJump,
}: {
  barRef: Ref<HTMLElement>;
  stuck: boolean;
  /** All, then the leagues with games today. */
  chips: readonly LeagueChip[];
  filters: LiveFilters;
  counts: { all: number; live: number; later: number; final: number };
  conferences: readonly string[];
  /** Recommended today is on the page, so its jump link has somewhere to go. */
  today?: boolean;
  /** The Clips section is on the page. */
  clips?: boolean;
  /** Your teams is on the page. */
  teams?: boolean;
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
      <div className="fbar-row lchips" role="group" aria-label="Sport">
        {chips.map((c) =>
          c.off ? (
            // Off-season: nothing to filter to, so a label rather than a button (Blitz ez-009).
            <span key={c.tab} className="lchip off" role="note" aria-label={`${c.label}: off-season`}>
              {c.label} <small aria-hidden="true">off</small>
            </span>
          ) : (
            <button
              key={c.tab}
              type="button"
              className="lchip"
              aria-pressed={filters.sport === c.tab}
              aria-label={chipName(c)}
              onClick={() => onChange({ ...filters, sport: c.tab, conf: 'all' })}
            >
              {c.label} <small aria-hidden="true">{c.count}</small>
              {c.live > 0 && c.tab !== 'all' ? <i className="ldot" aria-hidden="true" /> : null}
            </button>
          ),
        )}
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
        {JUMPS.filter(
          (j) =>
            (teams || j.id !== JUMP_TEAMS) && (today || j.id !== JUMP_TODAY) && (clips || j.id !== JUMP_CLIPS),
        ).map((j) => (
          <button key={j.id} type="button" onClick={() => onJump(j.id)}>
            {j.label}
          </button>
        ))}
      </nav>
    </section>
  );
}
