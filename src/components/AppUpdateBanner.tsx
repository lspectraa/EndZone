import { useState } from 'react';
import { CloseIcon, DownloadIcon, RefreshIcon } from './icons';
import { isAndroidPlatform, isSimulateUpdateEnabled } from '../updater/platform';
import { shouldShowReleaseNotes } from '../updater/notes';
import { UPDATE_TEXT } from '../updater/text';
import {
  dismissPendingUpdate,
  downloadAndInstallPendingUpdate,
  needsInstallPermission,
  openInstallPermissionSettings,
  relaunchAppAfterUpdate,
  type AvailableAppUpdate,
  type UpdateDownloadProgress,
} from '../updater/updater';

type AppUpdateBannerProps = {
  update: AvailableAppUpdate;
  onDismiss: () => void;
  /** `mobile` for the phone UI (styles only). */
  variant?: 'desktop' | 'mobile';
};

/**
 * "Update available" banner (Texture Manager 2's `AppUpdateBanner`): the version step, notes,
 * "Install and restart" (desktop) or "Download and install" (Android), progress, errors and
 * "Later". On Android it first makes sure EndZone may install packages.
 */
export function AppUpdateBanner({ update, onDismiss, variant = 'desktop' }: AppUpdateBannerProps) {
  const android = isAndroidPlatform();
  const simulate = isSimulateUpdateEnabled();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);

  const handleInstall = async (): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (android && !simulate && (await needsInstallPermission())) {
        await openInstallPermissionSettings();
        setBusy(false);
        setError(UPDATE_TEXT.installPermissionRequired);
        return;
      }

      await downloadAndInstallPendingUpdate((next) => {
        setProgress(next);
      });
      if (!android && !simulate) {
        await relaunchAppAfterUpdate();
      }
      setBusy(false);
    } catch (err) {
      setBusy(false);
      const message = err instanceof Error ? err.message : String(err);
      setError(message === 'INTEGRITY_FAILED' ? UPDATE_TEXT.integrityFailed : message);
    }
  };

  const handleDismiss = (): void => {
    dismissPendingUpdate();
    onDismiss();
  };

  const percent =
    progress && progress.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;
  const showNotes = shouldShowReleaseNotes(update.notes);

  return (
    <div
      className={`update-banner${variant === 'mobile' ? ' update-banner--mobile' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="update-banner-main">
        <span className="update-banner-icon" aria-hidden="true">
          <DownloadIcon />
        </span>
        <div className="update-banner-copy">
          <div className="update-banner-headline">
            <p className="update-banner-title">{UPDATE_TEXT.availableTitle}</p>
            <span className="update-banner-pill">
              v{update.currentVersion}
              <span className="update-banner-arrow" aria-hidden="true">
                →
              </span>
              <span className="sr-only"> to </span>v{update.version}
            </span>
          </div>
          <p className="update-banner-meta">
            {android ? UPDATE_TEXT.availableMetaAndroid : UPDATE_TEXT.availableMeta}
          </p>
          {showNotes ? <p className="update-banner-notes">{update.notes}</p> : null}
          {error ? (
            <p className="update-banner-error" role="alert">
              {error}
            </p>
          ) : null}
          {busy ? (
            <div className="update-banner-progress-block">
              <p className="update-banner-progress">
                {percent !== null ? UPDATE_TEXT.downloading(percent) : UPDATE_TEXT.installing}
              </p>
              <div className="update-banner-track" aria-hidden="true">
                <div
                  className={`update-banner-fill${percent === null ? ' update-banner-fill--indeterminate' : ''}`}
                  style={percent !== null ? { width: `${percent}%` } : undefined}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="update-banner-actions">
        <button
          type="button"
          className="update-banner-install"
          disabled={busy}
          onClick={() => {
            void handleInstall();
          }}
        >
          <span className={busy ? 'update-banner-spin' : undefined} aria-hidden="true">
            <RefreshIcon />
          </span>
          {busy ? UPDATE_TEXT.installing : android ? UPDATE_TEXT.installApk : UPDATE_TEXT.installAndRestart}
        </button>
        <button
          type="button"
          className="update-banner-later"
          disabled={busy}
          onClick={handleDismiss}
          aria-label={UPDATE_TEXT.dismiss}
        >
          <CloseIcon />
          {UPDATE_TEXT.later}
        </button>
      </div>
    </div>
  );
}
