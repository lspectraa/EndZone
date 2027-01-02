import { loadBridge } from './bridge';
import { blockNativeContextMenu } from './lib/blockContextMenu';
import { isMobileUi } from './mobile/boot';
import './styles/fonts.css';
import './theme/tokens.css';
import './theme/cards.css';
import './theme/slash.css';
import './styles/backdrop.css';
import './styles/app.css';
import './styles/floodlight.css';
import './styles/channels.css';
import './styles/multiview.css';
import './styles/scorebar.css';
import './styles/finding.css';
import './styles/settings.css';
import './styles/multipliers.css';
import './styles/setup.css';
import './styles/news.css';
import './styles/clips.css';
import './styles/matchup.css';
import './styles/moments.css';
import './styles/bracket.css';
import './styles/controller.css';
import './styles/titlebar.css';
import './styles/hover.css';
import './styles/cards.css';
import './styles/slash.css';

blockNativeContextMenu();

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
// The phone UI (Android app, or `?mobile=1`) and the desktop's are two trees. Only one of them is
// loaded, and the preview's demo data only outside the app (ez-039).
const ui = isMobileUi() ? import('./mobile/mount') : import('./mount');
void Promise.all([ui, loadBridge()]).then(([{ mount }, bridge]) => mount(root, bridge));
