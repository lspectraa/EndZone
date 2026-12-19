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
  reveal,
  sendKey,
  visibleBand,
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

  it('goes to the cards in a focusable list, not to the list (the Live channel grid)', () => {
    html(`
      <button id="above">Pinned only</button>
      <ul id="grid" tabindex="0"><li><button id="w1">Watch</button></li><li><button id="w2">Watch</button></li></ul>`);
    place($('#above'), 0, 0);
    place($('#grid'), 0, 60, 800, 300);
    place($('#w1'), 10, 300);
    place($('#w2'), 300, 300);
    expect(candidates(document, $('#above'))).toEqual([$('#w1'), $('#w2')]);
    $('#above').focus();
    expect(moveFocus('down')).toBe($('#w1'));
    // Tabbed onto the list itself: an arrow goes in.
    $('#grid').focus();
    expect(moveFocus('right')).toBe($('#w1'));
  });

  it('leaves out what a card menu has while a controller is the input', () => {
    html(
      '<button id="w">Watch</button><button id="pin" data-pad-skip>Pin</button><button id="n">Next</button>',
    );
    place($('#w'), 0, 0);
    place($('#pin'), 120, 0);
    place($('#n'), 240, 0);
    $('#w').focus();
    expect(candidates(document, $('#w'), { pad: true })).toEqual([$('#n')]);
    expect(moveFocus('right', $('#w'), { pad: true })).toBe($('#n'));
    // The keyboard (and the pointer) still reach it.
    expect(moveFocus('left')).toBe($('#pin'));
  });

  it('moves through a menu with the arrows, and stays in it', () => {
    html(`
      <button id="page">page</button>
      <div role="menu" id="m"><button role="menuitem" id="i1">Watch</button><button role="menuitem" id="i2">Pin</button></div>`);
    place($('#page'), 0, 0);
    place($('#i1'), 300, 100, 200, 40);
    place($('#i2'), 300, 140, 200, 40);
    $('#i1').focus();
    // A menu here is a list of buttons: the arrows aren't kept for it.
    expect(ownsArrow($('#i1'), 'down')).toBe(false);
    expect(moveFocus('down')).toBe($('#i2'));
    expect(moveFocus('up')).toBe($('#i1'));
    expect(moveFocus('left')).toBeNull();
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

/**
 * A scroller as jsdom can't lay it out: a 400 px viewport at top 100 over 2000 px of content.
 * Children placed with `at(el, contentTop)` move with `scrollTop`; a sticky bar stays put.
 */
function scroller(markup: string) {
  const root = html(`<main id="sc" style="overflow-y: auto">${markup}</main>`);
  const sc = $('#sc');
  Object.defineProperty(sc, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(sc, 'clientHeight', { configurable: true, value: 400 });
  place(sc, 0, 100, 800, 400);
  const at = (el: HTMLElement, contentTop: number, h = 40) => {
    el.getBoundingClientRect = () => {
      const top = 100 + contentTop - sc.scrollTop;
      return { left: 0, top, right: 100, bottom: top + h, width: 100, height: h, x: 0, y: top } as DOMRect;
    };
  };
  return { root, sc, at };
}

describe('reveal (scrolling the control that takes focus into view)', () => {
  it('scrolls a control out from under a stuck sticky bar', () => {
    const { sc, at } = scroller(
      '<div id="bar" style="position: sticky"><button id="chip">All</button></div><button id="row">Row</button>',
    );
    place($('#bar'), 0, 100, 800, 80); // stuck to the top edge, 80 px tall
    place($('#chip'), 10, 110, 60, 40);
    sc.scrollTop = 500;
    at($('#row'), 540); // 40 px below the viewport top: behind the bar
    expect(visibleBand(sc, $('#row'))).toEqual({ top: 180, bottom: 500 });
    reveal($('#row'), 'up', [$('#chip'), $('#row')]);
    // Clear of the bar with a little room: 540 - (80 + 12).
    expect(sc.scrollTop).toBe(448);
    expect($('#row').getBoundingClientRect().top).toBeGreaterThanOrEqual(180);
  });

  it('leaves the bar itself alone when it holds the focus', () => {
    const { sc, at } = scroller(
      '<div id="bar" style="position: sticky"><button id="chip">All</button></div><button id="row">Row</button>',
    );
    place($('#bar'), 0, 100, 800, 80);
    place($('#chip'), 10, 110, 60, 40);
    at($('#row'), 900);
    sc.scrollTop = 500;
    expect(visibleBand(sc, $('#chip'))).toEqual({ top: 100, bottom: 500 });
  });

  it('goes to the very top when nothing focusable lies further up', () => {
    const { sc, at } = scroller(
      '<h1>Live</h1><button id="first">First</button><button id="next">Next</button>',
    );
    at($('#first'), 300);
    at($('#next'), 400);
    sc.scrollTop = 250;
    reveal($('#first'), 'up', [$('#first'), $('#next')]);
    expect(sc.scrollTop).toBe(0);
  });

  it('goes to the very bottom when nothing focusable lies further down', () => {
    const { sc, at } = scroller('<button id="a">A</button><button id="last">Last</button><p>notes</p>');
    at($('#a'), 1500);
    at($('#last'), 1600);
    sc.scrollTop = 1300;
    reveal($('#last'), 'down', [$('#a'), $('#last')]);
    expect(sc.scrollTop).toBe(2000);
  });

  it('keeps the scroll when there is more to focus that way and the control shows', () => {
    const { sc, at } = scroller(
      '<button id="a">A</button><button id="b">B</button><button id="c">C</button>',
    );
    at($('#a'), 200);
    at($('#b'), 300);
    at($('#c'), 400);
    sc.scrollTop = 150;
    reveal($('#b'), 'up', [$('#a'), $('#b'), $('#c')]);
    expect(sc.scrollTop).toBe(150);
  });

  it('moveFocus reveals what it focuses', () => {
    const { sc, at } = scroller('<button id="first">First</button><button id="second">Second</button>');
    at($('#first'), 300);
    at($('#second'), 400);
    sc.scrollTop = 280;
    $('#second').focus();
    expect(moveFocus('up')).toBe($('#first'));
    expect(sc.scrollTop).toBe(0);
  });
});

/** A page column and a side rail that scroll on their own, under a fixed top bar. */
function page() {
  html(
    '<header><button id="tab">Live</button></header>' +
      '<main id="page" style="overflow-y: auto"><button id="deep">Deep</button></main>' +
      '<aside id="rail" style="overflow-y: auto"><button id="hidden">Show 1</button><button id="show">Show 5</button></aside>',
  );
  for (const id of ['#page', '#rail']) {
    Object.defineProperty($(id), 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty($(id), 'clientHeight', { configurable: true, value: 400 });
  }
  place($('#tab'), 0, 10, 100, 30);
  place($('#page'), 0, 100, 600, 400);
  place($('#rail'), 620, 100, 200, 400);
  place($('#deep'), 0, 300);
}

describe('scrolling as focus goes up to the top (Live page)', () => {
  it('goes through the content behind a stuck sticky bar before entering the bar', () => {
    const { sc, at } = scroller(
      '<div id="bar" style="position: sticky"><button id="chip">All</button></div>' +
        '<button id="top">Top</button><button id="above">Above</button><button id="below">Below</button>',
    );
    place($('#bar'), 0, 100, 800, 80); // stuck: 100–180
    place($('#chip'), 10, 110, 60, 40); // 110–150: 50 px above #below
    sc.scrollTop = 500;
    at($('#top'), 300); // -100: scrolled away above
    at($('#above'), 505); // 105–145: behind the bar, 55 px above #below
    at($('#below'), 600); // 200: just under the bar
    $('#below').focus();
    // The chip is nearer, but the row behind the bar comes first.
    expect(moveFocus('up')).toBe($('#above'));
    expect($('#above').getBoundingClientRect().top).toBeGreaterThanOrEqual(180);
    expect(moveFocus('up')).toBe($('#top'));
    // No content left above: now the bar, and the page goes all the way up.
    expect(moveFocus('up')).toBe($('#chip'));
    expect(sc.scrollTop).toBe(0);
  });

  it('brings the page column back to its top when focus goes up into the fixed top bar', () => {
    page();
    $('#page').scrollTop = 700;
    place($('#show'), 620, 120, 100, 40); // the rail's first row (#hidden stays unlaid: not shown)
    $('#show').focus();
    expect(moveFocus('up')).toBe($('#tab'));
    // Focus came up the rail, not the page, and the page still went back to its top.
    expect($('#page').scrollTop).toBe(0);
  });

  it('does not dive from the top bar into rows another scroller has scrolled away', () => {
    page();
    $('#rail').scrollTop = 300;
    place($('#hidden'), 620, -200, 100, 40); // above the rail's box, so "above" the top bar
    place($('#show'), 620, 120, 100, 40);
    $('#tab').focus();
    expect(candidates(document, $('#tab'))).not.toContain($('#hidden'));
    expect(moveFocus('up')).toBeNull();
    expect(document.activeElement).toBe($('#tab'));
  });

  it('still reaches rows scrolled away inside the scroller that holds focus', () => {
    page();
    $('#rail').scrollTop = 300;
    place($('#hidden'), 620, -200, 100, 40);
    place($('#show'), 620, 120, 100, 40);
    $('#show').focus();
    expect(candidates(document, $('#show'))).toContain($('#hidden'));
    expect(moveFocus('up')).toBe($('#hidden'));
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

describe('marquee rows', () => {
  function rows() {
    html(`
      <button id="above">Above</button>
      <ul data-focus-row="cards" id="r1">
        <li id="a" tabindex="0" data-focus-card data-col="0">A<button>in</button></li>
        <li id="b" tabindex="0" data-focus-card data-col="1">B</li>
        <li id="c" tabindex="0" data-focus-card data-col="2">C</li>
      </ul>
      <section data-focus-row="strip" id="strip" tabindex="0">Off</section>
      <ul data-focus-row="cards" id="r2">
        <li id="d" tabindex="0" data-focus-card data-col="0">D</li>
        <li id="e" tabindex="0" data-focus-card data-col="1">E</li>
      </ul>
    `);
    place($('#above'), 0, 0, 80, 30);
    place($('#r1'), 0, 40, 360, 50);
    place($('#a'), 0, 40);
    place($('#b'), 120, 40);
    place($('#c'), 240, 40);
    place($('#strip'), 0, 100, 360, 30);
    place($('#r2'), 0, 140, 240, 50);
    place($('#d'), 0, 140);
    place($('#e'), 120, 140);
  }

  it('moves inside a row, stays at the ends, and clamps onto a shorter row', () => {
    rows();
    $('#a').focus();
    expect(moveFocus('left')).toBeNull();
    expect(document.activeElement).toBe($('#a'));
    expect(moveFocus('right')).toBe($('#b'));
    $('#c').focus();
    expect(moveFocus('right')).toBeNull();
    expect(moveFocus('down')).toBe($('#strip'));
    expect(moveFocus('left')).toBeNull();
    expect(moveFocus('right')).toBeNull();
    expect(moveFocus('down')).toBe($('#d'));
  });

  it('clamps a long row onto the same column of a shorter row', () => {
    html(`
      <ul data-focus-row="cards" id="r1">
        <li id="a" tabindex="0" data-focus-card>A</li>
        <li id="b" tabindex="0" data-focus-card>B</li>
        <li id="c" tabindex="0" data-focus-card>C</li>
      </ul>
      <ul data-focus-row="cards" id="r2">
        <li id="d" tabindex="0" data-focus-card>D</li>
        <li id="e" tabindex="0" data-focus-card>E</li>
      </ul>
    `);
    place($('#r1'), 0, 0, 360, 40);
    place($('#a'), 0, 0);
    place($('#b'), 120, 0);
    place($('#c'), 240, 0);
    place($('#r2'), 0, 60, 240, 40);
    place($('#d'), 0, 60);
    place($('#e'), 120, 60);
    $('#c').focus();
    expect(moveFocus('down')).toBe($('#e'));
    $('#e').focus();
    expect(moveFocus('up')).toBe($('#b'));
  });

  it('leaves the top row for whatever sits above it', () => {
    rows();
    $('#a').focus();
    expect(moveFocus('up')).toBe($('#above'));
  });

  /** One bottom row whose cards hold their own controls under the card's centre (TV card). */
  function bottomRow(after = '') {
    html(`
      <button id="above">Above</button>
      <ul data-focus-row="cards" id="row">
        <li id="a" tabindex="0" data-focus-card>
          <div class="art">A</div>
          <button id="a-open">Open A</button>
          <button id="a-star" data-pad-skip>Star A</button>
        </li>
        <li id="b" tabindex="0" data-focus-card><button id="b-open">Open B</button></li>
      </ul>
      ${after}
    `);
    place($('#above'), 0, 0, 80, 30);
    place($('#row'), 0, 40, 560, 210);
    place($('#a'), 0, 40, 258, 200);
    place($('#a-open'), 0, 200, 200, 20);
    place($('#a-star'), 210, 200, 22, 22);
    place($('#b'), 276, 40, 258, 200);
    place($('#b-open'), 276, 200, 200, 20);
  }

  it('never moves from a card into its own controls (down from the bottom row)', () => {
    bottomRow();
    $('#a').focus();
    for (const pad of [false, true]) {
      expect(moveFocus('down', document.activeElement, { pad })).toBeNull();
      expect(document.activeElement).toBe($('#a'));
    }
    expect(candidates(document, $('#a'))).not.toContain($('#a-open'));
    expect(candidates(document, $('#a'))).not.toContain($('#a-star'));
    // Another card's controls stay out too: that card is one stop.
    expect(candidates(document, $('#a'))).not.toContain($('#b-open'));
  });

  it('goes on from the bottom row to what lies under it, past the card own controls', () => {
    bottomRow('<button id="more">Show more</button>');
    place($('#more'), 0, 260, 120, 30);
    $('#a').focus();
    expect(moveFocus('down')).toBe($('#more'));
  });

  it('still moves between the controls of the card that holds focus', () => {
    bottomRow();
    $('#a-open').focus();
    expect(candidates(document, $('#a-open'))).toContain($('#a-star'));
    // Left and right stay the row's: from a card's control they go to the next card.
    expect(moveFocus('right')).toBe($('#b'));
  });

  it('ignores a row marker on something that cannot take focus', () => {
    html(`
      <ul data-focus-row="cards" id="r1">
        <li id="a" tabindex="0" data-focus-card>A</li>
      </ul>
      <ul data-focus-row="cards" id="r2">
        <li id="p" data-focus-card><button id="p-btn">P</button></li>
      </ul>
    `);
    place($('#r1'), 0, 0, 200, 40);
    place($('#a'), 0, 0);
    place($('#r2'), 0, 60, 200, 40);
    place($('#p'), 0, 60);
    place($('#p-btn'), 0, 60, 60, 30);
    $('#a').focus();
    // The marked li can't take focus: no move is claimed onto it, and focus stays put.
    expect(moveFocus('down')).toBeNull();
    expect(document.activeElement).toBe($('#a'));
  });
});
