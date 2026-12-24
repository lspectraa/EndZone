import type { Tab } from './stage';

/** Side navigation for landscape Home, News, Feeds and the game sheet. */
export function LandscapeRail({
  tab,
  onTab,
  badge,
}: {
  tab: 'home' | 'news' | 'feeds';
  onTab: (tab: Tab) => void;
  badge: number;
}) {
  const current = tab === 'feeds' ? 'news' : tab;
  const items: { id: Tab; label: string }[] = [
    { id: 'home', label: 'Live' },
    { id: 'multiview', label: 'Multiview' },
    { id: 'news', label: 'News' },
  ];
  return (
    <nav className="m-railnav" aria-label="Sections">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-current={current === item.id ? 'page' : undefined}
          aria-label={item.id === 'multiview' && badge > 0 ? `${item.label}, ${badge} playing` : undefined}
          onClick={() => onTab(item.id)}
        >
          {item.label}
          {item.id === 'multiview' && badge > 0 ? <span className="m-railbadge">{badge}</span> : null}
        </button>
      ))}
    </nav>
  );
}
