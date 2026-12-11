import type { Bridge } from '../../bridge';
import { ageFrom } from '../../lib/newsFormat';
import { useNewsPage } from '../../lib/useNews';

interface Props {
  bridge: Bridge;
  now: number;
  newsRev?: number;
  onOpen: (id: string) => void;
}

/** News screen shell: a heading and a newest-first list. Filters arrive with the full page. */
export function NewsPage({ bridge, now, newsRev = 0, onOpen }: Props) {
  const page = useNewsPage(bridge, { limit: 30 }, newsRev);
  const items = [...(page?.items ?? [])].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  return (
    <main className="news-page" aria-labelledby="news-page-title">
      <header className="news-page-h">
        <h1 id="news-page-title">News</h1>
        <p>Headlines from your feeds. Opening one shows the summary, then the article in your browser.</p>
      </header>
      {page == null ? (
        <p role="status">Loading headlines</p>
      ) : items.length === 0 ? (
        <p>No headlines yet.</p>
      ) : (
        <ul className="news-list" role="list">
          {items.map((item) => {
            const age = ageFrom(now, item.at);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className="news-row"
                  aria-label={`${item.source}, ${age}: ${item.headline}. Opens summary`}
                  onClick={() => onOpen(item.id)}
                >
                  <span className="news-row-meta">
                    {item.source} · {age}
                  </span>
                  <span className="news-row-h">{item.headline}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
