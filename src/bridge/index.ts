import { TauriBridge } from './tauri';
import type { Bridge } from './types';

export type { Bridge, TileWas } from './types';
export { BridgeError, cleanSportPath, DEFAULT_SETTINGS, validateHttpUrl, validateManifestUrl } from './types';

export function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** The shell's commands in the app. In a plain browser, the preview and its demo data (ez-039). */
export async function loadBridge(): Promise<Bridge> {
  if (inTauri()) return new TauriBridge();
  const { BrowserBridge } = await import('./browser');
  return new BrowserBridge();
}
