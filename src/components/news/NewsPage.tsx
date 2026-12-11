import { useEffect, useMemo, useState } from 'react';
import type { Bridge } from '../../bridge';
import type { FavoriteTeam } from '../../lib/favorites';
import { afterCursor, ageFrom, dayGroup, type DayGroup } from '../../lib/newsFormat';
import { useFeedStatuses, useNewsPage } from '../../lib/useNews';
import type { GameView, NewsFeedPref, NewsView, Sport } from '../../types';
import type { SportTab } from '../../lib/sportTabs';
import { Heading } from '../Heading';
import { FeedAside } from './FeedAside';
import { NewsCard } from './NewsCard';
import { NewsFilters, publisherOf, type NewsFilterState } from './NewsFilters';

interface Props {
  bridge: Bridge;
  now: number;
  newsRev?: number;
  filters: NewsFilterState;
  onFilters: (next: NewsFilterState) => void;
  feeds: NewsFeedPref[];
  favorites: FavoriteTeam[];
  games: GameView[];
  onOpen: (id: string) => void;
  onManage: (feedId?: string) => void;
}

const GROUPS: DayGroup[] = ['Today', 'Yesterday', 'Earlier'];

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

function matches(item: NewsView, filters: NewsFilterState): boolean {
  const sport = sportOf(filters.sport);
  if (sport && item.sport !== sport) return false;
  if (filters.source === 'user' && item.builtin) return false;
  if (filters.source.startsWith('builtin:')) {
    const name = filters.source.slice('builtin:'.length);
    if (!item.builtin || publisherOf(item.source) !== name) return false;
  }
  if (filters.team === 'mine' && !item.yourTeam) return false;
  if (filters.team !== 'any' && filters.team !== 'mine' && !item.teams.includes(filters.team)) return false;
  return true;
}

/** The News screen: counts, filters, day groups, and the feed list. */
export function NewsPage({
  bridge,
  now,
  newsRev = 0,
  filters,
  onFilters,
  feeds,
  favorites,
  games,
  onOpen,
  onManage,
}: Props) {
  const filterKey = `${filters.sport}|${filters.source}|${filters.team}`;
  const [cursor, setCursor] = useState<NewsView | null>(null);
  const [older, setOlder] = useState<NewsView[]>([]);
  const [canMore, setCanMore] = useState(false);
  const [head, setHead] = useState<NewsView[]>([]);
  const query = useMemo(
    () => ({
      limit: 60,
      before: cursor?.at ?? null,
      beforeId: cursor?.id ?? null,
      sport: sportOf(filters.sport),
      source: filters.source === 'user' ? 'user' : null,
      myTeams: filters.team === 'mine',
      team: filters.team !== 'any' && filters.team !== 'mine' ? filters.team : null,
    }),
    [cursor, filters],
  );
  const page = useNewsPage(bridge, query, newsRev);

  // Only a filter change starts over. A new revision refetches in place, so "Show older"
  // pages already open stay put while feeds are checked.
  useEffect(() => {
    setCursor(null);
    setOlder([]);
    setHead([]);
  }, [filterKey]);

  useEffect(() => {
    if (!page) return;
    setCanMore(page.items.length >= 60);
    if (cursor == null) {
      setHead(page.items);
      return;
    }
    // Ignore the page that was already on screen; its stories are not past the cursor.
    if (page.items.some((item) => !afterCursor(item, cursor.at, cursor.id))) return;
    setOlder((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
    });
  }, [page, cursor]);

  const statuses = useFeedStatuses(bridge, feeds, newsRev);

  const all = cursor == null ? (page?.items ?? head) : [...head, ...older];
  const visible = all.filter((item) => matches(item, filters));
  const feedsOn = feeds.filter((feed) => feed.enabled).length;
  const filtered = filters.sport !== 'all' || filters.source !== 'all' || filters.team !== 'any';
  const grouped = GROUPS.map((name) => ({
    name,
    items: visible.filter((item) => dayGroup(now, item.at) === name),
  })).filter((group) => group.items.length > 0);

  let empty: string | null = null;
  if (feeds.length > 0 && feedsOn === 0) empty = 'All feeds are off. Turn one on in Manage feeds.';
  else if (page == null) empty = 'Getting headlines…';
  else if (visible.length === 0 && filtered) empty = 'No stories match.';

  const updated = page?.updatedAt != null ? ageFrom(now, page.updatedAt) : null;
  const stories = page?.counts.stories ?? visible.length;
  const feedsOnCount = page?.counts.feedsOn ?? feedsOn;
  const mine = page?.counts.forYourTeams ?? visible.filter((item) => item.yourTeam).length;
  const failing = page?.failing ?? 0;

  return (
    <main className="news-page" aria-labelledby="news-page-title">
      <div className="news-main">
        <header className="news-page-h">
          <Heading
            as="h1"
            id="news-page-title"
            lines={['News']}
            label="News"
            tone="amber"
            run={0}
            kicker={{
              label: 'News',
              stat: `${stories} ${stories === 1 ? 'story' : 'stories'}`,
              decorative: true,
            }}
          />
          <p className="news-counts">
            <span>
              <b>{stories}</b> {stories === 1 ? 'story' : 'stories'}
            </span>{' '}
            <span>
              <b>{feedsOnCount}</b> {feedsOnCount === 1 ? 'feed' : 'feeds'} on
            </span>{' '}
            <span>
              <b>{mine}</b> for your teams
            </span>
          </p>
          <p className="news-upd">
            {updated ? `Updated ${updated}` : ''}
            {failing > 0 && (
              <>
                {updated ? ' · ' : ''}
                <button type="button" className="news-attn" onClick={() => onManage()}>
                  {failing} {failing === 1 ? 'feed needs attention' : 'feeds need attention'}
                </button>
              </>
            )}
          </p>
          <button type="button" className="fbtn pri sm news-manage" onClick={() => onManage()}>
            Manage feeds
          </button>
        </header>
        <NewsFilters value={filters} onChange={onFilters} items={all} feeds={feeds} favorites={favorites} />
        {page?.stale && (
          <p role="status" className="news-stale">
            Can't reach the feeds right now · showing what was saved {updated ?? 'earlier'}
          </p>
        )}
        {empty ? (
          <p role="status" className="news-empty">
            {empty}
            {empty.startsWith('No stories') && (
              <>
                {' '}
                <button
                  type="button"
                  className="news-attn"
                  onClick={() => onFilters({ sport: 'all', source: 'all', team: 'any' })}
                >
                  Clear filters
                </button>
              </>
            )}
          </p>
        ) : (
          grouped.map((group) => (
            <section key={group.name} aria-labelledby={`day-${group.name}`}>
              <h2 id={`day-${group.name}`} className="news-day">
                {group.name}
                <span className="news-day-n" aria-hidden="true">
                  {group.items.length}
                </span>
              </h2>
              <ul className="nc-list" role="list">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <NewsCard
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
        {canMore && visible.length > 0 && (
          <button
            type="button"
            className="fbtn sm news-more"
            onClick={() => {
              const oldest = all[all.length - 1];
              if (oldest) setCursor(oldest);
            }}
          >
            Show more
          </button>
        )}
      </div>
      <FeedAside feeds={statuses} now={now} onManage={() => onManage()} />
    </main>
  );
}
