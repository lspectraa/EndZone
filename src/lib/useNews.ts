import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Bridge } from '../bridge';
import type { FeedStatusView, NewsFeedPref, NewsPage, NewsQuery, NewsView } from '../types';
import { afterCursor } from './newsFormat';

/** Stories per News page request; a full page means "Show more" can ask for older ones. */
export const NEWS_PAGE_SIZE = 60;

export interface PagedNews {
  /** The latest answer (the first page, or the older page last asked for). */
  page: NewsPage | null;
  /** Every story loaded so far, newest first: the first page, then the older pages. */
  all: NewsView[];
  /** The last page was full, so older stories may exist. */
  canMore: boolean;
  /** Ask for the stories older than the last one loaded. */
  more: () => void;
  /** Why the last read failed; null once one has worked. The stories already read stay. */
  error: string | null;
  /** Read again after an error. */
  retry: () => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The News page's stories with "Show more" paging, shared by the desktop and the phone. Only a
 * filter change starts over: the query without its cursor, or `resetKey` for filters the page
 * applies itself. A new revision refetches in place, so older pages already open stay put while
 * feeds are checked.
 */
export function usePagedNews(
  bridge: Bridge,
  filters: Omit<NewsQuery, 'before' | 'beforeId' | 'limit' | 'ids'>,
  newsRev = 0,
  resetKey = '',
): PagedNews {
  const queryKey = JSON.stringify(filters);
  const filterKey = `${queryKey}|${resetKey}`;
  const [cursor, setCursor] = useState<NewsView | null>(null);
  const [older, setOlder] = useState<NewsView[]>([]);
  const [canMore, setCanMore] = useState(false);
  const [head, setHead] = useState<NewsView[]>([]);
  const query = useMemo(
    () => ({
      ...(JSON.parse(queryKey) as NewsQuery),
      limit: NEWS_PAGE_SIZE,
      before: cursor?.at ?? null,
      beforeId: cursor?.id ?? null,
    }),
    [cursor, queryKey],
  );
  const { page, error, retry } = useNewsPage(bridge, query, newsRev);

  useEffect(() => {
    setCursor(null);
    setOlder([]);
    setHead([]);
  }, [filterKey]);

  useEffect(() => {
    if (!page) return;
    setCanMore(page.items.length >= NEWS_PAGE_SIZE);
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

  const all = cursor == null ? (page?.items ?? head) : [...head, ...older];
  return {
    page,
    all,
    canMore,
    more: () => {
      const oldest = all[all.length - 1];
      if (oldest) setCursor(oldest);
      // The same cursor again reads nothing by itself.
      if (error) retry();
    },
    error,
    retry,
  };
}

/** Headlines for the News page. Refetches when the query or the snapshot news revision changes. */
export function useNewsPage(
  bridge: Bridge,
  query: NewsQuery,
  newsRev = 0,
): { page: NewsPage | null; error: string | null; retry: () => void } {
  const key = JSON.stringify(query);
  const [page, setPage] = useState<NewsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void bridge.getNews(JSON.parse(key) as NewsQuery).then(
      (next) => {
        if (!live) return;
        setPage(next);
        setError(null);
      },
      (e: unknown) => {
        if (live) setError(errText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [bridge, key, newsRev, tries]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return { page, error, retry };
}

/**
 * One stored headline for the summary card. `item` is null until the bridge answers; `problem` says
 * why it stays that way: the read failed, or the story has left the store with its feed.
 */
export function useNewsItem(bridge: Bridge, id: string): { item: NewsView | null; problem: string | null } {
  const [item, setItem] = useState<NewsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setProblem(null);
    void bridge.getNews({ ids: [id], limit: 1 }).then(
      (page) => {
        if (!live) return;
        const found = page.items.find((row) => row.id === id) ?? page.items[0] ?? null;
        setItem(found);
        if (!found) setProblem('This story is no longer in your feeds.');
      },
      (e: unknown) => {
        if (live) setProblem(errText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [bridge, id]);
  return { item, problem };
}

/**
 * Each feed's status row. Refetches when the feed list changes and when the snapshot news
 * revision moves (a check started, a feed answered, a 304, a failure).
 */
export function useFeedStatuses(bridge: Bridge, feeds: NewsFeedPref[] | null, newsRev = 0): FeedStatusView[] {
  const [rows, setRows] = useState<FeedStatusView[]>([]);
  useEffect(() => {
    let live = true;
    void bridge
      .getFeeds()
      .then((next) => {
        if (live) setRows(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bridge, feeds, newsRev]);
  return rows;
}
