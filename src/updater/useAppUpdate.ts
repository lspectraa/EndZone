/**
 * Update check state, shared by the desktop and phone UIs. This is Texture Manager 2's
 * `App.tsx` update logic (`runUpdateCheck({ silent })` and the launch check) as a hook:
 *
 * - One silent check 1500 ms after settings load, once per launch (no interval), in the
 *   installed app or in simulate mode.
 * - "Check for updates" in Settings runs a manual check that reports every outcome.
 * - A silent check that fails stays quiet; a manual one says why.
 * - "Later" hides the banner for this session; a later check that finds an update shows it again.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isSimulateUpdateEnabled, isTauriRuntime } from './platform';
import { UPDATE_TEXT } from './text';
import { APP_VERSION, checkForAppUpdate, type AvailableAppUpdate } from './updater';

/** Delay of the launch check after settings load (TM2: 1500 ms). */
export const AUTO_CHECK_DELAY_MS = 1500;

export type UpdateStatusTone = 'success' | 'warning' | 'danger' | 'info';

export type AppUpdateState = {
  availableUpdate: AvailableAppUpdate | null;
  bannerVisible: boolean;
  dismissBanner: () => void;
  runCheck: (options?: { silent?: boolean }) => Promise<void>;
  checkBusy: boolean;
  statusMessage: string | null;
  statusTone: UpdateStatusTone | null;
  /** The running version, as last reported by a check (starts as package.json's). */
  currentVersion: string;
};

export function useAppUpdate({ ready }: { ready: boolean }): AppUpdateState {
  const [availableUpdate, setAvailableUpdate] = useState<AvailableAppUpdate | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<UpdateStatusTone | null>(null);
  const [currentVersion, setCurrentVersion] = useState(APP_VERSION);
  const busyRef = useRef(false);

  const runCheck = useCallback(async (options?: { silent?: boolean }): Promise<void> => {
    const silent = options?.silent ?? false;
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setCheckBusy(true);
    if (!silent) {
      setStatusMessage(UPDATE_TEXT.checking);
      setStatusTone('info');
    }
    try {
      const result = await checkForAppUpdate();
      switch (result.status) {
        case 'unsupported':
          setAvailableUpdate(null);
          setStatusMessage(UPDATE_TEXT.unsupported);
          setStatusTone('warning');
          break;
        case 'upToDate':
          setAvailableUpdate(null);
          setCurrentVersion(result.currentVersion);
          setStatusMessage(UPDATE_TEXT.upToDate(result.currentVersion));
          setStatusTone('success');
          break;
        case 'noBuild':
          setAvailableUpdate(null);
          setCurrentVersion(result.currentVersion);
          setStatusMessage(UPDATE_TEXT.noBuild(result.currentVersion));
          setStatusTone('info');
          break;
        case 'available':
          setAvailableUpdate(result.update);
          setBannerDismissed(false);
          setCurrentVersion(result.update.currentVersion);
          setStatusMessage(UPDATE_TEXT.available(result.update.version, result.update.currentVersion));
          setStatusTone('info');
          break;
        case 'error':
          setAvailableUpdate(null);
          setCurrentVersion(result.currentVersion);
          if (silent) {
            setStatusMessage(null);
            setStatusTone(null);
          } else {
            setStatusMessage(UPDATE_TEXT.checkFailed(result.message));
            setStatusTone('danger');
          }
          break;
        default: {
          const _exhaustive: never = result;
          void _exhaustive;
          break;
        }
      }
    } catch (error) {
      setAvailableUpdate(null);
      if (silent) {
        setStatusMessage(null);
        setStatusTone(null);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        setStatusMessage(UPDATE_TEXT.checkFailed(message));
        setStatusTone('danger');
      }
    } finally {
      busyRef.current = false;
      setCheckBusy(false);
    }
  }, []);

  useEffect(() => {
    // TM2 also checks on Android (its own APK updater); `isTauriRuntime()` covers both.
    const canAutoCheckUpdates = isSimulateUpdateEnabled() || isTauriRuntime();
    if (!ready || !canAutoCheckUpdates) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runCheck({ silent: true });
    }, AUTO_CHECK_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [ready, runCheck]);

  const dismissBanner = useCallback(() => setBannerDismissed(true), []);

  return {
    availableUpdate,
    bannerVisible: availableUpdate != null && !bannerDismissed,
    dismissBanner,
    runCheck,
    checkBusy,
    statusMessage,
    statusTone,
    currentVersion,
  };
}
