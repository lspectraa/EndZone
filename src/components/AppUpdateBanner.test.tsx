import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppUpdateBanner } from './AppUpdateBanner';
import { shouldShowReleaseNotes } from '../updater/notes';
import type { AvailableAppUpdate, UpdateDownloadProgress } from '../updater/updater';

const mocks = vi.hoisted(() => ({
  download: vi.fn<(cb?: (p: UpdateDownloadProgress) => void) => Promise<void>>(),
  relaunch: vi.fn<() => Promise<void>>(),
  dismiss: vi.fn<() => void>(),
  needsPermission: vi.fn<() => Promise<boolean>>(),
  openPermission: vi.fn<() => Promise<void>>(),
}));
vi.mock('../updater/updater', () => ({
  downloadAndInstallPendingUpdate: mocks.download,
  relaunchAppAfterUpdate: mocks.relaunch,
  dismissPendingUpdate: mocks.dismiss,
  needsInstallPermission: mocks.needsPermission,
  openInstallPermissionSettings: mocks.openPermission,
}));

const UPDATE: AvailableAppUpdate = {
  version: '0.1.1',
  currentVersion: '0.1.0',
  notes: 'Faster director cuts.',
  date: null,
};

const CI_BODY =
  'Download the file for your device:\n- Windows MSI: EndZone_0.1.1_x64_en-US.msi\n- macOS DMG: Apple Silicon or Intel\n- Android APK: EndZone-0.1.1-android-aarch64.apk';

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.relaunch.mockResolvedValue();
  mocks.needsPermission.mockResolvedValue(false);
  mocks.openPermission.mockResolvedValue();
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.unstubAllGlobals();
});

describe('AppUpdateBanner (desktop)', () => {
  it('shows the title, the version step and the notes in a polite status region', () => {
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} />);
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Update available');
    expect(region).toHaveTextContent('v0.1.0→ to v0.1.1');
    expect(region).toHaveTextContent('Install and restart to apply this version.');
    expect(region).toHaveTextContent('Faster director cuts.');
  });

  it('Install and restart downloads with progress, then relaunches', async () => {
    let report: (p: UpdateDownloadProgress) => void = () => undefined;
    let finish: () => void = () => undefined;
    mocks.download.mockImplementation(
      (cb) =>
        new Promise<void>((resolve) => {
          report = cb!;
          finish = resolve;
        }),
    );
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Install and restart/ }));
    });
    expect(screen.getByRole('button', { name: /Downloading and installing/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dismiss update' })).toBeDisabled();
    expect(screen.getByText('Downloading and installing…', { selector: 'p' })).toBeInTheDocument();
    act(() => report({ downloaded: 50, total: 100 }));
    expect(screen.getByText('Downloading update… 50%')).toBeInTheDocument();
    await act(async () => finish());
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it('a failed install shows the error as an alert', async () => {
    mocks.download.mockRejectedValue(new Error('signature verification failed'));
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Install and restart/ }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('signature verification failed');
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Install and restart/ })).toBeEnabled();
  });

  it('INTEGRITY_FAILED shows the friendly text', async () => {
    mocks.download.mockRejectedValue(new Error('INTEGRITY_FAILED'));
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Install and restart/ }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The downloaded update failed integrity verification.',
    );
  });

  it('Later dismisses the pending update and tells the app', () => {
    const onDismiss = vi.fn();
    render(<AppUpdateBanner update={UPDATE} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update' }));
    expect(mocks.dismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('hides the release workflow body but shows real notes', () => {
    render(<AppUpdateBanner update={{ ...UPDATE, notes: CI_BODY }} onDismiss={() => undefined} />);
    expect(screen.getByRole('status')).not.toHaveTextContent('Windows MSI');
    expect(shouldShowReleaseNotes(CI_BODY)).toBe(false);
    expect(shouldShowReleaseNotes('Review assets, then publish when ready.')).toBe(false);
    expect(shouldShowReleaseNotes('  ')).toBe(false);
    expect(shouldShowReleaseNotes(null)).toBe(false);
    expect(shouldShowReleaseNotes('Fixes the ticker.')).toBe(true);
  });
});

describe('AppUpdateBanner (Android)', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S948B) Mobile' });
  });

  it('says Download and install, and never relaunches in-app', async () => {
    mocks.download.mockResolvedValue();
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} variant="mobile" />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Download the APK, then confirm the system install prompt.',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download and install/ }));
    });
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it('after backing out of the system installer, the button works again (Dec6-E3)', async () => {
    mocks.download.mockResolvedValue();
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} variant="mobile" />);
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download and install/ }));
      });
    }
    expect(mocks.download).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('without the install permission it opens the settings page and explains', async () => {
    mocks.needsPermission.mockResolvedValue(true);
    render(<AppUpdateBanner update={UPDATE} onDismiss={() => undefined} variant="mobile" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download and install/ }));
    });
    expect(mocks.openPermission).toHaveBeenCalledTimes(1);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Allow installs from EndZone in system settings, then try again.',
    );
  });
});
