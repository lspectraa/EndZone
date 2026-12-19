import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { PadSnapshot } from './lib/input/gamepad';
import { BTN } from './lib/input/gamepad';
import { mockBridge, snapshot } from './test/fixtures';
import type { DisplayMode } from './types';

const deck: DisplayMode = {
  gameMode: { detected: true, signals: ['XDG_CURRENT_DESKTOP=gamescope'] },
  launchFullscreen: false,
  fullscreen: true,
};

/** The shell's `pads` event, driven by the test. */
let sendPads: ((pads: PadSnapshot[]) => void) | null = null;

function pad(held: number[] = []): PadSnapshot {
  return {
    index: 0,
    id: 'Xbox Controller (045e:0b13)',
    mapping: 'standard',
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: held.includes(i),
      value: held.includes(i) ? 1 : 0,
    })),
    axes: [0, 0, 0, 0],
  };
}

/** Press a button on the native pad and let it go. */
function press(button: number) {
  act(() => sendPads?.([pad([button])]));
  act(() => sendPads?.([pad()]));
}

async function setup(display: DisplayMode | null) {
  localStorage.removeItem('endzone.rail');
  const bridge = mockBridge(snapshot());
  if (display) bridge.displayMode = vi.fn(async () => display);
  bridge.onPads = (cb) => {
    sendPads = cb;
    return () => {
      sendPads = null;
    };
  };
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  return { bridge, user };
}

const app = () => document.querySelector('.app')!;
const nav = () => screen.getByRole('navigation', { name: 'Screens' });
const current = () => within(nav()).getByRole('button', { current: 'page' }).textContent;
const legend = () => screen.queryByRole('note', { name: 'Controls' });

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove('ez-pad');
  sendPads = null;
});

