import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FULLSCREEN_OFF,
  FULLSCREEN_UNAVAILABLE,
  RESTORE_POLL_MS,
  RESTORE_POLLS,
  exitStep,
  restoreFrom,
  shellFor,
  toggleCommand,
  type FullscreenModel,
  type FullscreenScreen,
} from './fullscreen';
import { createFullscreenDriver, type FullscreenDriver } from './fullscreenShell';

interface Options {
  screen: FullscreenScreen;
  /** Defaults to the real shell (OS fullscreen in the desktop app, the document API in a browser). */
  driver?: FullscreenDriver;
  onError?: (message: string) => void;
  /** Tests pass 0. The desktop app waits out the window manager's animation. */
  pollMs?: number;
}

export interface FullscreenSession {
  /** The multiview session is up, including while the window is still animating out. */
  active: boolean;
  /** Button and F. Resolves false when fullscreen does not change. */
  toggle: () => Promise<boolean>;
  /**
   * Esc. True when this session consumed it (the window is leaving fullscreen).
   * False when fullscreen is already off, so the caller can unpin.
   */
  escape: () => boolean;
}

function failureText(_e: unknown): string {
  return FULLSCREEN_UNAVAILABLE;
}

/**
 * Multiview fullscreen. Entering reads the window, then asks the shell to go fullscreen.
 * Leaving asks the shell to stop, then puts the saved frame back when the window manager
 * did not. A window already fullscreen when the multiview opens (Game Mode, TV mode, or
 * `--fullscreen` at startup) is adopted by reading the frame; the startup event is easy to
 * miss because it fires before the page listens. A later change the app did not start follows
 * along.
 */
export function useMultiviewFullscreen({
  screen,
  driver: given,
  onError,
  pollMs = RESTORE_POLL_MS,
}: Options): FullscreenSession {
  const driverRef = useRef<FullscreenDriver | null>(null);
  if (driverRef.current == null) driverRef.current = given ?? createFullscreenDriver();
  const driver = driverRef.current;

  const [model, setModel] = useState<FullscreenModel>(FULLSCREEN_OFF);
  const modelRef = useRef(model);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const pollRef = useRef(pollMs);
  pollRef.current = pollMs;
  const gen = useRef(0);
  /** True while this hook is inside setFullscreen, so the OS echo does not fight it. */
  const applying = useRef(false);

  const commit = useCallback((next: FullscreenModel) => {
    modelRef.current = next;
    setModel(next);
  }, []);

  const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

  const runRef = useRef<(command: 'enter' | 'exit') => Promise<boolean>>(async () => false);

  runRef.current = async (command) => {
    const mine = ++gen.current;
    applying.current = true;
    try {
      if (command === 'enter') {
        const frame = await driver.readFrame().catch(() => null);
        if (gen.current !== mine) return false;
        if (screenRef.current !== 'multiview') return false;
        await driver.setFullscreen(true);
        if (gen.current !== mine || screenRef.current !== 'multiview') {
          // Enter finished after the page changed, or a newer command took over.
          // Undo the fullscreen we just asked for so the window is not left there.
          await driver.setFullscreen(false).catch(() => undefined);
          return false;
        }
        commit({ active: true, restore: frame ? restoreFrom(frame) : null });
        return true;
      }
      const saved = modelRef.current.restore;
      await driver.setFullscreen(false);
      if (gen.current !== mine) return false;
      if (driver.kind === 'desktop') {
        let left = false;
        for (let attempt = 0; attempt < RESTORE_POLLS; attempt++) {
          if (gen.current !== mine) return false;
          const actual = await driver.readFrame().catch(() => null);
          if (gen.current !== mine) return false;
          const step = exitStep(saved, actual, attempt);
          if (step.type === 'wait') {
            await delay(pollRef.current);
            continue;
          }
          if (step.type === 'stay') return false;
          if (step.fix.type !== 'none') {
            try {
              await driver.applyFix(step.fix);
            } catch (e) {
              onErrorRef.current?.(failureText(e));
            }
          }
          left = true;
          break;
        }
        if (!left || gen.current !== mine) return false;
      }
      commit(FULLSCREEN_OFF);
      return true;
    } catch (e) {
      if (gen.current === mine) onErrorRef.current?.(failureText(e));
      return false;
    } finally {
      if (gen.current === mine) applying.current = false;
    }
  };

  // `frame` already reports fullscreen, so this needs no new window permission.
  useEffect(() => {
    if (screen !== 'multiview') return;
    let live = true;
    void (async () => {
      const frame = await driver.readFrame().catch(() => null);
      if (!live || applying.current || screenRef.current !== 'multiview') return;
      if (modelRef.current.active || !frame?.fullscreen) return;
      commit({ active: true, restore: null });
    })();
    return () => {
      live = false;
    };
  }, [driver, screen, commit]);

  useEffect(() => {
    let live = true;
    const unsub = driver.subscribe((on) => {
      if (!live || applying.current) return;
      if (on) {
        if (screenRef.current !== 'multiview' || modelRef.current.active) return;
        commit({ active: true, restore: null });
        return;
      }
      if (modelRef.current.active) commit(FULLSCREEN_OFF);
    });
    return () => {
      live = false;
      unsub();
    };
  }, [driver, commit]);

  useEffect(() => {
    if (screen === 'multiview') return;
    if (modelRef.current.active || applying.current) void runRef.current('exit');
  }, [screen]);

  useEffect(() => {
    return () => {
      if (!modelRef.current.active && !applying.current) return;
      // Drop the in-flight enter so its later setFullscreen(true) does not win,
      // and leave the OS window. No model update: the hook is gone.
      gen.current += 1;
      applying.current = false;
      void driver.setFullscreen(false).catch(() => undefined);
    };
  }, [driver]);

  const toggle = useCallback(() => {
    // A second F while the first is still reading the window would snapshot the
    // fullscreen frame and exit would have nothing to restore.
    if (applying.current) return Promise.resolve(false);
    const command = toggleCommand(modelRef.current.active, screenRef.current);
    if (shellFor(driver.kind, command) === 'none') return Promise.resolve(false);
    return runRef.current(command === 'exit' ? 'exit' : 'enter');
  }, [driver.kind]);

  const escape = useCallback(() => {
    if (applying.current) return false;
    if (!modelRef.current.active) return false;
    if (shellFor(driver.kind, 'exit') === 'none') return false;
    void runRef.current('exit');
    return true;
  }, [driver.kind]);

  return { active: model.active, toggle, escape };
}
