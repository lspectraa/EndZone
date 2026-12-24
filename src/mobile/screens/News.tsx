import { useState } from 'react';
import type { Bridge } from '../../bridge';
import type { FavoriteTeam } from '../../lib/favorites';
import { sportLabel } from '../../lib/format';
import { ageFrom, dayGroup, type DayGroup } from '../../lib/newsFormat';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import { teamText, useNewsArt } from '../../lib/newsArtStore';
import type { SportTab } from '../../lib/sportTabs';
import { usePagedNews } from '../../lib/useNews';
import { listLooks } from '../../lib/thumb/looks';
import { PHONE_CARD_THUMB } from '../../lib/thumb/newsSizes';
import type { GameView, NewsFeedPref, NewsView, Sport } from '../../types';
import { NewsThumb } from '../../components/news/NewsThumb';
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
 * "Show more", and Feed status (the desktop's YOUR FEEDS aside, as a sheet).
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
  onFeedStatus,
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
  /** Opens the feed status sheet (MobileApp draws it above the nav, like the story sheet). */
  onFeedStatus?: () => void;
}) {
  const [own, setOwn] = useState<PhoneNewsFilters>(CLEAR);
  const filters = controlled ?? own;
  const setFilters = (next: PhoneNewsFilters) => {
    setOwn(next);
    onFilters?.(next);
  };
  const { sport, chip, team } = filters;
  const { page, all, canMore, more, error, retry } = usePagedNews(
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
  // One list in reading order (ez-012 §8): no card shares a look with the card above it.
  const order = groups.flatMap((group) => group.items);
  const picked = listLooks(order.map((item) => item.id));
  const looks = new Map(order.map((item, i) => [item.id, picked[i]]));
  const favs = favorites.slice(0, 4);
  // Team id → its name. A team the app can't name is left out: with live scores its id is a number.
  const art = useNewsArt();
  const named = new Map<string, string>();
  for (const item of all) {
    for (const id of item.teams) {
      const name = named.has(id) ? null : teamText(art, id, item.sport);
      if (name) named.set(id, name);
    }
  }
  const teams = [...named].slice(0, 40);
  if (team !== 'any' && !favs.some((t) => t.id === team) && !teams.some(([id]) => id === team))
    teams.unshift([team, named.get(team) ?? teamText(art, team, null) ?? team]);
  const feedsOn = feeds.filter((feed) => feed.enabled).length;
  const filtered = sport !== 'all' || chip !== 'all' || team !== 'any';
  const stories = page?.counts.stories ?? items.length;
  const feedsOnCount = page?.counts.feedsOn ?? feedsOn;
  const mine = page?.counts.forYourTeams ?? items.filter((item) => item.yourTeam).length;
  const failing = page?.failing ?? 0;

  let empty: string | null = null;
  if (feeds.length > 0 && feedsOn === 0) empty = 'All feeds are off. Turn one on in Manage feeds.';
  else if (error) empty = null;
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
        <p>{updated ? `Updated ${updated}` : ''}</p>
        <button type="button" className="m-btn sm ghost" aria-haspopup="dialog" onClick={onFeedStatus}>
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
              {teams.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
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
      {error && (
        <p role="status" className="m-news-empty">
          Can't read the headlines. {error}
          <button type="button" className="m-btn sm" onClick={retry}>
            Try again
          </button>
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
                    look={looks.get(item.id)}
                    teams={item.teams.flatMap((id) => teamText(art, id, item.sport) ?? [])}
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
    </div>
  );
}

function PhoneCard({
  item,
  now,
  game,
  onOpen,
  look,
  teams,
}: {
  item: NewsView;
  now: number;
  game?: GameView;
  onOpen: (id: string) => void;
  look?: number;
  /** The names of the story's teams. */
  teams: string[];
}) {
  const onNow = item.onTile != null || game?.status === 'in_progress';
  const extra = item.alsoIn.length;
  return (
    <button type="button" className="m-ncard" onClick={() => onOpen(item.id)}>
      <NewsThumb story={item} width={PHONE_CARD_THUMB} look={look} className="m-ncard-t" />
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
          {teams.map((team) => (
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
