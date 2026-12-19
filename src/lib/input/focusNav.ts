/**
 * Spatial focus navigation on the real DOM (ez-002). Moves `document.activeElement` (never a
 * fake highlight), so keyboard, controller and screen reader share one focus. Geometry is in
 * `spatial.ts`; this file finds and measures candidates.
 *
 * Rules:
 * - Navigation stays inside the open menu or dialog that holds focus (or the topmost modal).
 * - A multiview tile is one stop: the buttons inside a tile are skipped until focus is in that
 *   tile. Its actions are on A (pin) and its menu (View, or the ContextMenu key).
 * - A focusable box that holds other stops (the channel grid, focusable so a keyboard can
 *   scroll it; a news feed row) is not a stop itself: its controls are.
 * - Controls marked `data-pad-skip` (a card's pin, star and select box) are left out while a
 *   controller is the input (`{ pad: true }`); their card's menu has them (hold A, a right-click
 *   or the ContextMenu key). A keyboard and the pointer still reach them.
 * - Text fields keep Left/Right while the caret can move; Up/Down leave a one-line field.
 * - A composite widget (slider, radio group, tabs, select) owns the arrows along its axis; the
 *   cross axis leaves it, so a controller can't get stuck on a slider. Menus are plain lists of
 *   buttons here: the arrows move through them like anywhere else, and stay inside the menu.
 * - While a sticky bar is stuck (the Live filters, once the page scrolls), Up from the content
 *   under it goes through the content scrolled behind it first; the bar is next once none is
 *   left, as if it sat where it does at the top of the page.
 * - The control that takes focus is scrolled clear of sticky bars, and when
 *   nothing focusable lies further up (or down) in its scroller, the scroller goes all the way,
 *   so the headings above the first control show again. A scroller focus leaves that way with
 *   nothing else in it goes to that edge too, and going up into the fixed top bar brings every
 *   page scroller below it back to its top (a TV menu's "home" position).
 * - A control that a scroller focus isn't in has hidden (scrolled out of its box) is not a
 *   stop: Up from the top bar never dives into the rail's scrolled-away rows. Inside the
 *   scroller that holds focus the hidden ones still count, so moving on scrolls the list.
 */
import type { Direction } from './gamepad';
import { axisOf, itemsAxis, nearestInDirection, rowStep, type Box, type FocusRow } from './spatial';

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
/** A marquee card is one stop, the same way a multiview tile is. */
const CARD = '[data-focus-card]';
const STOP = `${TILE}, ${CARD}`;
const FOCUS_ROW = '[data-focus-row]';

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
  '[role="slider"], [role="radiogroup"], [role="tablist"], [role="listbox"], [role="spinbutton"], select, input[type="range"]';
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

const CLIPS = /(auto|scroll|hidden|clip|overlay)/;

/**
 * `el` lies wholly outside the box of a clipping ancestor (a scroller, an `overflow: hidden`
 * strip) that doesn't hold `active`. Ancestors that hold `active` don't count: moving on inside
 * them scrolls the hidden part in. `clips` caches the style lookups for one move.
 */
function clippedAway(el: HTMLElement, active: Element | null, clips: Map<Element, boolean>): boolean {
  const r = el.getBoundingClientRect();
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (active && p.contains(active)) return false;
    let clipping = clips.get(p);
    if (clipping === undefined) {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(p) : null;
      clipping = !!cs && CLIPS.test(`${cs.overflowX} ${cs.overflowY}`);
      clips.set(p, clipping);
    }
    if (!clipping) continue;
    const b = p.getBoundingClientRect();
    // An unmeasured (zero-size) box says nothing either way.
    if (b.width <= 0 || b.height <= 0) continue;
    if (r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right) return true;
  }
  return false;
}

/** How the move was asked for. */
export interface NavOptions {
  /** A controller is the input: controls marked `data-pad-skip` are left out. */
  pad?: boolean;
}

/** Marks a control a controller skips (its card's menu has the action). */
export const PAD_SKIP = 'data-pad-skip';

