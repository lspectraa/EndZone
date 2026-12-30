import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layOut, onArc, ORIGIN } from '../test/rotary';
import { game, tile } from '../test/fixtures';
import type { Corner } from './lib/rotary';
import { RotaryMenu, type RotaryItem } from './RotaryMenu';

// The phone's rotary tile menu (ez-072): turning it, tapping it, and the chip that has to be held.

const IDS = ['listen', 'one', 'pin', 'swap', 'picture', 'sync', 'reset', 'detect', 'find', 'sources'];
const ran: string[] = [];
const items = (over: Record<string, Partial<RotaryItem>> = {}): RotaryItem[] =>
  [...IDS, 'remove'].map((id) => ({
    id,
    label: `Do ${id}`,
    sub: `About ${id}`,
    icon: 'plug',
    danger: id === 'remove',
    run: () => void ran.push(id),
    ...over[id],
  }));

const closed = vi.fn();
function Harness({ corner, list }: { corner: Corner; list: RotaryItem[] }) {
  const [closing, setClosing] = useState(false);
  return (
    <>
      <div className="m-tile" data-tile="2" role="button" tabIndex={0} aria-label="the tile" />
      <RotaryMenu
        tile={tile(2, 'g2')}
        game={game('g2')}
        items={list}
        corner={corner}
        closing={closing}
        onClose={() => setClosing(true)}
        onClosed={closed}
      />
    </>
  );
}
const CHIP = { left: 204, top: 782, width: 168, height: 46 };
function open(corner: Corner = 'right', list = items()) {
  layOut(() => ({
    '.m-rot-disc': { left: ORIGIN[corner].x, top: ORIGIN[corner].y, width: 0, height: 0 },
    '.m-rot-rm': CHIP,
  }));
  screen.queryByLabelText('the tile')?.focus();
  const view = render(<Harness corner={corner} list={list} />);
  return { ...view, update: (next: RotaryItem[]) => view.rerender(<Harness corner={corner} list={next} />) };
}

const menu = () => document.querySelector<HTMLElement>('.m-rot')!;
const wheel = () => document.querySelector<HTMLElement>('.m-rot-wheel')!;
const scrim = () => document.querySelector<HTMLElement>('.m-rot-scrim')!;
const chip = () => document.querySelector<HTMLElement>('.m-rot-rm')!;
const entry = (id: string) => document.querySelector<HTMLButtonElement>(`.m-rot-b[data-item="${id}"]`)!;
const inSlot = () => document.querySelector<HTMLElement>('.m-rot-b[data-on]')!.dataset.item;
const angle = (id: string) => parseFloat(entry(id).closest('li')!.style.getPropertyValue('--a'));
const readout = () => document.querySelector('.m-rot-read')!;
const counter = () => readout().querySelector('.n')!.textContent;
const isClosing = () => menu().hasAttribute('data-closing');
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

type Kind = 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel';
let clock = 0;
/** One event of a finger, `ms` after the last one. */
function finger(
  kind: Kind,
  el: Element,
  p: { clientX: number; clientY: number },
  ms = 16,
  init: PointerEventInit = {},
) {
  clock += ms;
  const e = createEvent[kind](el, { pointerId: 1, pointerType: 'touch', button: 0, ...p, ...init });
  Object.defineProperty(e, 'timeStamp', { value: clock });
  fireEvent(el, e);
}
/** Turns the ring along the arc and stops there, without letting go. 18° is one detent. */
function drag(corner: Corner, from: number, to: number, ms = 1_000, el: Element = wheel()) {
  const steps = 20;
  finger('pointerDown', el, onArc(corner, from));
  for (let i = 1; i <= steps; i += 1)
    finger('pointerMove', el, onArc(corner, from + ((to - from) * i) / steps), ms / steps);
}
const letGo = (corner: Corner, deg: number, ms = 200) => finger('pointerUp', wheel(), onArc(corner, deg), ms);
/** A tap, with the click a browser sends after it. */
function tap(el: Element, moved = 0) {
  const p = { clientX: 100, clientY: 700 };
  finger('pointerDown', el, p);
  if (moved) finger('pointerMove', el, { ...p, clientX: p.clientX + moved });
  finger('pointerUp', el, { ...p, clientX: p.clientX + moved });
  fireEvent.click(el, { detail: 1 });
}

beforeEach(() => {
  vi.useFakeTimers();
  ran.length = 0;
  clock = 1_000;
  closed.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'vibrate');
  // Ends the wait for a click that a test did not send.
  fireEvent.pointerDown(document.body);
});

