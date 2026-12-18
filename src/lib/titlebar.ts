/**
 * Which desktop OS draws the ez-016 title bar.
 *
 * Windows gets straight caption buttons in the existing top bar and drops native
 * decorations. macOS keeps the system traffic lights on an overlay title bar and
 * only shifts the logo. Linux was not decided, so it stays on the native frame.
 * Android has no custom title bar. A plain browser (dev, tests) is not a window.
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useState } from 'react';
import { inTauri } from '../bridge';

export type TitlebarPlatform = 'windows' | 'macos' | 'other';

export function titlebarPlatform(tauri: boolean, ua: string): TitlebarPlatform {
  if (!tauri || /Android/i.test(ua)) return 'other';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
  return 'other';
}

export function currentTitlebarPlatform(): TitlebarPlatform {
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent ?? '') : '';
  return titlebarPlatform(inTauri(), ua);
}

/** `html[data-titlebar]` is what the CSS uses to shorten the bar and pad for the lights. */
export function applyTitlebarDataset(platform: TitlebarPlatform = currentTitlebarPlatform()): void {
  if (typeof document === 'undefined') return;
  if (platform === 'windows' || platform === 'macos') {
    document.documentElement.dataset.titlebar = platform;
  } else {
    delete document.documentElement.dataset.titlebar;
  }
}

export function useTitlebarPlatform(): TitlebarPlatform {
  const platform = currentTitlebarPlatform();
  useEffect(() => {
    applyTitlebarDataset(platform);
    return () => {
      delete document.documentElement.dataset.titlebar;
    };
  }, [platform]);
  return platform;
}

export interface WindowChrome {
  focused: boolean;
  maximized: boolean;
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
}

/**
 * Window state for the Windows caption buttons.
 *
 * Double-click maximize is not handled here. Tauri's drag-region script already
 * calls `internal_toggle_maximize` on a double-click of `[data-tauri-drag-region]`,
 * on mouseup for macOS and on the second mousedown for Windows. A second listener
 * would toggle twice.
 */
export function useWindowChrome(platform: TitlebarPlatform): WindowChrome {
  const [focused, setFocused] = useState(true);
  const [maximized, setMaximized] = useState(false);
  const windows = platform === 'windows';

  useEffect(() => {
    if (!windows) return;
    let alive = true;
    const pending: Array<Promise<() => void>> = [];
    const drop = (unlisten: () => void) => {
      if (alive) pending.push(Promise.resolve(unlisten));
      else unlisten();
    };
    const win = getCurrentWindow();
    void win.isFocused().then((on) => {
      if (alive) setFocused(on);
    });
    void win.isMaximized().then((on) => {
      if (alive) setMaximized(on);
    });
    void win.onFocusChanged(({ payload }) => {
      if (alive) setFocused(payload);
    }).then(drop);
    void win
      .onResized(() => {
        void win.isMaximized().then((on) => {
          if (alive) setMaximized(on);
        });
      })
      .then(drop);
    return () => {
      alive = false;
      void Promise.all(pending).then((stops) => {
        for (const stop of stops) stop();
      });
    };
  }, [windows]);

  const minimize = useCallback(() => {
    if (!windows) return;
    void getCurrentWindow().minimize();
  }, [windows]);
  const toggleMaximize = useCallback(() => {
    if (!windows) return;
    const win = getCurrentWindow();
    void win.toggleMaximize().then(() =>
      win.isMaximized().then((on) => {
        setMaximized(on);
      }),
    );
  }, [windows]);
  const close = useCallback(() => {
    if (!windows) return;
    void getCurrentWindow().close();
  }, [windows]);

  return { focused, maximized, minimize, toggleMaximize, close };
}
