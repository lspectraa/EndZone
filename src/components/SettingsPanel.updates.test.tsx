import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { mockBridge, snapshot } from '../test/fixtures';
import type { AppUpdateState } from '../updater/useAppUpdate';
import { SettingsPanel } from './SettingsPanel';

function appUpdate(patch: Partial<AppUpdateState> = {}): AppUpdateState {
  return {
    availableUpdate: null,
    bannerVisible: false,
    dismissBanner: vi.fn(),
    runCheck: vi.fn(async () => undefined),
    checkBusy: false,
    statusMessage: null,
    statusTone: null,
    currentVersion: '0.1.0',
    ...patch,
  };
}

function open(update: AppUpdateState | undefined, initialTab: 'data' | 'upd' = 'data') {
  render(
    <SettingsPanel
      bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)}
      settings={DEFAULT_SETTINGS}
      initialTab={initialTab}
      onChange={() => undefined}
      onClose={() => undefined}
      appUpdate={update}
    />,
  );
  return userEvent.setup();
}

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Settings sections' }))
    .getAllByRole('tab')
    .map((t) => t.querySelector('b')?.textContent);

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.removeItem('endzone.simulateUpdate');
  window.history.replaceState(null, '', '/');
});

describe('Settings › Updates', () => {
  it('is absent in a plain browser (eleven sections, "of 11")', () => {
    open(appUpdate());
    expect(tabNames()).not.toContain('Updates');
    expect(tabNames()).toHaveLength(11);
    expect(screen.getByText('of 11')).toBeInTheDocument();
  });

  it('is present in the installed app as section 12 of 12, with the version', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    open(appUpdate({ currentVersion: '0.3.2' }));
    expect(tabNames().at(-1)).toBe('Updates');
    expect(screen.getByText('of 12')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Updates/ })).toHaveTextContent('v0.3.2');
  });

  it('is present with ?simulateUpdate=1 and shows the simulate note', () => {
    window.history.replaceState(null, '', '/?simulateUpdate=1');
    open(appUpdate(), 'upd');
    expect(screen.getByRole('heading', { level: 3, name: 'Updates' })).toBeInTheDocument();
    expect(screen.getByText(/Simulated update mode/)).toBeInTheDocument();
  });

  it('needs the update state from the app', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    open(undefined);
    expect(tabNames()).not.toContain('Updates');
  });

  it('"Check for updates" runs a manual check', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const state = appUpdate({
      statusMessage: 'You are on the latest version (v0.1.0).',
      statusTone: 'success',
    });
    const user = open(state, 'upd');
    await user.click(screen.getByRole('button', { name: /Check for updates/ }));
    expect(state.runCheck).toHaveBeenCalledWith({ silent: false });
    expect(screen.getByText('You are on the latest version (v0.1.0).')).toBeInTheDocument();
    expect(screen.queryByText(/Android will ask/)).toBeNull();
  });

  it('is disabled while a check runs', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    open(appUpdate({ checkBusy: true }), 'upd');
    expect(screen.getByRole('button', { name: /Checking…/ })).toBeDisabled();
  });

  it('a failed manual check is an alert', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    open(appUpdate({ statusMessage: 'Could not check for updates. offline', statusTone: 'danger' }), 'upd');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not check for updates. offline');
  });
});
