import { useEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { CLIP_TEXT } from '../../lib/clips';
import type { LiveFilters } from '../../lib/liveFilters';
import { RECOMMENDED_TODAY } from '../../lib/liveConfig';
import { PLAYOFF_TEXT } from '../../lib/playoffs';
import type { LeagueChip } from '../../lib/sportTabs';
import { useGlide } from '../../lib/useGlide';
import { Glider } from '../Glider';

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

/**
 * The jump link of the section at the top of the window. The browser says when a section comes or
 * goes, so nothing runs while the page scrolls inside one. Without IntersectionObserver it is the
 * first link.
 */
function useSectionInView(
  nav: RefObject<HTMLElement | null>,
  ids: string,
  whole: boolean,
): string | undefined {
  const [at, setAt] = useState<string>();
  useEffect(() => {
    const page = nav.current?.closest<HTMLElement>('.home');
    if (!whole || !page || typeof IntersectionObserver === 'undefined') return;
    const list = ids.split(' ');
    const seen = new Set<string>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id);
          else seen.delete(e.target.id);
        }
        setAt((cur) => list.find((id) => seen.has(id)) ?? cur);
      },
      // The upper third of the page, under the bar and the space after it.
      {
        root: page,
        rootMargin: `-${(nav.current?.closest<HTMLElement>('.fbar')?.offsetHeight ?? 0) + 16}px 0px -66% 0px`,
      },
    );
    for (const id of list) {
      const el = document.getElementById(id);
      if (el) watch.observe(el);
    }
    return () => watch.disconnect();
  }, [nav, ids, whole]);
  const list = ids.split(' ');
  return at != null && list.includes(at) ? at : list[0];
}

/**
 * The Live page's sticky bar (ez-067): league, status and conference chips in three recessed tracks and
 * the search on one row, and the jump links as words under them. A row too long for the window wraps
 * between tracks, never inside one.
 */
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
  whole = true,
  search,
  bracket = null,
  onBrackets,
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
  /** False while the page has only its first sections (`useLater`). */
  whole?: boolean;
  /** The search box, at the right of the row. */
  search?: ReactNode;
  /** The button to the playoff bracket, at the right of the jump links, while there is one (ez-090). */
  bracket?: ReactNode;
  /** Opens the playoffs of a league, real or projected (ez-091). The button is last in the sports. */
  onBrackets?: () => void;
  onChange: (next: LiveFilters) => void;
  onJump: (id: string) => void;
}) {
  const status: { id: LiveFilters['status']; name: string; count: number }[] = [
    { id: 'all', name: 'All', count: counts.all },
    { id: 'live', name: 'Live', count: counts.live },
    { id: 'later', name: 'Later', count: counts.later },
    { id: 'final', name: 'Final', count: counts.final },
  ];
  const jumps = JUMPS.filter(
    (j) => (teams || j.id !== JUMP_TEAMS) && (today || j.id !== JUMP_TODAY) && (clips || j.id !== JUMP_CLIPS),
  );
  const nav = useRef<HTMLElement>(null);
  const here = useSectionInView(nav, jumps.map((j) => j.id).join(' '), whole);
  const sport = useGlide<HTMLDivElement>(`${filters.sport} ${chips.map((c) => c.tab).join(' ')}`);
  const state = useGlide<HTMLDivElement>(filters.status);
  const scope = useGlide<HTMLDivElement>(`${filters.conf} ${conferences.join(' ')}`);
  return (
    <section ref={barRef} className={stuck ? 'fbar stuck' : 'fbar'} aria-label="Filters for this page">
      <div className="fbar-top">
        <div className="fbar-row lchips" role="group" aria-label="Sport" ref={sport}>
          <Glider />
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
              </button>
            ),
          )}
          {onBrackets ? (
            <button
              type="button"
              className="lchip"
              aria-haspopup="dialog"
              aria-label={PLAYOFF_TEXT.buttonName}
              onClick={onBrackets}
            >
              {PLAYOFF_TEXT.button}
            </button>
          ) : null}
        </div>
        <div className="fbar-row alt" role="group" aria-label="Status" ref={state}>
          <Glider />
          {status.map((row) => (
            <button
              key={row.id}
              type="button"
              aria-pressed={filters.status === row.id}
              onClick={() => onChange({ ...filters, status: row.id })}
            >
              {row.name} <small>{row.count}</small>
            </button>
          ))}
        </div>
        <div className="fbar-row alt" role="group" aria-label="League or conference" ref={scope}>
          <Glider />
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
        {search}
      </div>
      <div className="fbar-foot">
        <nav aria-label="Jump to a section" ref={nav}>
          {jumps.map((j) => (
            <button
              key={j.id}
              type="button"
              aria-current={j.id === here ? 'true' : undefined}
              onClick={() => onJump(j.id)}
            >
              {j.label}
            </button>
          ))}
        </nav>
        {bracket}
      </div>
    </section>
  );
}
