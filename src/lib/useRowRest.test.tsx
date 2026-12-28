import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { vi } from 'vitest';
import { useRowRest } from './useRowRest';

function Row({ at }: { at: number }) {
  const ref = useRef<HTMLUListElement>(null);
  useRowRest(ref);
  return <ul ref={ref} data-at={at} />;
}

let idle: (() => void)[];
beforeEach(() => {
  vi.useFakeTimers();
  idle = [];
  vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run));
  // A row is 100 high, and `scrolled` is how far the page has moved. The window is 768.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = Number(this.dataset.at) - scrolled;
    return { top, bottom: top + (this.hidden ? 0 : 100) } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  for (const run of idle) run();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
let scrolled = 0;
const list = (name: string) => [...document.querySelectorAll('ul')].map((ul) => ul.hasAttribute(name));

describe('useRowRest', () => {
  it('draws one row each time the app has nothing else to do', () => {
    render([0, 1000, 2000].map((at) => <Row key={at} at={at} />));
    expect(list('data-drawn')).toEqual([false, false, false]);
    for (const drawn of [1, 2, 3]) {
      expect(idle).toHaveLength(1);
      idle.pop()?.();
      expect(list('data-drawn').filter(Boolean)).toHaveLength(drawn);
    }
    expect(idle).toHaveLength(0);
  });

  it('forgets a row that is gone', () => {
    const { rerender } = render([0, 1000].map((at) => <Row key={at} at={at} />));
    rerender([<Row key={1000} at={1000} />]);
    idle.pop()?.();
    expect(list('data-drawn')).toEqual([true]);
    expect(idle).toHaveLength(0);
  });

  it('marks the rows out of the window, once the page has stopped moving', () => {
    scrolled = 0;
    render([0, 1000, 2000].map((at) => <Row key={at} at={at} />));
    act(() => vi.advanceTimersByTime(200));
    expect(list('data-off')).toEqual([false, true, true]);
    scrolled = 1000;
    for (let i = 0; i < 5; i++) {
      fireEvent.scroll(document.body);
      act(() => vi.advanceTimersByTime(100));
    }
    expect(list('data-off')).toEqual([false, true, true]);
    act(() => vi.advanceTimersByTime(200));
    expect(list('data-off')).toEqual([true, false, true]);
  });

  it('works without idle callbacks, as in WebKit', () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    render([0, 1000].map((at) => <Row key={at} at={at} />));
    act(() => vi.advanceTimersByTime(50));
    expect(list('data-drawn')).toEqual([true, false]);
    act(() => vi.advanceTimersByTime(50));
    expect(list('data-drawn')).toEqual([true, true]);
  });
});
