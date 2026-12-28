import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Glider } from '../components/Glider';
import { useGlide } from './useGlide';

/** Each button is as wide as its text says, and starts where the last one ends. */
const WIDTH: Record<string, number> = { all: 40, nfl: 60, nba: 80 };

function Group({ on, buttons = ['all', 'nfl', 'nba'] }: { on: string; buttons?: string[] }) {
  const ref = useGlide<HTMLDivElement>([on, ...buttons].join(' '));
  return (
    <div ref={ref} data-testid="group">
      <Glider />
      {buttons.map((id) => (
        <button key={id} type="button" aria-pressed={id === on}>
          {id}
        </button>
      ))}
    </div>
  );
}

const group = () => document.querySelector<HTMLElement>('[data-testid="group"]')!;
const glider = () => document.querySelector<HTMLElement>('.glider')!;
const at = () => ['--gx', '--gw', '--fx', '--fs'].map((name) => glider().style.getPropertyValue(name));

describe('the glider under a picked button (ez-067)', () => {
  let resized: (() => void)[];
  beforeEach(() => {
    resized = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly cb: () => void) {
          resized.push(cb);
        }
        observe() {}
        disconnect() {
          resized = resized.filter((cb) => cb !== this.cb);
        }
      },
    );
    const width = (el: Element | null) => WIDTH[el?.textContent ?? ''] ?? 0;
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return width(this);
    });
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      let x = 0;
      for (let el = this.previousElementSibling; el; el = el.previousElementSibling) x += width(el);
      return x;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is there from the start, without moving', () => {
    render(<Group on="nfl" />);
    expect(at()).toEqual(['40px', '60px', '', '']);
    expect(group()).toHaveAttribute('data-glide');
    expect(glider()).not.toHaveAttribute('data-kick');
    expect(glider()).toHaveAttribute('aria-hidden', 'true');
  });

  it('goes to the next button from where it was, with a new kick each time', () => {
    const { rerender } = render(<Group on="nfl" />);
    rerender(<Group on="nba" />);
    expect(at()).toEqual(['100px', '80px', '-60px', '0.75']);
    expect(glider().dataset.kick).toBe('a');
    rerender(<Group on="all" />);
    expect(at()).toEqual(['0px', '40px', '100px', '2']);
    expect(glider().dataset.kick).toBe('b');
  });

  it('does not start again for a render that moves nothing', () => {
    const { rerender } = render(<Group on="nfl" />);
    rerender(<Group on="nba" />);
    const write = vi.spyOn(glider().style, 'setProperty');
    rerender(<Group on="nba" />);
    for (const cb of resized) cb();
    expect(write).not.toHaveBeenCalled();
    expect(glider().dataset.kick).toBe('a');
  });

  it('follows its button without a kick when only the layout changed', () => {
    render(<Group on="nba" />);
    WIDTH.nfl = 90;
    try {
      resized.at(-1)?.();
      expect(at()).toEqual(['130px', '80px', '', '']);
      expect(glider()).not.toHaveAttribute('data-kick');
    } finally {
      WIDTH.nfl = 60;
    }
  });

  it('leaves the picked button to fill itself while there is no layout or no picked button', () => {
    const { rerender } = render(<Group on="nfl" />);
    rerender(<Group on="gone" />);
    expect(group()).not.toHaveAttribute('data-glide');
    // Back again, it appears where it belongs and does not slide in from its last place.
    rerender(<Group on="nba" />);
    expect(group()).toHaveAttribute('data-glide');
    expect(glider()).not.toHaveAttribute('data-kick');
  });
});
