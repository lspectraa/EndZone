/**
 * Logo tone for the sticker-size lift. Thresholds match the v8 handoff (`tone_of` in build.py):
 * a weighted sRGB sum of opaque pixels, light at or above 0.62 and dark at or below 0.40.
 * Moved to `liveConfig.ts` when that module lands.
 */
export const LOGO_TONE = { light: 0.62, dark: 0.4 } as const;

export type LogoTone = 'light' | 'mid' | 'dark';

const cache = new Map<string, Promise<LogoTone>>();

/** Average weighted luminance of pixels with alpha above one half. Empty input is mid. */
export function toneFromPixels(rgba: Uint8ClampedArray): LogoTone {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3] ?? 0;
    if (a / 255 <= 0.5) continue;
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    n += 1;
  }
  if (n === 0) return 'mid';
  const m = sum / n;
  if (m >= LOGO_TONE.light) return 'light';
  if (m <= LOGO_TONE.dark) return 'dark';
  return 'mid';
}

function canvasReadable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    canvas.width = 1;
    canvas.height = 1;
    ctx.fillRect(0, 0, 1, 1);
    ctx.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

function measure(url: string): Promise<LogoTone> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined' || !canvasReadable()) {
      resolve('mid');
      return;
    }
    const img = new Image();
    // Only the measuring image opts into CORS. The displayed <img> must not, or a cache
    // response without the header would fail and the mark would fall back to the monogram.
    img.crossOrigin = 'anonymous';
    const finish = (tone: LogoTone) => resolve(tone);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const max = 48;
        const nw = img.naturalWidth || img.width;
        const nh = img.naturalHeight || img.height;
        const scale = Math.min(1, max / Math.max(nw, nh, 1));
        const w = Math.max(1, Math.round(nw * scale));
        const h = Math.max(1, Math.round(nh * scale));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish('mid');
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        finish(toneFromPixels(ctx.getImageData(0, 0, w, h).data));
      } catch {
        finish('mid');
      }
    };
    img.onerror = () => finish('mid');
    img.src = url;
  });
}

/** Cached tone for a logo URL. Any failure (no canvas, tainted canvas, load error) is mid. */
export function measureTone(url: string): Promise<LogoTone> {
  const hit = cache.get(url);
  if (hit) return hit;
  const pending = measure(url);
  cache.set(url, pending);
  return pending;
}
