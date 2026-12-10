/**
 * App updates, ported from Texture Manager 2's `src/services/tauriUpdater.ts`.
 *
 * - Desktop (Windows, macOS, Linux): the Tauri updater plugin checks `latest.json` on the latest
 *   GitHub release, downloads the signed installer, verifies the signature and installs it; the
 *   process plugin relaunches the app.
 * - Android: the shell's own commands (`src/bridge/mobileNative.ts` `androidUpdate`) read
 *   `android-latest.json`, download the APK, check its SHA-256 and open the system installer.
 * - Simulate mode (`?simulateUpdate=1`): a fake update for trying the UI; nothing is applied.
 *
 * Differences from TM2: the version comes from package.json (EndZone's capabilities don't grant
 * `core:app:allow-version`; `npm run sync:version` keeps every version file equal), and the
 * Android calls go through the bridge (the only files that invoke shell commands).
 */
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { version as packageVersion } from '../../package.json';
import { androidUpdate, type ApkDownloadProgress } from '../bridge/mobileNative';
import { saveStateNow } from '../bridge/tauri';
import {
  isAndroidPlatform,
  isDesktopPlatform,
  isLinuxDesktop,
  isSimulateUpdateEnabled,
  isTauriRuntime,
} from './platform';

/** The app version this UI was built with (package.json; equals tauri.conf.json's). */
export const APP_VERSION: string = packageVersion;

export type UpdateDownloadProgress = ApkDownloadProgress;

export type AvailableAppUpdate = {
  version: string;
  currentVersion: string;
  notes: string | null;
  date: string | null;
};

export type UpdateCheckResult =
  | { status: 'unsupported' }
  | { status: 'upToDate'; currentVersion: string }
  /** The releases carry no build for this platform (Linux; an Android release held back). */
  | { status: 'noBuild'; currentVersion: string }
  | { status: 'available'; update: AvailableAppUpdate }
  | { status: 'error'; message: string; currentVersion: string };

/** The shell keeps the APK's URL and SHA-256 from its own check; the UI only remembers the version. */
type PendingAndroidUpdate = {
  version: string;
};

type AndroidUpdateCheckResult =
  | { status: 'unsupported' }
  | { status: 'upToDate'; currentVersion: string }
  | { status: 'noBuild'; currentVersion: string }
  | {
      status: 'available';
      currentVersion: string;
      version: string;
      notes: string | null;
      date: string | null;
    };

let pendingUpdate: Update | null = null;
let pendingAndroidUpdate: PendingAndroidUpdate | null = null;
let pendingSimulatedUpdate = false;

function clearPendingDesktopUpdate(): void {
  if (pendingUpdate) {
    void pendingUpdate.close().catch(() => {
      // Best-effort cleanup if the updater resource is already closed.
    });
  }
  pendingUpdate = null;
}

function clearPendingUpdate(): void {
  clearPendingDesktopUpdate();
  pendingAndroidUpdate = null;
  pendingSimulatedUpdate = false;
}

function bumpPatchVersion(version: string): string {
  const trimmed = version.trim().replace(/^v/i, '');
  const [core] = trimmed.split(/[-+]/);
  const parts = (core ?? '').split('.');
  const major = Number.parseInt(parts[0] ?? '0', 10) || 0;
  const minor = Number.parseInt(parts[1] ?? '0', 10) || 0;
  const patch = Number.parseInt(parts[2] ?? '0', 10) || 0;
  return `${major}.${minor}.${patch + 1}`;
}

async function checkForSimulatedAppUpdate(currentVersion: string): Promise<UpdateCheckResult> {
  clearPendingUpdate();
  pendingSimulatedUpdate = true;
  const nextVersion = bumpPatchVersion(currentVersion);
  return {
    status: 'available',
    update: {
      version: nextVersion,
      currentVersion,
      notes:
        "Simulated update for UI testing (?simulateUpdate=1 or localStorage['endzone.simulateUpdate']=1). Install runs a fake download only — nothing is applied.",
      date: new Date().toISOString(),
    },
  };
}

async function downloadAndInstallSimulatedUpdate(
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  if (!pendingSimulatedUpdate) {
    throw new Error('No pending update is ready to install.');
  }

  const total = 4_000_000;
  let downloaded = 0;
  const steps = 12;
  const stepBytes = Math.floor(total / steps);
  for (let i = 0; i < steps; i += 1) {
    await new Promise((resolve) => {
      window.setTimeout(resolve, 80);
    });
    downloaded = Math.min(total, downloaded + stepBytes);
    onProgress?.({ downloaded, total });
  }
  onProgress?.({ downloaded: total, total });
  pendingSimulatedUpdate = false;
}

export const UPDATE_CHECK_TIMEOUT_MS = 25_000;
export const UPDATE_CHECK_TIMEOUT_MESSAGE = 'Update check timed out. Please check your network connection.';

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error);
}

/** TM2 asks the shell (`getVersion()`, 5 s timeout) and falls back to this same value. */
export async function getAppPackageVersion(): Promise<string> {
  return APP_VERSION;
}

