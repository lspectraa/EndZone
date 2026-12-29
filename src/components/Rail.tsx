import type { KeyboardEvent, ReactNode } from 'react';
import { matchup } from '../lib/format';
import { MOMENTS_SHOWN, MOMENTS_TEXT, NO_MOMENTS } from '../lib/moments';
import { directorLine, reasonFamily } from '../lib/reasons';
import { leagueMatchup } from '../lib/sportTabs';
import type {
  BreakState,
  GameStatus,
  GameView,
  Moment,
  NewsCard,
  Sport,
  TileScore,
  TileView,
} from '../types';
import { steady } from '../lib/steady';
import { MomentList, type MomentActions } from './moments/MomentList';
import { HeadlineRows } from './news/HeadlineRows';

const Headlines = steady(HeadlineRows);

interface Props {
  now: number;
  /** Every tile's director row, best first (the snapshot's `scores`), including the score. */
  scores: TileScore[];
  featured: number | null;
  lookahead?: boolean;
  news: NewsCard[];
  tiles: TileView[];
  games: GameView[];
  /** The followed Recommended today list, first in the panel (ez-031). Multiview only. */
  list?: ReactNode;
  /** Today's big plays (ez-056). The panel has the newest few and opens the rest. */
  moments?: readonly Moment[];
  momentActions?: MomentActions | null;
  onMoments?: () => void;
  /** The day is over, and its summary is above the whole list (ez-065). */
  daySummary?: boolean;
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

/** "NCAA Football · TEX–LSU": the league name, then the matchup. */
function rowTitle(game: GameView | undefined, fallback: string): string {
  return game ? leagueMatchup(game) : fallback;
}

/** FeatureScore as the panel shows it: one decimal, matching the snapshot's 0.1 rounding. */
function scoreLabel(n: number): string {
  return n.toFixed(1);
}

/** The Director's scores have four colours, best first. Every row after the third has the last one. */
const SCORE_STEPS = 4;

/** Right rail: the followed list, open tiles, the director list, the latest moments, and headlines. */
export function Rail({
  now,
  scores,
  featured,
  lookahead = true,
  news,
  tiles,
  games,
  list,
  moments = NO_MOMENTS,
  momentActions = null,
  onMoments,
  daySummary = false,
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
  /** Up from the first stream goes to the followed list above it. A tile beside it can be nearer. */
  const upToList = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowUp' || !(e.target instanceof Element && e.target.closest('li:first-child'))) return;
    const panel = e.currentTarget.closest('.rail');
    const to = panel?.querySelector<HTMLElement>('.rail-list button');
    if (!panel || !to) return;
    e.preventDefault();
    to.focus();
    panel.scrollTop = 0;
  };
  return (
    <aside className="rail" aria-label="Director and news">
      {list}
      <section
        className="rail-streams"
        data-card-tone="primary"
        aria-labelledby="streams-h"
        onKeyDown={upToList}
      >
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
                <li
                  key={t.index}
                  className={`rtile${paused(status) ? ' is-paused' : ''}${t.index === featured ? ' pgm' : ''}`}
                >
                  <span className="rtile-n">{t.index + 1}</span>
                  <span className="rtile-name">{rowTitle(game, title)}</span>
                  <span className="rtile-status">{status}</span>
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
        {/* Director scores stay in this panel. Do not remove them again. */}
        <ol className="dl-list">
          {scores.map((r, i) => {
            const game = games.find((g) => g.id === r.gameId);
            const clock = game?.status === 'in_progress' ? game.clockLabel : null;
            const why = directorLine(r, clock);
            const title = rowTitle(game, r.matchup);
            const label = scoreLabel(r.score);
            return (
              <li
                key={r.tile}
                data-step={Math.min(i + 1, SCORE_STEPS)}
                className={`dl r-${reasonFamily(r.reason)}${r.tile === featured ? ' on' : ''}${
                  r.excluded ? ' ex' : ''
                }`}
                aria-label={`${i + 1}. ${title}: ${why}, score ${label}${
                  r.tile === featured ? ', featured' : ''
                }`}
              >
                <span className="dl-rank">{i + 1}</span>
                <span className="dl-body">
                  <span className="dl-n">{title}</span>
                  <span className="dl-bar" aria-hidden="true">
                    <i style={{ width: `${(100 * Math.max(0, r.score)) / top}%` }} />
                  </span>
                  <span className="dl-why">{why}</span>
                </span>
                <span className="dl-v">{label}</span>
              </li>
            );
          })}
        </ol>
        <p className="rules">
          Ranked by what is happening now{lookahead ? ' · looks ahead of delayed streams' : ''} · breaks never
          featured
        </p>
      </section>
      {momentActions && (
        <section className="mo-rail" aria-labelledby="mo-h">
          <h2 id="mo-h">
            <b>{MOMENTS_TEXT.title}</b> <span>{moments.length > 0 ? 'newest first' : 'none yet'}</span>
          </h2>
          {moments.length > 0 ? (
            <MomentList moments={moments} limit={MOMENTS_SHOWN.rail} actions={momentActions} />
          ) : (
            <p className="rules">{MOMENTS_TEXT.emptyShort}</p>
          )}
          {moments.length > 0 || daySummary ? (
            <button type="button" className="btn mo-all" onClick={onMoments}>
              {daySummary ? MOMENTS_TEXT.allAndSummary : MOMENTS_TEXT.all}
            </button>
          ) : null}
        </section>
      )}
      <section className="news-sec" aria-labelledby="news-h">
        <h2 id="news-h">
          <b>News</b> <span>headlines</span>
        </h2>
        {news.length === 0 ? (
          <p className="rules">Add RSS feeds in Settings to see headlines here.</p>
        ) : (
          <Headlines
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
