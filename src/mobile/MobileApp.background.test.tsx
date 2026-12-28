import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { NoNativeMedia, parseNativeState, type NativeEvent, type NativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import { stubObserver, type Watching } from '../test/observer';
import type { GameView, UiSnapshot } from '../types';
import { MobileApp } from './MobileApp';

// The dynamic background on the phone's pages: floodlights on Live (ez-067), the ez-026 picture on the
// others (ez-033, SPEC §3). Fictional teams.

const at = (id: string, over: Partial<GameView>) =>
  game(id, {
    away: { id: `${id}-a`, abbr: 'AAA', name: 'Away', color: '#336699', rank: null },
    home: { id: `${id}-h`, abbr: 'HOM', name: 'Home', color: '#996633', rank: null },
    ...over,
  });
/** An NBA game leads and is on the multiview; there is an NHL game too. */
const board = (): UiSnapshot => ({
  ...snapshot(),
  games: [at('g0', { sport: 'basketball', topRank: 1 }), at('g1', { sport: 'hockey', topRank: 2 })],
  tiles: [tile(0, 'g0', { featured: true, audible: true })],
  featured: 0,
  audioTile: 0,
  scores: [],
  news: [],
  slots: slotsView([90], [0]),
});

async function open(settings = DEFAULT_SETTINGS, media: NativeMedia = new NoNativeMedia()) {
  const user = userEvent.setup();
  render(<MobileApp bridge={mockBridge(board(), settings)} media={media} />);
  const tabs = within(await screen.findByRole('navigation', { name: 'Main' }));
  const go = (name: string | RegExp) => user.click(screen.getAllByRole('button', { name })[0]!);
  /** Every page of the app that has the background, one after the other. */
  const pages: [string, () => Promise<void>][] = [
    ['Live', async () => undefined],
    ['All games', () => go('All games')],
    ['News', () => user.click(tabs.getByRole('button', { name: /News/ }))],
    ['Manage feeds', () => go('Feeds')],
    ['Settings', () => go('Settings')],
    ['a page of Settings', () => go(/^02 /)],
  ];
  return { user, tabs, go, pages };
}
/** The page in front. */
const page = () => document.querySelector<HTMLElement>(':is(.m-page, .m-stage):not([inert])');
const lit = () => page()?.querySelector('.bgd-layer[data-on]');
/** Live and its All games have the floodlights. */
const onLive = (name: string) => name === 'Live' || name === 'All games';

let watching: Watching[];
beforeEach(() => {
  localStorage.clear();
  watching = stubObserver();
});
afterEach(() => vi.unstubAllGlobals());

describe('the dynamic background on the phone (ez-026, ez-033)', () => {
  it('is the floodlights on Live and All games, and the board’s picture on News, Manage feeds and Settings', async () => {
    const { pages } = await open();
    for (const [name, visit] of pages) {
      await visit();
      expect(page()?.querySelectorAll('.sl-bg'), name).toHaveLength(onLive(name) ? 1 : 0);
      expect(page()?.querySelectorAll('.bgd'), name).toHaveLength(onLive(name) ? 0 : 1);
      if (!onLive(name)) expect(lit(), name).toHaveAttribute('data-sport', 'hoops');
    }
    // No page's sections are watched for it.
    expect(watching).toHaveLength(0);
  });

  it('is never behind the games: sideways there is none, upright it is Live’s (ez-040)', async () => {
    const { tabs } = await open();
    expect(document.querySelector('.sl-bg')!.closest('.m-home')).not.toBeNull();
    await userEvent.setup().click(tabs.getByRole('button', { name: /Multiview/ }));
    const wall = document.querySelector('.m-wall')!;
    expect(wall.querySelector('.bgd, .sl-bg')).toBeNull();
    cleanup();
    const mq = { matches: true, addEventListener() {}, removeEventListener() {} };
    vi.stubGlobal('matchMedia', (q: string) => ({ ...mq, matches: q.includes('orientation') }));
    const again = await open();
    await again.user.click(again.tabs.getByRole('button', { name: /Multiview/ }));
    expect(document.querySelector('.m-app')).toHaveAttribute('data-landscape', '1');
    expect(document.querySelector('.bgd, .sl-bg')).toBeNull();
  });

  it('News with a sport picked shows that sport, Manage feeds too', async () => {
    const { tabs, user, go } = await open();
    await user.click(tabs.getByRole('button', { name: /News/ }));
    await go('Filters');
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    await user.click(sheet.getByRole('button', { name: 'MLB' }));
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    // No baseball today: its field, with the lights down.
    expect(lit()).toHaveAttribute('data-sport', 'baseball');
    expect(lit()).toHaveAttribute('data-state', 'quiet');
    await go('Feeds');
    expect(lit()).toHaveAttribute('data-sport', 'baseball');
  });

  it('is on no page when it is turned off', async () => {
    const { pages } = await open({ ...DEFAULT_SETTINGS, dynamicBackground: false });
    await waitFor(() => expect(document.querySelector('.sl-bg')).toBeNull());
    for (const [name, visit] of pages) {
      await visit();
      expect(document.querySelector('.bgd, .sl-bg'), name).toBeNull();
    }
  });

  it('keeps still on every page that has the picture while the phone saves battery', async () => {
    let emit: (e: NativeEvent) => void = () => undefined;
    const media: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async () => parseNativeState({ powerSave: true })),
      subscribe: (f) => {
        emit = f;
        return () => undefined;
      },
    };
    const { pages } = await open(DEFAULT_SETTINGS, media);
    for (const [name, visit] of pages) {
      await visit();
      if (!onLive(name)) await waitFor(() => expect(page()?.querySelector('.bgd'), name).toHaveClass('rm'));
    }
    act(() => emit({ type: 'power_save', on: false }));
    expect(page()?.querySelector('.bgd')).not.toHaveClass('rm');
    act(() => emit({ type: 'power_save', on: true }));
    expect(page()?.querySelector('.bgd')).toHaveClass('rm');
  });
});
