import { act, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sceneAttrs, type BackdropScene, type BackdropSport } from '../lib/backdrop';
import { stubObserver, type Watching } from '../test/observer';
import { Backdrop } from './Backdrop';
import { BackdropArt } from './BackdropArt';

const live = (sport: BackdropSport, away = '#e05a7a', home = '#5aa0e0'): BackdropScene => ({
  sport,
  state: 'live',
  away,
  home,
});
const football = live('football');
const SECTIONS = [live('hoops'), live('hockey'), live('soccer')];

function Page({
  top = football,
  locked = false,
  still,
  whole,
  sections = SECTIONS,
}: {
  top?: BackdropScene;
  locked?: boolean;
  still?: boolean;
  whole?: boolean;
  sections?: BackdropScene[];
}) {
  const page = useRef<HTMLDivElement>(null);
  return (
    <div className="m-page">
      <div ref={page}>
        <Backdrop page={page} top={top} locked={locked} still={still} whole={whole} />
        {sections.map((scene, i) => (
          <section key={i} data-at={i} {...sceneAttrs(scene)} />
        ))}
      </div>
    </div>
  );
}

const layers = () =>
  [...document.querySelectorAll('.bgd-layer')].map(
    (el) => `${el.getAttribute('data-sport')}${el.hasAttribute('data-on') ? '*' : ''}`,
  );
const depth = () => document.querySelector<HTMLElement>('.bgd-sports')!.style.getPropertyValue('--scroll');
const scroller = () => document.querySelector<HTMLElement>('.m-page')!;

