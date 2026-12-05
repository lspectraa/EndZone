import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import {
  arrangeOrder,
  autoBoard,
  autoLayout,
  layoutFor,
  layoutGeometry,
  layoutInfo,
  swapInOrder,
  type NamedLayout,
  type Rect,
} from '../lib/slots';
import type { Quality } from '../lib/multiview';
import { Heading } from './Heading';
import { SwapPicker, type SwapChoice } from './SwapPicker';
import { TeamLogo } from './TeamLogo';
import { Tile, type TileActions } from './Tile';

export interface SwapRequest {
  tile: number;
  liveOnly: boolean;
  anchor: DOMRect | null;
}

interface Props extends TileActions {
  tiles: TileView[];
  games: GameView[];
  featured: number | null;
  caption: CaptionT | null;
  dwell: DwellView | null;
  reducedMotion: boolean;
  useMpvForTuners: boolean;
  /** Settings → Timing → Commercial check: how often a decoded tile's picture is sampled (ms). */
  breakCheckMs?: number;
  spoilerFree?: boolean;
  /** The named layout on screen. With Auto, the stage sizes it from who is actually on. */
  layout?: NamedLayout;
  /** Auto hides intermissions and shrinks while games are in commercial. A chosen layout does not. */
  layoutAuto?: boolean;
  now?: number;
  audioTile?: number | null;
  audioFollow?: boolean;
  masterVolume?: number;
  masterMuted?: boolean;
  quality?: Quality;
  captions?: boolean;
  popOut?: boolean;
  /** Which control surface is up, so the tiles' safe inset follows it. */
  controlsUp?: boolean;
  /** The control bar and strip, drawn over the bottom of the stage. */
  controls?: ReactNode;
  swap?: SwapRequest | null;
  onSwapClose?: () => void;
  /** Open a game that isn't on a tile; resolves to the tile it opened on. */
  /** `final`: from a final card, so the final it replaces is removed afterwards. */
  onOpenGame?: (gameId: string, replacing: number, final: boolean) => Promise<number | null>;
  /** Tiles on screen, slot order (for keys and the dock). */
  onVisible?: (visible: number[]) => void;
}

/** Stage size used before the first measurement (and in tests without ResizeObserver). */
const FALLBACK = { w: 1416, h: 700 };
const GAP = 8;

function useAreaSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientWidth > 0 && el.clientHeight > 0) setSize({ w: el.clientWidth, h: el.clientHeight });
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) =>
      es.forEach((e) => {
        if (e.contentRect.width > 0) setSize({ w: e.contentRect.width, h: e.contentRect.height });
      }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

const live = (t: TileView | undefined) => t?.brk.state === 'live' || t?.brk.state === 'likely_break';
const offTag = (st: TileView['brk']['state']) =>
  st === 'break' || st === 'halftime' || st === 'intermission' || st === 'delay';

export function Stage(p: Props) {
  const area = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const order = useRef<number[]>([]);
  const lastFeatured = useRef<number | null>(null);
  const pending = useRef<{ tile: number; at: number } | null>(null);
  const [, bump] = useState(0);
  const [safe, setSafe] = useState<Record<number, number>>({});
  const measured = useAreaSize(area);
  const box = measured ?? FALLBACK;

  const indices = p.tiles.map((t) => t.index).sort((a, b) => a - b);
  const watched = p.tiles.filter((t) => t.source).length;
  const useAuto = p.layoutAuto ?? p.layout == null;
  const board = useAuto ? autoBoard(p.tiles, p.featured, order.current) : null;
  const layout: NamedLayout = board?.layout ?? p.layout ?? autoLayout(watched);
  const info = layoutInfo(layout);
  const prevFeatured = lastFeatured.current;
  let next = board?.order ?? arrangeOrder(order.current, indices, p.featured, prevFeatured, layout);
  const placing = pending.current;
  if (placing && next.includes(placing.tile)) {
    next = swapInOrder(next, placing.at, placing.tile);
    pending.current = null;
  }
  order.current = next;
  const switched = prevFeatured != null && p.featured != null && prevFeatured !== p.featured;
  useEffect(() => {
    lastFeatured.current = p.featured;
  });

  const { rects, bench } = layoutGeometry(layout, box.w, box.h, GAP);
  const visible = next.slice(0, info.tiles);
  const slotOf = new Map(next.map((i, k) => [i, k]));
  const byIndex = new Map(p.tiles.map((t) => [t.index, t]));
  const gameOf = (t: TileView | undefined) => (t ? p.games.find((g) => g.id === t.gameId) : undefined);

  const visibleKey = visible.join(',');
  const onVisible = p.onVisible;
  useEffect(() => {
    onVisible?.(visibleKey ? visibleKey.split(',').map(Number) : []);
  }, [visibleKey, onVisible]);

  // The tiles' safe inset follows whichever control surface is showing (bar + handle, or strip).
  const rectKey = rects.map((r) => `${r.x | 0},${r.y | 0},${r.w | 0},${r.h | 0}`).join(';');
  useLayoutEffect(() => {
    const m = main.current;
    const a = area.current;
    const surf = m?.querySelector<HTMLElement>('[data-up="true"]');
    if (!m || !a || !surf || !surf.offsetHeight) {
      setSafe((s) => (Object.keys(s).length ? {} : s));
      return;
    }
    const ar = a.getBoundingClientRect();
    const sr = surf.getBoundingClientRect();
    const handle = surf.classList.contains('dock') ? 28 : 0;
    const top = sr.top - handle;
    const out: Record<number, number> = {};
    visible.forEach((i, k) => {
      const r = rects[k];
      if (!r) return;
      const L = ar.left + r.x;
      const R = L + r.w;
      const B = ar.top + r.y + r.h;
      out[i] = B > top && R > sr.left && L < sr.right ? Math.round(B - top + 4) : 0;
    });
    setSafe((s) => (JSON.stringify(s) === JSON.stringify(out) ? s : out));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rectKey, visibleKey, p.controlsUp]);

  /** Best live game to offer "Listen to" on a break: the featured game, else the first live one on screen. */
  const listenFor = (i: number) => {
    const pick =
      [p.featured, ...visible, ...next].find((k) => k != null && k !== i && live(byIndex.get(k))) ?? null;
    if (pick == null) return null;
    const g = gameOf(byIndex.get(pick));
    return { tile: pick, label: g ? `${g.away.abbr}–${g.home.abbr}` : `Tile ${pick + 1}` };
  };

  const trade = (a: number, b: number) => {
    if (a === b) return;
    // A 1 + N layout keeps the featured tile in slot 0, so trading into it features the other.
    const first = order.current[0];
    if (!info.equal && (first === a || first === b)) {
      p.onFeature(first === a ? b : a);
      return;
    }
    order.current = swapInOrder(order.current, a, b);
    bump((n) => n + 1);
  };

  const pickSwap = (choice: SwapChoice) => {
    const req = p.swap;
    if (!req) return;
    p.onSwapClose?.();
    if (choice.tile != null) trade(req.tile, choice.tile);
    else if (choice.gameId && p.onOpenGame) {
      void p.onOpenGame(choice.gameId, req.tile, req.liveOnly).then((tile) => {
        if (tile == null) return;
        pending.current = { tile, at: req.tile };
        bump((n) => n + 1);
      });
    }
  };

  const tileProps = (t: TileView, slot: number) => ({
    tile: t,
    game: gameOf(t),
    caption: t.featured ? p.caption : null,
    dwell: t.featured ? p.dwell : null,
    captionDelayed: switched && !p.reducedMotion,
    useMpvForTuners: p.useMpvForTuners,
    breakCheckMs: p.breakCheckMs,
    spoilerFree: p.spoilerFree ?? false,
    offscreen: slot < 0,
    isMain: slot === 0 && !info.equal,
    now: p.now,
    audioTile: p.audioTile ?? null,
    audioFollow: p.audioFollow ?? true,
    masterVolume: p.masterVolume,
    masterMuted: p.masterMuted,
    quality: p.quality,
    captions: p.captions,
    popOut: p.popOut,
    safe: safe[t.index] ?? 0,
    listen: t.brk.muted ? listenFor(t.index) : null,
    onPin: p.onPin,
    onFeature: p.onFeature,
    onBack: p.onBack,
    onNotBreak: p.onNotBreak,
    onOpenProvider: p.onOpenProvider,
    onFocusTile: p.onFocusTile,
    onOpenSources: p.onOpenSources,
    onFrame: p.onFrame,
    onToggleMute: p.onToggleMute,
    onRemove: p.onRemove,
    onResetScorebug: p.onResetScorebug,
    onToggleCommercials: p.onToggleCommercials,
    onKeep: p.onKeep,
    onPlaybackFailed: p.onPlaybackFailed,
    onMakeMain: p.onMakeMain,
    onSwap: p.onSwap,
    onListen: p.onListen,
  });

  const place = (r: Rect | undefined): CSSProperties =>
    r ? { left: r.x, top: r.y, width: r.w, height: r.h } : { left: 0, top: 0, width: 0, height: 0 };
  const benchTiles = layout === 'two' ? next.slice(info.tiles) : [];
  const swapTile = p.swap ? byIndex.get(p.swap.tile) : undefined;
  const sf = p.spoilerFree ?? false;

  return (
    <main
      ref={main}
      id="stage"
      className={`stagew stage ${layoutFor(Math.max(1, Math.min(visible.length, 8))).countClass} l-${layout}`}
      data-layout={layout}
      aria-label="Multiview grid"
      tabIndex={-1}
    >
      <div className="stage-area" ref={area}>
        {p.tiles.map((t) => {
          const slot = slotOf.get(t.index) ?? -1;
          const onScreen = slot >= 0 && slot < info.tiles;
          const r = onScreen ? rects[slot] : rects[rects.length - 1];
          return (
            <Tile
              key={t.index}
              {...tileProps(t, onScreen ? slot : -1)}
              size={r ? { w: r.w, h: r.h } : null}
              style={place(r)}
            />
          );
        })}
        {useAuto && next.length === 0 && watched > 0 ? (
          <div className="tile empty" style={place(rects[0])} role="status">
            No game on · still listed in the panel
          </div>
        ) : p.tiles.length === 0 ? (
          <div className="tile empty" style={place(rects[0])}>
            Empty slot · press S to add a source
          </div>
        ) : (
          rects.slice(p.tiles.length).map((r, k) => (
            <div key={`empty-${k}`} className="tile empty" style={place(r)} aria-hidden="true">
              Empty slot · press S to add a source
            </div>
          ))
        )}
        {bench && benchTiles.length > 0 && (
          <section
            className="bench"
            style={{ left: bench.x, top: bench.y, width: bench.w }}
            aria-labelledby="bench-title"
          >
            <div className="bh">
              <div>
                <Heading
                  id="bench-title"
                  lines="Also live"
                  run={80}
                  kicker={{
                    label: 'Bench',
                    stat: `${benchTiles.length} more tiles · muted`,
                    decorative: true,
                  }}
                />
              </div>
              <p>Off-screen tiles keep their stream warm, so swapping in is instant.</p>
            </div>
            <div className="bcards">
              {benchTiles.slice(0, 4).map((i) => {
                const t = byIndex.get(i);
                const g = gameOf(t);
                if (!t) return null;
                const st = t.brk.state;
                const tag =
                  st === 'final'
                    ? 'Final'
                    : st === 'break'
                      ? t.brk.halftime
                        ? 'Half'
                        : 'Break'
                      : st === 'halftime'
                        ? 'Half'
                        : st === 'delay'
                          ? 'Delay'
                          : st === 'intermission'
                            ? 'Int'
                            : (g?.clockLabel ?? '');
                return (
                  <div
                    key={i}
                    className="bc"
                    style={g ? ({ ['--a' as string]: g.away.color } as CSSProperties) : undefined}
                  >
                    {g ? (
                      <div className="rows">
                        <span className={`ln${!sf && !g.scorePending && g.awayScore < g.homeScore ? ' trail' : ''}`}>
                          <TeamLogo team={g.away} size={24} />
                          {g.away.abbr}
                          <span data-spoiler="score">{sf || g.scorePending ? '–' : g.awayScore}</span>
                        </span>
                        <span className={`ln${!sf && !g.scorePending && g.homeScore < g.awayScore ? ' trail' : ''}`}>
                          <TeamLogo team={g.home} size={24} />
                          {g.home.abbr}
                          <span data-spoiler="score">{sf || g.scorePending ? '–' : g.homeScore}</span>
                        </span>
                      </div>
                    ) : (
                      <div className="rows">Tile {i + 1}</div>
                    )}
                    <span className={`tag sm ${offTag(st) ? 'paper' : st === 'final' ? 'ghost' : 'amber'}`}>
                      Tile {i + 1} · {tag}
                    </span>
                    <small>{t.source?.typeLabel ?? 'No source'}</small>
                    <button type="button" className="fbtn sm" onClick={() => trade(i, next[1] ?? i)}>
                      Swap in<span className="sr-only"> tile {i + 1}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
      {p.controls}
      {p.swap && swapTile && (
        <SwapPicker
          tile={swapTile}
          game={gameOf(swapTile)}
          tiles={p.tiles}
          games={p.games}
          visible={visible}
          liveOnly={p.swap.liveOnly}
          anchor={p.swap.anchor}
          spoilerFree={sf}
          onPick={pickSwap}
          onRemove={() => {
            const i = p.swap!.tile;
            p.onSwapClose?.();
            p.onRemove(i);
          }}
          onSources={p.onOpenSources}
          onClose={() => p.onSwapClose?.()}
        />
      )}
    </main>
  );
}
