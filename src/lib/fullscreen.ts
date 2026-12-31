/**
 * Two fullscreen modes, linked.
 *
 * App fullscreen is the OS window (desktop) or the document Fullscreen API (a plain browser).
 * It hides the window frame. The app's own top bar, rail and dock stay. Game Mode and
 * `--fullscreen` turn it on at startup; the page reads that frame and follows later window
 * events. The restore helpers below put a frame back after this session asked the shell to
 * leave app fullscreen.
 *
 * Game fullscreen is the multiview layout: the grid fills the window and the app chrome hides.
 * Entering it also fullscreens the app window. Leaving it, including by leaving the page,
 * restores that window only when this session was the one that fullscreened it. A window that
 * was already fullscreen (Game Mode, `--fullscreen`) stays fullscreen.
 *
 * The phone UI does not use game fullscreen. Landscape playback there is already immersive
 * (system bars hidden, games full-bleed, controls as an overlay).
 */

import { NAMED_LAYOUTS, autoLayout, layoutGeometry, layoutInfo, type NamedLayout } from './slots';
import type { AutoStyle } from '../types';

/** Where the control is allowed to take over. Only the multiview screen may enter. */
export type FullscreenScreen = 'multiview' | 'other';

export type ShellKind = 'desktop' | 'browser' | 'android';

export type FullscreenCommand = 'enter' | 'exit' | 'noop';

/** What the shell should do with a command. Android is a no-op: the phone has its own path. */
export type ShellPath = 'os' | 'document' | 'none';

export const FULLSCREEN_UNAVAILABLE = 'Fullscreen isn’t available here';

/** How many times to re-read the window after asking the OS to leave fullscreen. */
export const RESTORE_POLLS = 12;

/** Gap between those reads, so a window manager can finish its fullscreen animation. */
export const RESTORE_POLL_MS = 50;

/** Position and size may come back a few pixels off (scaling, borders). */
export const RESTORE_TOLERANCE_PX = 8;

/**
 * The window as the shell reports it. `x` and `y` are null when the platform has no position
 * (some Wayland compositors). A fullscreen frame is not a restore target.
 */
export interface WindowFrame {
  fullscreen: boolean;
  maximized: boolean;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
}

/** The frame captured the instant before fullscreen, put back on exit. */
export interface WindowRestore {
  maximized: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type RestoreFix =
  | { type: 'none' }
  | { type: 'maximize' }
  | { type: 'geometry'; x: number; y: number; width: number; height: number };

export type ExitStep = { type: 'wait' } | { type: 'stay' } | { type: 'left'; fix: RestoreFix };

/** The control bar as it was when fullscreen began. The collapsed choice is never rewritten. */
export interface DockMemory {
  collapsed: boolean;
  /** The expanded bar was showing (not the idle strip). */
  up: boolean;
}

export interface DockRestore {
  /** Idle strip, or the pinned strip when the bar was collapsed. */
  idle: boolean;
  /** Bring the expanded bar back and arm its idle timer. */
  showBar: boolean;
}

/** Button, F, and the on-screen control. Enter only from the multiview; exit from anywhere. */
export function toggleCommand(active: boolean, screen: FullscreenScreen): FullscreenCommand {
  if (active) return 'exit';
  if (screen === 'multiview') return 'enter';
  return 'noop';
}

/**
 * What an app-fullscreen command asks the shell to do. Game fullscreen uses this path when it
 * enters or leaves the window. Android takes neither.
 */
export function shellFor(kind: ShellKind, command: FullscreenCommand): ShellPath {
  if (command === 'noop') return 'none';
  switch (kind) {
    case 'desktop':
      return 'os';
    case 'browser':
      return 'document';
    case 'android':
      return 'none';
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** Game fullscreen is a desktop and browser layout. The phone keeps its own chrome. */
export function gameFullscreenSupported(kind: ShellKind): boolean {
  return kind !== 'android';
}

/**
 * Game fullscreen and the app window move together.
 * Entering the multiview layout fullscreens a window that is not already fullscreen.
 * Leaving it restores the window only when this session took it (`owned`).
 */
export function linkedFullscreen(
  gameOn: boolean,
  windowOn: boolean,
  owned: boolean,
): 'enter' | 'exit' | 'keep' {
  if (gameOn && !windowOn) return 'enter';
  if (!gameOn && owned) return 'exit';
  return 'keep';
}

/** The grid fills the window only while game fullscreen is up on the multiview screen. */
export function multiviewFillsWindow(active: boolean, screen: FullscreenScreen): boolean {
  return active && screen === 'multiview';
}

/** A frame worth restoring. A fullscreen frame, or a normal frame with no position, is not. */
export function restoreFrom(frame: WindowFrame): WindowRestore | null {
  if (frame.fullscreen) return null;
  if (frame.maximized) {
    return {
      maximized: true,
      x: frame.x ?? 0,
      y: frame.y ?? 0,
      width: frame.width,
      height: frame.height,
    };
  }
  if (frame.x == null || frame.y == null || frame.width <= 0 || frame.height <= 0) return null;
  return { maximized: false, x: frame.x, y: frame.y, width: frame.width, height: frame.height };
}

/** Coerce a shell payload. Anything that is not a frame becomes null so the UI stays windowed. */
export function normalizeFrame(raw: unknown): WindowFrame | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.fullscreen !== 'boolean' || typeof f.maximized !== 'boolean') return null;
  if (typeof f.width !== 'number' || typeof f.height !== 'number') return null;
  if (!Number.isFinite(f.width) || !Number.isFinite(f.height)) return null;
  const coord = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    fullscreen: f.fullscreen,
    maximized: f.maximized,
    x: coord(f.x),
    y: coord(f.y),
    width: f.width,
    height: f.height,
  };
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= RESTORE_TOLERANCE_PX;
}