describe('Backdrop', () => {
  let made: Watching[];
  let frames: FrameRequestCallback[];
  // jsdom has no layout: a 1000 px window over sections of 400 px, the first one 600 px down.
  let scrolled: number;
  const scrollTo = (y: number) =>
    act(() => {
      scrolled = y;
      made.at(-1)?.notify();
    });
  const frame = () => {
    const due = frames;
    frames = [];
    for (const cb of due) cb(0);
  };

  beforeEach(() => {
    made = stubObserver();
    frames = [];
    scrolled = 0;
    vi.stubGlobal('innerHeight', 1000);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = 600 + Number(this.getAttribute('data-at') ?? 0) * 400 - scrolled;
      return { top, bottom: top + 400 } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts on the top event, with nothing to click and nothing to read', () => {
    render(<Page />);
    expect(layers()).toEqual(['football*']);
    const root = document.querySelector('.bgd');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root?.querySelector('button, a, [tabindex]')).toBeNull();
  });

  it('puts the two teams at the edges, never stronger than the locked 22%', () => {
    render(<Page top={{ ...football, home: null }} />);
    const layer = document.querySelector<HTMLElement>('.bgd-layer');
    expect(layer?.style.getPropertyValue('--edge-away')).toBe('rgba(224, 90, 122, 0.22)');
    // A side without a colour keeps the stylesheet's amber.
    expect(layer?.style.getPropertyValue('--edge-home')).toBe('');
  });

  describe('following the page', () => {
    it('watches every section with one observer, in the middle of the window', () => {
      render(<Page />);
      expect(made).toHaveLength(1);
      expect(made[0]?.options?.rootMargin).toBe('-35% 0px -45% 0px');
      expect(made[0]?.seen.size).toBe(3);
    });

    it('fades from section to section, never with more than two layers', () => {
      render(<Page />);
      scrollTo(300);
      expect(layers()).toEqual(['football', 'hoops*']);
      scrollTo(700);
      expect(layers()).toEqual(['hoops', 'hockey*']);
      scrollTo(1100);
      expect(layers()).toEqual(['hockey', 'soccer*']);
      // Back up, the one it just left turns around where it is.
      scrollTo(700);
      expect(layers()).toEqual(['hockey*', 'soccer']);
      scrollTo(0);
      expect(layers()).toHaveLength(2);
      expect(layers()).toContain('football*');
    });

    it('stays put while the page rests on a boundary', () => {
      render(<Page />);
      scrollTo(300);
      const before = layers();
      // The two sections meet at 1000: level in the band at 550, then a few pixels either way.
      for (const y of [550, 553, 547, 551, 549]) {
        scrollTo(y);
        expect(layers()).toEqual(before);
      }
    });

    it('shows a section as it is now when its game changes', () => {
      const { rerender } = render(<Page />);
      scrollTo(300);
      const over: BackdropScene = { sport: 'hoops', state: 'quiet', away: null, home: null };
      rerender(<Page sections={[over, ...SECTIONS.slice(1)]} />);
      expect(layers()).toEqual(['hoops', 'hoops*']);
      expect(document.querySelector('.bgd-layer[data-on]')).toHaveAttribute('data-state', 'quiet');
    });

    it('waits for the whole page, so its first part does not win a tie (ez-039)', () => {
      // Two sections that are nearly level in the band: the second one has a little more of it.
      scrolled = 555;
      const { unmount } = render(<Page />);
      const both = layers();
      unmount();
      const { rerender } = render(<Page whole={false} sections={SECTIONS.slice(0, 1)} />);
      expect(layers()).toEqual(['football*']);
      rerender(<Page whole />);
      expect(layers()).toEqual(both);
      expect(both).toEqual(['football', 'hockey*']);
    });

    it('looks again when a section grows (ez-039)', () => {
      let grew = () => {};
      const sized = new Set<Element>();
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            grew = cb;
          }
          observe = (el: Element) => sized.add(el);
          unobserve = (el: Element) => sized.delete(el);
          disconnect = () => sized.clear();
        },
      );
      const { rerender, unmount } = render(<Page />);
      expect(sized.size).toBe(3);
      scrolled = 700;
      act(() => grew());
      expect(layers()).toEqual(['football', 'hockey*']);
      rerender(<Page sections={SECTIONS.slice(0, 1)} />);
      expect(sized.size).toBe(1);
      unmount();
      expect(sized.size).toBe(0);
    });

    it('follows the sections the filters leave', () => {
      const { rerender } = render(<Page />);
      scrollTo(700);
      rerender(<Page sections={SECTIONS.slice(0, 1)} />);
      expect(made).toHaveLength(1);
      expect(made[0]?.seen.size).toBe(1);
      expect(layers()).toContain('hoops*');
      rerender(<Page sections={[]} />);
      expect(made[0]?.seen.size).toBe(0);
      expect(layers()).toContain('football*');
    });

    it('keeps one league’s picture wherever the page is, and lets go again', () => {
      const nba = live('hoops', '#e07a3d', '#2e7d4f');
      const { rerender } = render(<Page top={nba} locked />);
      expect(made).toHaveLength(0);
      scrolled = 1100;
      rerender(<Page top={nba} locked />);
      expect(layers()).toEqual(['hoops*']);
      rerender(<Page />);
      expect(made).toHaveLength(1);
      expect(layers()).toContain('soccer*');
      rerender(<Page top={nba} locked />);
      expect(made[0]?.stopped).toBe(true);
      expect(layers()).toContain('hoops*');
    });

    it('stops watching when it is taken away', () => {
      const { unmount } = render(<Page />);
      const page = scroller();
      // With no frame on its way, a scroll would ask for one.
      frame();
      unmount();
      expect(made[0]?.stopped).toBe(true);
      fireEvent.scroll(page);
      expect(frames).toHaveLength(0);
    });
  });

  describe('depth', () => {
    it('moves with the page that scrolls, once a frame', () => {
      render(<Page />);
      frame();
      expect(depth()).toBe('');
      const asked = vi.mocked(window.requestAnimationFrame);
      asked.mockClear();
      for (const y of [100, 200, 300]) {
        scroller().scrollTop = y;
        fireEvent.scroll(scroller());
      }
      expect(asked).toHaveBeenCalledTimes(1);
      expect(depth()).toBe('');
      frame();
      expect(depth()).toBe('300px');
    });

    it('comes to rest after 600 px and is not written again', () => {
      render(<Page />);
      frame();
      const write = vi.spyOn(document.querySelector<HTMLElement>('.bgd-sports')!.style, 'setProperty');
      const to = (y: number) => {
        scroller().scrollTop = y;
        fireEvent.scroll(scroller());
        frame();
      };
      to(4000);
      expect(depth()).toBe('600px');
      to(5000);
      expect(write).toHaveBeenCalledTimes(1);
      to(150);
      expect(depth()).toBe('150px');
    });
  });

  describe('fallbacks', () => {
    it('with reduced motion it still follows the sport, and nothing moves with the page', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
      render(<Page />);
      expect(frames).toHaveLength(0);
      scroller().scrollTop = 300;
      fireEvent.scroll(scroller());
      expect(frames).toHaveLength(0);
      expect(depth()).toBe('');
      scrollTo(300);
      expect(layers()).toEqual(['football', 'hoops*']);
    });

    it('keeps still for the phone’s battery saver too, and moves again after it (ez-033)', () => {
      const { rerender } = render(<Page />);
      const bgd = document.querySelector('.bgd');
      frame();
      scroller().scrollTop = 300;
      fireEvent.scroll(scroller());
      frame();
      expect(depth()).toBe('300px');
      rerender(<Page still />);
      // The class of the app's own reduced motion: sports swap at once, and the planes are at rest.
      expect(bgd).toHaveClass('rm');
      expect(depth()).toBe('');
      fireEvent.scroll(scroller());
      expect(frames).toHaveLength(0);
      scrollTo(300);
      expect(layers()).toEqual(['football', 'hoops*']);
      rerender(<Page />);
      expect(bgd).not.toHaveClass('rm');
      frame();
      expect(depth()).toBe('300px');
    });

    it('without IntersectionObserver it is the top event, still', () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const { rerender } = render(<Page />);
      scrolled = 700;
      rerender(<Page />);
      fireEvent.scroll(scroller());
      expect(frames).toHaveLength(0);
      expect(layers()).toEqual(['football*']);
      // The top event itself can change.
      rerender(<Page top={live('hockey')} />);
      expect(layers()).toEqual(['football', 'hockey*']);
    });
  });
});

