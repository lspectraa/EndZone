import { fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackdropScene, BackdropSport } from '../lib/backdrop';
import { Backdrop } from './Backdrop';
import { BackdropArt } from './BackdropArt';

const live = (sport: BackdropSport, away = '#e05a7a', home = '#5aa0e0'): BackdropScene => ({
  sport,
  state: 'live',
  away,
  home,
});
const football = live('football');

function Page({ top = football, still }: { top?: BackdropScene; still?: boolean }) {
  const page = useRef<HTMLDivElement>(null);
  return (
    <div className="m-page">
      <div ref={page}>
        <Backdrop page={page} top={top} still={still} />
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
  let frames: FrameRequestCallback[];
  const frame = () => {
    const due = frames;
    frames = [];
    for (const cb of due) cb(0);
  };

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts on the page’s game, with nothing to click and nothing to read', () => {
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

  it('fades from one picture to the next, never with more than two layers', () => {
    const { rerender } = render(<Page />);
    rerender(<Page top={live('hoops')} />);
    expect(layers()).toEqual(['football', 'hoops*']);
    // The same game in a new snapshot is the same picture.
    rerender(<Page top={live('hoops')} />);
    expect(layers()).toEqual(['football', 'hoops*']);
    // Back again: the one it just left turns around where it is.
    rerender(<Page />);
    expect(layers()).toEqual(['football*', 'hoops']);
    rerender(<Page top={live('hockey')} />);
    expect(layers()).toHaveLength(2);
    expect(layers()).toContain('hockey*');
  });

  it('shows the game as it is now when it is over', () => {
    const { rerender } = render(<Page top={live('hoops')} />);
    rerender(<Page top={{ sport: 'hoops', state: 'quiet', away: null, home: null }} />);
    expect(layers()).toEqual(['hoops', 'hoops*']);
    expect(document.querySelector('.bgd-layer[data-on]')).toHaveAttribute('data-state', 'quiet');
  });

  it('watches no section of the page, and lets go of the page when it is taken away', () => {
    const made = vi.fn();
    vi.stubGlobal('IntersectionObserver', made);
    const { unmount } = render(<Page />);
    expect(made).not.toHaveBeenCalled();
    const page = scroller();
    // With no frame on its way, a scroll would ask for one.
    frame();
    unmount();
    fireEvent.scroll(page);
    expect(frames).toHaveLength(0);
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
      const { rerender } = render(<Page />);
      expect(frames).toHaveLength(0);
      scroller().scrollTop = 300;
      fireEvent.scroll(scroller());
      expect(frames).toHaveLength(0);
      expect(depth()).toBe('');
      rerender(<Page top={live('hoops')} />);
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
      rerender(<Page still top={live('hoops')} />);
      expect(layers()).toEqual(['football', 'hoops*']);
      rerender(<Page />);
      expect(bgd).not.toHaveClass('rm');
      frame();
      expect(depth()).toBe('300px');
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
