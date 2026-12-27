/**
 * Per-source volume trim (ez-057). Web Audio leveling writes the gain it settled on; native
 * playback, which cannot tap a cross-origin stream, applies that trim on the element.
 */

import { LOUDNESS_GAIN_MAX, LOUDNESS_GAIN_MIN } from './loudness';

const KEY = 'endzone.sourceTrim';
const MAX_KEYS = 40;

/** Stable key for a stream address: origin and path, never the query (it can carry tokens). */
export function trimKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}

function clampTrim(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(LOUDNESS_GAIN_MAX, Math.max(LOUDNESS_GAIN_MIN, value));
}

function read(): Record<string, number> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k.length > 0 && k.length < 300 && typeof v === 'number' && Number.isFinite(v)) {
        out[k] = clampTrim(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Remembered trim for this stream, or 1 when none is stored. */
export function loadSourceTrim(url: string): number {
  const key = trimKey(url);
  return read()[key] ?? 1;
}

/** Persist the leveling gain this stream settled on. */
export function saveSourceTrim(url: string, gain: number): void {
  const key = trimKey(url);
  if (!key) return;
  const saved = read();
  saved[key] = clampTrim(gain);
  const keys = Object.keys(saved);
  if (keys.length > MAX_KEYS) {
    for (const old of keys.slice(0, keys.length - MAX_KEYS)) delete saved[old];
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private mode and a full disk both leave the trim for this session only.
  }
}

/**
 * Element volume for native playback: master volume times the remembered trim, capped at 1
 * because the media element cannot boost past unity.
 */
export function nativeElementVolume(master: number, trim: number): number {
  const v = Number.isFinite(master) ? Math.min(1, Math.max(0, master)) : 1;
  const t = clampTrim(trim);
  return Math.min(1, Math.max(0, v * t));
}
