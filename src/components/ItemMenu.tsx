import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BACK, useBackLayer } from '../lib/backStack';
import { OpenContext, type OpenMenu } from './useItemMenu';

/**
 * The Live page's card menus: `ItemMenuHost` holds the open one, `useItemMenu` (`useItemMenu.ts`)
 * gives a card the props that open it.
 */

/** Holds the one open card menu for everything inside it. */
export function ItemMenuHost({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const close = useCallback(() => setMenu(null), []);
  return (
    <OpenContext.Provider value={setMenu}>
      {children}
      {menu && <ItemMenu {...menu} onClose={close} />}
    </OpenContext.Provider>
  );
}

/**
 * Focus `back` again. A TV card's ⋮ only shows while focus is in its card, so once the menu took
 * focus it can't take it back: its card does, which shows the ⋮ again, and then the ⋮ does.
 */
function returnFocus(back: HTMLElement): void {
  back.focus();
  if (document.activeElement === back) return;
  const card = back.parentElement?.closest<HTMLElement>('[data-focus-card]');
  if (!card) return;
  card.focus();
  back.focus();
}

function ItemMenu({ title, items, x, y, keyboard, onClose }: OpenMenu & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useBackLayer(true, onClose, BACK.overlay);
  // From the keyboard or a controller: the first item takes focus, and focus goes back to the
  // card's control when the menu closes.
  useEffect(() => {
    if (!keyboard) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      const now = document.activeElement;
      if (back?.isConnected && (now == null || now === document.body)) returnFocus(back);
    };
  }, [keyboard]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [onClose]);
  const width = 320;
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - (64 + items.length * 44)));
  return createPortal(
    <div ref={ref} className="tile-menu ctx" role="menu" aria-label={title} style={{ left, top }}>
      <p className="kick">
        <span className="m">{title}</span>
      </p>
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          onClick={() => {
            it.onSelect();
            onClose();
          }}
        >
          {it.icon}
          <span>{it.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
