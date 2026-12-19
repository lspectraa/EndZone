import { padSkip } from '../lib/input/focusNav';
import { useMenuButton, type MenuSpec } from './useItemMenu';

/**
 * ⋮: opens a card's menu with the mouse, like a right-click. A controller holds A instead, so
 * the D-pad skips it (`padSkip`). Renders nothing outside an `ItemMenuHost`.
 */
export function MenuButton({ title, build }: { title: string; build: () => MenuSpec | null }) {
  const onClick = useMenuButton()(build);
  if (!onClick) return null;
  return (
    <button
      type="button"
      className="kebab"
      aria-label={`Options for ${title}`}
      aria-haspopup="menu"
      {...padSkip}
      onClick={onClick}
    >
      <span aria-hidden="true">⋮</span>
    </button>
  );
}
