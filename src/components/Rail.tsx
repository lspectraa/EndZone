import { matchup } from '../lib/format';
import type { BreakState, GameStatus, GameView, NewsItem, TileScore, TileView } from '../types';

interface Props {
  now: number;
  leverage: TileScore[];
  featured: number | null;
  minDwellS: number;
  redZoneLock: boolean;
  news: NewsItem[];
  tiles: TileView[];
  games: GameView[];
  onShow: (tile: number) => void;
  onRemove: (tile: number) => void;
  onOpen: (url: string) => void;
}

function statusLabel(state: BreakState, gameStatus: GameStatus | undefined, halftime: boolean): string {
  switch (gameStatus) {
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      return 'Intermission';
    case 'delayed':
      return 'Delayed';
    case 'final':
      return 'Final';
    case 'in_progress':
    case 'scheduled':
    case 'postponed':
    case undefined:
      if (halftime) return 'Halftime';
      break;
    default: {
      const never: never = gameStatus;
      return never;
    }
  }
  switch (state) {
    case 'live':
      return 'Live';
    case 'likely_break':
      return 'Likely break';
    case 'break':
      return 'Break';
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      return 'Intermission';
    case 'delay':
      return 'Delayed';
    case 'final':
      return 'Final';
    default: {
      const never: never = state;
      return never;
    }
  }
}

function paused(label: string): boolean {
  return label !== 'Live';
}

function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

/** Right rail: open tiles, the director list, and news headlines (link-out only). */
export function Rail({
  now,
  leverage,
  featured,
  minDwellS,
  redZoneLock,
  news,
  tiles,
  games,
  onShow,
  onRemove,
  onOpen,
}: Props) {
  const open = tiles
    .filter((t) => t.source)
    .slice()
    .sort((a, b) => a.index - b.index);
  return (
    <aside className="rail" aria-label="Director and news">
      <section className="rail-streams" aria-labelledby="streams-h">
        <h2 id="streams-h">
          <b>On the grid</b> <span>{open.length === 0 ? 'none' : `${open.length} open`}</span>
        </h2>
        {open.length === 0 ? (
          <p className="rules">No streams on the grid.</p>
        ) : (
          <ol>
            {open.map((t) => {
              const game = games.find((g) => g.id === t.gameId);
              const title = game ? matchup(game) : (t.source?.label ?? 'Stream');
              const status = statusLabel(t.brk.state, game?.status, t.brk.halftime || false);
              return (
                <li key={t.index} className={`rtile${paused(status) ? ' is-paused' : ''}`}>
                  <div className="rtile-top">
                    <span className="rtile-name">
                      <span className="rtile-n">{t.index + 1}</span> {title}
                    </span>
                    <span className="rtile-status">{status}</span>
                  </div>
                  <span className="rtile-src">{t.source?.label}</span>
                  <div className="rtile-actions">
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Show ${title}`}
                      onClick={() => onShow(t.index)}
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      aria-label={`Remove ${title}`}
                      onClick={() => onRemove(t.index)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      <section aria-labelledby="dir-h">
        <h2 id="dir-h">
          <b>Director</b> <span>leverage now</span>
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
          <b>News</b> <span>headlines link out</span>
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