/** Spread on such a control. */
export const padSkip = { [PAD_SKIP]: '' } as const;

/** A card's own pin, which R3 presses while focus is on that card (a Live channel card). */
export const PAD_PIN = 'data-pad-pin';

/**
 * A control a controller button presses while it shows, in place of that button's usual action:
 * `data-pad-trigger="volumeDown"` (LT) on the Live page's "Add to multiview". `data-pad-label`
 * names it in the button legend.
 */
export const PAD_TRIGGER = 'data-pad-trigger';

/** The shown control `action` presses in the current scope (the page, or the open dialog). */
export function triggerFor(
  action: string,
  active: Element | null = document.activeElement,
): HTMLElement | null {
  for (const el of navScope(active).querySelectorAll<HTMLElement>(`[${PAD_TRIGGER}="${action}"]`)) {
    if (shown(el)) return el;
  }
  return null;
}

/** Every button that presses a control right now, with the control's legend label. */
export function padTriggers(
  active: Element | null = document.activeElement,
): { action: string; label: string }[] {
  const out: { action: string; label: string }[] = [];
  for (const el of navScope(active).querySelectorAll<HTMLElement>(`[${PAD_TRIGGER}]`)) {
    const action = el.getAttribute(PAD_TRIGGER) ?? '';
    if (!action || out.some((t) => t.action === action) || !shown(el)) continue;
    out.push({ action, label: el.dataset.padLabel ?? el.textContent?.trim() ?? '' });
  }
  return out;
}

/**
 * Focusable, visible candidates in the scope, with tiles as single stops. A box holding other
 * candidates gives way to them (a scrolling list made focusable for the keyboard).
 */
export function candidates(scope: ParentNode, active: Element | null, opts: NavOptions = {}): HTMLElement[] {
  const activeStop = active?.closest(STOP) ?? null;
  // Focus on a marquee card itself: its own controls are not a direction. Tab, the pointer and
  // the card's menu reach them; an arrow from the card goes to another stop or nowhere.
  const ownCard = active?.matches(CARD) ? active : null;
  const clips = new Map<Element, boolean>();
  const list = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el === active || el.contains(active)) return false;
    if (ownCard?.contains(el)) return false;
    if (opts.pad && el.closest(`[${PAD_SKIP}]`)) return false;
    const stop = el.closest(STOP);
    if (stop && stop !== el && stop !== activeStop) return false;
    return shown(el) && !clippedAway(el, active, clips);
  });
  const set = new Set<Element>(list);
  const holders = new Set<Element>();
  for (const el of list) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (holders.has(p)) break;
      if (set.has(p)) holders.add(p);
    }
  }
  return holders.size ? list.filter((el) => !holders.has(el)) : list;
}

/** `el` scrolls vertically and has something to scroll. */
function scrolls(el: Element): boolean {
  const oy = typeof getComputedStyle === 'function' ? getComputedStyle(el).overflowY : '';
  return /(auto|scroll|overlay)/.test(oy) && el.scrollHeight > el.clientHeight + 1;
}

/** The nearest ancestor that scrolls vertically and has something to scroll. */
export function scrollParent(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (scrolls(p)) return p;
  }
  return null;
}

/**
 * The part of `sc` that sticky (or fixed) children leave visible right now: a bar stuck to the
 * top edge pushes the top down, one stuck to the bottom pushes the bottom up. The child that
 * holds `el` doesn't count (focus on the bar itself).
 */
export function visibleBand(sc: HTMLElement, el: Element): { top: number; bottom: number } {
  const box = sc.getBoundingClientRect();
  let top = box.top;
  let bottom = box.bottom;
  for (const { bar, edge } of stuckBars(sc, el)) {
    const r = bar.getBoundingClientRect();
    if (edge === 'top') top = Math.max(top, r.bottom);
    else bottom = Math.min(bottom, r.top);
  }
  return { top, bottom };
}

