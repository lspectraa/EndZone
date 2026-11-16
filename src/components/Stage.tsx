import { useLayoutEffect, useRef } from 'react';
import type { BreakPresentation, Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import { gameOff } from '../lib/format';
import { layoutFor, nextSlotOrder } from '../lib/slots';
import { BreakBar, Tile, type TileActions } from './Tile';

interface Props extends TileActions {
  tiles: TileView[];
  games: GameView[];
  featured: number | null;
  caption: CaptionT | null;
  dwell: DwellView | null;
  presentation: BreakPresentation;
  reducedMotion: boolean;
  useMpvForTuners: boolean;
  spoilerFree?: boolean;
}

export function Stage(p: Props) {
  const order = useRef<number[]>([]);
  const lastFeatured = useRef<number | null>(null);
  const els = useRef(new Map<number, HTMLDivElement>());
  const rects = useRef(new Map<number, DOMRect>());
  const switched = useRef(false);

  const indices = p.tiles.map((t) => t.index).sort((a, b) => a - b);
  const prevFeatured = lastFeatured.current;
  order.current = nextSlotOrder(order.current, prevFeatured, indices, p.featured);
  switched.current = prevFeatured != null && p.featured != null && prevFeatured !== p.featured;

  const collapse = p.presentation === 'collapse';
  const byIndex = new Map(p.tiles.map((t) => [t.index, t]));
  const gameOf = (t: TileView) => p.games.find((g) => g.id === t.gameId);
  const collapsed = collapse
    ? order.current.filter((i) => {
        const st = byIndex.get(i)?.brk.state;
        return st != null && gameOff(st);
      })
    : [];
  // The slot order leaves the featured tile out, so count it on its own when it is still on the grid.
  const slotted = order.current.filter((i) => !collapsed.includes(i));
  const featuredVisible =
    p.featured != null && indices.includes(p.featured) && !collapsed.includes(p.featured);
  const featuredIndex = featuredVisible ? p.featured : (slotted[0] ?? null);
  const small = slotted.filter((i) => i !== featuredIndex);
  const count = (featuredIndex != null ? 1 : 0) + small.length;
  const layout = layoutFor(Math.max(count, 1));
  const area = new Map<number, string>();
  if (featuredIndex != null) area.set(featuredIndex, layout.featured);
  small.forEach((i, k) => {
    const a = layout.slots[k];
    if (a) area.set(i, a);
  });

  // FLIP: animate tiles from their previous rects when the featured tile changes.
  useLayoutEffect(() => {
    const next = new Map<number, DOMRect>();
    els.current.forEach((el, i) => next.set(i, el.getBoundingClientRect()));
    const canAnimate = !p.reducedMotion && typeof Element !== 'undefined' && 'animate' in Element.prototype;
    if (switched.current && canAnimate) {
      els.current.forEach((el, i) => {
        const a = rects.current.get(i);
        const b = next.get(i);
        if (!a || !b || !b.width || !b.height) return;
        const dx = a.left - b.left;
        const dy = a.top - b.top;
        const sx = a.width / b.width;
        const sy = a.height / b.height;
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(sx - 1) + Math.abs(sy - 1) < 0.5) return;
        el.classList.add('flipping');
        el.style.zIndex = b.width > a.width ? '3' : '1';
        el.style.transformOrigin = '0 0';
        const anim = el.animate(
          [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: 'none' }],
          { duration: 620, easing: 'cubic-bezier(.65,0,.35,1)' },
        );
        anim.onfinish = anim.oncancel = () => {
          el.classList.remove('flipping');
          el.style.zIndex = '';
        };
      });
    }
    rects.current = next;
    lastFeatured.current = p.featured;
  });

  const tileProps = (t: TileView) => ({
    tile: t,
    game: gameOf(t),
    caption: t.featured ? p.caption : null,
    dwell: t.featured ? p.dwell : null,
    captionDelayed: switched.current && !p.reducedMotion,
    useMpvForTuners: p.useMpvForTuners,
    spoilerFree: p.spoilerFree ?? false,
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
    onKeep: p.onKeep,
    onPlaybackFailed: p.onPlaybackFailed,
    ref: (el: HTMLDivElement | null) => {
      if (el) els.current.set(t.index, el);
      else els.current.delete(t.index);
    },
  });

  return (
    <main
      id="stage"
      className={`stage ${layout.countClass}${collapse ? ' collapse-mode' : ''}`}
      aria-label="Multiview grid"
      tabIndex={-1}
    >
      {p.tiles
        .filter((t) => area.has(t.index))
        .map((t) => (
          <Tile key={t.index} {...tileProps(t)} style={{ gridArea: area.get(t.index) }} />
        ))}
      {count === 0 && (
        <div className="tile empty" style={{ gridArea: layout.featured }}>
          Empty slot · press S to add a source
        </div>
      )}
      {collapse && (
        <div className="collapsed-strip" aria-label="Games in break">
          {collapsed.map((i) => {
            const t = byIndex.get(i);
            return t ? (
              <BreakBar key={i} tile={t} game={gameOf(t)} onBack={p.onBack} spoilerFree={p.spoilerFree} />
            ) : null;
          })}
        </div>
      )}
    </main>
  );
}