describe('App with a controller (ez-002): one mode, nothing to switch on', () => {
  it('looks the same in Steam Game Mode: no TV mode, no zoom, no legend until a controller is used', async () => {
    await setup(deck);
    await waitFor(() => expect(app()).toHaveClass('app'));
    expect(app()).not.toHaveClass('tv');
    expect(app()).not.toHaveClass('zoomed');
    expect(legend()).toBeNull();
  });

  it('shows the button legend and the focus-ring class once a controller is used', async () => {
    await setup(null);
    press(BTN.DOWN);
    await waitFor(() => expect(legend()).not.toBeNull());
    expect(app()).toHaveClass('hints-on');
    expect(document.documentElement).toHaveClass('ez-pad');
    expect([...legend()!.querySelectorAll('kbd')].map((k) => k.textContent)).toContain('A');
    // A click puts the mouse back in charge: the legend goes.
    act(() => void window.dispatchEvent(new Event('pointerdown')));
    expect(legend()).toBeNull();
  });

  it('shows the legend for the keys a Steam layout sends while a controller is connected', async () => {
    await setup(null);
    act(() => sendPads?.([pad()])); // connected; only its keys reach the app
    expect(legend()).toBeNull();
    act(
      () =>
        void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
    );
    await waitFor(() => expect(legend()).not.toBeNull());
    expect([...legend()!.querySelectorAll('kbd')].map((k) => k.textContent)).toContain('A');
  });

  it('opens a Live game card’s menu when A (a Steam layout’s Enter) is held on it', async () => {
    const { user } = await setup(deck);
    await user.click(within(nav()).getByRole('button', { name: 'Live' }));
    // Any control in a game card (the fixture's games are all on tiles already).
    const watch = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('li[data-item-menu] button');
      expect(el).not.toBeNull();
      return el!;
    });
    watch.focus();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      act(
        () =>
          void watch.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          ),
      );
      expect(screen.queryByRole('menu')).toBeNull();
      act(() => void vi.advanceTimersByTime(600));
    } finally {
      vi.useRealTimers();
    }
    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((b) => b.textContent),
    ).toContain('Select for the multiview');
    expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]);
    // The legend says so while a card has focus.
    act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' })));
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(watch);
    expect(legend()).toHaveTextContent('Options');
  });

  it('offers every layout in Game Mode (no tile cap)', async () => {
    const { user } = await setup(deck);
    await user.click(screen.getByRole('button', { name: /Layouts?/ }));
    const menu = await screen.findByRole('dialog', { name: 'Layouts' });
    expect(menu).toHaveTextContent('up to 8 tiles');
    expect(within(menu).getByRole('radio', { name: /Eight/ })).toBeInTheDocument();
  });

  it('LB and RB move between Live, Multiview and News', async () => {
    await setup(null);
    const order = ['Live', 'Multiview', 'News'];
    const at = order.indexOf(current() ?? '');
    press(BTN.RB);
    expect(current()).toBe(order[(at + 1) % 3]);
    press(BTN.RB);
    expect(current()).toBe(order[(at + 2) % 3]);
    press(BTN.LB);
    press(BTN.LB);
    expect(current()).toBe(order[at]);
  });

  it('Menu opens and closes Settings, View shows and hides the side panel', async () => {
    await setup(null);
    press(BTN.MENU);
    expect(await screen.findByRole('dialog', { name: /Settings/ })).toBeInTheDocument();
    press(BTN.MENU);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Settings/ })).toBeNull());
    const railOn = !app().classList.contains('rail-off');
    press(BTN.VIEW);
    expect(app().classList.contains('rail-off')).toBe(railOn);
    press(BTN.VIEW);
    expect(app().classList.contains('rail-off')).toBe(!railOn);
  });

  it('R3 pins and unpins the focused tile; A selects it (makes it main); Enter still pins', async () => {
    const { bridge, user } = await setup(null);
    await user.click(within(nav()).getByRole('button', { name: 'Multiview' }));
    const sent = () => vi.mocked(bridge.command).mock.calls.map((c) => c[0]);
    const tile = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-tile="1"]');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => tile.focus());
    press(BTN.R3);
    await waitFor(() => expect(sent()).toContainEqual({ type: 'toggle_pin', tile: 1 }));
    vi.mocked(bridge.command).mockClear();
    // A: a short press acts on release on a tile (a hold opens its menu).
    press(BTN.A);
    await waitFor(() => expect(sent()).toContainEqual({ type: 'feature', tile: 1 }));
    expect(sent()).not.toContainEqual({ type: 'toggle_pin', tile: 1 });
    vi.mocked(bridge.command).mockClear();
    // With no controller connected, Enter is the keyboard's: it pins. (While one is connected,
    // Enter counts as its A, as a Steam layout sends it.)
    act(() => sendPads?.([]));
    // Past the echo window, so the key isn't taken for the pad's A (dedupe.ts).
    await act(() => new Promise((r) => setTimeout(r, 150)));
    act(() => tile.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent()).toContainEqual({ type: 'toggle_pin', tile: 1 }));
  });

  it('R3 on a Live card without a pin says where pinning works', async () => {
    await setup(null);
    press(BTN.R3);
    expect(await screen.findByText('Focus a multiview tile to pin it')).toBeInTheDocument();
  });

  it('X mutes every stream; Y goes fullscreen, from the Live page too', async () => {
    // The document Fullscreen API, so the browser shell can enter.
    let full: Element | null = null;
    const request = vi.fn(async () => {
      full = document.documentElement;
    });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    const root = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
    const before = root.requestFullscreen;
    root.requestFullscreen = request;
    try {
      const { user } = await setup(null);
      await user.click(within(nav()).getByRole('button', { name: 'Multiview' }));
      press(BTN.X);
      expect(await screen.findByRole('button', { name: 'Unmute all' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      press(BTN.X);
      expect(await screen.findByRole('button', { name: 'Mute all' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      await user.click(within(nav()).getByRole('button', { name: 'Live' }));
      press(BTN.Y);
      await waitFor(() => expect(app()).toHaveAttribute('data-fullscreen', '1'));
      await waitFor(() => expect(app()).toHaveAttribute('data-app-fullscreen', '1'));
      expect(request).toHaveBeenCalled();
    } finally {
      root.requestFullscreen = before;
      Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });

  it('Esc goes back to the page you came from', async () => {
    const { user } = await setup(null);
    const start = current();
    await user.keyboard('j');
    expect(current()).toBe('News');
    await user.keyboard('{Escape}');
    expect(current()).toBe(start);
  });

  it('has no skip link for focus to land on', async () => {
    await setup(null);
    expect(screen.queryByRole('link', { name: 'Skip to games' })).toBeNull();
  });

  /** jsdom lays nothing out: give two nav buttons a box, one above the other. */
  function layOut() {
    const box = (left: number, top: number) =>
      ({
        left,
        top,
        right: left + 100,
        bottom: top + 40,
        width: 100,
        height: 40,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    const live = within(nav()).getByRole('button', { name: 'Live' });
    const news = within(nav()).getByRole('button', { name: 'News' });
    live.getBoundingClientRect = () => box(0, 0);
    news.getBoundingClientRect = () => box(0, 100);
    return { live, news };
  }
  const volume = () =>
    screen.getByRole('slider', { name: 'Volume, all streams' }).getAttribute('aria-valuenow');

  it('moves focus with the arrows (as a Steam layout sends them), never the volume', async () => {
    const { user } = await setup(null);
    const { live, news } = layOut();
    const before = volume();
    live.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(news);
    expect(volume()).toBe(before);
  });

  it('sets the volume with − and +', async () => {
    const { user } = await setup(null);
    const before = Number(volume());
    await user.keyboard('--');
    expect(Number(volume())).toBe(before - 10);
    await user.keyboard('=');
    expect(Number(volume())).toBe(before - 5);
    await user.keyboard('+');
    expect(Number(volume())).toBe(before);
  });
});