/** Sticky (or fixed) direct children of `sc` stuck to its top or bottom edge, bar `el`'s own. */
function stuckBars(sc: HTMLElement, el: Element): { bar: Element; edge: 'top' | 'bottom' }[] {
  const box = sc.getBoundingClientRect();
  const out: { bar: Element; edge: 'top' | 'bottom' }[] = [];
  for (const c of Array.from(sc.children)) {
    if (c.contains(el)) continue;
    const pos = typeof getComputedStyle === 'function' ? getComputedStyle(c).position : '';
    if (pos !== 'sticky' && pos !== 'fixed') continue;
    const r = c.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) continue;
    if (r.top <= box.top + 2 && r.bottom > box.top) out.push({ bar: c, edge: 'top' });
    else if (r.bottom >= box.bottom - 2 && r.top < box.bottom) out.push({ bar: c, edge: 'bottom' });
  }
  return out;
}

/**
 * The next stop from `from`. Inside a scroller whose sticky bar is stuck at the edge `dir` points
 * to, the content scrolled behind and past that bar comes first, as if the bar sat where it does
 * at the top of the page: Up from the row under the stuck Live filters goes to the row before
 * (scrolling it in), not into the filters. The bar is next once no content is left that way.
 */
function nextStop(from: Element, list: readonly HTMLElement[], dir: Direction): HTMLElement | undefined {
  const fromBox = boxOf(from);
  if (dir === 'up' || dir === 'down') {
    const edge = dir === 'up' ? 'top' : 'bottom';
    for (let sc = scrollParent(from); sc; sc = scrollParent(sc)) {
      const scroller = sc;
      const bars = stuckBars(scroller, from)
        .filter((b) => b.edge === edge)
        .map((b) => b.bar);
      if (!bars.length) continue;
      const inside = list.filter((o) => scroller.contains(o) && !bars.some((b) => b.contains(o)));
      const i = nearestInDirection(fromBox, inside.map(boxOf), dir);
      if (i >= 0) return inside[i];
    }
  }
  const i = nearestInDirection(fromBox, list.map(boxOf), dir);
  return i >= 0 ? list[i] : undefined;
}

/** Room left between a revealed control and a sticky bar. */
const REVEAL_MARGIN = 12;

/**
 * Bring a newly focused control into view. `others` are the other candidates in the scope: when
 * none of them lies further `dir` in the same scroller, the scroller goes to its very top (or
 * bottom) so the non-focusable content past the control (headings, notes) shows too.
 */
export function reveal(el: HTMLElement, dir?: Direction, others: readonly HTMLElement[] = []): void {
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  const sc = scrollParent(el);
  if (!sc) return;
  if (dir === 'up' || dir === 'down') {
    const rest = others.filter((o) => o !== el && !el.contains(o) && sc.contains(o) && shown(o));
    if (nearestInDirection(boxOf(el), rest.map(boxOf), dir) < 0) {
      sc.scrollTop = dir === 'up' ? 0 : sc.scrollHeight;
      return;
    }
  }
  const r = el.getBoundingClientRect();
  const band = visibleBand(sc, el);
  if (r.top < band.top) sc.scrollTop -= band.top - r.top + REVEAL_MARGIN;
  else if (r.bottom > band.bottom && r.height < band.bottom - band.top)
    sc.scrollTop += r.bottom - band.bottom + REVEAL_MARGIN;
}

/**
 * Where a marquee row sends this arrow. `stay` means the row has no neighbour that way
 * (the ends do not wrap). `leave` means the arrow should use ordinary spatial navigation.
 */
