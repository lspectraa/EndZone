import type { NewsItem, TileScore } from '../types';

interface Props {
  now: number;
  leverage: TileScore[];
  featured: number | null;
  minDwellS: number;
  redZoneLock: boolean;
  news: NewsItem[];
  onOpen: (url: string) => void;
}

function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

/** Right rail: live director leverage list + news headlines (link-out only). */
export function Rail({ now, leverage, featured, minDwellS, redZoneLock, news, onOpen }: Props) {
  return (
    <aside className="rail" aria-label="Director and news">
      <section aria-labelledby="dir-h">
        <h2 id="dir-h">
          Director <span>leverage now</span>
        </h2>
        <ol className="dl-list">
          {leverage.map((r) => {
            const label = r.excluded
              ? r.breakState === 'live'
                ? 'off'
                : 'break'
              : String(Math.round(r.leverage));
            return (
              <li
                key={r.tile}
                className={`dl${r.tile === featured ? ' on' : ''}${r.excluded ? ' ex' : ''}`}
                aria-label={`${r.matchup}: ${r.excluded ? 'excluded, ' + label : 'leverage ' + label}${
                  r.tile === featured ? ', featured' : ''
                }`}
              >
                <span className="dl-n">{r.matchup}</span>
                <span className="dl-bar" aria-hidden="true">
                  <i style={{ width: `${r.excluded ? 0 : Math.min(100, r.leverage)}%` }} />
                </span>
                <span className="dl-v">{label}</span>
              </li>
            );
          })}
        </ol>
        <p className="rules">
          Min dwell {minDwellS} s{redZoneLock ? ' · red-zone lock' : ''} · tiles in break are never featured
        </p>
      </section>
      <section className="news-sec" aria-labelledby="news-h">
        <h2 id="news-h">
          News <span>headlines link out</span>
        </h2>
        {news.length === 0 ? (
          <p className="rules">Add RSS feeds in Settings to see headlines here.</p>
        ) : (
          <ol className="news">
            {news.map((n) => (
              <li key={n.id}>
                {n.url ? (
                  <button className="nolink" onClick={() => onOpen(n.url as string)}>
                    <span className="nh">{n.headline}</span>
                    <span className="nt">
                      {ago(now - n.at)} · {n.source}
                    </span>
                  </button>
                ) : (
                  <div className="nolink">
                    <span className="nh">{n.headline}</span>
                    <span className="nt">
                      {ago(now - n.at)} · {n.source}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </aside>
  );
}
