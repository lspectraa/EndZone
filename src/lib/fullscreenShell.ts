/**
 * Talks to the window for app fullscreen. The desktop app uses one shell command (`window_mode`)
 * so the webview never gets the general window API. A plain browser (dev, tests) uses the
 * document Fullscreen API, which restores the window itself. Android is a no-op.
 * Game fullscreen calls `setFullscreen` when it enters, and `setFullscreen` plus `applyFix`
 * when it leaves a window this session fullscreened. It also reads the frame so a window that
 * was already fullscreen is left alone.
 */
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';
import { onAndroidShell } from '../bridge/mobileNative';
import { windowMode } from '../bridge/tauri';
import {
  FULLSCREEN_UNAVAILABLE,
  normalizeFrame,
  type RestoreFix,
  type ShellKind,
  type WindowFrame,
} from './fullscreen';

/** The OS tells the page when fullscreen changes without this app asking (the window button). */
export const OS_FULLSCREEN_EVENT = 'window-fullscreen';

export interface FullscreenDriver {
  kind: ShellKind;
  readFrame(): Promise<WindowFrame | null>;
  setFullscreen(on: boolean): Promise<void>;
  applyFix(fix: Exclude<RestoreFix, { type: 'none' }>): Promise<void>;
  /** Fires when fullscreen changes outside `setFullscreen`. */
  subscribe(onChange: (on: boolean) => void): () => void;
}

type FullscreenElement = HTMLElement & {
  requestFullscreen?: () => Promise<void>;
};

export function createFullscreenDriver(): FullscreenDriver {
  if (onAndroidShell()) return androidDriver();
  if (inTauri()) return desktopDriver();
  return browserDriver();
}

function androidDriver(): FullscreenDriver {
  return {
    kind: 'android',
    async readFrame() {
      return null;
    },
    async setFullscreen() {
      return undefined;
    },
    async applyFix() {
      return undefined;
    },
    subscribe() {
      return () => undefined;
    },
  };
}

function browserDriver(): FullscreenDriver {
  return {
    kind: 'browser',
    async readFrame() {
      const width = window.outerWidth || window.innerWidth;
      const height = window.outerHeight || window.innerHeight;
      return {
        fullscreen: document.fullscreenElement != null,
        maximized: false,
        x: typeof window.screenX === 'number' ? window.screenX : null,
        y: typeof window.screenY === 'number' ? window.screenY : null,
        width,
        height,
      };
    },
    async setFullscreen(on: boolean) {
      const el = document.documentElement as FullscreenElement;
      if (on) {
        if (document.fullscreenElement) return;
        if (typeof el.requestFullscreen !== 'function') throw new Error(FULLSCREEN_UNAVAILABLE);
        await el.requestFullscreen();
        return;
      }
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen();
      }
    },
    async applyFix() {
      // The document Fullscreen API puts the previous window back on its own.
      return undefined;
    },
    subscribe(onChange) {
      const on = () => onChange(document.fullscreenElement != null);
      document.addEventListener('fullscreenchange', on);
      return () => document.removeEventListener('fullscreenchange', on);
    },
  };
}

async function callWindow(args: Record<string, unknown>): Promise<unknown> {
  try {
    return await windowMode(args);
  } catch {
    // The shell's wording (an ACL refusal, a window-manager error) stays off the screen.
    throw new Error(FULLSCREEN_UNAVAILABLE);
  }
}

function desktopDriver(): FullscreenDriver {
  return {
    kind: 'desktop',
    async readFrame() {
      return normalizeFrame(await callWindow({ op: 'frame' }));
    },
    async setFullscreen(on: boolean) {
      await callWindow({ op: 'fullscreen', on });
    },
    async applyFix(fix) {
      switch (fix.type) {
        case 'maximize':
          await callWindow({ op: 'restore', maximized: true, x: 0, y: 0, width: 0, height: 0 });
          return;
        case 'geometry':
          await callWindow({
            op: 'restore',
            maximized: false,
            x: fix.x,
            y: fix.y,
            width: fix.width,
            height: fix.height,
          });
          return;
        default: {
          const never: never = fix;
          return never;
        }
      }
    },
    subscribe(onChange) {
      let stop: (() => void) | null = null;
      let dead = false;
      void listen<boolean>(OS_FULLSCREEN_EVENT, (event) => {
        if (typeof event.payload === 'boolean') onChange(event.payload);
      }).then((unlisten) => {
        if (dead) unlisten();
        else stop = unlisten;
      });
      return () => {
        dead = true;
        stop?.();
      };
    },
  };
}
