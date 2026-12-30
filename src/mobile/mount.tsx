import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Bridge } from '../bridge';
import { applyCards } from '../lib/cards';
import { MobileApp } from './MobileApp';
import { applyInsets } from './lib/useNativeMedia';
import '../theme/mobile.css';
import '../styles/mobile.css';
import '../styles/rotary.css';
import '../styles/slashPhone.css';

/** Boots the phone UI into #root (the desktop CSS is already loaded by main.tsx). */
export function mount(root: HTMLElement, bridge: Bridge): void {
  document.documentElement.dataset.ui = 'mobile';
  document.documentElement.dataset.theme = 'floodlight';
  applyCards();
  // Browser preview: `insets=s26` draws the S26 Ultra status bar (34 dp) and gesture bar (24 dp).
  if (!('__TAURI_INTERNALS__' in window) && new URLSearchParams(location.search).get('insets') === 's26') {
    applyInsets({ top: 34, bottom: 24, left: 0, right: 0 });
  }
  // Edge-to-edge: draw under the system bars and the cutout; the UI pads itself with the insets.
  const vp = document.querySelector('meta[name="viewport"]');
  vp?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
  createRoot(root).render(
    <StrictMode>
      <MobileApp bridge={bridge} />
    </StrictMode>,
  );
}
