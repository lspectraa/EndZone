/**
 * Spatial focus navigation on the real DOM (ez-002). Moves `document.activeElement` (never a
 * fake highlight), so keyboard, controller and screen reader share one focus. Geometry is in
 * `spatial.ts`; this file finds and measures candidates.
 *
 * Rules:
 * - Navigation stays inside the open menu or dialog that holds focus (or the topmost modal).
 * - A multiview tile is one stop: the buttons inside a tile are skipped until focus is in that
 *   tile. Its actions are on A (pin), X (sound) and its menu (View, or the ContextMenu key).
 * - Text fields keep Left/Right while the caret can move; Up/Down leave a one-line field.
 * - A composite widget (slider, radio group, tabs, menu, select) owns the arrows along its axis;
 *   the cross axis leaves it, so a controller can't get stuck on a slider.
 */
import type { Direction } from './gamepad';
import { axisOf, itemsAxis, nearestInDirection, type Box } from './spatial';

export const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

const SCOPE = '[role="menu"], [role="dialog"], [aria-modal="true"], [data-nav-scope]';
const TILE = '[data-tile]';

export const DIRECTION_KEYS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const TEXT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'password', 'tel', 'number']);

/** Somewhere the user types: arrows move the caret, the Steam keyboard may open. */
export function isTextEntry(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && TEXT_TYPES.has((el.getAttribute('type') ?? '').toLowerCase());
}

/** Left at the start or Right at the end of a one-line field (nothing selected) leaves it. */
export function caretAtEdge(el: Element, dir: Direction): boolean {
  if (!(el instanceof HTMLInputElement)) return false;
  let start: number | null;
  let end: number | null;
  try {
    start = el.selectionStart;
    end = el.selectionEnd;
  } catch {
    return true;
  }
  if (start == null || end == null) return true;
  if (start !== end) return false;
  if (dir === 'left') return start === 0;
  if (dir === 'right') return end === el.value.length;
  return true;
}

const COMPOSITE =
  '[role="slider"], [role="radiogroup"], [role="tablist"], [role="menu"], [role="menubar"], [role="listbox"], [role="spinbutton"], select, input[type="range"]';
const ITEMS =
  '[role="radio"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]';

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/**
 * The axis a widget around `el` keeps for itself: `x`, `y`, `both` (a grid: it keeps every
 * arrow), or null when `el` isn't in one.
 */
export function compositeAxis(el: Element | null): 'x' | 'y' | 'both' | null {
  const c = el?.closest(COMPOSITE);
  if (!c) return null;
  const o = c.getAttribute('aria-orientation');
  if (o === 'horizontal') return 'x';
  if (o === 'vertical') return 'y';
  const role = c.getAttribute('role');
  if (role === 'slider' || (c instanceof HTMLInputElement && c.type === 'range')) return 'x';
  if (role === 'spinbutton' || c instanceof HTMLSelectElement) return 'y';
  return itemsAxis([...c.querySelectorAll(ITEMS)].map(boxOf));
}

/** Arrow keys on this element belong to it along `dir` (caret, slider value, radio choice). */
export function ownsArrow(el: Element | null, dir: Direction): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
  if (isTextEntry(el)) return axisOf(dir) === 'x' && !caretAtEdge(el, dir);
  const axis = compositeAxis(el);
  return axis === 'both' || (axis != null && axis === axisOf(dir));
}

/** The container navigation stays in. */
export function navScope(active: Element | null, doc: Document = document): ParentNode {
  const inScope = active?.closest(SCOPE);
  if (inScope) return inScope;
  const modals = doc.querySelectorAll('[aria-modal="true"]');
  return modals.length ? modals[modals.length - 1]! : doc;
}

function shown(el: HTMLElement): boolean {
  if (el.closest('[inert], [aria-hidden="true"], [hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  return !cs || (cs.visibility !== 'hidden' && cs.display !== 'none');
}

/** Focusable, visible candidates in the scope, with tiles as single stops. */
export function candidates(scope: ParentNode, active: Element | null): HTMLElement[] {
  const activeTile = active?.closest(TILE) ?? null;
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el === active || el.contains(active)) return false;
    const tile = el.closest(TILE);
    if (tile && tile !== el && tile !== activeTile) return false;
    return shown(el);
  });
}

/**
 * Move focus one step. Returns the element focused, or null when nothing lies that way (the
 * caller then lets the key do its default, e.g. scroll). With nothing focused, the first
 * candidate (top-left) takes focus.
 */
export function moveFocus(
  dir: Direction,
  active: Element | null = document.activeElement,
): HTMLElement | null {
  const from = active && active !== document.body && active.isConnected ? active : null;
  const scope = navScope(from);
  const list = candidates(scope, from);
  if (!list.length) return null;
  let target: HTMLElement | undefined;
  if (!from) {
    target = list
      .map((el) => ({ el, b: boxOf(el) }))
      .sort((a, b) => a.b.top - b.b.top || a.b.left - b.b.left)[0]?.el;
  } else {
    const i = nearestInDirection(boxOf(from), list.map(boxOf), dir);
    target = i >= 0 ? list[i] : undefined;
  }
  if (!target) return null;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return target;
}

/**
 * LB/RB: select the previous or next tab of the first tab list in `scope`. False when there is
 * none (the caller switches pages instead).
 */
export function cycleTabs(scope: ParentNode, step: 1 | -1): boolean {
  const list = scope.querySelector('[role="tablist"]');
  if (!list) return false;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].filter(
    (t) => !t.hasAttribute('disabled') && t.getAttribute('aria-disabled') !== 'true',
  );
  if (tabs.length < 2) return false;
  const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  const next = tabs[((at < 0 ? 0 : at) + step + tabs.length) % tabs.length];
  if (!next) return false;
  next.click();
  next.focus();
  return true;
}

/** Keys this module sent for a controller (D-pad, A, B, View), as opposed to a keyboard. */
const padEvents = new WeakSet<Event>();

/** The key came from a controller button, not from a keyboard (or the Deck's keyboard mode). */
export function isPadEvent(e: Event): boolean {
  return padEvents.has(e);
}

/** Send a key to the focused element (or the page), as the controller's version of it. */
export function sendKey(key: string, target: Element | null = document.activeElement): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  padEvents.add(ev);
  (target ?? document.body).dispatchEvent(ev);
  return ev;
}

/**
 * A (or Enter from the controller): the element's own Enter handling first (a tile pins), then
 * a click. A text field is "typed into": it keeps focus and its text is selected, and the
 * caller shows how to open the on-screen keyboard.
 */
export function activate(
  el: Element | null = document.activeElement,
): 'handled' | 'typing' | 'clicked' | 'none' {
  if (!(el instanceof HTMLElement) || el === document.body) return 'none';
  const ev = sendKey('Enter', el);
  if (ev.defaultPrevented) return 'handled';
  if (isTextEntry(el)) {
    el.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select?.();
    return 'typing';
  }
  el.click();
  return 'clicked';
}
