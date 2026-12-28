import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLater } from './useLater';

const drawn: boolean[] = [];

function Page({ whole }: { whole?: boolean }) {
  const later = useLater(whole);
  drawn.push(later);
  return <p>{later ? 'all of it' : 'the top'}</p>;
}

const flag = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

/** Outside `act`, which would draw both steps before it returns. */
async function open(page: React.ReactNode) {
  const at = document.createElement('div');
  const root = createRoot(at);
  flag.IS_REACT_ACT_ENVIRONMENT = false;
  flushSync(() => root.render(page));
  const first = at.textContent;
  await vi.waitFor(() => expect(at.textContent).toBe('all of it'));
  flag.IS_REACT_ACT_ENVIRONMENT = true;
  act(() => root.unmount());
  return first;
}

afterEach(() => {
  drawn.length = 0;
  flag.IS_REACT_ACT_ENVIRONMENT = true;
});

describe('useLater (ez-039)', () => {
  it('draws the top of a page first and all of it right after', async () => {
    expect(await open(<Page />)).toBe('the top');
    expect(drawn).toEqual([false, true]);
  });

  it('draws a page that opens scrolled down at once', async () => {
    expect(await open(<Page whole />)).toBe('all of it');
    expect(drawn).toEqual([true]);
  });
});
