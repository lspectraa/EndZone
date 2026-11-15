import { useLayoutEffect, useRef } from 'react';
import type { BreakPresentation, Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import { nextSlotOrder } from '../lib/slots';
import { BreakBar, Tile, type TileActions } from './Tile';

// Control Room grid: 4 columns; featured spans 3×2 (≤7 tiles) or 3×3 (8 tiles).
const LAYOUT_7 = {
  featured: '1 / 1 / 3 / 4',
  slots: [
    '1 / 4 / 2 / 5',
    '2 / 4 / 3 / 5',
    '3 / 1 / 4 / 2',
    '3 / 2 / 4 / 3',
    '3 / 3 / 4 / 4',
    '3 / 4 / 4 / 5',
  ],
};
const LAYOUT_8 = {
  featured: '1 / 1 / 4 / 4',
  slots: [
    '1 / 4 / 2 / 5',
    '2 / 4 / 3 / 5',
    '3 / 4 / 4 / 5',
    '4 / 1 / 5 / 2',
    '4 / 2 / 5 / 3',
    '4 / 3 / 5 / 4',
    '4 / 4 / 5 / 5',
  ],
};

interface Props extends TileActions {
  tiles: TileView[];
  games: GameView[];
  featured: number | null;
  caption: CaptionT | null;
  dwell: DwellView | null;
  presentation: BreakPresentation;
  reducedMotion: boolean;
  useMpvForTuners: boolean;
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

  const eight = p.tiles.length > 7;
  const layout = eight ? LAYOUT_8 : LAYOUT_7;
  const collapse = p.presentation === 'collapse';
  const byIndex = new Map(p.tiles.map((t) => [t.index, t]));
  const gameOf = (t: TileView) => p.games.find((g) => g.id === t.gameId);
  const collapsed = collapse ? order.current.filter((i) => byIndex.get(i)?.brk.state === 'break') : [];
  const slotted = order.current.filter((i) => !collapsed.includes(i));
  const area = new Map<number, string>();
  if (p.featured != null) area.set(p.featured, layout.featured);
  slotted.forEach((i, k) => {
    const a = layout.slots[k];
    if (a) area.set(i, a);
  });
  // Slots freed by collapsed break tiles stay blank; only truly unfilled slots invite a source.
  const freedSlots = layout.slots.slice(slotted.length, slotted.length + collapsed.length);
  const emptySlots = layout.slots.slice(slotted.length + collapsed.length);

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
    onPin: p.onPin,
    onBack: p.onBack,
    onNotBreak: p.onNotBreak,
    onOpenProvider: p.onOpenProvider,
    onFocusTile: p.onFocusTile,
    onOpenSources: p.onOpenSources,
    ref: (el: HTMLDivElement | null) => {
      if (el) els.current.set(t.index, el);
      else els.current.delete(t.index);
    },
  });

  return (
    <main
      id="stage"
      className={`stage${eight ? ' eight' : ''}${collapse ? ' collapse-mode' : ''}`}
      aria-label="Multiview grid"
      tabIndex={-1}
    >
      {p.tiles
        .filter((t) => area.has(t.index))
        .map((t) => (
          <Tile key={t.index} {...tileProps(t)} style={{ gridArea: area.get(t.index) }} />
        ))}
      {freedSlots.map((a) => (
        <div key={a} className="tile empty freed" style={{ gridArea: a }} aria-hidden="true" />
      ))}
      {emptySlots.map((a) => (
        <div key={a} className="tile empty" style={{ gridArea: a }}>
          Empty slot · press S to add a source
        </div>
      ))}
      {collapse && (
        <div className="collapsed-strip" aria-label="Games in break">
          {collapsed.map((i) => {
            const t = byIndex.get(i);
            return t ? <BreakBar key={i} tile={t} game={gameOf(t)} onBack={p.onBack} /> : null;
          })}
        </div>
      )}
    </main>
  );
}
