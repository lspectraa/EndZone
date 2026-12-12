import { useState } from 'react';
import type { Bridge } from '../../bridge';
import { BACK, useBackLayer } from '../../lib/backStack';
import type { FavoriteTeam } from '../../lib/favorites';
import { sportLabel } from '../../lib/format';
import {
  ageFrom,
  dayGroup,
  feedStatusShort,
  localImage,
  sportGlyph,
  type DayGroup,
} from '../../lib/newsFormat';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { SportTab } from '../../lib/sportTabs';
import { useFeedStatuses, usePagedNews } from '../../lib/useNews';
import type { GameView, NewsFeedPref, NewsView, Sport } from '../../types';
import { PageHead, Sheet } from '../parts';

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

/** What the phone News page is narrowed to. MobileApp keeps it, so it survives Feeds and tabs. */
export interface PhoneNewsFilters {
  sport: SportTab;
  chip: Chip;
  /** `any`, or a team id: a favourite pill or the "Any team" list. */
  team: string;
}

const CLEAR: PhoneNewsFilters = { sport: 'all', chip: 'all', team: 'any' };

/**
 * Phone News: counts, sport tabs, publisher chips, team pills, day groups, cards with no teaser,
 * "Show more", and a sheet with each feed's status (the desktop's YOUR FEEDS aside).
 */
