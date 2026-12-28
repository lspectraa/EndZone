import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type * as HomeModule from './components/Home';
import type * as RailModule from './components/Rail';
import type * as TileModule from './components/Tile';
import type * as TickerModule from './components/Ticker';
import { gameOff } from './lib/format';
import { mockBridge, snapshot } from './test/fixtures';
import type { UiSnapshot } from './types';

/**
 * Most seconds bring nothing but a new time (ez-039). These count how often the big parts of the app are
 * drawn, on a clock that is moved by hand.
 */
const drawn = vi.hoisted(() => ({ home: 0, rail: 0, ticker: 0, tiles: 0 }));

vi.mock('./components/Home', async (orig) => {
  const real = await orig<typeof HomeModule>();
  return { ...real, Home: (p: Parameters<typeof real.Home>[0]) => (drawn.home++, real.Home(p)) };
});
vi.mock('./components/Rail', async (orig) => {
  const real = await orig<typeof RailModule>();
  return { ...real, Rail: (p: Parameters<typeof real.Rail>[0]) => (drawn.rail++, real.Rail(p)) };
});
vi.mock('./components/Ticker', async (orig) => {
  const { memo } = await import('react');
  const real = await orig<typeof TickerModule>();
  const Ticker = memo((p: { games: UiSnapshot['games'] }) => (drawn.ticker++, (<p>{p.games.length}</p>)));
  return { ...real, Ticker };
});
vi.mock('./components/Tile', async (orig) => ({
  ...(await orig<typeof TileModule>()),
  Tile: (p: { tile: { index: number }; now?: number }) => (
    drawn.tiles++,
    (<p data-testid={`tile-${p.tile.index}`}>{p.now ?? 'on'}</p>)
  ),
}));

const { App } = await import('./App');

const NOON = new Date(2026, 10, 14, 12, 0, 0).getTime();

async function start(first: UiSnapshot) {
  let snap = first;
  const bridge = mockBridge(snap);
  let show: (s: UiSnapshot) => void = () => undefined;
  bridge.subscribe = (cb) => {
    show = cb;
    cb(snap);
    return () => undefined;
  };
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  await act(async () => undefined);
  /** A second later. What `change` does not name stays the same object, as `applyPatch` leaves it. */
  const second = (change: Partial<UiSnapshot> = {}) => {
    vi.setSystemTime(Date.now() + 1000);
    snap = { ...snap, now: snap.now + 1000, ...change };
    act(() => show(snap));
  };
  const count = (run: () => void) => {
    const before = { ...drawn };
    run();
    return {
      home: drawn.home - before.home,
      rail: drawn.rail - before.rail,
      ticker: drawn.ticker - before.ticker,
      tiles: drawn.tiles - before.tiles,
    };
  };
  return { second, count, now: () => snap };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
});
afterEach(() => vi.useRealTimers());

const NONE = { home: 0, rail: 0, ticker: 0, tiles: 0 };
const base = (): UiSnapshot => ({ ...snapshot(), now: NOON });

describe('a second with nothing new', () => {
  it('does not draw the Live page, the side panel or the score row', async () => {
    const { second, count, now } = await start(base());
    await userEvent.click(screen.getByRole('button', { name: 'Live' }));
    expect(count(() => second())).toEqual(NONE);
    expect(count(() => second({ dwell: null, caption: null }))).toEqual(NONE);
    const [first, ...rest] = now().games;
    const scored = [{ ...first!, homeScore: 99 }, ...rest];
    expect(count(() => second({ games: scored }))).toEqual({ home: 1, rail: 1, ticker: 1, tiles: 0 });
    expect(count(() => second())).toEqual(NONE);
  });

  it('draws the Live page when a full minute passes', async () => {
    const { second, count } = await start(base());
    await userEvent.click(screen.getByRole('button', { name: 'Live' }));
    second();
    vi.setSystemTime(NOON + 59_000);
    expect(count(() => second()).home).toBe(1);
  });

  it('draws only the tile that changed, and one that is off every second', async () => {
    const s = base();
    const { second, count, now } = await start({ ...s, tiles: s.tiles.map((t) => ({ ...t })) });
    second();
    const off = now().tiles.filter((t) => gameOff(t.brk.state)).length;
    expect(count(() => second()).tiles).toBe(off);
    const [first, ...rest] = now().tiles;
    const live = { ...first!, brk: { ...first!.brk, state: 'live' as const } };
    second({ tiles: [live, ...rest] });
    expect(screen.getByTestId(`tile-${first!.index}`)).toHaveTextContent('on');
    const before = count(() => second()).tiles;
    expect(count(() => second({ tiles: [{ ...live, delayMs: 4000 }, ...rest] })).tiles).toBe(before + 1);
    second({ tiles: [{ ...live, brk: { ...live.brk, state: 'break' } }, ...rest] });
    expect(screen.getByTestId(`tile-${first!.index}`)).toHaveTextContent(String(now().now));
  });
});
