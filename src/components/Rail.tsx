import { matchup } from '../lib/format';
import { formula, reasonFamily } from '../lib/reasons';
import type { BreakState, GameStatus, GameView, NewsCard, Sport, TileScore, TileView } from '../types';
import { HeadlineRows } from './news/HeadlineRows';

interface Props {
  now: number;
  /** Every tile's FeatureScore, best first (the snapshot's `scores`). */
  scores: TileScore[];
  featured: number | null;
  /** Hysteresis: a challenger needs stickiness + margin more than the featured game. */
  stickiness?: number;
  margin?: number;
  /** Score multiplier for a highlight or replay. */
  highlightDiscount?: number;
  lookahead?: boolean;
  news: NewsCard[];
  tiles: TileView[];
  games: GameView[];
  onShow: (tile: number) => void;
  onRemove: (tile: number) => void;
  onOpen: (id: string) => void;
}

function statusLabel(
  state: BreakState,
  gameStatus: GameStatus | undefined,
  halftime: boolean,
  sport?: Sport,
): string {
  switch (gameStatus) {
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      // Soccer's only intermission is the pause before extra time.
      return sport === 'soccer' ? 'Before extra time' : 'Intermission';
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

function fmt(n: number): string {
  return String(Number(n.toFixed(2)));
}

/** FeatureScore as the panel shows it: one decimal, matching the snapshot's 0.1 rounding. */
function scoreLabel(n: number): string {
  return n.toFixed(1);
}

/** Markers after the reason: what kind of picture, and why the score is what it is. */
function markers(r: TileScore): string[] {
  const m: string[] = [];
  if (r.content === 'highlight_or_replay') m.push('Highlight');
  if (r.anticipation) m.push('Coming up');
  if (r.garbage) m.push('Garbage time');
  return m;
}

/** Right rail: open tiles, the director list, and headlines that open a summary. */
export function Rail({
  now,
  scores,
  featured,
  stickiness = 10,
  margin = 12,
  highlightDiscount = 0.55,
  lookahead = true,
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
  const top = Math.max(100, ...scores.map((r) => r.score));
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
              const status = statusLabel(t.brk.state, game?.status, t.brk.halftime || false, game?.sport);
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
          {scores.map((r, i) => {
            const excludedLabel = r.breakState === 'live' ? 'Off' : 'Break';
            const tags = r.excluded ? [] : markers(r);
            const label = scoreLabel(r.score);
            const name = r.excluded
              ? `${r.matchup}: feature score ${label}, excluded, ${excludedLabel}`
              : `${r.matchup}: feature score ${label}, ${r.reasonText}${
                  tags.length ? ', ' + tags.join(', ').toLowerCase() : ''
                }${r.tile === featured ? ', featured' : ''}`;
            return (
              <li
                key={r.tile}
                className={`dl r-${reasonFamily(r.reason)}${r.tile === featured ? ' on' : ''}${
                  r.excluded ? ' ex' : ''
                }`}
                title={formula(r.breakdown, r.content)}
                aria-label={name}
              >
                <span className="dl-rank">{i + 1}</span>
                <span className="dl-body">
                  <span className="dl-n">{r.matchup}</span>
                  <span className="dl-bar" aria-hidden="true">
                    <i style={{ width: `${(100 * Math.max(0, r.score)) / top}%` }} />
                  </span>
                  <span className="dl-why">
                    {r.excluded ? (
                      excludedLabel
                    ) : (
                      <>
                        {r.reasonText}
                        {tags.map((t) => (
                          <span key={t} className="dl-tag">
                            {t}
                          </span>
                        ))}
                      </>
                    )}
                  </span>
                </span>
                <span className="dl-v">{label}</span>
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
          <b>News</b> <span>headlines</span>
        </h2>
        {news.length === 0 ? (
          <p className="rules">Add RSS feeds in Settings to see headlines here.</p>
        ) : (
          <HeadlineRows
            cards={news}
            count={12}
            variant="rail"
            now={now}
            onOpen={onOpen}
            onAll={() => undefined}
          />
        )}
      </section>
    </aside>
  );
}
