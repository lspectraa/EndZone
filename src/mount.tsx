import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import type { Bridge } from './bridge';
import { applyCards } from './lib/cards';
import { applyTitlebarDataset } from './lib/titlebar';

/** Boots the desktop UI into #root. */
export function mount(root: HTMLElement, bridge: Bridge): void {
  // On <html> as well as `.app`: menus portalled to <body> (a tile's menu, a Live card's menu)
  // take the theme's colours and its focus ring too.
  document.documentElement.dataset.theme = 'floodlight';
  applyCards();
  applyTitlebarDataset();
  createRoot(root).render(
    <StrictMode>
      <App bridge={bridge} />
    </StrictMode>,
  );
}
