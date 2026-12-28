import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { NoNativeMedia } from '../bridge/mobileNative';
import type * as ArtModule from '../components/live/MarqueeArt';
import { mockBridge, slotsView, snapshot } from '../test/fixtures';
import type { SourcesState, UiSnapshot } from '../types';
import type * as TileModule from './MobileTile';
import type * as HomeModule from './screens/Home';

/**
 * Most seconds bring nothing but a new time (ez-039). These count how often the big parts of the phone
 * app are drawn, on a clock that is moved by hand. `App.quiet.test.tsx` is the same for the desktop.
 */
const drawn = vi.hoisted(() => ({ home: 0, tiles: 0, art: [] as string[] }));

vi.mock('./screens/Home', async (orig) => {
  const real = await orig<typeof HomeModule>();
  return { ...real, Home: (p: Parameters<typeof real.Home>[0]) => (drawn.home++, real.Home(p)) };
});
vi.mock('./MobileTile', async (orig) => ({
  ...(await orig<typeof TileModule>()),
  MobileTile: (p: { tile: { index: number }; now: number }) => (
    drawn.tiles++,
    (<p data-testid={`tile-${p.tile.index}`}>{p.now}</p>)
  ),
}));
vi.mock('../components/live/MarqueeArt', async (orig) => {
  const real = await orig<typeof ArtModule>();
  const MarqueeArt = (p: Parameters<typeof real.MarqueeArt>[0]) => {
    // The hero has its scores in type beside the art. The cards have them on it.
    if (p.chrome !== false) drawn.art.push(p.game.id);
    return real.MarqueeArt(p);
  };
  return { ...real, MarqueeArt };
});

const { MobileApp } = await import('./MobileApp');

const NOON = new Date(2026, 10, 14, 12, 0, 0).getTime();

/** Every game is on: a commercial has a running clock on Live. */
const board = (): UiSnapshot => ({
  ...snapshot(),
  tiles: snapshot().tiles.map((t) => ({ ...t, brk: { ...t.brk, state: 'live' } })),
  now: NOON,
  news: [],
  clips: [],
  slots: slotsView([90, 70, 12, 10], [0, 1]),
});

async function start(first: UiSnapshot, over: Partial<ReturnType<typeof mockBridge>> = {}) {
  let snap = first;
  const bridge = Object.assign(mockBridge(snap), over);
  let show: (s: UiSnapshot) => void = () => undefined;
  bridge.subscribe = (cb) => {
    show = cb;
    cb(snap);
    return () => undefined;
  };
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await screen.findByRole('navigation', { name: 'Main' });
  await act(async () => undefined);
  /** A second later. What `change` does not name stays the same object, as `applyPatch` leaves it. */
  const second = (change: Partial<UiSnapshot> = {}) => {
    snap = { ...snap, now: snap.now + 1000, ...change };
    act(() => show(snap));
  };
  const count = (run: () => void) => {
    const before = { home: drawn.home, tiles: drawn.tiles, art: drawn.art.length };
    run();
    return {
      home: drawn.home - before.home,
      tiles: drawn.tiles - before.tiles,
      art: [...new Set(drawn.art.slice(before.art))],
    };
  };
  return { bridge, second, count, now: () => snap };
}

const NONE = { home: 0, tiles: 0, art: [] };

describe('a second with nothing new on the phone (ez-039)', () => {
  it('draws neither Live nor the games on screen, and a new score only its own card', async () => {
    const { second, count, now } = await start(board());
    second();
    expect(count(() => second())).toEqual(NONE);
    expect(count(() => second({ dwell: null }))).toEqual(NONE);
    const [first, ...rest] = now().games;
    const scored = [{ ...first!, homeScore: 99 }, ...rest];
    expect(count(() => second({ games: scored }))).toEqual({ home: 1, tiles: 1, art: [first!.id] });
    expect(count(() => second())).toEqual(NONE);
  });

  it('draws Live again when a full minute passes, and no card for it', async () => {
    const { second, count } = await start(board());
    second();
    expect(count(() => second({ now: NOON + 60_000 }))).toEqual({ home: 1, tiles: 0, art: [] });
  });

  it('gives a tile the time in a break, and Live too in a commercial', async () => {
    const { second, count, now } = await start(board());
    second();
    const [first, ...rest] = now().tiles;
    expect(screen.getByTestId(`tile-${first!.index}`)).toHaveTextContent(/^0$/);
    const brk = { ...first!.brk, state: 'break' as const, halftime: false };
    second({ tiles: [{ ...first!, brk }, ...rest] });
    expect(count(() => second())).toEqual({ home: 1, tiles: 1, art: [] });
    expect(screen.getByTestId(`tile-${first!.index}`)).toHaveTextContent(String(now().now));
  });
});

describe('the number of sources on the phone (ez-039)', () => {
  const list: SourcesState = { sources: [], tiles: [], entries: [] };

  it('is asked for every five seconds, and the list only while Settings shows it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const listSources = vi.fn(async () => list);
      const sourceCount = vi.fn(async () => 0);
      await start(board(), { listSources, sourceCount });
      listSources.mockClear();
      sourceCount.mockClear();
      await act(async () => vi.advanceTimersByTime(20_000));
      expect(sourceCount).toHaveBeenCalledTimes(4);
      expect(listSources).not.toHaveBeenCalled();
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      await user.click(
        within(document.querySelector<HTMLElement>('.m-chrome')!).getByRole('button', { name: 'Settings' }),
      );
      await act(async () => undefined);
      expect(listSources).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(listSources).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
