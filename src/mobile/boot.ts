/**
 * Which UI to boot. The Android app gets the phone UI (src/mobile); everything else keeps the
 * desktop UI. `?mobile=1` / `?mobile=0` force one (and remember it), and the localStorage key
 * `endzone.ui` (`mobile` | `desktop`) does the same, so the phone UI runs in a plain browser
 * (Vite dev server, screenshots, tests).
 */

export const UI_KEY = 'endzone.ui';

export interface BootEnv {
  search: string;
  userAgent: string;
  /** The Tauri internals are present (the app, not a browser). */
  tauri: boolean;
  stored: string | null;
}

export type UiChoice = { ui: 'mobile' | 'desktop'; remember: 'mobile' | 'desktop' | 'clear' | null };

/** Pure decision, for tests. */
export function chooseUi(env: BootEnv): UiChoice {
  const q = new URLSearchParams(env.search).get('mobile');
  if (q === '1') return { ui: 'mobile', remember: 'mobile' };
  if (q === '0') return { ui: 'desktop', remember: 'desktop' };
  if (q === 'auto') return { ui: autoUi(env), remember: 'clear' };
  if (env.stored === 'mobile' || env.stored === 'desktop') return { ui: env.stored, remember: null };
  return { ui: autoUi(env), remember: null };
}

function autoUi(env: BootEnv): 'mobile' | 'desktop' {
  return env.tauri && /Android/i.test(env.userAgent) ? 'mobile' : 'desktop';
}

/** Reads the real environment, applies the remembered choice and says which UI to load. */
export function isMobileUi(): boolean {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(UI_KEY);
  } catch {
    // Storage blocked: the URL and platform still decide.
  }
  const c = chooseUi({
    search: location.search,
    userAgent: navigator.userAgent,
    tauri: '__TAURI_INTERNALS__' in window,
    stored,
  });
  try {
    if (c.remember === 'clear') localStorage.removeItem(UI_KEY);
    else if (c.remember) localStorage.setItem(UI_KEY, c.remember);
  } catch {
    // The choice still holds for this page load.
  }
  return c.ui === 'mobile';
}
