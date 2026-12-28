import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  BAND_MARGIN,
  firstView,
  readScene,
  sectionInBand,
  showScene,
  type BackdropLayer,
  type BackdropScene,
} from '../lib/backdrop';
import { hexBytes } from '../lib/thumb/colors';
import { usePrefersReducedMotion } from '../lib/useReducedMotion';
import { BackdropArt } from './BackdropArt';

/** The locked cap on a team colour at the page's edge. */
const EDGE_ALPHA = 0.22;
/** Both moving planes are at rest after this much scrolling (backdrop.css: -24px at 4%, -9px at 1.5%). */
const DEPTH_SCROLL = 600;
/** Close enough together that the handover between two sections lands where they are level. */
const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

const canObserve = () => typeof IntersectionObserver !== 'undefined';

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
 * The Live page's dynamic background (ez-026, AB-2 "Multi-plane architectural depth"): fixed behind
 * the page and out of the way of the pointer. It starts on the page's top event and follows the
 * section in the middle of the window, which says what it is with `data-bg-*` (`sceneAttrs`).
 *
 * Without IntersectionObserver it stays on the top event and still. With reduced motion it swaps
 * at once and nothing moves with the page (the rules are in app.css). The phone's battery saver asks
 * for the same (`still`).
 */
export function Backdrop({
  page,
  top,
  locked = false,
  still: saving = false,
  whole = true,
}: {
  /** The page's content. It scrolls, or is in the phone's `.m-page` or `.m-stage`, which does. */
  page: RefObject<HTMLElement | null>;
  /** The top of the page (`pageScene`). */
  top: BackdropScene;
  /** One league is picked: `top` stays wherever the page is scrolled. */
  locked?: boolean;
  /** Keep still, whatever the system's motion setting says. */
  still?: boolean;
  /**
   * False while the page has only its first part (`useLater`). The background stays on `top` until the
   * rest is there: a section picked before that would win a tie it should not be in.
   */
  whole?: boolean;
}) {
  /** The sport layers. It carries `--scroll`, which the veil must not see (backdrop.css). */
  const root = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const still = reduced || saving;
  const [view, setView] = useState(() => firstView(top));
  const shown = useRef(view);
  const section = useRef<Element | null>(null);
  /** Looks at the page as it is now and turns the right scene on. */
  const look = useRef(() => {});
  const watch = useRef<{ by: (IntersectionObserver | ResizeObserver)[]; seen: Set<Element> } | null>(null);

  useEffect(() => {
    if (locked || !canObserve()) return;
    const by: (IntersectionObserver | ResizeObserver)[] = [
      new IntersectionObserver(() => look.current(), { rootMargin: BAND_MARGIN, threshold: STEPS }),
    ];
    // A section that grows moves the ones under it, maybe by less than a step.
    if (typeof ResizeObserver !== 'undefined') by.push(new ResizeObserver(() => look.current()));
    watch.current = { by, seen: new Set() };
    return () => {
      for (const o of by) o.disconnect();
      watch.current = null;
      section.current = null;
    };
  }, [locked]);

  // After every render of the page: its sections come and go with the filters, and what each one
  // shows changes with its games.
  useEffect(() => {
    if (!whole) return;
    const sections = () =>
      watch.current ? [...(page.current?.querySelectorAll<HTMLElement>('[data-bg-sport]') ?? [])] : [];
    look.current = () => {
      const all = sections();
      const current = all.findIndex((el) => el === section.current);
      const at =
        all[
          sectionInBand(
            all.map((el) => el.getBoundingClientRect()),
            window.innerHeight,
            current,
          )
        ];
      section.current = at ?? null;
      const next = showScene(shown.current, at ? readScene(at) : top, () => {
        const upper = root.current?.querySelector('.bgd-layer + .bgd-layer');
        return upper ? parseFloat(getComputedStyle(upper).opacity) : NaN;
      });
      if (next === shown.current) return;
      shown.current = next;
      setView(next);
    };
    if (watch.current) {
      const { by, seen } = watch.current;
      const now = new Set<Element>(sections());
      for (const o of by) {
        for (const el of seen) if (!now.has(el)) o.unobserve(el);
        for (const el of now) if (!seen.has(el)) o.observe(el);
      }
      watch.current.seen = now;
    }
    look.current();
  });

  // Depth: the far plane and the light rig move with the page. One write a frame at the most, and
  // none once they are at rest.
  useEffect(() => {
    const el = root.current;
    const scroller = page.current?.closest<HTMLElement>('.m-page, .m-stage') ?? page.current;
    if (!el || !scroller || still || !canObserve()) return;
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