export function News({
  bridge,
  now,
  newsRev = 0,
  games,
  feeds = [],
  favorites = [],
  filters: controlled,
  onFilters,
  onOpen,
  onFeeds,
}: {
  bridge: Bridge;
  now: number;
  newsRev?: number;
  games: GameView[];
  feeds?: NewsFeedPref[];
  favorites?: FavoriteTeam[];
  filters?: PhoneNewsFilters;
  onFilters?: (next: PhoneNewsFilters) => void;
  onOpen: (id: string) => void;
  onFeeds: () => void;
}) {
  const [own, setOwn] = useState<PhoneNewsFilters>(CLEAR);
  const filters = controlled ?? own;
  const setFilters = (next: PhoneNewsFilters) => {
    setOwn(next);
    onFilters?.(next);
  };
  const { sport, chip, team } = filters;
  const [statusOpen, setStatusOpen] = useState(false);
  useBackLayer(statusOpen, () => setStatusOpen(false), BACK.gameSheet);
  const { page, all, canMore, more } = usePagedNews(
    bridge,
    {
      sport: sportOf(sport),
      source: chip === 'user' ? 'user' : null,
      myTeams: chip === 'mine',
      team: team !== 'any' ? team : null,
    },
    newsRev,
    chip,
  );
  const statuses = useFeedStatuses(bridge, feeds, newsRev);
  const want = sportOf(sport);
  const items = all.filter((item) => {
    if (want && item.sport !== want) return false;
    if (chip === 'user' && item.builtin) return false;
    if (chip === 'espn' && publisher(item.source) !== 'espn') return false;
    if (chip === 'yahoo' && publisher(item.source) !== 'yahoo') return false;
    if (chip === 'mine' && !item.yourTeam) return false;
    if (team !== 'any' && !item.teams.includes(team)) return false;
    return true;
  });
  const updated = page?.updatedAt != null ? ageFrom(now, page.updatedAt) : null;
  const groups = GROUPS.map((name) => ({
    name,
    items: items.filter((item) => dayGroup(now, item.at) === name),
  })).filter((group) => group.items.length > 0);
  const favs = favorites.slice(0, 4);
  const teams = [...new Set(all.flatMap((item) => item.teams))].slice(0, 40);
  if (team !== 'any' && !favs.some((t) => t.id === team) && !teams.includes(team)) teams.unshift(team);
  const feedsOn = feeds.filter((feed) => feed.enabled).length;
  const filtered = sport !== 'all' || chip !== 'all' || team !== 'any';
  const stories = page?.counts.stories ?? items.length;
  const feedsOnCount = page?.counts.feedsOn ?? feedsOn;
  const mine = page?.counts.forYourTeams ?? items.filter((item) => item.yourTeam).length;
  const failing = page?.failing ?? 0;

  let empty: string | null = null;
  if (feeds.length > 0 && feedsOn === 0) empty = 'All feeds are off. Turn one on in Manage feeds.';
  else if (page == null) empty = 'Getting headlines…';
  else if (items.length === 0) empty = filtered ? 'No stories match.' : 'No stories yet.';

  return (
    <div className="m-page-in m-news">
      <PageHead kicker="NEWS" title="News" id="m-news-t" />
      <p className="m-news-counts">
        <span>
          <b>{stories}</b> {stories === 1 ? 'story' : 'stories'}
        </span>
        <span>
          <b>{feedsOnCount}</b> {feedsOnCount === 1 ? 'feed' : 'feeds'} on
        </span>
        <span>
          <b>{mine}</b> for your teams
        </span>
      </p>
      <div className="m-news-bar">
        <p>{updated ? `Updated ${updated}` : 'Updated just now'}</p>
        <button
          type="button"
          className="m-btn sm ghost"
          aria-haspopup="dialog"
          onClick={() => setStatusOpen(true)}
        >
          Feed status
        </button>
        <button type="button" className="m-btn sm" onClick={onFeeds}>
          Feeds
        </button>
      </div>
      {failing > 0 && (
        <p className="m-news-attn">
          <button type="button" onClick={onFeeds}>
            {failing} {failing === 1 ? 'feed needs attention' : 'feeds need attention'} ›
          </button>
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
              onClick={() => setFilters({ ...filters, sport: tab })}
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
              onClick={() => setFilters({ ...filters, chip: id })}
            >
              {label}
            </button>
          ))}
        </div>
        {(favs.length > 0 || teams.length > 0) && (
          <div className="m-news-chips m-news-teams" role="group" aria-label="Team">
            {favs.map((fav) => (
              <button
                key={`${fav.sport}:${fav.id}`}
                type="button"
                aria-pressed={team === fav.id}
                aria-label={fav.name || fav.abbr}
                onClick={() => setFilters({ ...filters, team: team === fav.id ? 'any' : fav.id })}
              >
                {fav.abbr}
              </button>
            ))}
            <select
              className="m-news-any"
              aria-label="Any team"
              value={favs.some((t) => t.id === team) ? 'any' : team}
              onChange={(e) => setFilters({ ...filters, team: e.target.value })}
            >
              <option value="any">Any team</option>
              {teams.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {page?.stale && (
        <p role="status" className="m-news-stale">
          Can't reach the feeds right now · showing what was saved {updated ?? 'earlier'}
        </p>
      )}
      {empty ? (
        <p role="status" className="m-news-empty">
          {empty}
          {empty.startsWith('No stories match') && (
            <button type="button" className="m-btn sm" onClick={() => setFilters(CLEAR)}>
              Clear filters
            </button>
          )}
          {empty.startsWith('All feeds are off') && (
            <button type="button" className="m-btn sm" onClick={onFeeds}>
              Manage feeds
            </button>
          )}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h2>{group.name}</h2>
            <ul className="m-news-list">
              {group.items.map((item) => (
                <li key={item.id}>
                  <PhoneCard
                    item={item}
                    now={now}
                    game={games.find((g) => g.id === item.gameId)}
                    onOpen={onOpen}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {canMore && items.length > 0 && !empty && (
        <button type="button" className="m-btn m-news-more" onClick={more}>
          Show more
        </button>
      )}
      {statusOpen && (
        <Sheet id="m-feedstat" title="Your feeds" kicker="News" onClose={() => setStatusOpen(false)}>
          <ul className="m-feedstat" role="list">
            {statuses.map((feed) => (
              <li key={feed.id} className={`nf-aside-${feed.state}`}>
                <span className={`nf-dot nf-dot-${feed.state}`} aria-hidden="true" />
                <span className="nf-fn">
                  <b>{feed.label}</b>
                  <small>{feedStatusShort(feed, now)}</small>
                </span>
              </li>
            ))}
          </ul>
          <p className="m-sub">Stories open as a summary first. "Open article" goes to your browser.</p>
          <button
            type="button"
            className="m-btn m-cta-full"
            onClick={() => {
              setStatusOpen(false);
              onFeeds();
            }}
          >
            Manage feeds
          </button>
        </Sheet>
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
