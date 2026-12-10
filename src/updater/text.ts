/**
 * Update strings: Texture Manager 2's English `settings.updates` (`src/i18n/locales/en/settings.ts`),
 * with "Texture Manager 2" → "EndZone". EndZone has no i18n, so these are plain functions.
 * TM2's `installBlocked`, `waitForOperation` and `androidUnavailable` are left out: EndZone has no
 * long-running operation that has to finish before an install.
 */
export const UPDATE_TEXT = {
  title: 'Updates',
  subtitle: 'See if a newer version is available',
  checkForUpdates: 'Check for updates',
  checking: 'Checking…',
  upToDate: (version: string) => `You are on the latest version (v${version}).`,
  available: (version: string, current: string) => `Version ${version} is available (you have v${current}).`,
  unsupported: 'Update checks require the installed app.',
  noBuild: (version: string) => `No update is published for this device yet (you have v${version}).`,
  checkFailed: (error: string) => `Could not check for updates. ${error}`,
  androidInstallHint: 'Android will ask permission to install updates from this app if not already allowed.',
  installPermissionRequired: 'Allow installs from EndZone in system settings, then try again.',
  integrityFailed: 'The downloaded update failed integrity verification.',
  installing: 'Downloading and installing…',
  downloading: (percent: number) => `Downloading update… ${percent}%`,
  installAndRestart: 'Install and restart',
  installApk: 'Download and install',
  availableTitle: 'Update available',
  availableMeta: 'Install and restart to apply this version.',
  availableMetaAndroid: 'Download the APK, then confirm the system install prompt.',
  simulateNote:
    "Simulated update mode (?simulateUpdate=1 or localStorage['endzone.simulateUpdate']=1) — install is a fake download only.",
  later: 'Later',
  dismiss: 'Dismiss update',
} as const;
