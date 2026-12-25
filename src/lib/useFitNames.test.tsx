import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFitNames } from './useFitNames';

// jsdom lays nothing out: a name's height is what its length needs at each step's type size.
const PER_LINE: Record<string, number> = { '0': 8, '1': 10, '2': 14 };
const LINE = 20;

function Names({ names }: { names: string[] }) {
  const list = useRef<HTMLUListElement>(null);
  useFitNames(list, names.join('\n'));
  return (
    <ul ref={list}>
      {names.map((n) => (
        <li key={n}>
          <b data-fit="0">{n}</b>
        </li>
      ))}
    </ul>
  );
}
const fits = () => [...document.querySelectorAll<HTMLElement>('b')].map((b) => b.dataset.fit);

let resize: () => void = () => undefined;
let width = 300;

beforeEach(() => {
  width = 300;
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const per = (PER_LINE[this.dataset.fit ?? '0'] ?? 8) * (width / 300);
    return Math.ceil((this.textContent ?? '').length / per) * LINE;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2 * LINE);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect() {
        resize = () => undefined;
      }
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useFitNames (ez-030)', () => {
  it('steps a name down only as far as its two lines need, and keeps the smallest for the longest', () => {
    render(<Names names={['Harbor 2', 'x'.repeat(16), 'x'.repeat(19), 'x'.repeat(27), 'x'.repeat(60)]} />);
    expect(fits()).toEqual(['0', '0', '1', '2', '2']);
  });

  it('measures again when the list changes and when the cards get wider', () => {
    const { rerender } = render(<Names names={['x'.repeat(19)]} />);
    expect(fits()).toEqual(['1']);
    rerender(<Names names={['x'.repeat(19), 'x'.repeat(27)]} />);
    expect(fits()).toEqual(['1', '2']);
    width = 600;
    resize();
    expect(fits()).toEqual(['0', '0']);
  });

  it('a height change alone does not measure again', () => {
    render(<Names names={['x'.repeat(19)]} />);
    document.querySelector('b')!.dataset.fit = 'untouched';
    resize();
    expect(fits()).toEqual(['untouched']);
  });
});
