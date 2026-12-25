import { NAV, type Tab } from './lib/nav';
import { Icon } from './parts';

/**
 * Side navigation in landscape (ez-033): 60 px, an icon over a label for each tab, and Settings at
 * the bottom. It takes the place of the bottom tabs.
 */
export function LandscapeRail({
  tab,
  settings = false,
  onTab,
  onSettings,
  badge,
}: {
  tab: Tab;
  /** Settings is open: it is the current page. */
  settings?: boolean;
  onTab: (tab: Tab) => void;
  onSettings: () => void;
  /** Games on screen. */
  badge: number;
}) {
  return (
    <nav className="m-railnav" aria-label="Sections">
      <span className="m-railnav-mark" aria-hidden="true">
        <Icon name="goal" />
      </span>
      {NAV.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-current={!settings && tab === item.id ? 'page' : undefined}
          aria-label={item.id === 'multiview' && badge > 0 ? `${item.label}, ${badge} playing` : undefined}
          onClick={() => onTab(item.id)}
        >
          <Icon name={item.icon} />
          <span>{item.label}</span>
          {item.id === 'multiview' && badge > 0 ? <em aria-hidden="true">{badge}</em> : null}
        </button>
      ))}
      <button
        type="button"
        className="set"
        aria-current={settings ? 'page' : undefined}
        aria-haspopup="dialog"
        onClick={onSettings}
      >
        <Icon name="gear" />
        <span>Settings</span>
      </button>
    </nav>
  );
}
