import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { AutoStyle, Caption as CaptionT, DwellView, GameView, NewsCard, TileView } from '../types';
import {
  arrangeOrder,
  autoBoard,
  autoLayout,
  autoPresence,
  layoutFor,
  layoutGeometry,
  layoutInfo,
  swapInOrder,
  type NamedLayout,
  type Rect,
} from '../lib/slots';
import { planSpareRects } from '../lib/stageFill';
import { roomAround } from '../lib/scorebar';
import { tileSuspended } from '../lib/deck';
import { HeadlineFiller } from './news/HeadlineFiller';
import { NoGamesOn } from './NoGamesOn';
import { useNoGamesCause } from '../lib/useNoGamesCause';
import type { MultiviewState } from '../lib/multiviewState';
import type { Quality } from '../lib/multiview';
import { gameOff } from '../lib/format';
import { steady } from '../lib/steady';
import { SwapPicker, type SwapChoice } from './SwapPicker';
import { Tile, type TileActions } from './Tile';

/** A tile is drawn again when its own game, stream or place changes, not with every snapshot (ez-039). */
const GridTile = steady(Tile);

export interface SwapRequest {
  tile: number;
  liveOnly: boolean;
  anchor: DOMRect | null;
}

interface Props extends TileActions {
  tiles: TileView[];
  /** Tiles whose stream is being looked for because the user asked (ez-084). */
  finding?: ReadonlySet<number>;
  games: GameView[];
  featured: number | null;
  caption: CaptionT | null;
  dwell: DwellView | null;
  reducedMotion: boolean;
  useMpvForTuners: boolean;
  /** Settings → Timing → Commercial check: how often a decoded tile's picture is sampled (ms). */
  breakCheckMs?: number;
  /** The named layout on screen. With Auto, the stage sizes it from who is actually on. */
  layout?: NamedLayout;
  /** Auto hides intermissions and shrinks while games are in commercial. A chosen layout does not. */
  layoutAuto?: boolean;
  /** Auto's shape from the core (`snap.autoStyle`): equal grid or a main tile plus the rest. */
  autoStyle?: AutoStyle;
  /** Tiles that size Auto, after the layout wait (`snap.autoOn`). */
  autoOn?: number[];
  /** Steam Deck Game Mode: off-screen tiles, and every tile but the one you hear while the app is hidden, stop. */
  deck?: boolean;
  /** The app is not on screen (`document.visibilitychange`). */
  pageHidden?: boolean;
  /** Hidden or minimized: picture samples pause on every tile (ez-006). */
  away?: boolean;
  /** A system text engine reads the OCR bands (Settings `systemText`, ez-006). */
  systemText?: boolean;
  /** Goes up when streams should reconnect (after a suspend; `usePlaybackLife`). */
  epoch?: number;
  now?: number;
  audioTile?: number | null;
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
  /** Headlines for spare rectangles. A filler is not a tile: no digit key, no swap, no audio. */
  news?: NewsCard[];
  newsFill?: boolean;
  onOpenNews?: (id: string) => void;
  /** Empty multiview. Games and commercial-only boards leave this unset or set to another kind. */
  board?: MultiviewState;
  onHome?: () => void;
  /** The day is over: its summary, from the empty multiview (ez-065). */
  onDaySummary?: () => void;
}

const place = (r: Rect | undefined): CSSProperties =>
  r ? { left: r.x, top: r.y, width: r.w, height: r.h } : NOWHERE;

/** Stage size used before the first measurement (and in tests without ResizeObserver). */
const FALLBACK = { w: 1416, h: 700 };
const GAP = 8;
const NOWHERE: CSSProperties = { left: 0, top: 0, width: 0, height: 0 };

/** `shown`: the grid is drawn. It is not while no game is on, and is measured once it is back. */
function useAreaSize(ref: React.RefObject<HTMLElement | null>, shown: boolean) {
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
  }, [ref, shown]);
  return size;
}

