import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activate,
  candidates,
  caretAtEdge,
  compositeAxis,
  cycleTabs,
  isPadEvent,
  isTextEntry,
  moveFocus,
  navScope,
  ownsArrow,
  sendKey,
} from './focusNav';

/** jsdom lays nothing out: give an element a box. */
function place<T extends Element>(el: T, left: number, top: number, w = 100, h = 40): T {
  el.getBoundingClientRect = () =>
    ({
      left,
      top,
      right: left + w,
      bottom: top + h,
      width: w,
      height: h,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
  return el;
}

function html(markup: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = markup;
  document.body.appendChild(root);
  return root;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('moveFocus', () => {
  it('moves real DOM focus to the neighbour in the direction', () => {
    html('<button id="a">A</button><button id="b">B</button><button id="c">C</button>');
    place($('#a'), 0, 0);
    place($('#b'), 120, 0);
    place($('#c'), 0, 60);
    $('#a').focus();
    expect(moveFocus('right')).toBe($('#b'));
    expect(document.activeElement).toBe($('#b'));
    expect(moveFocus('left')).toBe($('#a'));
    expect(moveFocus('down')).toBe($('#c'));
  });

  it('returns null and keeps focus when nothing lies that way', () => {
    html('<button id="a">A</button><button id="b">B</button>');
    place($('#a'), 0, 0);
    place($('#b'), 120, 0);
    $('#a').focus();
    expect(moveFocus('up')).toBeNull();
    expect(document.activeElement).toBe($('#a'));
  });

  it('focuses the top-left control when nothing has focus', () => {
    html('<button id="late">L</button><button id="first">F</button>');
    place($('#late'), 0, 200);
    place($('#first'), 300, 10);
    expect(moveFocus('down', document.body)).toBe($('#first'));
  });

  it('skips hidden, inert, aria-hidden, disabled and zero-size controls', () => {
    html(`
      <button id="a">A</button>
      <button id="hidden" hidden>H</button>
      <div inert><button id="inert">I</button></div>
      <div aria-hidden="true"><button id="ah">AH</button></div>
      <button id="dis" disabled>D</button>
      <button id="zero">Z</button>
      <button id="b">B</button>`);
    place($('#a'), 0, 0);
    for (const [id, x] of [
      ['hidden', 110],
      ['inert', 120],
      ['ah', 130],
      ['dis', 140],
    ] as const)
      place($(`#${id}`), x, 0);
    place($('#zero'), 150, 0, 0, 0);
    place($('#b'), 400, 0);
    $('#a').focus();
    expect(moveFocus('right')).toBe($('#b'));
  });

  it('treats a multiview tile as one stop, and reaches its buttons once focus is inside it', () => {
    html(`
      <div data-tile tabindex="0" id="t1"><button id="t1btn">mute</button></div>
      <div data-tile tabindex="0" id="t2"><button id="t2btn">mute</button></div>`);
    place($('#t1'), 0, 0, 640, 400);
    place($('#t1btn'), 560, 20, 60, 40);
    place($('#t2'), 640, 0, 640, 400);
    place($('#t2btn'), 1200, 20, 60, 40);
    $('#t1').focus();
    // Another tile's buttons are never stops; the focused tile's own ones are.
    expect(candidates(document, $('#t1'))).not.toContain($('#t2btn'));
    expect(candidates(document, $('#t1'))).toContain($('#t1btn'));
    // From tile 1, Right goes to tile 2 itself, not to the button at tile 1's right edge.
    expect(moveFocus('right')).toBe($('#t2'));
    expect(moveFocus('left')).toBe($('#t1'));
    // From a button inside tile 1, Right still lands on tile 2, not on its button.
    $('#t1btn').focus();
    expect(candidates(document, $('#t1btn'))).toEqual([$('#t2')]);
    expect(moveFocus('right')).toBe($('#t2'));
  });

  it('stays inside the open menu or dialog', () => {
    html(`
      <button id="page">page</button>
      <div role="dialog" aria-modal="true" id="dlg"><button id="d1">1</button><button id="d2">2</button></div>`);
    place($('#page'), 0, 100);
    place($('#d1'), 200, 0);
    place($('#d2'), 200, 300);
    $('#d1').focus();
    expect(moveFocus('down')).toBe($('#d2'));
    expect(moveFocus('left')).toBeNull();
  });

  it('pulls focus into the topmost modal when focus is outside it', () => {
    html(`
      <button id="page">page</button>
      <div aria-modal="true" id="m1"><button id="m1b">1</button></div>
      <div aria-modal="true" id="m2"><button id="m2b">2</button></div>`);
    place($('#page'), 0, 0);
    place($('#m1b'), 0, 100);
    place($('#m2b'), 0, 200);
    $('#page').focus();
    expect(navScope($('#page'))).toBe($('#m2'));
    expect(moveFocus('down')).toBe($('#m2b'));
  });
});

describe('arrows that belong to the focused control', () => {
  it('lets a text field keep Left/Right while the caret can move, and leave on Up/Down', () => {
    html('<input id="q" type="search" value="hello" />');
    const q = $<HTMLInputElement>('#q');
    q.focus();
    q.setSelectionRange(2, 2);
    expect(ownsArrow(q, 'left')).toBe(true);
    expect(ownsArrow(q, 'right')).toBe(true);
    expect(ownsArrow(q, 'down')).toBe(false);
    q.setSelectionRange(0, 0);
    expect(caretAtEdge(q, 'left')).toBe(true);
    expect(ownsArrow(q, 'left')).toBe(false);
    q.setSelectionRange(5, 5);
    expect(ownsArrow(q, 'right')).toBe(false);
    q.setSelectionRange(0, 5);
    expect(caretAtEdge(q, 'left')).toBe(false);
  });

  it('lets a textarea keep every arrow', () => {
    html('<textarea id="t"></textarea>');
    expect(ownsArrow($('#t'), 'up')).toBe(true);
    expect(ownsArrow($('#t'), 'right')).toBe(true);
  });

  it('gives a slider its own axis only, so a controller can always leave it', () => {
    html('<input id="vol" type="range" /><div role="slider" tabindex="0" id="s"></div>');
    expect(compositeAxis($('#vol'))).toBe('x');
    expect(ownsArrow($('#vol'), 'left')).toBe(true);
    expect(ownsArrow($('#vol'), 'down')).toBe(false);
    expect(ownsArrow($('#s'), 'up')).toBe(false);
  });

  it('reads aria-orientation, then the item layout, for radio groups and tab lists', () => {
    html(`
      <div role="radiogroup" aria-orientation="vertical"><button role="radio" id="v1">1</button></div>
      <div role="tablist" id="tl"><button role="tab" id="t1">1</button><button role="tab" id="t2">2</button></div>`);
    expect(compositeAxis($('#v1'))).toBe('y');
    place($('#t1'), 0, 0);
    place($('#t2'), 110, 0);
    expect(compositeAxis($('#t1'))).toBe('x');
    expect(ownsArrow($('#t1'), 'right')).toBe(true);
    expect(ownsArrow($('#t1'), 'down')).toBe(false);
  });

  it('does not claim arrows for a plain button', () => {
    html('<button id="b">b</button>');
    expect(compositeAxis($('#b'))).toBeNull();
    expect(ownsArrow($('#b'), 'left')).toBe(false);
    expect(ownsArrow(null, 'left')).toBe(false);
  });
});

describe('isTextEntry', () => {
  it('knows text fields from other inputs', () => {
    html(`<input id="plain" /><input id="search" type="search" /><input id="url" type="url" />
      <input id="check" type="checkbox" /><input id="range" type="range" /><textarea id="ta"></textarea>
      <button id="b">b</button>`);
    for (const id of ['plain', 'search', 'url', 'ta']) expect(isTextEntry($(`#${id}`))).toBe(true);
    for (const id of ['check', 'range', 'b']) expect(isTextEntry($(`#${id}`))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe('cycleTabs (LB / RB)', () => {
  it('selects the next or previous tab and wraps around', () => {
    const root = html(`
      <div role="tablist">
        <button role="tab" id="a" aria-selected="true">A</button>
        <button role="tab" id="b" aria-selected="false">B</button>
        <button role="tab" id="c" aria-selected="false" disabled>C</button>
      </div>`);
    const clicked = vi.fn();
    root.addEventListener('click', (e) => clicked((e.target as HTMLElement).id));
    expect(cycleTabs(document, 1)).toBe(true);
    expect(clicked).toHaveBeenLastCalledWith('b');
    expect(document.activeElement).toBe($('#b'));
    // The disabled tab is skipped; going back from A wraps to B.
    expect(cycleTabs(document, -1)).toBe(true);
    expect(clicked).toHaveBeenLastCalledWith('b');
  });

  it('is false without a tab list (the caller switches pages instead)', () => {
    html('<button>no tabs</button>');
    expect(cycleTabs(document, 1)).toBe(false);
  });
});

describe('controller keys', () => {
  it('marks the keys it sends as coming from a controller', () => {
    html('<button id="b">b</button>');
    const seen: boolean[] = [];
    $('#b').addEventListener('keydown', (e) => seen.push(isPadEvent(e)));
    sendKey('ArrowDown', $('#b'));
    $('#b').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(seen).toEqual([true, false]);
  });

  it('A lets the element handle Enter itself (a tile pins)', () => {
    html('<div tabindex="0" id="tile"></div>');
    const click = vi.fn();
    $('#tile').addEventListener('keydown', (e) => e.key === 'Enter' && e.preventDefault());
    $('#tile').addEventListener('click', click);
    expect(activate($('#tile'))).toBe('handled');
    expect(click).not.toHaveBeenCalled();
  });

  it('A clicks a button that does not handle Enter', () => {
    html('<button id="b">b</button>');
    const click = vi.fn();
    $('#b').addEventListener('click', click);
    expect(activate($('#b'))).toBe('clicked');
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('A on a search field keeps focus there and selects the text, ready to type', () => {
    html('<input id="q" type="search" value="ohio" />');
    const q = $<HTMLInputElement>('#q');
    expect(activate(q)).toBe('typing');
    expect(document.activeElement).toBe(q);
    expect([q.selectionStart, q.selectionEnd]).toEqual([0, 4]);
  });

  it('A with nothing focused does nothing', () => {
    expect(activate(document.body)).toBe('none');
    expect(activate(null)).toBe('none');
  });
});
