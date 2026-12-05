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
  | { type: 'lifecycle'; state: 'foreground' | 'background' };

export interface NativeMedia {
  /** True in the Android app. */
  readonly available: boolean;
  /** Runs a command; resolves to the phone's state, or null where there is no phone. */
  command(cmd: MediaCommand): Promise<NativeState | null>;
  /** Listen for phone events. Returns an unsubscribe function. */
  subscribe(onEvent: (e: NativeEvent) => void): () => void;
}

const num = (v: unknown, dflt = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);

function parseInsets(v: unknown): Insets {
  const o = (v ?? {}) as Record<string, unknown>;
  const px = (k: string) => Math.max(0, Math.min(200, num(o[k])));
  return { top: px('top'), bottom: px('bottom'), left: px('left'), right: px('right') };
}

/** Validate a state object from the plugin (missing fields fall back to safe values). */
export function parseNativeState(v: unknown): NativeState {
  const o = (v ?? {}) as Record<string, unknown>;
  const n = o.notifications;
  return {
    pip: o.pip === true,
    pipSupported: o.pipSupported === true,
    systemVolume: Math.max(0, num(o.systemVolume)),
    systemMax: Math.max(0, num(o.systemMax)),
    insets: parseInsets(o.insets),
    notifications: n === 'granted' || n === 'denied' || n === 'prompt' ? n : 'unknown',
    sessionActive: o.sessionActive === true,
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
    case 'lifecycle':
      return o.state === 'foreground' || o.state === 'background'
        ? { type: 'lifecycle', state: o.state }
        : null;
    default:
      return null;
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

class AndroidMedia implements NativeMedia {
  readonly available = true;
  async command(cmd: MediaCommand): Promise<NativeState | null> {
    try {
      return parseNativeState(await call<unknown>('mobile_media', { cmd }));
    } catch {
      return null;
    }
  }
  subscribe(onEvent: (e: NativeEvent) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    void listen<unknown>('mobile-media', (e) => {
      const ev = parseNativeEvent(e.payload);
      if (ev) onEvent(ev);
    }).then((u) => {
      if (closed) u();
      else unlisten = u;
    });
    return () => {
      closed = true;
      unlisten?.();
    };
  }
}

/** No phone: desktop, the browser preview and tests. */
export class NoNativeMedia implements NativeMedia {
  readonly available = false;
  async command(): Promise<NativeState | null> {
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