/**
 * After the OS has left fullscreen, the correction the shell should apply when the window
 * manager did not put the previous frame back. A maximized window is restored by maximizing,
 * not by replaying the maximized pixel size.
 */
export function restoreFix(saved: WindowRestore, actual: WindowFrame): RestoreFix {
  if (actual.fullscreen) return { type: 'none' };
  if (saved.maximized) return actual.maximized ? { type: 'none' } : { type: 'maximize' };
  if (
    !actual.maximized &&
    actual.x != null &&
    actual.y != null &&
    near(actual.x, saved.x) &&
    near(actual.y, saved.y) &&
    near(actual.width, saved.width) &&
    near(actual.height, saved.height)
  ) {
    return { type: 'none' };
  }
  return { type: 'geometry', x: saved.x, y: saved.y, width: saved.width, height: saved.height };
}

/**
 * One poll after `setFullscreen(false)`. Wait while the window still reports fullscreen.
 * On the last poll, stay in the session rather than forcing a size onto a window that has
 * not left fullscreen. A missing reading counts as left, with no geometry change.
 */
export function exitStep(
  saved: WindowRestore | null,
  actual: WindowFrame | null,
  attempt: number,
  polls = RESTORE_POLLS,
): ExitStep {
  if (actual == null) return { type: 'left', fix: { type: 'none' } };
  if (actual.fullscreen) return attempt + 1 < polls ? { type: 'wait' } : { type: 'stay' };
  if (saved == null) return { type: 'left', fix: { type: 'none' } };
  return { type: 'left', fix: restoreFix(saved, actual) };
}

/** Put the control bar back the way it was. Fullscreen never writes the collapsed preference. */
export function dockAfterExit(memory: DockMemory): DockRestore {
  if (memory.collapsed) return { idle: false, showBar: false };
  if (memory.up) return { idle: false, showBar: true };
  return { idle: true, showBar: false };
}

/**
 * Every named layout, and the layout Auto would pick for 1–8 tiles, stays inside a stage the
 * size of a display. Fullscreen gives the stage that box; the tiles are placed by this geometry.
 */
export function layoutsFitDisplay(width: number, height: number, gap = 8): boolean {
  const inside = (id: NamedLayout): boolean => {
    const { rects } = layoutGeometry(id, width, height, gap);
    const n = layoutInfo(id).tiles;
    if (rects.length < n) return false;
    return rects.slice(0, n).every((r) => {
      if (r.w <= 0 || r.h <= 0) return false;
      if (r.x < -0.5 || r.y < -0.5) return false;
      if (r.x + r.w > width + 0.5 || r.y + r.h > height + 0.5) return false;
      return true;
    });
  };
  const styles: AutoStyle[] = ['main_plus', 'grid', 'focus'];
  for (const layout of NAMED_LAYOUTS) {
    if (!inside(layout.id)) return false;
  }
  for (let count = 1; count <= 8; count++) {
    for (const style of styles) {
      if (!inside(autoLayout(count, style))) return false;
    }
  }
  return true;
}
