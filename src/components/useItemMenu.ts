import { createContext, useContext, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';

/**
 * A card's menu on the Live page (games and channels): the actions a controller doesn't stop on
 * (pin, favorite, select) and the card's main ones. Opened with a right-click, the ContextMenu
 * key (or Shift+F10), or by holding A (`useControllerInput` sends the ContextMenu key). Looks and
 * behaves like a multiview tile's menu.
 */
export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
}

export interface MenuSpec {
  /** Names the card (the menu's label and its kicker line). */
  title: string;
  items: MenuItem[];
}

export interface OpenMenu extends MenuSpec {
  x: number;
  y: number;
  /** Opened from the keyboard or a controller: the first item takes focus. */
  keyboard: boolean;
}

export const OpenContext = createContext<((menu: OpenMenu) => void) | null>(null);

export interface ItemMenuProps {
  'data-item-menu'?: '';
  onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}

/**
 * `menuProps(build)` gives a card its menu (spread the props on the card). `build` runs when the
 * menu opens, so it sees current state; null (or no items) means no menu. Outside an
 * `ItemMenuHost` cards get no menu.
 */
export function useItemMenu(): (build: () => MenuSpec | null) => ItemMenuProps {
  const open = useContext(OpenContext);
  return (build) => {
    if (!open) return {};
    const spec = () => {
      const s = build();
      return s && s.items.length ? s : null;
    };
    return {
      'data-item-menu': '',
      onContextMenu: (e) => {
        const s = spec();
        if (!s) return;
        e.preventDefault();
        open({ ...s, x: e.clientX, y: e.clientY, keyboard: false });
      },
      onKeyDown: (e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
        const s = spec();
        if (!s) return;
        e.preventDefault();
        e.stopPropagation();
        const r = (e.target as HTMLElement).getBoundingClientRect();
        open({ ...s, x: r.left, y: r.bottom + 4, keyboard: true });
      },
    };
  };
}

/**
 * The ⋮ button's click handler for the same menu (mouse users, Blitz ez-009). Opens under the
 * button; from the keyboard (a click with no pointer) the first item takes focus. Undefined
 * outside an `ItemMenuHost`.
 */
export function useMenuButton(): (
  build: () => MenuSpec | null,
) => ((e: MouseEvent<HTMLElement>) => void) | undefined {
  const open = useContext(OpenContext);
  return (build) => {
    if (!open) return undefined;
    return (e) => {
      const s = build();
      if (!s || !s.items.length) return;
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      open({ ...s, x: r.left, y: r.bottom + 4, keyboard: e.detail === 0 });
    };
  };
}