describe('what is on it', () => {
  it('has the actions in order with Back last, and Remove tile apart from them', () => {
    open();
    const ring = within(screen.getByRole('list', { name: 'Actions' })).getAllByRole('button');
    expect(ring.map((b) => b.getAttribute('aria-label'))).toEqual([...IDS.map((id) => `Do ${id}`), 'Back']);
    expect(ring[0]).toHaveAccessibleDescription('About listen');
    expect(chip()).toHaveAccessibleName('Do remove');
    expect(chip()).toHaveTextContent('Hold to remove');
    expect(screen.getByRole('dialog', { name: /^Tile 3, / })).toHaveAttribute('data-corner', 'right');
  });

  it('starts with the first action in the slot, with two on each side', () => {
    open();
    expect(inSlot()).toBe('listen');
    expect(document.activeElement).toBe(entry('listen'));
    expect(counter()).toBe('01 / 11');
    expect(readout()).toHaveTextContent('Do listen');
    expect(['sources', 'dismiss', 'listen', 'one', 'pin'].map(angle)).toEqual([9, 27, 45, 63, 81]);
    const shown = [...document.querySelectorAll('.m-rot-ring li:not([data-away]) .m-rot-b')];
    expect(shown).toHaveLength(5);
  });
});

describe.each<Corner>(['right', 'left'])('a swipe, %s corner', (corner) => {
  it('turns the ring one entry for 18°, and runs nothing', () => {
    open(corner);
    drag(corner, 45, 27);
    letGo(corner, 27);
    expect(inSlot()).toBe('one');
    expect(counter()).toBe('02 / 11');
    drag(corner, 72, 18);
    letGo(corner, 18);
    expect(inSlot()).toBe('picture');
    expect(ran).toEqual([]);
    expect(isClosing()).toBe(false);
  });

  it('turns back the other way, past the first entry to Back', () => {
    open(corner);
    drag(corner, 27, 45);
    letGo(corner, 45);
    expect(inSlot()).toBe('dismiss');
    expect(counter()).toBe('11 / 11');
    drag(corner, 27, 45);
    letGo(corner, 45);
    expect(inSlot()).toBe('sources');
  });

  it('keeps the entry under the finger the whole way', () => {
    open(corner);
    drag(corner, 45, 36);
    expect(angle('listen')).toBeCloseTo(36);
    expect(angle('one')).toBeCloseTo(54);
    expect(document.querySelector('.m-rot-ring')).toHaveAttribute('data-drag', '1');
  });
});

describe('letting go of the ring', () => {
  it('snaps to the nearest detent', () => {
    open();
    drag('right', 45, 45 - 18 * 1.4);
    letGo('right', 45 - 18 * 1.4);
    expect(inSlot()).toBe('one');
    expect(angle('one')).toBe(45);
    drag('right', 45, 45 - 18 * 0.6);
    letGo('right', 45 - 18 * 0.6);
    expect(inSlot()).toBe('pin');
    expect(angle('pin')).toBe(45);
  });

  it('goes on after a flick, for two entries at most', () => {
    open();
    drag('right', 54, 36, 40);
    letGo('right', 36, 2);
    expect(inSlot()).toBe('swap');
    expect(angle('swap')).toBe(45);
  });

  it('says both names halfway, and that it snaps', () => {
    open();
    drag('right', 45, 36.5);
    expect(readout().querySelector('.pair')).toHaveTextContent('Do listen› Do one');
    expect(readout()).toHaveTextContent('Halfway · snaps on release');
    letGo('right', 36.5);
    expect(readout().querySelector('.pair')).toBeNull();
  });

  it('comes to rest where it is when the system takes the finger away', () => {
    open();
    drag('right', 45, 30);
    finger('pointerCancel', wheel(), onArc('right', 30));
    expect(angle('one')).toBe(45);
    expect(ran).toEqual([]);
  });

  it('listens to one finger', () => {
    open();
    finger('pointerDown', wheel(), onArc('right', 45));
    finger('pointerDown', wheel(), onArc('right', 80), 16, { pointerId: 2 });
    finger('pointerMove', wheel(), onArc('right', 20), 16, { pointerId: 2 });
    finger('pointerUp', wheel(), onArc('right', 20), 16, { pointerId: 2 });
    expect(angle('listen')).toBe(45);
  });
});

