import type { KeyboardEvent } from 'react';
import type { NewsFeedPref, NewsView, Sport } from '../../types';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { SportTab } from '../../lib/sportTabs';
import type { FavoriteTeam } from '../../lib/favorites';

export interface NewsFilterState {
  sport: SportTab;
  source: 'all' | 'user' | `builtin:${string}`;
  team: 'any' | 'mine' | string;
}

export const DEFAULT_NEWS_FILTERS: NewsFilterState = { sport: 'all', source: 'all', team: 'any' };

const TABS = Object.keys(SPORT_TAB_LABELS) as SportTab[];

export function publisherOf(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('espn')) return 'ESPN';
  if (lower.includes('yahoo')) return 'Yahoo Sports';
  return label;
}

interface Props {
  value: NewsFilterState;
  onChange: (next: NewsFilterState) => void;
  items: NewsView[];
  feeds: NewsFeedPref[];
  favorites: FavoriteTeam[];
}

/** Sport tabs, source, and team chips. The page owns the value so it survives leaving News. */
export function NewsFilters({ value, onChange, items, feeds, favorites }: Props) {
  const counts = new Map<SportTab, number>();
  for (const item of items) {
    counts.set('all', (counts.get('all') ?? 0) + 1);
    if (item.sport) {
      const tab = tabForSport(item.sport);
      counts.set(tab, (counts.get(tab) ?? 0) + 1);
    }
  }
  const publishers = [
    ...new Set(feeds.filter((f) => f.builtin && f.enabled).map((f) => publisherOf(f.label))),
  ];
  const teams = [...new Set(items.flatMap((item) => item.teams))].slice(0, 40);
  const favs = favorites.slice(0, 4);

  const onTabKey = (e: KeyboardEvent, index: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = TABS[(index + dir + TABS.length) % TABS.length] ?? 'all';
    onChange({ ...value, sport: next });
  };

  return (
    <div className="nf">
      <div className="nf-r1">
        <div className="nf-tabs" role="tablist" aria-label="Sport">
          {TABS.map((tab, index) => {
            const selected = value.sport === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange({ ...value, sport: tab })}
                onKeyDown={(e) => onTabKey(e, index)}
              >
                {SPORT_TAB_LABELS[tab]}
                <span className="nf-n">{counts.get(tab) ?? 0}</span>
              </button>
            );
          })}
        </div>
        <div className="nf-seg" role="radiogroup" aria-label="Source">
          <span className="nf-l" aria-hidden="true">
            Source
          </span>
          <button
            type="button"
            role="radio"
            aria-checked={value.source === 'all'}
            onClick={() => onChange({ ...value, source: 'all' })}
          >
            All
          </button>
          {publishers.map((name) => {
            const id: NewsFilterState['source'] = `builtin:${name}`;
            return (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={value.source === id}
                onClick={() => onChange({ ...value, source: id })}
              >
                {name}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={value.source === 'user'}
            onClick={() => onChange({ ...value, source: 'user' })}
          >
            Added by you
          </button>
        </div>
      </div>
      <div className="nf-teams" role="group" aria-label="Team">
        <span className="nf-l" aria-hidden="true">
          Team
        </span>
        <button
          type="button"
          aria-pressed={value.team === 'mine'}
          onClick={() => onChange({ ...value, team: 'mine' })}
        >
          ★ My teams
        </button>
        {favs.map((team) => (
          <button
            key={`${team.sport}:${team.id}`}
            type="button"
            aria-pressed={value.team === team.id}
            onClick={() => onChange({ ...value, team: team.id })}
          >
            {team.abbr}
          </button>
        ))}
        <select
          className="nf-any"
          aria-label="Any team"
          value={value.team === 'mine' || favs.some((t) => t.id === value.team) ? 'any' : value.team}
          onChange={(e) => onChange({ ...value, team: e.target.value })}
        >
          <option value="any">Any team</option>
          {teams.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function tabForSport(sport: Sport): SportTab {
  switch (sport) {
    case 'college_football':
      return 'cfb';
    case 'pro_football':
      return 'pfb';
    case 'college_basketball':
      return 'cbb';
    case 'basketball':
      return 'pbb';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    case 'baseball':
    case 'mma':
      return sport;
    default: {
      const never: never = sport;
      return never;
    }
  }
}
