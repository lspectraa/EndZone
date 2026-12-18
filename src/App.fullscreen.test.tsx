import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { App } from './App';
import { ECHO_WINDOW_MS } from './lib/input/dedupe';
import type { PadSnapshot } from './lib/input/gamepad';
import { BTN } from './lib/input/gamepad';
import { mockBridge, snapshot } from './test/fixtures';
import type { DisplayMode } from './types';

/**
 * App fullscreen is the OS window (the document Fullscreen API in these tests).
 * Game fullscreen is the multiview layout (`data-fullscreen`). Entering it fullscreens
 * the window. Leaving it restores a window this session took, and leaves one that was
 * already fullscreen.
 */
const deck: DisplayMode = {
  gameMode: { detected: true, signals: ['XDG_CURRENT_DESKTOP=gamescope'] },
  launchFullscreen: false,
  fullscreen: true,
};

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

function press(button: number) {
  act(() => sendPads?.([pad([button])]));
  act(() => sendPads?.([pad()]));
}

function installDocumentFullscreen(startOn: boolean) {
  let current: Element | null = startOn ? document.documentElement : null;
  const request = vi.fn(async () => {
    current = document.documentElement;
  });
  const exit = vi.fn(async () => {
    current = null;
  });
  const own = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => current,
  });
  const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
  const prevRequest = el.requestFullscreen;
  const prevExit = document.exitFullscreen;
  el.requestFullscreen = request;
  document.exitFullscreen = exit;
  return {
    request,
    exit,
    get on() {
      return current != null;
    },
    restore() {
      Object.defineProperty(el, 'requestFullscreen', { configurable: true, writable: true, value: prevRequest });
      document.exitFullscreen = prevExit;
      if (own) Object.defineProperty(document, 'fullscreenElement', own);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    },
  };
}

async function setup(opts?: { gameMode?: boolean }) {
  localStorage.removeItem('endzone.rail');
  localStorage.removeItem('endzone.layout');
  localStorage.removeItem('endzone.dock');
  const bridge = mockBridge(snapshot());
  if (opts?.gameMode) bridge.displayMode = vi.fn(async () => deck);
  bridge.onPads = (cb) => {
    sendPads = cb;
    return () => {
      sendPads = null;
    };
  };
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  if (opts?.gameMode) await waitFor(() => expect(bridge.displayMode).toHaveBeenCalled());
  await screen.findByRole('slider', { name: 'Volume, all streams' });
  await act(async () => {
    await Promise.resolve();
  });
  return { user };
}

const app = () => document.querySelector('.app')!;

async function enterWith(user: Awaited<ReturnType<typeof setup>>['user'], how: 'y' | 'f' | 'dock') {
  if (how === 'y') press(BTN.Y);
  else if (how === 'f') await user.keyboard('f');
  else await user.click(await screen.findByRole('button', { name: 'Fullscreen' }));
  await waitFor(() => expect(app()).toHaveAttribute('data-fullscreen', '1'));
}

async function exitWith(user: Awaited<ReturnType<typeof setup>>['user'], how: 'y' | 'f' | 'dock') {
  if (how === 'y') press(BTN.Y);
  else if (how === 'f') await user.keyboard('f');
  else {
    await user.keyboard('h');
    await user.click(await screen.findByRole('button', { name: 'Exit fullscreen' }));
  }
  await waitFor(() => expect(app()).not.toHaveAttribute('data-fullscreen'));
}

let fs: ReturnType<typeof installDocumentFullscreen> | null = null;

function expectWindow(on: boolean) {
  expect(fs!.request).not.toHaveBeenCalled();
  expect(fs!.exit).not.toHaveBeenCalled();
  expect(fs!.on).toBe(on);
  if (on) expect(app()).toHaveAttribute('data-app-fullscreen', '1');
  else expect(app()).not.toHaveAttribute('data-app-fullscreen');
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  fs?.restore();
  fs = null;
  sendPads = null;
  vi.restoreAllMocks();
});

describe('app fullscreen follows game fullscreen', () => {
  it('keeps an app-fullscreen window fullscreen through Y, F and the Dock', async () => {
    fs = installDocumentFullscreen(true);
    const { user } = await setup();
    await waitFor(() => expect(app()).toHaveAttribute('data-app-fullscreen', '1'));
    expect(app()).not.toHaveAttribute('data-fullscreen');

    for (const how of ['y', 'f', 'dock'] as const) {
      await enterWith(user, how);
      expectWindow(true);
      await exitWith(user, how);
      expectWindow(true);
    }
  });

  it('leaves app fullscreen alone when game fullscreen ends by leaving the Multiview', async () => {
    fs = installDocumentFullscreen(true);
    const { user } = await setup();
    await waitFor(() => expect(app()).toHaveAttribute('data-app-fullscreen', '1'));
    await enterWith(user, 'f');
    await user.keyboard('j');
    await screen.findByRole('heading', { level: 1, name: 'News' });
    await waitFor(() => expect(app()).not.toHaveAttribute('data-fullscreen'));
    expectWindow(true);
  });

  it('fullscreens the app window with the multiview and restores it on exit', async () => {
    fs = installDocumentFullscreen(false);
    const { user } = await setup();
    await act(async () => {
      await Promise.resolve();
    });
    expect(app()).not.toHaveAttribute('data-app-fullscreen');
    expect(fs!.request).not.toHaveBeenCalled();

    for (const how of ['y', 'f', 'dock'] as const) {
      await enterWith(user, how);
      await waitFor(() => expect(app()).toHaveAttribute('data-app-fullscreen', '1'));
      expect(fs!.on).toBe(true);
      await exitWith(user, how);
      await waitFor(() => expect(fs!.exit).toHaveBeenCalled());
      expect(app()).not.toHaveAttribute('data-app-fullscreen');
      expect(fs!.on).toBe(false);
      fs!.request.mockClear();
      fs!.exit.mockClear();
    }
  });

  it('does not let Game Mode controls turn app fullscreen off', async () => {
    fs = installDocumentFullscreen(true);
    const { user } = await setup({ gameMode: true });
    await waitFor(() => expect(app()).toHaveAttribute('data-app-fullscreen', '1'));
    expect(app()).not.toHaveAttribute('data-fullscreen');

    for (const how of ['y', 'f', 'dock'] as const) {
      await enterWith(user, how);
      expectWindow(true);
      await exitWith(user, how);
      expectWindow(true);
    }

    await enterWith(user, 'f');
    press(BTN.B);
    await waitFor(() => expect(app()).not.toHaveAttribute('data-fullscreen'));
    expect(screen.getByRole('button', { name: 'Multiview' })).toHaveAttribute('aria-current', 'page');
    expectWindow(true);

    // B and Esc are the same back action. A second one inside the echo window is dropped.
    await new Promise((r) => setTimeout(r, ECHO_WINDOW_MS + 30));
    await enterWith(user, 'f');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(app()).not.toHaveAttribute('data-fullscreen'));
    expect(screen.getByRole('button', { name: 'Multiview' })).toHaveAttribute('aria-current', 'page');
    expectWindow(true);

    await enterWith(user, 'y');
    await user.keyboard('j');
    await screen.findByRole('heading', { level: 1, name: 'News' });
    await waitFor(() => expect(app()).not.toHaveAttribute('data-fullscreen'));
    expectWindow(true);
  });
});
