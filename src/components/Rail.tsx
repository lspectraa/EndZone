import { matchup } from '../lib/format';
import { directorLine, reasonFamily } from '../lib/reasons';
import { sportTabLabel, tabFor } from '../lib/sportTabs';
import type { BreakState, GameStatus, GameView, NewsCard, Sport, TileScore, TileView } from '../types';
import { HeadlineRows } from './news/HeadlineRows';

interface Props {
  now: number;
  /** Every tile's director row, best first (the snapshot's `scores`). Only the order is shown. */
  scores: TileScore[];
  featured: number | null;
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

/** "CFB · TEX–LSU": the sport's short label, then the matchup. */
function rowTitle(game: GameView | undefined, fallback: string): string {
  return game ? `${sportTabLabel(tabFor(game))} · ${matchup(game)}` : fallback;
}

/** Right rail: open tiles, the director list, and headlines that open a summary. */
export function Rail({
  now,
  scores,
  featured,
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
                      <span className="rtile-n">{t.index + 1}</span> {rowTitle(game, title)}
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
          <b>Director</b> <span>next up, in order</span>
        </h2>
        {/* Order and reason only: no director score is shown anywhere (Blitz, 2026-12-15). */}
        <ol className="dl-list">
          {scores.map((r, i) => {
            const game = games.find((g) => g.id === r.gameId);
            const clock = game?.status === 'in_progress' ? game.clockLabel : null;
            const why = directorLine(r, clock);
            const title = rowTitle(game, r.matchup);
            return (
              <li
                key={r.tile}
                className={`dl r-${reasonFamily(r.reason)}${r.tile === featured ? ' on' : ''}${
                  r.excluded ? ' ex' : ''
                }`}
                aria-label={`${i + 1}. ${title}: ${why}${r.tile === featured ? ', featured' : ''}`}
              >
                <span className="dl-rank">{i + 1}</span>
                <span className="dl-body">
                  <span className="dl-n">{title}</span>
                  <span className="dl-why">{why}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="rules">
          Ranked by what is happening now{lookahead ? ' · looks ahead of delayed streams' : ''} · breaks never
          featured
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
