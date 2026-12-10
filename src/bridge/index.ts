import { BrowserBridge } from './browser';
import { TauriBridge } from './tauri';
import type { Bridge } from './types';

export type { Bridge } from './types';
export {
  BridgeError,
  cleanSportPath,
  DEFAULT_SETTINGS,
  validateHttpUrl,
  validateManifestUrl,
  withoutSpoilerMode,
} from './types';

export function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function createBridge(): Bridge {
  return inTauri() ? new TauriBridge() : new BrowserBridge();
}