async function checkForAndroidAppUpdate(currentVersion: string): Promise<UpdateCheckResult> {
  try {
    clearPendingUpdate();
    const result = (await withTimeout(
      androidUpdate.check(),
      UPDATE_CHECK_TIMEOUT_MS,
      UPDATE_CHECK_TIMEOUT_MESSAGE,
    )) as AndroidUpdateCheckResult;

    switch (result.status) {
      case 'unsupported':
        return { status: 'unsupported' };
      case 'upToDate':
        return {
          status: 'upToDate',
          currentVersion: result.currentVersion || currentVersion,
        };
      case 'noBuild':
        // The release has no android-latest.json (Dec 7 audit, E2).
        return {
          status: 'noBuild',
          currentVersion: result.currentVersion || currentVersion,
        };
      case 'available':
        pendingAndroidUpdate = { version: result.version };
        return {
          status: 'available',
          update: {
            version: result.version,
            currentVersion: result.currentVersion || currentVersion,
            notes: result.notes ?? null,
            date: result.date ?? null,
          },
        };
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  } catch (error) {
    clearPendingUpdate();
    return {
      status: 'error',
      message: toErrorMessage(error),
      currentVersion,
    };
  }
}

async function checkForDesktopAppUpdate(currentVersion: string): Promise<UpdateCheckResult> {
  try {
    clearPendingUpdate();
    const update = await withTimeout(check(), UPDATE_CHECK_TIMEOUT_MS, UPDATE_CHECK_TIMEOUT_MESSAGE);
    if (!update) {
      return { status: 'upToDate', currentVersion };
    }

    pendingUpdate = update;
    return {
      status: 'available',
      update: {
        version: update.version,
        currentVersion: update.currentVersion || currentVersion,
        notes: update.body ?? null,
        date: update.date ?? null,
      },
    };
  } catch (error) {
    clearPendingUpdate();
    return {
      status: 'error',
      message: toErrorMessage(error),
      currentVersion,
    };
  }
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const currentVersion = await getAppPackageVersion();

  if (isSimulateUpdateEnabled()) {
    return checkForSimulatedAppUpdate(currentVersion);
  }

  if (!isTauriRuntime()) {
    return { status: 'unsupported' };
  }

  if (isAndroidPlatform()) {
    return checkForAndroidAppUpdate(currentVersion);
  }

  if (isDesktopPlatform()) {
    if (isLinuxDesktop()) {
      // No Linux release builds yet: nothing to ask the updater plugin for (Dec 6 audit, E8).
      clearPendingUpdate();
      return { status: 'noBuild', currentVersion };
    }
    return checkForDesktopAppUpdate(currentVersion);
  }

  return { status: 'unsupported' };
}

async function downloadAndInstallAndroidUpdate(
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  if (!pendingAndroidUpdate) {
    throw new Error('No pending update is ready to install.');
  }

  const unlisten = onProgress
    ? await androidUpdate.onProgress((progress) => {
        onProgress(progress);
      })
    : null;

  try {
    const { path } = (await androidUpdate.download()) as { path: string };
    // `install` resolves when the system installer opens, not when it finishes. The update stays
    // pending so backing out of the installer and tapping install again works (Dec 6 audit, E3);
    // a new check or dismissing the banner clears it.
    await androidUpdate.install(path);
  } catch (error) {
    const message = toErrorMessage(error);
    if (/checksum|integrity|sha-?256/i.test(message)) {
      throw new Error('INTEGRITY_FAILED', { cause: error });
    }
    throw error instanceof Error ? error : new Error(message, { cause: error });
  } finally {
    unlisten?.();
  }
}

async function downloadAndInstallDesktopUpdate(
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  if (!pendingUpdate) {
    throw new Error('No pending update is ready to install.');
  }

  let downloaded = 0;
  let total: number | null = null;

  // A Windows install exits the app from inside `downloadAndInstall` (Dec 6 audit, E7).
  await saveStateBeforeExit();
  await pendingUpdate.downloadAndInstall((event: DownloadEvent) => {
    switch (event.event) {
      case 'Started':
        total = typeof event.data.contentLength === 'number' ? event.data.contentLength : null;
        downloaded = 0;
        onProgress?.({ downloaded, total });
        break;
      case 'Progress':
        downloaded += event.data.chunkLength;
        onProgress?.({ downloaded, total });
        break;
      case 'Finished':
        onProgress?.({ downloaded, total });
        break;
    }
  });

  pendingUpdate = null;
}

export async function downloadAndInstallPendingUpdate(
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  if (pendingSimulatedUpdate || isSimulateUpdateEnabled()) {
    await downloadAndInstallSimulatedUpdate(onProgress);
    return;
  }

  if (isAndroidPlatform()) {
    await downloadAndInstallAndroidUpdate(onProgress);
    return;
  }

  await downloadAndInstallDesktopUpdate(onProgress);
}

export async function relaunchAppAfterUpdate(): Promise<void> {
  if (isAndroidPlatform() || pendingSimulatedUpdate || isSimulateUpdateEnabled()) {
    // System package installer / simulated update — no in-app relaunch.
    return;
  }
  await saveStateBeforeExit();
  await relaunch();
}

/** Best effort: a failed save never blocks the update. */
async function saveStateBeforeExit(): Promise<void> {
  try {
    await saveStateNow();
  } catch {
    // The shell still saves on window close and on its periodic budget save.
  }
}

export function dismissPendingUpdate(): void {
  clearPendingUpdate();
}

export async function needsInstallPermission(): Promise<boolean> {
  if (!isTauriRuntime() || !isAndroidPlatform()) {
    return false;
  }
  try {
    const canInstall = await androidUpdate.canInstall();
    return !canInstall;
  } catch {
    return false;
  }
}

export async function openInstallPermissionSettings(): Promise<void> {
  if (!isTauriRuntime() || !isAndroidPlatform()) {
    return;
  }
  await androidUpdate.openPermissionSettings();
}