describe('a tap', () => {
  it('runs a neighbour at once, without turning it into the slot first', () => {
    open();
    tap(entry('one'));
    expect(ran).toEqual(['one']);
    expect(inSlot()).toBe('listen');
    expect(counter()).toBe('01 / 11');
    expect(entry('one')).toHaveAttribute('data-flash', '1');
    expect(readout()).toHaveTextContent('Do one');
    expect(isClosing()).toBe(false);
    wait(139);
    expect(isClosing()).toBe(false);
    wait(1);
    expect(isClosing()).toBe(true);
    wait(140);
    expect(closed).toHaveBeenCalledOnce();
    expect(ran).toEqual(['one']);
  });

  it.each(['sources', 'dismiss', 'one', 'pin'])('runs any entry in sight: %s', (id) => {
    open();
    tap(entry(id));
    expect(ran).toEqual(id === 'dismiss' ? [] : [id]);
    wait(140);
    expect(isClosing()).toBe(true);
  });

  it('runs the entry in the slot and closes', () => {
    open();
    tap(entry('listen'));
    expect(ran).toEqual(['listen']);
    expect(isClosing()).toBe(true);
  });

  it('is a press that moved less than 8 px', () => {
    open();
    tap(entry('one'), 7);
    expect(ran).toEqual(['one']);
  });

  it('is not one that moved 8 px: that is a swipe, and it runs nothing', () => {
    open();
    tap(entry('one'), 8);
    expect(ran).toEqual([]);
    expect(isClosing()).toBe(false);
  });

  it('stays a swipe when the finger comes back to where it was', () => {
    open();
    const p = { clientX: 100, clientY: 700 };
    finger('pointerDown', entry('one'), p);
    finger('pointerMove', entry('one'), { ...p, clientX: 130 });
    finger('pointerMove', entry('one'), p);
    finger('pointerUp', entry('one'), p);
    fireEvent.click(entry('one'), { detail: 1 });
    expect(ran).toEqual([]);
  });

  it('runs one thing, however many follow it', () => {
    open();
    tap(entry('one'));
    tap(entry('pin'));
    tap(entry('listen'));
    expect(ran).toEqual(['one']);
  });

  it('does nothing on an entry that is not available, or between them', () => {
    open('right', items({ one: { disabled: true } }));
    tap(entry('one'));
    tap(document.querySelector('.m-rot-face')!);
    expect(ran).toEqual([]);
    expect(isClosing()).toBe(false);
  });

  it('outside closes the menu', () => {
    open();
    fireEvent.click(scrim());
    expect(isClosing()).toBe(true);
    expect(ran).toEqual([]);
  });
});

describe('Remove tile', () => {
  const IN = { clientX: 280, clientY: 800 };

  it('has to be held for 600 ms', () => {
    open();
    finger('pointerDown', chip(), IN);
    expect(chip()).toHaveAttribute('data-hold', 'on');
    expect(chip()).toHaveTextContent('Holding…');
    wait(599);
    expect(ran).toEqual([]);
    wait(1);
    expect(ran).toEqual(['remove']);
    expect(chip()).toHaveTextContent('Confirmed');
    expect(isClosing()).toBe(true);
  });

  it('does nothing when it is let go sooner, and starts again from nothing', () => {
    open();
    finger('pointerDown', chip(), IN);
    wait(500);
    finger('pointerUp', chip(), IN);
    fireEvent.click(chip(), { detail: 1 });
    expect(chip()).not.toHaveAttribute('data-hold');
    expect(chip()).toHaveTextContent('Hold to remove');
    wait(1_000);
    expect(ran).toEqual([]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    finger('pointerDown', chip(), IN);
    wait(500);
    expect(ran).toEqual([]);
    wait(100);
    expect(ran).toEqual(['remove']);
  });

  it('does nothing when the finger leaves it', () => {
    open();
    finger('pointerDown', chip(), IN);
    finger('pointerMove', chip(), { clientX: CHIP.left + 2, clientY: 800 });
    expect(chip()).toHaveAttribute('data-hold', 'on');
    finger('pointerMove', chip(), { clientX: CHIP.left - 1, clientY: 800 });
    expect(chip()).not.toHaveAttribute('data-hold');
    wait(1_000);
    expect(ran).toEqual([]);
  });

  it('is not confirmed when it became unavailable during the hold', () => {
    const view = open();
    finger('pointerDown', chip(), IN);
    wait(300);
    view.update(items({ remove: { disabled: true } }));
    wait(300);
    expect(ran).toEqual([]);
    expect(chip()).toHaveTextContent('Hold to remove');
    expect(isClosing()).toBe(false);
  });

  it('does not turn the ring', () => {
    open();
    drag('right', 45, 9, 100, chip());
    expect(angle('listen')).toBe(45);
  });

  it('asks a keyboard, a controller or a screen reader, with Cancel first', () => {
    open();
    fireEvent.keyDown(menu(), { key: 'Tab' });
    expect(document.activeElement).toBe(chip());
    fireEvent.click(chip());
    const ask = screen.getByRole('alertdialog', { name: 'Do remove?' });
    expect(ask).toHaveAccessibleDescription('About remove');
    const [no, yes] = within(ask).getAllByRole('button');
    expect(no).toHaveTextContent('Cancel');
    expect(document.activeElement).toBe(no);
    expect(wheel()).toHaveAttribute('inert');
    fireEvent.keyDown(no!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(yes);
    fireEvent.keyDown(yes!, { key: 'Tab' });
    expect(document.activeElement).toBe(no);
    fireEvent.click(yes!);
    expect(ran).toEqual(['remove']);
    expect(isClosing()).toBe(true);
  });

  it('is left alone by Cancel and by Escape, and the focus is on it again', () => {
    open();
    for (const leave of [
      () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })),
      () => fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' }),
    ]) {
      fireEvent.click(chip());
      leave();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.activeElement).toBe(chip());
      expect(isClosing()).toBe(false);
    }
    expect(ran).toEqual([]);
  });

  it('that is not available can be neither held nor reached', () => {
    open('right', items({ remove: { disabled: true } }));
    expect(chip()).toBeDisabled();
    fireEvent.keyDown(menu(), { key: 'Tab' });
    expect(document.activeElement).toBe(entry('listen'));
  });
});

