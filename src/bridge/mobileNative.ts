import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/**
 * Phone bridge: the Android media plugin behind the shell's `mobile_media` command
 * (src-tauri/src/mobile.rs). Everywhere else (desktop, browser preview, tests) it is a no-op, so
 * the mobile UI can call it unconditionally.
 */

export type MediaCommand =
  | { type: 'set_session'; active: boolean; title: string; subtitle: string; muted: boolean }
  | { type: 'set_pip'; allowed: boolean }
  | { type: 'enter_pip' }
  | { type: 'set_immersive'; on: boolean }
  | { type: 'set_keep_awake'; on: boolean }
  | { type: 'get_state' }
  | { type: 'set_system_volume'; level: number }
  | { type: 'release_focus' }
  | { type: 'request_notifications' };

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface NativeState {
  pip: boolean;
  pipSupported: boolean;
  /** Phone media volume (STREAM_MUSIC), 0…systemMax. */
  systemVolume: number;
  systemMax: number;
  /** System bars + display cutout, in CSS px (dp). */
  insets: Insets;
  notifications: 'granted' | 'denied' | 'prompt' | 'unknown';
  sessionActive: boolean;
  /** The phone's battery saver is on. */
  powerSave: boolean;
}

/** Events from the phone (Kotlin → Rust channel → `mobile-media` app event). */
export type NativeEvent =
  | { type: 'pip'; active: boolean }
  /** Notification, Bluetooth or PiP button. EndZone has no play/pause: they mute and unmute. */
  | { type: 'media_action'; action: 'mute' | 'unmute' | 'toggle_mute' | 'stop' }
  /** Headphones or a Bluetooth device disconnected: mute before the speaker plays. */
  | { type: 'noisy' }
  | { type: 'focus'; state: 'gain' | 'loss' | 'loss_transient' | 'duck' }
  | { type: 'volume'; level: number; max: number }
  | { type: 'insets'; insets: Insets }
  | { type: 'power_save'; on: boolean }
  /** On every return to the app: the permission prompt or the phone's settings may have changed it. */
  | { type: 'notifications'; state: NativeState['notifications'] }
  | { type: 'lifecycle'; state: 'foreground' | 'background' };

export interface NativeMedia {
  /**
   * True in the Android app until the plugin turns out not to answer (a failed `get_state`
   * probe). The UI waits for a probe that returns a state before it uses the phone features.
   */
  readonly available: boolean;
  /**
   * Runs a command; resolves to the phone's state, or null where there is no phone or the call
   * failed (then `lastError` says why, and the dev console has a warning).
   */
  command(cmd: MediaCommand): Promise<NativeState | null>;
  /** Why the last command failed; null after a call that worked. */
  readonly lastError: string | null;
  /** Listen for phone events. Returns an unsubscribe function. */
  subscribe(onEvent: (e: NativeEvent) => void): () => void;
}

const num = (v: unknown, dflt = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);

function parseInsets(v: unknown): Insets {
  const o = (v ?? {}) as Record<string, unknown>;
  const px = (k: string) => Math.max(0, Math.min(200, num(o[k])));
  return { top: px('top'), bottom: px('bottom'), left: px('left'), right: px('right') };
}

function parseNotifications(v: unknown): NativeState['notifications'] {
  return v === 'granted' || v === 'denied' || v === 'prompt' ? v : 'unknown';
}

/** Validate a state object from the plugin (missing fields fall back to safe values). */
export function parseNativeState(v: unknown): NativeState {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    pip: o.pip === true,
    pipSupported: o.pipSupported === true,
    systemVolume: Math.max(0, num(o.systemVolume)),
    systemMax: Math.max(0, num(o.systemMax)),
    insets: parseInsets(o.insets),
    notifications: parseNotifications(o.notifications),
    sessionActive: o.sessionActive === true,
    powerSave: o.powerSave === true,
  };
}

/** Validate one event payload; anything unexpected is dropped. */
export function parseNativeEvent(v: unknown): NativeEvent | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  switch (o.type) {
    case 'pip':
      return { type: 'pip', active: o.active === true };
    case 'media_action':
      return o.action === 'mute' || o.action === 'unmute' || o.action === 'toggle_mute' || o.action === 'stop'
        ? { type: 'media_action', action: o.action }
        : null;
    case 'noisy':
      return { type: 'noisy' };
    case 'focus':
      return o.state === 'gain' || o.state === 'loss' || o.state === 'loss_transient' || o.state === 'duck'
        ? { type: 'focus', state: o.state }
        : null;
    case 'volume':
      return { type: 'volume', level: Math.max(0, num(o.level)), max: Math.max(0, num(o.max)) };
    case 'insets':
      return { type: 'insets', insets: parseInsets(o.insets) };
    case 'power_save':
      return { type: 'power_save', on: o.on === true };
    case 'notifications': {
      const state = parseNotifications(o.state);
      return state === 'unknown' ? null : { type: 'notifications', state };
    }
    case 'lifecycle':
      return o.state === 'foreground' || o.state === 'background'
        ? { type: 'lifecycle', state: o.state }
        : null;
    default:
      return null;
  }
}

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : 'Unknown error';

