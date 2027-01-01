import { useSyncExternalStore } from 'react';

/** How a tile scales its picture. `fill` matches the previous always-crop behaviour. */
export const PICTURE_MODES = ['fit', 'fill', 'stretch', 'zoom', '43', '169'] as const;
export type PictureMode = (typeof PICTURE_MODES)[number];

const KEY = 'endzone.picture';

/** The Picture menu's own words, on the desktop and the phone (ez-071). */
export const PICTURE_TEXT = {
  title: 'Picture',
  useDefault: 'Use default',
  setDefault: 'Set as default',
  setDefaultHint: 'Tiles on default',
  hint: 'Remembered for this stream only. Use default goes back to the setting the tiles share.',
} as const;

export function pictureLabel(mode: PictureMode): string {
  switch (mode) {
    case 'fit':
      return 'Fit';
    case 'fill':
      return 'Fill';
    case 'stretch':
      return 'Stretch';
    case 'zoom':
      return 'Zoom';
    case '43':
      return '4:3';
    case '169':
      return '16:9';
    default: {
      const never: never = mode;
      return never;
    }
  }
}

export function pictureHint(mode: PictureMode): string {
  switch (mode) {
    case 'fit':
      return 'Whole picture';
    case 'fill':
      return 'Crop to the tile';
    case 'stretch':
      return 'Stretch to the tile';
    case 'zoom':
      return 'Crop in';
    case '43':
      return '4:3 frame';
    case '169':
      return '16:9 frame';
    default: {
      const never: never = mode;
      return never;
    }
  }
}

export function pictureKey(sourceId: string | undefined, tile: number): string {
  return sourceId && sourceId.length > 0 ? sourceId : `tile:${tile}`;
}

function isMode(value: unknown): value is PictureMode {
  return typeof value === 'string' && (PICTURE_MODES as readonly string[]).includes(value);
}

/** What is saved: one default for every tile, and the streams that have a picture of their own (ez-071). */
export interface Pictures {
  /** The default the user set; null until they set one, and then each app's own applies. */
  readonly mode: PictureMode | null;
  /** By `pictureKey`. A tile whose stream is not here follows the default. */
  readonly bySource: Readonly<Record<string, PictureMode>>;
}

const NONE: Pictures = { mode: null, bySource: {} };
/** Streams with a picture of their own. The oldest pick goes first. */
const MAX_OWN = 40;

function parse(raw: string | null): Pictures {
  if (!raw) return NONE;
  try {
    const parsed = JSON.parse(raw) as { mode?: unknown; bySource?: unknown };
    const mode = isMode(parsed.mode) ? parsed.mode : null;
    const bySource: Record<string, PictureMode> = {};
    if (parsed.bySource && typeof parsed.bySource === 'object') {
      for (const [k, v] of Object.entries(parsed.bySource)) {
        if (k.length > 0 && k.length < 200 && isMode(v)) bySource[k] = v;
      }
    }
    return { mode, bySource };
  } catch {
    return NONE;
  }
}

/** The last text read and what it said, so tiles that ask again get the same object. */
let last: { raw: string | null; saved: Pictures } = { raw: null, saved: NONE };
/** Private mode and a full disk both leave a choice for this session only. */
let unsaved: Pictures | null = null;
const listeners = new Set<() => void>();

function read(): Pictures {
  if (unsaved) return unsaved;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // No storage: nothing is saved.
  }
  if (raw !== last.raw) last = { raw, saved: parse(raw) };
  return last.saved;
}

function write(next: Pictures) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    unsaved = null;
  } catch {
    unsaved = next;
  }
  for (const tell of listeners) tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The saved pictures. Whoever uses this is drawn again when a pick or the default changes. */
export function usePictures(): Pictures {
  return useSyncExternalStore(subscribe, read, read);
}

/** The picture picked for this stream, or null while it follows the default. */
export function ownPicture(key: string, saved: Pictures = read()): PictureMode | null {
  return saved.bySource[key] ?? null;
}

/**
 * The picture of every tile without one of its own. `fallback` applies until the user sets a default
 * (the desktop fills its tiles, but shows the whole picture side by side; so does the phone everywhere).
 */
export function defaultPicture(fallback: PictureMode = 'fill', saved: Pictures = read()): PictureMode {
  return saved.mode ?? fallback;
}

/** How a tile with this stream is drawn: its own picture, else the default. */
export function loadPicture(
  key: string,
  fallback: PictureMode = 'fill',
  saved: Pictures = read(),
): PictureMode {
  return ownPicture(key, saved) ?? defaultPicture(fallback, saved);
}

/** Give this stream a picture of its own, or with null, the default again. No other tile changes. */
export function savePicture(key: string, mode: PictureMode | null): void {
  const saved = read();
  const kept = Object.entries(saved.bySource).filter(([k]) => k !== key);
  const next: [string, PictureMode][] = mode ? [...kept, [key, mode]] : kept;
  write({ mode: saved.mode, bySource: Object.fromEntries(next.slice(-MAX_OWN)) });
}

/** Set the default. Tiles without a picture of their own follow it at once. */
export function saveDefaultPicture(mode: PictureMode): void {
  write({ mode, bySource: read().bySource });
}
