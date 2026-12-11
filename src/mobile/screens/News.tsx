import { useMemo, useState } from 'react';
import type { Bridge } from '../../bridge';
import { sportLabel } from '../../lib/format';
import { ageFrom, dayGroup, sportGlyph, type DayGroup } from '../../lib/newsFormat';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { SportTab } from '../../lib/sportTabs';
import { useNewsPage } from '../../lib/useNews';
import type { GameView, NewsView, Sport } from '../../types';
import { PageHead } from '../parts';

const GROUPS: DayGroup[] = ['Today', 'Yesterday', 'Earlier'];
const TABS = Object.keys(SPORT_TAB_LABELS) as SportTab[];

type Chip = 'all' | 'espn' | 'yahoo' | 'user' | 'mine';

function sportOf(tab: SportTab): Sport | null {
  switch (tab) {
    case 'all':
      return null;
    case 'cfb':
      return 'college_football';
    case 'pfb':
      return 'pro_football';
    case 'cbb':
      return 'college_basketball';
    case 'pbb':
      return 'basketball';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    case 'baseball':
      return 'baseball';
    default: {
      const never: never = tab;
      return never;
    }
  }
}

function publisher(source: string): 'espn' | 'yahoo' | 'other' {
  const lower = source.toLowerCase();
  if (lower.includes('espn')) return 'espn';
  if (lower.includes('yahoo')) return 'yahoo';
  return 'other';
}

function localImage(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('ezimg:') || url.startsWith('http://ezimg.localhost')) return url;
  return null;
}

/** Phone News: sport tabs, publisher chips, day groups, and cards with no teaser. */
export function News({
  bridge,
  now,
  newsRev = 0,
  games,
  onOpen,
  onFeeds,
}: {
  bridge: Bridge;
  now: number;
  newsRev?: number;
  games: GameView[];
  onOpen: (id: string) => void;
  onFeeds: () => void;
}) {
  const [sport, setSport] = useState<SportTab>('all');
  const [chip, setChip] = useState<Chip>('all');
  const query = useMemo(
    () => ({
      limit: 60,
      sport: sportOf(sport),
      myTeams: chip === 'mine',
    }),
    [sport, chip],
  );
  const page = useNewsPage(bridge, query, newsRev);
  const items = (page?.items ?? []).filter((item) => {
    if (chip === 'user' && item.builtin) return false;
    if (chip === 'espn' && publisher(item.source) !== 'espn') return false;
    if (chip === 'yahoo' && publisher(item.source) !== 'yahoo') return false;
    if (chip === 'mine' && !item.yourTeam) return false;
    return true;
  });
  const updated = page?.updatedAt != null ? ageFrom(now, page.updatedAt) : null;
  const groups = GROUPS.map((name) => ({
    name,
    items: items.filter((item) => dayGroup(now, item.at) === name),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="m-page-in m-news">
      <PageHead kicker="NEWS" title="News" id="m-news-t" />
      <div className="m-news-bar">
        <p>
          {updated ? `Updated ${updated}` : 'Updated just now'}
        </p>
        <button type="button" className="m-btn xs" onClick={onFeeds}>
          Feeds
        </button>
      </div>
      {(page?.failing ?? 0) > 0 && (
        <p role="status" className="m-news-attn">
          {page?.failing} {page?.failing === 1 ? 'feed needs attention' : 'feeds need attention'}
        </p>
      )}
      <div className="m-news-filters">
      <div className="m-news-tabs" role="tablist" aria-label="Sport">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={sport === tab}
            onClick={() => setSport(tab)}
          >
            {SPORT_TAB_LABELS[tab]}
          </button>
        ))}
      </div>
      <div className="m-news-chips" role="radiogroup" aria-label="Publisher">
        {(
          [
            ['all', 'ALL'],
            ['espn', 'ESPN'],
            ['yahoo', 'YAHOO'],
            ['user', 'ADDED BY YOU'],
            ['mine', '☆ MY TEAMS'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={chip === id}
            onClick={() => setChip(id)}
          >
            {label}
          </button>
        ))}
      </div>
      </div>
      {page == null ? (
        <p role="status">Getting headlines…</p>
      ) : items.length === 0 ? (
        <p role="status">No stories match.</p>
      ) : (
        groups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h2>{group.name}</h2>
            <ul className="m-news-list">
              {group.items.map((item) => (
                <li key={item.id}>
                  <PhoneCard item={item} now={now} game={games.find((g) => g.id === item.gameId)} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function PhoneCard({
  item,
  now,
  game,
  onOpen,
}: {
  item: NewsView;
  now: number;
  game?: GameView;
  onOpen: (id: string) => void;
}) {
  const image = localImage(item.image);
  const onNow = item.onTile != null || game?.status === 'in_progress';
  const extra = item.alsoIn.length;
  return (
    <button type="button" className="m-ncard" onClick={() => onOpen(item.id)}>
      {image ? (
        <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      ) : (
        <span className="m-ncard-g" aria-hidden="true">
          {sportGlyph(item.sport)}
        </span>
      )}
      <span className="m-ncard-b">
        <span className="m-ncard-m">
          {item.source} · {ageFrom(now, item.at)}
        </span>
        <span className="m-ncard-chips">
          {item.yourTeam && <span>YOUR TEAM</span>}
          {onNow && <span>ON NOW</span>}
        </span>
        <span className="m-ncard-h">{item.headline}</span>
        <span className="m-ncard-s">
          {item.sport && <span>{sportLabel(item.sport)}</span>}
          {item.teams.map((team) => (
            <span key={team}>{team}</span>
          ))}
          {extra > 0 && (
            <span>
              +{extra} {extra === 1 ? 'source' : 'sources'}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
