import { matchup } from '../lib/format';
import { formula, reasonFamily } from '../lib/reasons';
import type { BreakState, GameStatus, GameView, NewsItem, TileScore, TileView } from '../types';

interface Props {
  now: number;
  /** Every tile's FeatureScore, best first (the snapshot's `scores`). */
  scores: TileScore[];
  featured: number | null;
  /** Hysteresis: a challenger needs stickiness + margin more than the featured game. */
  stickiness: number;
  margin: number;
  /** Score multiplier for a highlight or replay. */
  highlightDiscount: number;
  lookahead: boolean;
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

/** Markers after the reason: what kind of picture, and why the score is what it is. */
function markers(r: TileScore): string[] {
  const m: string[] = [];
  if (r.content === 'highlight_or_replay') m.push('Highlight');
  if (r.anticipation) m.push('Coming up');
  if (r.garbage) m.push('Garbage time');
  return m;
}

function fmt(n: number): string {
  return String(Number(n.toFixed(2)));
}

function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

/** Right rail: open tiles, the director list, and news headlines (link-out only). */
export function Rail({
  now,
  scores,
  featured,
  stickiness,
  margin,
  highlightDiscount,
  lookahead,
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
  // Scores are unbounded (playoff and sport multipliers), so bars scale to the top score.
  const top = Math.max(100, ...scores.map((r) => (r.excluded ? 0 : r.score)));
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
          <b>Director</b> <span>feature score now</span>
        </h2>
        <ol className="dl-list">
          {scores.map((r) => {
            const label = r.excluded
              ? r.breakState === 'live'
                ? 'off'
                : 'break'
              : String(Math.round(r.score));
            const tags = r.excluded ? [] : markers(r);
            return (
              <li
                key={r.tile}
                className={`dl r-${reasonFamily(r.reason)}${r.tile === featured ? ' on' : ''}${
                  r.excluded ? ' ex' : ''
                }`}
                title={r.excluded ? undefined : formula(r.breakdown, r.content)}
                aria-label={`${r.matchup}: ${
                  r.excluded ? 'excluded, ' + label : `feature score ${label}, ${r.reasonText}`
                }${tags.length ? ', ' + tags.join(', ').toLowerCase() : ''}${
                  r.tile === featured ? ', featured' : ''
                }`}
              >
                <span className="dl-n">{r.matchup}</span>
                <span className="dl-bar" aria-hidden="true">
                  <i style={{ width: `${r.excluded ? 0 : (100 * Math.max(0, r.score)) / top}%` }} />
                </span>
                <span className="dl-v">{label}</span>
                {!r.excluded && (r.tile === featured || tags.length > 0) && (
                  <span className="dl-why" aria-hidden="true">
                    {r.reasonText}
                    {tags.map((t) => (
                      <span key={t} className="dl-tag">
                        {t}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <p
          className="rules"
          title={`Stickiness ${fmt(stickiness)} + margin ${fmt(margin)}. Hover a row for its score.`}
        >
          A cut needs +{fmt(stickiness + margin)} · highlights ×{fmt(highlightDiscount)}
          {lookahead ? ' · looks ahead' : ''} · breaks never featured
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
