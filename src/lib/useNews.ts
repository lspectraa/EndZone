import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import type { FeedStatusView, NewsFeedPref, NewsPage, NewsQuery, NewsView } from '../types';

/** Headlines for the News page. Refetches when the query or the snapshot news revision changes. */
export function useNewsPage(bridge: Bridge, query: NewsQuery, newsRev = 0): NewsPage | null {
  const key = JSON.stringify(query);
  const [page, setPage] = useState<NewsPage | null>(null);
  useEffect(() => {
    let live = true;
    void bridge.getNews(JSON.parse(key) as NewsQuery).then((next) => {
      if (live) setPage(next);
    });
    return () => {
      live = false;
    };
  }, [bridge, key, newsRev]);
  return page;
}

/** One stored headline for the summary card. Null until the bridge answers. */
export function useNewsItem(bridge: Bridge, id: string): NewsView | null {
  const [item, setItem] = useState<NewsView | null>(null);
  useEffect(() => {
    let live = true;
    void bridge.getNews({ ids: [id], limit: 1 }).then((page) => {
      if (live) setItem(page.items.find((row) => row.id === id) ?? page.items[0] ?? null);
    });
    return () => {
      live = false;
    };
  }, [bridge, id]);
  return item;
}

/**
 * Each feed's status row. Refetches when the feed list changes and when the snapshot news
 * revision moves (a check started, a feed answered, a 304, a failure).
 */
export function useFeedStatuses(bridge: Bridge, feeds: NewsFeedPref[] | null, newsRev = 0): FeedStatusView[] {
  const [rows, setRows] = useState<FeedStatusView[]>([]);
  useEffect(() => {
    let live = true;
    void bridge.getFeeds().then((next) => {
      if (live) setRows(next);
    });
    return () => {
      live = false;
    };
  }, [bridge, feeds, newsRev]);
  return rows;
}
