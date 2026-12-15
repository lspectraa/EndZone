import { useCallback, useEffect, useRef, useState } from 'react';
import { gameFullscreenSupported, toggleCommand, type FullscreenScreen } from './fullscreen';
import { createFullscreenDriver, type FullscreenDriver } from './fullscreenShell';

interface Options {
  screen: FullscreenScreen;
  /** Defaults to the real shell (the desktop window, or the document API in a browser). */
  driver?: FullscreenDriver;
}

export interface FullscreenModes {
  /**
   * App fullscreen: the OS window (or the document Fullscreen API in a browser).
   * Read from the shell. Game fullscreen never writes this.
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

/**
 * App fullscreen and game fullscreen.
 *
 * App fullscreen is read from the shell's frame at mount, then followed on the window event.
 * This hook never enters or leaves it. Game Mode, `--fullscreen`, and the OS window control own
 * that state, and a window that started fullscreen stays fullscreen.
 *
 * Game fullscreen is layout on the multiview. Leaving the page turns it off. Unmounting drops
 * the layout and does not touch the OS window.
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

  const setGame = useCallback((on: boolean) => {
    gameRef.current = on;
    setGameFullscreen(on);
  }, []);

  // The startup fullscreen event is easy to miss (it fires before the page listens), so the
  // frame is the source of truth at mount. A later event the app did not ask for wins over a
  // read that resolves after it.
  useEffect(() => {
    let live = true;
    let sawEvent = false;
    void driver
      .readFrame()
      .then((frame) => {
        if (!live || sawEvent) return;
        setAppFullscreen(frame?.fullscreen ?? false);
      })
      .catch(() => undefined);
    const unsub = driver.subscribe((on) => {
      if (!live) return;
      sawEvent = true;
      setAppFullscreen(on);
    });
    return () => {
      live = false;
      unsub();
    };
  }, [driver]);

  useEffect(() => {
    if (screen === 'multiview') return;
    if (gameRef.current) setGame(false);
  }, [screen, setGame]);

  const toggleGame = useCallback(() => {
    if (!gameFullscreenSupported(driver.kind)) return Promise.resolve(false);
    const command = toggleCommand(gameRef.current, screenRef.current);
    if (command === 'noop') return Promise.resolve(false);
    setGame(command === 'enter');
    return Promise.resolve(true);
  }, [driver.kind, setGame]);

  const escapeGame = useCallback(() => {
    if (!gameFullscreenSupported(driver.kind)) return false;
    if (!gameRef.current) return false;
    setGame(false);
    return true;
  }, [driver.kind, setGame]);

  return { appFullscreen, gameFullscreen, toggleGame, escapeGame };
}