export function Stage(p: Props) {
  const area = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const order = useRef<number[]>([]);
  const lastFeatured = useRef<number | null>(null);
  const pending = useRef<{ tile: number; at: number } | null>(null);
  const [, bump] = useState(0);
  const [safe, setSafe] = useState<Record<number, number>>({});
  /** Over the tiles: the scorebugs that are above or below their picture (ez-083). */
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const [stripHeight, setStripHeight] = useState(0);
  const measured = useAreaSize(area, p.board?.kind !== 'noGames');
  const box = measured ?? FALLBACK;
  const noGamesCause = useNoGamesCause(
    p.board?.kind === 'noGames',
    p.tiles.some((t) => t.closesAt != null),
  );

  const indices = p.tiles.map((t) => t.index).sort((a, b) => a - b);
  const watched = p.tiles.filter((t) => t.source).length;
  const useAuto = p.layoutAuto ?? p.layout == null;
  const board = useAuto ? autoBoard(p.tiles, p.featured, order.current, p.autoStyle, p.autoOn) : null;
  const layout: NamedLayout = board?.layout ?? p.layout ?? autoLayout(watched, p.autoStyle);
  const info = layoutInfo(layout);
  const prevFeatured = lastFeatured.current;
  let next = board?.order ?? arrangeOrder(order.current, indices, p.featured, prevFeatured, layout);
  const placing = pending.current;
  if (placing && next.includes(placing.tile)) {
    next = swapInOrder(next, placing.at, placing.tile);
    pending.current = null;
  }
  order.current = next;
  useEffect(() => {
    lastFeatured.current = p.featured;
  });

  const { rects, places } = useMemo(() => {
    const found = layoutGeometry(layout, box.w, box.h, GAP).rects;
    return { rects: found, places: found.map((r) => ({ size: { w: r.w, h: r.h }, style: place(r) })) };
  }, [layout, box.w, box.h]);
  // What each slot has above and below it. The strip's own line is never free, also while it is tucked
  // away: a scorebug there would move each time it comes back.
  const bars = useMemo(() => {
    if (!layer) return null;
    const zone = { x: 0, y: 0, w: box.w, h: box.h - stripHeight };
    return rects.map((at) => ({ at, layer, room: roomAround(at, rects, zone, GAP) }));
  }, [layer, rects, box.w, box.h, stripHeight]);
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
    const stageTop = m.getBoundingClientRect().top;
    const sr = surf.getBoundingClientRect();
    // The bar slides on a transform. Measure its resting place, or a hide animation
    // looks like it sits below the picture and the inset stays at zero.
    const handle = surf.classList.contains('dock') ? 28 : 0;
    const top = stageTop + surf.offsetTop - handle;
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

  useLayoutEffect(() => {
    setStripHeight(main.current?.querySelector<HTMLElement>('.strip')?.offsetHeight ?? 0);
  }, [rectKey, p.controlsUp, p.board?.kind]);

  const [tileDrag, setTileDrag] = useState<{ from: number; over: number | null } | null>(null);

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
    useMpvForTuners: p.useMpvForTuners,
    breakCheckMs: p.breakCheckMs,
    offscreen: slot < 0,
    suspended: tileSuspended({
      deck: p.deck === true,
      offscreen: slot < 0,
      pageHidden: p.pageHidden === true,
      audible: t.audible,
    }),
    epoch: p.epoch ?? 0,
    away: p.away === true,
    systemText: p.systemText,
    finding: p.finding?.has(t.index),
    isMain: slot === 0 && !info.equal,
    // Only a tile whose game is off shows a time that runs.
    now: gameOff(t.brk.state) ? p.now : undefined,
    audioTile: p.audioTile ?? null,
    masterVolume: p.masterVolume,
    masterMuted: p.masterMuted,
    quality: p.quality,
    captions: p.captions,
    popOut: p.popOut,
    safe: safe[t.index] ?? 0,
    // Off screen it waits where its tile does, so that both come from there.
    bar: bars?.[slot < 0 ? bars.length - 1 : slot] ?? null,
    controlsUp: p.controlsUp,
    // Side by side there is room above and below for the whole picture.
    pictureDefault: layout === 'two' ? ('fit' as const) : undefined,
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
    onFindAnother: p.onFindAnother,
    onKeep: p.onKeep,
    onPlaybackFailed: p.onPlaybackFailed,
    onStreamFrozen: p.onStreamFrozen,
    onMakeMain: p.onMakeMain,
    onSwap: p.onSwap,
    onTrade: trade,
    onTileDrag: (from: number | null, over: number | null) =>
      setTileDrag(from == null ? null : { from, over }),
    dropTarget: tileDrag != null && tileDrag.over === t.index && tileDrag.from !== t.index,
    dragging: tileDrag?.from === t.index,
  });

  const news = p.news ?? [];
  const spareOn = visible.filter((index) => {
    const tile = byIndex.get(index);
    return tile != null && autoPresence(tile) === 'on';
  }).length;
  const spares = planSpareRects(rects, visible.length, spareOn, news, {
    newsFillTiles: p.newsFill === true,
  });
  const swapTile = p.swap ? byIndex.get(p.swap.tile) : undefined;
  if (p.board?.kind === 'noGames') {
    return (
      <main id="stage" className="stagew stage" aria-label="Multiview grid" tabIndex={-1}>
        <NoGamesOn
          variant="desktop"
          parked={p.board.parked}
          firstRun={p.board.firstRun}
          onHome={p.onHome ?? (() => undefined)}
          onSummary={p.onDaySummary}
          cause={noGamesCause}
        />
      </main>
    );
  }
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
          const at = places[onScreen ? slot : places.length - 1];
          return (
            <GridTile
              key={t.index}
              {...tileProps(t, onScreen ? slot : -1)}
              size={at?.size ?? null}
              style={at?.style ?? NOWHERE}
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
          spares.map((spare, k) =>
            spare.kind === 'filler' ? (
              <HeadlineFiller
                key={`fill-${k}`}
                rect={spare.rect}
                cards={news}
                offset={0}
                stagger={spares.slice(0, k).filter((row) => row.kind === 'filler').length}
                total={news.length}
                now={p.now ?? 0}
                reducedMotion={p.reducedMotion}
                onOpen={p.onOpenNews ?? (() => undefined)}
              />
            ) : (
              <div key={`empty-${k}`} className="tile empty" style={place(spare.rect)} aria-hidden="true">
                Empty slot · press S to add a source
              </div>
            ),
          )
        )}
        <div className="stage-bars" ref={setLayer} />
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
