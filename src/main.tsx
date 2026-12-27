import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { blockNativeContextMenu } from './lib/blockContextMenu';
import { applyCards } from './lib/cards';
import { applyTitlebarDataset } from './lib/titlebar';
import { isMobileUi } from './mobile/boot';
import './styles/fonts.css';
import './theme/tokens.css';
import './theme/cards.css';
import './styles/backdrop.css';
import './styles/app.css';
import './styles/floodlight.css';
import './styles/channels.css';
import './styles/multiview.css';
import './styles/settings.css';
import './styles/setup.css';
import './styles/news.css';
import './styles/clips.css';
import './styles/matchup.css';
import './styles/controller.css';
import './styles/titlebar.css';
import './styles/hover.css';
import './styles/cards.css';

blockNativeContextMenu();

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
if (isMobileUi()) {
  // The phone UI (Android app, or `?mobile=1`) is its own tree, loaded on demand.
  void import('./mobile/mount').then((m) => m.mountMobile(root));
} else {
  // On <html> as well as `.app`: menus portalled to <body> (a tile's menu, a Live card's menu)
  // take the theme's colours and its focus ring too.
  document.documentElement.dataset.theme = 'floodlight';
  applyCards();
  applyTitlebarDataset();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
