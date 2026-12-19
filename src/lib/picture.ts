/** How a tile scales its picture. `fill` matches the previous always-crop behaviour. */
export const PICTURE_MODES = ['fit', 'fill', 'stretch', 'zoom', '43', '169'] as const;
export type PictureMode = (typeof PICTURE_MODES)[number];

const KEY = 'endzone.picture';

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

interface Saved {
  /** The last crop the user picked; null until they pick one. */
  mode: PictureMode | null;
  bySource: Record<string, PictureMode>;
}

function read(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { mode: null, bySource: {} };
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
    return { mode: null, bySource: {} };
  }
}

/**
 * The crop saved for this stream, or the last crop the user picked, or `fallback` before any pick
 * (the desktop fills its tiles; the phone shows the whole picture).
 */
export function loadPicture(key: string, fallback: PictureMode = 'fill'): PictureMode {
  const saved = read();
  return saved.bySource[key] ?? saved.mode ?? fallback;
}

/** Remember this crop for the stream, and use it as the default for the next one. */
export function savePicture(key: string, mode: PictureMode): void {
  const saved = read();
  saved.mode = mode;
  saved.bySource[key] = mode;
  const keys = Object.keys(saved.bySource);
  if (keys.length > 40) {
    for (const old of keys.slice(0, keys.length - 40)) delete saved.bySource[old];
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private mode and a full disk both leave the choice for this session only.
  }
}
