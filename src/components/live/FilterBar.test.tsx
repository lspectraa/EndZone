import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterBar } from './FilterBar';

type Props = Parameters<typeof FilterBar>[0];

/** The browser saying which sections come and go. */
let notify: (entries: { id: string; on: boolean }[]) => void = () => undefined;
let options: IntersectionObserverInit | undefined;

function show(over: Partial<Props> = {}) {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (e: unknown[]) => void, init?: IntersectionObserverInit) {
        options = init;
        notify = (entries) =>
          act(() => cb(entries.map(({ id, on }) => ({ target: { id }, isIntersecting: on }))));
      }
      observe() {}
      disconnect() {}
    },
  );
  const props: Props = {
    barRef: createRef(),
    stuck: false,
    chips: [
      { id: 'all', tab: 'all', label: 'All', count: 9, live: 5 },
      { id: 'nfl', tab: 'nfl', label: 'NFL', count: 4, live: 2 },
    ] as unknown as Props['chips'],
    filters: { sport: 'all', status: 'all', conf: 'all' },
    counts: { all: 9, live: 5, later: 3, final: 1 } as Props['counts'],
    conferences: [],
    today: true,
    clips: true,
    teams: true,
    whole: true,
    onChange: vi.fn(),
    onJump: vi.fn(),
    ...over,
  };
  const bar = (next: Partial<Props> = {}) => (
    <main className="home">
      <FilterBar {...props} {...next} />
    </main>
  );
  const { rerender } = render(bar());
  return { props, again: (next: Partial<Props>) => rerender(bar(next)), user: userEvent.setup() };
}

const jumps = () => within(screen.getByRole('navigation', { name: 'Jump to a section' }));
const current = () =>
  jumps()
    .getAllByRole('button')
    .filter((b) => b.hasAttribute('aria-current'));

describe('the filter bar (ez-067)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has Brackets after the sports, which is a button and not one of them (ez-091)', async () => {
    const onBrackets = vi.fn();
    const { props, user } = show({ onBrackets });
    const sports = within(screen.getByRole('group', { name: 'Sport' })).getAllByRole('button');
    expect(sports.at(-1)).toHaveAccessibleName('Playoff brackets');
    expect(sports.at(-1)).not.toHaveAttribute('aria-pressed');
    await user.click(sports.at(-1)!);
    expect(onBrackets).toHaveBeenCalledTimes(1);
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it('has one glider in each track, and none in the jump links', () => {
    show();
    for (const name of ['Sport', 'Status'])
      expect(screen.getByRole('group', { name }).querySelectorAll('.glider'), name).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'Jump to a section' }).querySelector('.glider')).toBeNull();
  });

  it('marks the jump link of the section at the top of the window', async () => {
    const { props, user } = show();
    expect(current().map((b) => b.textContent)).toEqual(['Your teams']);
    // Two sections are in view: the upper one is where the page is.
    notify([
      { id: 'sec-today', on: true },
      { id: 'sec-clips', on: true },
    ]);
    expect(current().map((b) => b.textContent)).toEqual(['Recommended today']);
    notify([{ id: 'sec-today', on: false }]);
    expect(current().map((b) => b.textContent)).toEqual(['Clips']);
    // Between two sections it stays where it was.
    notify([{ id: 'sec-clips', on: false }]);
    expect(current().map((b) => b.textContent)).toEqual(['Clips']);
    await user.click(jumps().getByRole('button', { name: 'All games' }));
    expect(props.onJump).toHaveBeenCalledWith('sec-games');
  });

  it('watches the upper third of the page, not the window, and is back at the first link when its section goes', () => {
    const { again } = show();
    expect((options?.root as Element).className).toBe('home');
    expect(options?.rootMargin).toMatch(/^-\d+px 0px -66% 0px$/);
    notify([{ id: 'sec-clips', on: true }]);
    again({ clips: false });
    expect(current().map((b) => b.textContent)).toEqual(['Your teams']);
  });
});
