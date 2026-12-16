import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { DEFAULT_SETTINGS } from './bridge';
import { BTN, type PadSnapshot } from './lib/input/gamepad';
import { mockBridge, snapshot } from './test/fixtures';
import type { Settings, SourcesState } from './types';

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

async function start(settings: Partial<Settings>, sources: SourcesState['sources'] = []) {
  localStorage.removeItem('endzone.rail');
  const saved: Settings = { ...DEFAULT_SETTINGS, ...settings };
  const bridge = mockBridge(snapshot(), saved);
  bridge.listSources = vi.fn(async () => ({ sources, tiles: [] }));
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

const setupDialog = () => screen.queryByRole('dialog', { name: 'Welcome to EndZone' });

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove('ez-pad');
  sendPads = null;
});

describe('First-run setup in the app (Blitz ez-007)', () => {
  it('opens by itself on a first run, and skipping saves it so it does not open again', async () => {
    const { bridge, user } = await start({ setupDone: false });
    expect(await screen.findByRole('dialog', { name: 'Welcome to EndZone' })).toBeInTheDocument();
    await user.click(within(setupDialog()!).getAllByRole('button', { name: /^Skip setup/ })[0]!);
    await waitFor(() => expect(setupDialog()).toBeNull());
    expect(bridge.saveSettings).toHaveBeenCalledWith({ setupDone: true });
  });

  it('does not open when setup was done', async () => {
    const done = await start({ setupDone: true });
    await waitFor(() => expect(done.bridge.listSources).toHaveBeenCalled());
    expect(setupDialog()).toBeNull();
  });

  it('does not open for someone who already has a source', async () => {
    const { bridge } = await start({ setupDone: false }, [
      {
        id: 's1',
        label: 'Mine',
        kind: { kind: 'stream_url', url: 'https://example.invalid/a.m3u8' },
        broadcastHint: null,
        origin: 'user',
      },
    ]);
    await waitFor(() => expect(bridge.listSources).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(setupDialog()).toBeNull();
  });

  it('finishing on All set saves it and opens the page picked', async () => {
    const { bridge, user } = await start({ setupDone: false });
    await screen.findByRole('dialog', { name: 'Welcome to EndZone' });
    await user.click(screen.getByRole('button', { name: /^Start( Enter)?$/ }));
    for (let i = 2; i < 9; i++) await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(await screen.findByRole('dialog', { name: 'You’re all set' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Multiview' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'You’re all set' })).toBeNull());
    expect(bridge.saveSettings).toHaveBeenCalledWith({ setupDone: true });
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    expect(within(nav).getByRole('button', { current: 'page' })).toHaveTextContent('Multiview');
  });

  it('Settings › Run setup again opens step 1 and keeps the current choices', async () => {
    const { bridge, user } = await start({ setupDone: true, favoriteSports: ['hockey'] });
    await user.click(document.getElementById('open-settings')!);
    const settings = await screen.findByRole('dialog', { name: /Settings/ });
    // Both entries: under the section list and the First-run setup row in 01 Data.
    const reruns = within(settings).getAllByRole('button', { name: 'Run setup again' });
    expect(reruns).toHaveLength(2);
    expect(within(settings).getByText('First-run setup')).toBeInTheDocument();
    await user.click(reruns[0]!);
    expect(await screen.findByRole('dialog', { name: 'Welcome to EndZone' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Settings/ })).toBeNull();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
    // The Sports step shows what was already picked.
    await user.click(screen.getByRole('button', { name: /^Start( Enter)?$/ }));
    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(screen.getByRole('button', { name: 'Hockey, NHL' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('with a controller: LB / RB move between steps, Menu opens Settings over setup, B closes it first', async () => {
    await start({ setupDone: false });
    await screen.findByRole('dialog', { name: 'Welcome to EndZone' });
    press(BTN.RB);
    expect(await screen.findByRole('dialog', { name: 'Where do scores come from?' })).toBeInTheDocument();
    press(BTN.RB);
    expect(await screen.findByRole('dialog', { name: 'Which sports do you follow?' })).toBeInTheDocument();
    press(BTN.LB);
    expect(await screen.findByRole('dialog', { name: 'Where do scores come from?' })).toBeInTheDocument();
    // The hint bar speaks for setup.
    const hints = await screen.findByRole('note', { name: 'Controls' });
    expect(hints).toHaveTextContent('Back a step');
    expect(hints).toHaveTextContent('Previous / next step');
    press(BTN.MENU);
    const settings = await screen.findByRole('dialog', { name: /Settings/ });
    // Settings is the top layer once it has focus.
    await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));
    press(BTN.B);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Settings/ })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Where do scores come from?' })).toBeInTheDocument();
    // B again: one step back, to Welcome.
    press(BTN.B);
    expect(await screen.findByRole('dialog', { name: 'Welcome to EndZone' })).toBeInTheDocument();
  });

  it('step 8 starts on Waiting: RB into it, LB/RB under Settings, and Run setup again do not stick', async () => {
    const { user } = await start({ setupDone: false });
    await screen.findByRole('dialog', { name: 'Welcome to EndZone' });
    for (let i = 0; i < 7; i++) press(BTN.RB);
    const step8 = () => screen.getByRole('dialog', { name: 'Your controller is ready' });
    expect(await screen.findByRole('dialog', { name: 'Your controller is ready' })).toBeInTheDocument();
    expect(within(step8()).getByText('Waiting')).toBeInTheDocument();
    expect(within(step8()).queryByText(/pressed/)).toBeNull();

    press(BTN.MENU);
    const settings = await screen.findByRole('dialog', { name: /Settings/ });
    press(BTN.RB);
    press(BTN.LB);
    await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));
    press(BTN.B);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Settings/ })).toBeNull());
    expect(step8()).toBeInTheDocument();
    expect(within(step8()).getByText('Waiting')).toBeInTheDocument();
    expect(within(step8()).queryByText(/pressed/)).toBeNull();

    press(BTN.X);
    expect(within(step8()).getByText('X pressed')).toBeInTheDocument();
    press(BTN.RB);
    expect(await screen.findByRole('dialog', { name: /all set/i })).toBeInTheDocument();
    press(BTN.LB);
    expect(await screen.findByRole('dialog', { name: 'Your controller is ready' })).toBeInTheDocument();
    expect(within(step8()).getByText('Waiting')).toBeInTheDocument();

    press(BTN.X);
    expect(within(step8()).getByText('X pressed')).toBeInTheDocument();
    press(BTN.MENU);
    const again = await screen.findByRole('dialog', { name: /Settings/ });
    await user.click(within(again).getAllByRole('button', { name: 'Run setup again' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Welcome to EndZone' })).toBeInTheDocument();
    for (let i = 0; i < 7; i++) press(BTN.RB);
    expect(await screen.findByRole('dialog', { name: 'Your controller is ready' })).toBeInTheDocument();
    expect(within(step8()).getByText('Waiting')).toBeInTheDocument();
    expect(within(step8()).queryByText(/pressed/)).toBeNull();
  });
});
