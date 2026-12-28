import type { ReactNode } from 'react';
import { KEY } from '../lib/keyShortcuts';
import { useGlide } from '../lib/useGlide';
import type { TitlebarPlatform } from '../lib/titlebar';
import type { EngineMode } from '../types';
import { Glider } from './Glider';
import { GearIcon } from './icons';
import { WindowControls } from './WindowControls';

/** The multiview score banner's plate. The mark is the visible word; the others name the toggle. */
const LIVE_BANNER = {
  mark: 'Live',
  hide: 'Hide live scores',
  show: 'Show live scores',
} as const;

export type AppScreen = 'home' | 'watch' | 'news' | 'feeds';

interface Props {
  mode: EngineMode;
  sourceCount: number;
  onSources: () => void;
  onSettings: () => void;
  onHome: () => void;
  onWatch: () => void;
  onNews: () => void;
  screen: AppScreen;
  railOpen: boolean;
  onToggleRail: () => void;
  /** Windows and macOS only. Linux, Android and the browser keep today's chrome. */
  titlebar?: TitlebarPlatform;
  maximized?: boolean;
  windowFocused?: boolean;
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  /** Multiview: the LIVE plate shows or hides the score banner. Omitted on the other screens. */
  liveBanner?: boolean;
  onToggleLiveBanner?: () => void;
  /** In place of Panel, Sources and Settings: the game page's ways back (ez-032). */
  controls?: ReactNode;
}

export function TopBar(p: Props) {
  const titlebar = p.titlebar ?? 'other';
  // "deep" lets clicks on the logo and the empty bar drag, and Tauri's script
  // already ignores buttons (the tabs, Panel, Sources, the gear, the caption
  // buttons). Double-click maximize is that same script; this bar does not
  // add a second toggle.
  const drag = titlebar === 'windows' || titlebar === 'macos';
  const tabs = useGlide<HTMLElement>(p.screen === 'feeds' ? 'news' : p.screen);
  return (
    <header
      className="top"
      data-tauri-drag-region={drag ? 'deep' : undefined}
      data-focused={titlebar === 'windows' ? (p.windowFocused === false ? '0' : '1') : undefined}
    >
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <path
            d="M7 3v13h18V3M16 16v13"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.4"
            strokeLinecap="square"
          />
          <path className="brand-dia" d="M12 9l4-4 4 4-4 4z" />
        </svg>
        <span className="word">
          <span aria-hidden="true">End</span>
          <span className="word-z" aria-hidden="true">
            Zone
          </span>
          <span className="sr-only">EndZone</span>
        </span>
        <span className="sub">local multiview</span>
      </div>
      {p.onToggleLiveBanner ? (
        <button
          type="button"
          className="live-plate"
          aria-expanded={p.liveBanner === true}
          aria-controls="live-scores"
          aria-label={p.liveBanner ? LIVE_BANNER.hide : LIVE_BANNER.show}
          onClick={p.onToggleLiveBanner}
        >
          {LIVE_BANNER.mark}
        </button>
      ) : null}
      {p.mode === 'demo' && (
        <span className="mode-chip" title="No sources or data key yet: showing a fictional demo slate">
          Demo
        </span>
      )}
      <nav className="nav" aria-label="Screens" ref={tabs}>
        <Glider />
        <button type="button" aria-current={p.screen === 'home' ? 'page' : undefined} onClick={p.onHome}>
          Live
        </button>
        <button type="button" aria-current={p.screen === 'watch' ? 'page' : undefined} onClick={p.onWatch}>
          Multiview
        </button>
        <button
          type="button"
          aria-current={p.screen === 'news' || p.screen === 'feeds' ? 'page' : undefined}
          aria-keyshortcuts={KEY.news}
          onClick={p.onNews}
        >
          News
        </button>
      </nav>
      <div className="ctrls">
        {p.controls ?? (
          <>
            <button className="btn ib" aria-pressed={p.railOpen} onClick={p.onToggleRail}>
              Panel
            </button>
            <button className="btn ib" aria-haspopup="dialog" onClick={p.onSources}>
              Sources{' '}
              <span className="count" aria-label={`${p.sourceCount} sources`}>
                {p.sourceCount}
              </span>
            </button>
            <button
              className="btn ib gear"
              id="open-settings"
              aria-haspopup="dialog"
              onClick={p.onSettings}
              aria-label="Settings"
            >
              <GearIcon />
            </button>
          </>
        )}
      </div>
      {titlebar === 'windows' && (
        <WindowControls
          maximized={p.maximized ?? false}
          onMinimize={p.onMinimize ?? noop}
          onToggleMaximize={p.onToggleMaximize ?? noop}
          onClose={p.onClose ?? noop}
        />
      )}
    </header>
  );
}

function noop() {
  return undefined;
}