function marqueeTarget(scope: ParentNode, from: Element, dir: Direction): HTMLElement | 'stay' | 'leave' {
  const rowEl = from.closest(FOCUS_ROW);
  if (!(rowEl instanceof HTMLElement)) return 'leave';
  const rows = [...scope.querySelectorAll<HTMLElement>(FOCUS_ROW)].filter((el) => shown(el));
  const row = rows.indexOf(rowEl);
  if (row < 0) return 'leave';
  const model: FocusRow[] = rows.map((el) => ({
    kind: el.getAttribute('data-focus-row') === 'strip' ? 'strip' : 'cards',
    length: el.querySelectorAll(CARD).length,
  }));
  const cards = [...rowEl.querySelectorAll<HTMLElement>(CARD)];
  const active = from.closest(CARD);
  const col = active instanceof HTMLElement ? Math.max(0, cards.indexOf(active)) : 0;
  const step = rowStep(model, row, col, dir);
  if (step.kind !== 'move') return step.kind;
  const dest = rows[step.row];
  if (!dest) return 'leave';
  const target =
    dest.getAttribute('data-focus-row') === 'strip'
      ? dest
      : dest.querySelectorAll<HTMLElement>(CARD)[step.col];
  // A marker on something that can't take focus is no stop: plain spatial navigation decides.
  return target?.matches(FOCUSABLE) ? target : 'leave';
}

/**
 * Move focus one step. Returns the element focused, or null when nothing lies that way (the
 * caller then lets the key do its default, e.g. scroll). With nothing focused, the first
 * candidate (top-left) takes focus.
 */
export function moveFocus(
  dir: Direction,
  active: Element | null = document.activeElement,
  opts: NavOptions = {},
): HTMLElement | null {
  const from = active && active !== document.body && active.isConnected ? active : null;
  const scope = navScope(from);
  const list = candidates(scope, from, opts);
  if (!list.length && !from?.closest(FOCUS_ROW)) return null;
  // A marquee row owns left/right, and up/down until the row set ends.
  if (from) {
    const rowMove = marqueeTarget(scope, from, dir);
    if (rowMove === 'stay') return null;
    if (rowMove instanceof HTMLElement) {
      rowMove.focus({ preventScroll: true });
      reveal(rowMove, dir, list);
      return rowMove;
    }
  }
  if (!list.length) return null;
  const topLeft = (els: readonly HTMLElement[]) =>
    els.map((el) => ({ el, b: boxOf(el) })).sort((a, b) => a.b.top - b.b.top || a.b.left - b.b.left)[0]?.el;
  // Focus on a box that holds stops (the keyboard tabbed onto the channel grid): go in. A tile
  // or a marquee card is a stop of its own: from it, the arrows go to the next stop.
  const inside = from && !from.matches(STOP) ? list.filter((el) => from.contains(el)) : [];
  let target: HTMLElement | undefined;
  if (!from) target = topLeft(list);
  else if (inside.length) target = topLeft(inside);
  else target = nextStop(from, list, dir);
  if (!target) return null;
  target.focus({ preventScroll: true });
  if (from) settleLeft(from, target, dir, list);
  reveal(target, from ? dir : undefined, list);
  return target;
}

/**
 * Focus went from `from` to `target`. A scroller it left going up (or down) with nothing else
 * that way goes to that edge, so its heading (or closing note) shows. Up into the fixed top bar
 * (a target in no scroller) also brings every scroller below it back to its top, whatever path
 * focus took there, so the top of the page is the top again.
 */
function settleLeft(from: Element, target: HTMLElement, dir: Direction, list: readonly HTMLElement[]): void {
  if (dir !== 'up' && dir !== 'down') return;
  // Decide on every scroller before moving any: scrolling an inner one moves the boxes.
  const fromBox = boxOf(from);
  const done: HTMLElement[] = [];
  for (let sc = scrollParent(from); sc && !sc.contains(target); sc = scrollParent(sc)) {
    const scroller = sc;
    const rest = list.filter((o) => o !== target && scroller.contains(o)).map(boxOf);
    if (nearestInDirection(fromBox, rest, dir) < 0) done.push(sc);
  }
  for (const sc of done) sc.scrollTop = dir === 'up' ? 0 : sc.scrollHeight;
  if (dir !== 'up' || scrollParent(target)) return;
  const bar = target.getBoundingClientRect().bottom;
  const seen = new Set<Element>();
  for (const o of list) {
    for (let p = o.parentElement; p && p !== document.body && !seen.has(p); p = p.parentElement) {
      seen.add(p);
      if (scrolls(p) && p.getBoundingClientRect().top >= bar - REVEAL_MARGIN) p.scrollTop = 0;
    }
  }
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