describe('BackdropArt', () => {
  const FIVE: BackdropSport[] = ['football', 'hoops', 'hockey', 'soccer', 'baseball'];
  const draw = (sport: BackdropSport, id = 'bgd-0') =>
    renderToStaticMarkup(<BackdropArt sport={sport} id={id} />);
  const marks = (sport: BackdropSport) => {
    const { container } = render(<BackdropArt sport={sport} id="t" />);
    return [...container.querySelectorAll('.bgd-mark')].map((el) => el.textContent);
  };

  it.each<[BackdropSport, string[]]>([
    ['football', ['10', '20', '30', '40', '50', '40', '30', '20', '10']],
    ['hoops', ['CENTER COURT']],
    ['hockey', ['CENTER ICE']],
    ['soccer', ['HALFWAY']],
    ['baseball', ['LF 330', 'CF 400', 'RF 330']],
    ['neutral', []],
  ])('%s has its own marks on the horizon', (sport, text) => {
    expect(marks(sport)).toEqual(text);
  });

  it('has a field of its own for each sport, and none for an unknown one', () => {
    const fields = [...FIVE, 'neutral' as const].map((sport) => {
      const { container } = render(<BackdropArt sport={sport} id="t" />);
      return container.querySelector('.bgd-field')?.innerHTML ?? '';
    });
    expect(new Set(fields).size).toBe(6);
    expect(fields.at(-1)).toBe('');
  });

  it('has trusses indoors and roof corners outdoors', () => {
    for (const sport of FIVE) {
      const indoor = sport === 'hoops' || sport === 'hockey';
      expect(draw(sport).includes('bgd-truss')).toBe(indoor);
      expect(draw(sport).includes('bgd-roof"')).toBe(!indoor);
    }
  });

  it('fits the budget: all five drawings in 35 KB', () => {
    expect(FIVE.reduce((sum, sport) => sum + draw(sport).length, 0)).toBeLessThanOrEqual(35 * 1024);
  });

  it('is lines and shapes only: no pictures, no video, nothing fetched, nothing that runs', () => {
    for (const sport of FIVE) {
      expect(draw(sport)).not.toMatch(/<(image|video|canvas|animate|script|use|foreignObject)|https?:|data:/);
    }
  });

  it('keeps two layers’ gradients apart', () => {
    const ids = [draw('hoops', 'bgd-1'), draw('hoops', 'bgd-2')].map((svg) =>
      [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]),
    );
    expect(ids[0]).toHaveLength(3);
    expect(new Set(ids.flat()).size).toBe(6);
  });
});