/** Highest media volume any phone reports (STREAM_MUSIC is 15–25 steps; some go to 150). */
const MAX_SYSTEM_VOLUME = 1000;

/** The phone's media volume as the shell takes it: a whole number in 0…max. */
export function clampSystemVolume(level: number, max: number | null): number {
  const top = max != null && max > 0 ? max : MAX_SYSTEM_VOLUME;
  return Number.isFinite(level) ? Math.max(0, Math.min(top, Math.round(level))) : 0;
}

/** The Android app: the shell's `mobile_media` command and the `mobile-media` event. */
export class AndroidMedia implements NativeMedia {
  /** null until the first `get_state` answers. */
  private answered: boolean | null = null;
  private max: number | null = null;
  lastError: string | null = null;

  get available(): boolean {
    return this.answered !== false;
  }

  async command(cmd: MediaCommand): Promise<NativeState | null> {
    const sent: MediaCommand =
      cmd.type === 'set_system_volume' ? { ...cmd, level: clampSystemVolume(cmd.level, this.max) } : cmd;
    try {
      const s = parseNativeState(await invoke<unknown>('mobile_media', { cmd: sent }));
      this.answered = true;
      this.lastError = null;
      if (s.systemMax > 0) this.max = s.systemMax;
      return s;
    } catch (e) {
      this.lastError = errorText(e);
      // The probe failed before anything worked: the plugin isn't in this build.
      if (cmd.type === 'get_state' && this.answered !== true) this.answered = false;
      console.warn(`EndZone phone media: ${cmd.type} failed: ${this.lastError}`);
      return null;
    }
  }

  subscribe(onEvent: (e: NativeEvent) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    listen<unknown>('mobile-media', (e) => {
      const ev = parseNativeEvent(e.payload);
      if (ev) onEvent(ev);
    }).then(
      (u) => {
        if (closed) u();
        else unlisten = u;
      },
      (e: unknown) => {
        this.lastError = errorText(e);
        console.warn(`EndZone phone media: no phone events: ${this.lastError}`);
      },
    );
    return () => {
      closed = true;
      unlisten?.();
    };
  }
}

/** No phone: desktop, the browser preview and tests. */
export class NoNativeMedia implements NativeMedia {
  readonly available = false;
  readonly lastError = null;
  async command(_cmd: MediaCommand): Promise<NativeState | null> {
    return null;
  }
  subscribe(): () => void {
    return () => undefined;
  }
}

/** The Android app has the Tauri internals and an Android WebView user agent. */
export function onAndroidShell(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window &&
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent)
  );
}

export function createNativeMedia(): NativeMedia {
  return onAndroidShell() ? new AndroidMedia() : new NoNativeMedia();
}

/** Download progress of an Android APK update, from the `android-update-download-progress` event. */
export interface ApkDownloadProgress {
  downloaded: number;
  total: number | null;
}

/**
 * The Android app's in-app APK updater (Texture Manager 2's; `src-tauri/src/android_update.rs`).
 * Only the Android capability grants these commands; `src/updater/updater.ts` uses them on the
 * Android shell only. The desktop app has the Tauri updater plugin instead.
 */
export const androidUpdate = {
  /** `{ status: 'unsupported' | 'upToDate' | 'available', … }` from android-latest.json. */
  check: () => invoke<unknown>('android_check_app_update'),
  /**
   * Downloads and SHA-256-checks the APK the shell's own last check found; answers `{ path }`.
   * No arguments: the URL and digest never come from the webview.
   */
  download: () => invoke<unknown>('android_download_app_update'),
  /** Opens the system package installer for the downloaded APK. */
  install: (path: string) => invoke<unknown>('android_install_app_update', { path }),
  /** Whether EndZone may install packages ("Install unknown apps"). */
  canInstall: () => invoke<boolean>('android_can_install_packages'),
  /** Opens the "Install unknown apps" settings page for EndZone. */
  openPermissionSettings: () => invoke<unknown>('android_open_install_permission_settings'),
  /** Listens to download progress; resolves to the unlisten function. */
  onProgress: (cb: (p: ApkDownloadProgress) => void) =>
    listen<ApkDownloadProgress>('android-update-download-progress', (e) => cb(e.payload)),
};
