import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { firstView, showScene, type BackdropLayer, type BackdropScene } from '../lib/backdrop';
import { hexBytes } from '../lib/thumb/colors';
import { usePrefersReducedMotion } from '../lib/useReducedMotion';
import { BackdropArt } from './BackdropArt';

/** The locked cap on a team colour at the page's edge. */
const EDGE_ALPHA = 0.22;
/** Both moving planes are at rest after this much scrolling (backdrop.css: -24px at 4%, -9px at 1.5%). */
const DEPTH_SCROLL = 600;

function edge(hex: string | null): string | undefined {
  const rgb = hex ? hexBytes(hex) : null;
  return rgb ? `rgba(${rgb.join(', ')}, ${EDGE_ALPHA})` : undefined;
}

/**
 * One sport's picture. `on` turns it on or off, and backdrop.css does the rest: the upper layer
 * fades, the lower one stays until it is covered. `under` is the layer over this one, if any.
 */
const Layer = memo(function Layer({ id, scene, on }: BackdropLayer & { on: boolean; under?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // Every time, not only when `on` changes: with a new layer over it, the lower one's wait to be
  // hidden starts again. Reading the style in between is what gives a transition its start.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.toggleAttribute('data-on', !on);
    void getComputedStyle(el).opacity;
    el.toggleAttribute('data-on', on);
  });
  const edges = { '--edge-away': edge(scene.away), '--edge-home': edge(scene.home) } as CSSProperties;
  return (
    <div
      ref={ref}
      className="bgd-layer"
      data-layer={id}
      data-sport={scene.sport}
      data-state={scene.state}
      style={edges}
    >
      <div className="bgd-light" />
      <BackdropArt sport={scene.sport} id={`bgd-${id}`} />
    </div>
  );
});

/**
 * The dynamic background (ez-026, AB-2 "Multi-plane architectural depth") of the game page, and of the
 * phone's News, Manage feeds and Settings: one picture, fixed behind the page and out of the way of the
 * pointer. Live has `Floodlights` since ez-067, so nothing here follows a page's sections any more.
 *
 * With reduced motion a new picture swaps at once and nothing moves with the page (the rules are in
 * app.css). The phone's battery saver asks for the same (`still`).
 */
export function Backdrop({
  page,
  top,
  still: saving = false,
}: {
  /** The page's content. It scrolls, or is in the phone's `.m-page` or `.m-stage`, which does. */
  page: RefObject<HTMLElement | null>;
  /** What the picture is of (`sceneOf`, `steadyScene`). */
  top: BackdropScene;
  /** Keep still, whatever the system's motion setting says. */
  still?: boolean;
}) {
  /** The sport layers. It carries `--scroll`, which the veil must not see (backdrop.css). */
  const root = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const still = reduced || saving;
  const [view, setView] = useState(() => firstView(top));

  // Looked at after every render: `showScene` gives the same view back for the same picture.
  useEffect(() => {
    setView((cur) =>
      showScene(cur, top, () => {
        const upper = root.current?.querySelector('.bgd-layer + .bgd-layer');
        return upper ? parseFloat(getComputedStyle(upper).opacity) : NaN;
      }),
    );
  }, [top]);

  // Depth: the far plane and the light rig move with the page. One write a frame at the most, and
  // none once they are at rest.
  useEffect(() => {
    const el = root.current;
    const scroller = page.current?.closest<HTMLElement>('.m-page, .m-stage') ?? page.current;
    if (!el || !scroller || still) return;
    let frame = 0;
    let at = 0;
    const move = () => {
      frame = 0;
      const next = Math.min(Math.max(0, scroller.scrollTop), DEPTH_SCROLL);
      if (next === at) return;
      at = next;
      el.style.setProperty('--scroll', `${next}px`);
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(move);
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      el.style.removeProperty('--scroll');
    };
  }, [page, still]);

  return (
    <div className={still ? 'bgd rm' : 'bgd'} aria-hidden="true">
      <div ref={root} className="bgd-sports">
        {view.layers.map((layer, i) => (
          <Layer key={layer.id} {...layer} on={layer.id === view.on} under={view.layers[i + 1]?.id} />
        ))}
      </div>
      <div className="bgd-veil" />
    </div>
  );
}
