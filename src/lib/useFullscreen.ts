import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RESTORE_POLL_MS,
  RESTORE_POLLS,
  exitStep,
  gameFullscreenSupported,
  linkedFullscreen,
  restoreFrom,
  toggleCommand,
  type FullscreenScreen,
} from './fullscreen';
import { createFullscreenDriver, type FullscreenDriver } from './fullscreenShell';

interface Options {
  screen: FullscreenScreen;
  /** Defaults to the real shell (the desktop window, or the document API in a browser). */
  driver?: FullscreenDriver;
}

export interface FullscreenModes {
  /**
   * App fullscreen: the OS window (or the document Fullscreen API in a browser).
   * Game fullscreen enters it, and leaves it only when this session was the one that entered.
   */
  appFullscreen: boolean;
  /** Game fullscreen: in-app layout. The multiview chrome is hidden and the grid fills the window. */
  gameFullscreen: boolean;
  /** F, Y, and the Dock button. Resolves false when game fullscreen does not change. */
  toggleGame: () => Promise<boolean>;
  /**
   * B / Esc. True when game fullscreen was on and this call turns it off.
   * False when it is already off, so the caller can unpin.
   */
  escapeGame: () => boolean;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * App fullscreen and game fullscreen, linked.
 *
 * Entering game fullscreen fullscreens the window. Leaving it (the control, B / Esc, or leaving
 * the page) restores the window when this session fullscreened it. A window that was already
 * fullscreen — Game Mode, `--fullscreen` — stays fullscreen. Unmounting drops a window this
 * session took. The phone has neither.
 */
export function useFullscreenModes({ screen, driver: given }: Options): FullscreenModes {
  const driverRef = useRef<FullscreenDriver | null>(null);
  if (driverRef.current == null) driverRef.current = given ?? createFullscreenDriver();
  const driver = driverRef.current;

  const [appFullscreen, setAppFullscreen] = useState(false);
  const [gameFullscreen, setGameFullscreen] = useState(false);
  const gameRef = useRef(false);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const appOn = useRef(false);
  const appKnown = useRef(false);
  const owned = useRef(false);
  const mounted = useRef(true);
  const restoreRef = useRef<ReturnType<typeof restoreFrom>>(null);
  const ticket = useRef(0);

  const setApp = useCallback((on: boolean) => {
    appKnown.current = true;
    appOn.current = on;
    if (mounted.current) setAppFullscreen(on);
  }, []);

  const setGame = useCallback((on: boolean) => {
    gameRef.current = on;
    setGameFullscreen(on);
  }, []);

  // The startup fullscreen event is easy to miss (it fires before the page listens), so the
  // frame is the source of truth at mount. A later read or event wins over one that resolves
  // after the window has already been taken.
  useEffect(() => {
    let live = true;
    void driver
      .readFrame()
      .then((frame) => {
        if (!live || appKnown.current) return;
        setApp(frame?.fullscreen ?? false);
      })
      .catch(() => undefined);
    const unsub = driver.subscribe((on) => {
      if (!live) return;
      setApp(on);
    });
    return () => {
      live = false;
      unsub();
    };
  }, [driver, setApp]);

  const syncWindow = useCallback(
    async (hold: boolean) => {
      const mine = ++ticket.current;
      const frame = await driver.readFrame().catch(() => null);
      if (mine !== ticket.current) return;
      const command = linkedFullscreen(hold, frame?.fullscreen ?? appOn.current, owned.current);
      if (command === 'keep') {
        if (frame) setApp(frame.fullscreen);
        return;
      }
      if (command === 'enter') {
        const saved = frame && !frame.fullscreen ? restoreFrom(frame) : null;
        try {
          await driver.setFullscreen(true);
        } catch {
          return;
        }
        if (mine !== ticket.current || !gameRef.current) {
          await driver.setFullscreen(false).catch(() => undefined);
          return;
        }
        owned.current = true;
        restoreRef.current = saved;
        setApp(true);
        return;
      }
      owned.current = false;
      const saved = restoreRef.current;
      restoreRef.current = null;
      try {
        await driver.setFullscreen(false);
      } catch {
        return;
      }
      if (mine !== ticket.current) return;
      setApp(false);
      for (let attempt = 0; attempt < RESTORE_POLLS; attempt++) {
        if (mine !== ticket.current) return;
        const actual = await driver.readFrame().catch(() => null);
        const step = exitStep(saved, actual, attempt);
        if (step.type === 'wait') {
          await wait(RESTORE_POLL_MS);
          continue;
        }
        if (step.type === 'left' && step.fix.type !== 'none') {
          await driver.applyFix(step.fix).catch(() => undefined);
        }
        return;
      }
    },
    [driver, setApp],
  );

  useEffect(() => {
    if (screen === 'multiview') return;
    if (!gameRef.current) return;
    setGame(false);
    void syncWindow(false);
  }, [screen, setGame, syncWindow]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gameRef.current = false;
      void syncWindow(false);
    };
  }, [syncWindow]);

  const toggleGame = useCallback(() => {
    if (!gameFullscreenSupported(driver.kind)) return Promise.resolve(false);
    const command = toggleCommand(gameRef.current, screenRef.current);
    if (command === 'noop') return Promise.resolve(false);
    const enter = command === 'enter';
    setGame(enter);
    return syncWindow(enter).then(() => true);
  }, [driver.kind, setGame, syncWindow]);

  const escapeGame = useCallback(() => {
    if (!gameFullscreenSupported(driver.kind)) return false;
    if (!gameRef.current) return false;
    setGame(false);
    void syncWindow(false);
    return true;
  }, [driver.kind, setGame, syncWindow]);

  return { appFullscreen, gameFullscreen, toggleGame, escapeGame };
}