describe('without a finger', () => {
  it('turns by one with the arrows and runs what is in the slot', () => {
    open();
    const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
    key('ArrowDown');
    expect(inSlot()).toBe('one');
    expect(document.activeElement).toBe(entry('one'));
    expect(menu()).toHaveAttribute('data-keys', '1');
    key('ArrowUp');
    key('ArrowUp');
    expect(inSlot()).toBe('dismiss');
    fireEvent.click(document.activeElement!);
    expect(isClosing()).toBe(true);
    expect(ran).toEqual([]);
  });

  it.each<[Corner, string, string]>([
    ['right', 'ArrowRight', 'ArrowLeft'],
    ['left', 'ArrowLeft', 'ArrowRight'],
  ])('reaches the chip in the %s corner with the arrow that points to it', (corner, to, from) => {
    open(corner);
    fireEvent.keyDown(document.activeElement!, { key: to });
    expect(document.activeElement).toBe(chip());
    fireEvent.keyDown(chip(), { key: from });
    expect(document.activeElement).toBe(entry('listen'));
  });

  it('runs any entry a screen reader activates', () => {
    open();
    fireEvent.click(entry('swap'));
    expect(ran).toEqual(['swap']);
  });

  it('Escape closes it', () => {
    open();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(isClosing()).toBe(true);
  });

  it('gives the focus back to the tile as it closes', () => {
    open();
    fireEvent.click(scrim());
    expect(document.activeElement).toBe(screen.getByLabelText('the tile'));
  });
});

describe('while it is open', () => {
  it('ticks once for each entry the ring passes', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    open();
    drag('right', 72, 36);
    letGo('right', 36);
    expect(inSlot()).toBe('pin');
    expect(vibrate.mock.calls).toEqual([[[8]], [[8]]]);
  });

  it('keeps the selected entry when another one comes or goes', () => {
    const view = open();
    drag('right', 63, 27);
    letGo('right', 27);
    expect(inSlot()).toBe('pin');
    view.update(items().filter((it) => it.id !== 'listen'));
    expect(inSlot()).toBe('pin');
    expect(counter()).toBe('02 / 10');
    view.update(items());
    expect(inSlot()).toBe('pin');
    expect(counter()).toBe('03 / 11');
  });

  it('goes to the nearest one when the selected entry itself has gone', () => {
    const view = open();
    view.update(items().filter((it) => it.id !== 'listen'));
    expect(inSlot()).toBe('one');
    expect(document.activeElement).toBe(entry('one'));
  });

  it('does not rename an entry that was tapped', () => {
    const view = open();
    tap(entry('one'));
    view.update(items({ one: { label: 'Undo one' } }));
    expect(entry('one')).toHaveAccessibleName('Do one');
  });
});

describe('reduced motion', () => {
  beforeEach(() =>
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    })),
  );

  it('goes from one detent to the next with nothing in between', () => {
    open();
    expect(menu()).toHaveAttribute('data-still', '1');
    drag('right', 45, 37);
    expect(angle('listen')).toBe(45);
    letGo('right', 37);
    drag('right', 45, 34);
    expect(angle('one')).toBe(45);
  });

  it('closes in 120 ms', () => {
    open();
    fireEvent.click(scrim());
    wait(119);
    expect(closed).not.toHaveBeenCalled();
    wait(1);
    expect(closed).toHaveBeenCalledOnce();
  });
});
