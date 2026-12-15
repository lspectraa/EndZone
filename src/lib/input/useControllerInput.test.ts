import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACK, useBackLayer } from '../backStack';
import { BTN, type PadAction, type PadSnapshot } from './gamepad';
import { HOLD_MS, useControllerInput, type ControllerOptions } from './useControllerInput';

/** jsdom lays nothing out: give an element a box. */
function place(el: Element, left: number, top: number, w = 100, h = 40) {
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
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

// ---- a fake Gamepad API driven frame by frame ----
let frames: FrameRequestCallback[] = [];
let pads: (Gamepad | null)[] = [];
let clock = 1000;

function gamepad(
  held: number[],
  id = 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)',
  axes = [0, 0, 0, 0],
): Gamepad {
  return {
    index: 0,
    id,
    mapping: 'standard',
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: held.includes(i),
      touched: false,
      value: held.includes(i) ? 1 : 0,
    })),
    axes,
    timestamp: 0,
  } as unknown as Gamepad;
}

/** A pad as the desktop shell sends it (the `pads` event). */
function nativePad(held: number[], id = 'Steam Virtual Gamepad (28de:11ff)'): PadSnapshot {
  return {
    index: 0,
    id,
    mapping: 'standard',
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: held.includes(i),
      value: held.includes(i) ? 1 : 0,
    })),
    axes: [0, 0, 0, 0],
  };
}

/** Run one animation frame `ms` after the last one. */
function frame(ms = 16) {
  clock += ms;
  const run = frames;
  frames = [];
  act(() => run.forEach((cb) => cb(clock)));
}

/** Press a button for one frame and let it go. */
function tap(button: number, id?: string) {
  pads = [gamepad([button], id)];
  frame();
  pads = [gamepad([], id)];
  frame(200);
}

function key(k: string, target: Element = document.activeElement ?? document.body) {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  act(() => void target.dispatchEvent(ev));
  return ev;
}

/** The shell's `pads` event, driven by the test. */
let sendNative: ((pads: PadSnapshot[]) => void) | null = null;
const nativePads = (cb: (pads: PadSnapshot[]) => void) => {
  sendNative = cb;
  return () => {
    sendNative = null;
  };
};
const native = (p: PadSnapshot[]) => act(() => sendNative?.(p));

function setup(o: Partial<ControllerOptions> = {}) {
  const onAction = vi.fn<(a: PadAction) => void>();
  const onTyping = vi.fn();
  const hook = renderHook((p: ControllerOptions) => useControllerInput(p), {
    initialProps: { onAction, onTyping, nativePads, ...o },
  });
  return { ...hook, onAction, onTyping };
}

beforeEach(() => {
  frames = [];
  pads = [];
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
  document.body.innerHTML = `
    <button id="a">A</button><button id="b">B</button>
    <input id="q" type="search" value="" />`;
  place($('#a'), 0, 0);
  place($('#b'), 120, 0);
  place($('#q'), 0, 100, 300, 40);
});

afterEach(() => {
  vi.restoreAllMocks();
  // @ts-expect-error test-only property
  delete navigator.getGamepads;
  document.body.innerHTML = '';
});

describe('useControllerInput: keyboard first', () => {
  it('moves real focus with the arrows, with no mode to turn on', () => {
    const { result } = setup();
    $('#a').focus();
    const ev = key('ArrowRight');
    expect(document.activeElement).toBe($('#b'));
    expect(ev.defaultPrevented).toBe(true);
    key('ArrowDown');
    expect(document.activeElement).toBe($('#q'));
    expect(result.current.input.active).toBe('keyboard');
  });

  it('keeps the controller glyphs for the arrows a Steam layout sends while a pad is the input', () => {
    pads = [gamepad([])];
    const { result } = setup();
    $('#a').focus();
    tap(BTN.RIGHT);
    expect(result.current.input.active).toBe('pad');
    key('ArrowLeft');
    expect(document.activeElement).toBe($('#a'));
    expect(result.current.input.active).toBe('pad');
    key('x');
    expect(result.current.input.active).toBe('keyboard');
  });

  it('Esc closes the top layer (one back handler)', () => {
    setup();
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.settings));
    const ev = key('Escape', $('#a'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
    layer.unmount();
  });

  it('a keyboard Esc in a text field stays the field’s', () => {
    setup();
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.settings));
    key('Escape', $('#q'));
    expect(close).not.toHaveBeenCalled();
    layer.unmount();
  });

  it('starts on the pointer', () => {
    expect(setup().result.current.input.active).toBe('pointer');
  });

  it('switches to the pointer on a click', () => {
    pads = [gamepad([])];
    const { result } = setup();
    tap(BTN.RIGHT);
    expect(result.current.input.active).toBe('pad');
    act(() => void window.dispatchEvent(new Event('pointerdown')));
    expect(result.current.input.active).toBe('pointer');
  });
});

describe('useControllerInput: Gamepad API', () => {
  it('starts polling when a pad connects, and the D-pad moves focus', () => {
    const { result } = setup();
    $('#a').focus();
    pads = [gamepad([])];
    act(() => void window.dispatchEvent(new Event('gamepadconnected')));
    tap(BTN.RIGHT);
    expect(document.activeElement).toBe($('#b'));
    // A controller was the last input: the glyphs are the pad's.
    expect(result.current.input).toEqual({ active: 'pad', family: 'xbox', padConnected: true });
  });

  it('moves focus with the left stick like the D-pad', () => {
    pads = [gamepad([])];
    setup();
    $('#a').focus();
    pads = [gamepad([], undefined, [0.9, 0.1, 0, 0])];
    frame();
    expect(document.activeElement).toBe($('#b'));
    pads = [gamepad([])];
    frame(200);
    pads = [gamepad([], undefined, [0, 0.8, 0, 0])]; // down
    frame();
    expect(document.activeElement).toBe($('#q'));
    // A resting or worn stick inside the deadzone moves nothing.
    pads = [gamepad([], undefined, [-0.3, -0.2, 0, 0])];
    frame(200);
    expect(document.activeElement).toBe($('#q'));
  });

  it('picks up a pad that was connected before the page loaded', () => {
    pads = [gamepad([])];
    setup();
    $('#a').focus();
    tap(BTN.RIGHT);
    expect(document.activeElement).toBe($('#b'));
  });

  it('sends X, Y, the bumpers, View and Menu to the app', () => {
    pads = [gamepad([])];
    const { onAction } = setup();
    for (const b of [BTN.X, BTN.Y, BTN.LB, BTN.RB, BTN.VIEW, BTN.MENU, BTN.LT, BTN.RT]) tap(b);
    expect(onAction.mock.calls.map((c) => c[0])).toEqual([
      'mute',
      'fullscreen',
      'prevTab',
      'nextTab',
      'view',
      'menu',
      'volumeDown',
      'volumeUp',
    ]);
  });

  it('never reacts to the guide / Steam button', () => {
    pads = [gamepad([])];
    const { onAction, result } = setup();
    tap(BTN.HOME);
    expect(onAction).not.toHaveBeenCalled();
    expect(result.current.input.active).toBe('pointer');
  });

  it('A clicks the focused button', () => {
    pads = [gamepad([])];
    setup();
    const click = vi.fn();
    $('#b').addEventListener('click', click);
    $('#b').focus();
    tap(BTN.A);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('A on the search field keeps focus there and asks for the keyboard hint', () => {
    pads = [gamepad([])];
    const { onTyping } = setup();
    $('#q').focus();
    tap(BTN.A);
    expect(document.activeElement).toBe($('#q'));
    expect(onTyping).toHaveBeenCalledWith($('#q'));
  });

  it('B goes back from anywhere, a text field included', () => {
    pads = [gamepad([])];
    setup();
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.overlay));
    $('#q').focus();
    tap(BTN.B);
    expect(close).toHaveBeenCalledTimes(1);
    layer.unmount();
  });

  it('shows PlayStation glyphs for a PlayStation pad', () => {
    pads = [gamepad([], 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)')];
    const { result } = setup();
    tap(BTN.X, 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)');
    expect(result.current.input).toEqual({ active: 'pad', family: 'playstation', padConnected: true });
  });

  it('acts once when a Deck sends a key and the webview also sees the D-pad', () => {
    pads = [gamepad([])];
    setup();
    place($('#q'), 240, 0, 100, 40);
    $('#a').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe($('#b'));
    // The same press seen through the Gamepad API a frame later is dropped (else focus would
    // move on to the field right of B).
    pads = [gamepad([BTN.RIGHT])];
    frame();
    expect(document.activeElement).toBe($('#b'));
    // A real second press after the window moves again.
    pads = [gamepad([])];
    frame(200);
    pads = [gamepad([BTN.RIGHT])];
    frame();
    expect(document.activeElement).toBe($('#q'));
  });

  it('ignores presses while another window (or Steam’s overlay) has focus', () => {
    pads = [gamepad([])];
    const { onAction } = setup();
    vi.mocked(document.hasFocus).mockReturnValue(false);
    pads = [gamepad([BTN.Y])];
    frame();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('stops polling when the pad goes away and cleans up on unmount', () => {
    pads = [gamepad([])];
    const { unmount } = setup();
    expect(frames.length).toBe(1);
    pads = [];
    frame();
    expect(frames.length).toBe(0);
    unmount();
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.overlay));
    key('Escape', $('#a'));
    expect(close).not.toHaveBeenCalled();
    layer.unmount();
  });
});

describe('useControllerInput: pads the desktop shell reads natively', () => {
  it('moves focus and runs the buttons without the webview seeing any pad', () => {
    const { onAction, result } = setup();
    $('#a').focus();
    native([nativePad([BTN.RIGHT])]);
    expect(document.activeElement).toBe($('#b'));
    expect(result.current.input).toEqual({ active: 'pad', family: 'xbox', padConnected: true });
    native([nativePad([])]);
    native([nativePad([BTN.RB])]);
    native([nativePad([])]);
    native([nativePad([BTN.MENU])]);
    native([nativePad([])]);
    native([nativePad([BTN.VIEW])]);
    native([nativePad([])]);
    expect(onAction.mock.calls.map((c) => c[0])).toEqual(['nextTab', 'menu', 'view']);
  });

  it('acts on a tap at once, even when no frame runs between press and release', () => {
    const { onAction } = setup();
    native([nativePad([BTN.LB])]);
    native([nativePad([])]);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('prevTab');
  });

  it('acts once when the webview and the shell both see the press', () => {
    pads = [gamepad([])];
    const { onAction } = setup();
    pads = [gamepad([BTN.Y])];
    native([nativePad([BTN.Y])]);
    frame();
    frame();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('repeats a held direction on frames, then stops asking for frames once it is let go', () => {
    setup();
    document.body.insertAdjacentHTML('beforeend', '<button id="c">C</button><button id="d">D</button>');
    place($('#c'), 240, 0);
    place($('#d'), 360, 0);
    $('#a').focus();
    native([nativePad([BTN.RIGHT])]);
    expect(document.activeElement).toBe($('#b'));
    expect(frames.length).toBe(1);
    frame(450); // past the repeat delay
    expect(document.activeElement).toBe($('#c'));
    native([nativePad([])]);
    frame();
    expect(frames.length).toBe(0);
  });

  it('ignores native presses while another window has focus', () => {
    const { onAction } = setup();
    vi.mocked(document.hasFocus).mockReturnValue(false);
    native([nativePad([BTN.Y])]);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('unsubscribes on unmount', () => {
    const { unmount } = setup();
    expect(sendNative).not.toBeNull();
    unmount();
    expect(sendNative).toBeNull();
  });
});

/** A Live card with a menu: its Watch button, and a pin the menu has. */
function card() {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div data-item-menu id="card"><button id="w">Watch</button><button id="pin" data-pad-skip>Pin</button></div><button id="after">After</button>',
  );
  place($('#w'), 0, 200);
  place($('#pin'), 120, 200);
  place($('#after'), 240, 200);
  const menu = vi.fn();
  const click = vi.fn();
  $('#card').addEventListener('keydown', (e) => {
    if (e.key === 'ContextMenu') menu();
  });
  $('#w').addEventListener('click', click);
  return { menu, click };
}

describe('useControllerInput: hold A for a card’s menu', () => {
  it('opens the menu when A is held, and acts on release for a short press', () => {
    const { menu, click } = card();
    pads = [gamepad([])];
    setup();
    $('#w').focus();
    // Short: nothing on the press, the click on the release.
    pads = [gamepad([BTN.A])];
    frame();
    expect(click).not.toHaveBeenCalled();
    pads = [gamepad([])];
    frame(120);
    expect(click).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveBeenCalled();
    // Held: the menu, and no click when it is let go.
    pads = [gamepad([BTN.A])];
    frame();
    frame(HOLD_MS / 2);
    expect(menu).not.toHaveBeenCalled();
    frame(HOLD_MS / 2 + 20);
    expect(menu).toHaveBeenCalledTimes(1);
    pads = [gamepad([])];
    frame();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('still acts on the press outside cards', () => {
    pads = [gamepad([])];
    setup();
    const click = vi.fn();
    $('#a').addEventListener('click', click);
    $('#a').focus();
    pads = [gamepad([BTN.A])];
    frame();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('times the hold on frames for a pad the shell reads', () => {
    const { menu, click } = card();
    setup();
    $('#w').focus();
    native([nativePad([BTN.A])]);
    expect(frames.length).toBeGreaterThan(0);
    frame(HOLD_MS + 20);
    expect(menu).toHaveBeenCalledTimes(1);
    native([nativePad([])]);
    expect(click).not.toHaveBeenCalled();
  });

  it('does the same for the Enter a Steam layout sends while a controller is the input', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { menu, click } = card();
      setup();
      native([nativePad([])]); // connected, but only its keys reach the app
      $('#w').focus();
      const down = key('Enter');
      expect(down.defaultPrevented).toBe(true);
      act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' })));
      expect(click).toHaveBeenCalledTimes(1);
      key('Enter');
      act(() => void vi.advanceTimersByTime(HOLD_MS));
      expect(menu).toHaveBeenCalledTimes(1);
      act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' })));
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves a keyboard’s Enter alone when no controller is around', () => {
    const { click } = card();
    setup();
    $('#w').focus();
    const down = key('Enter');
    expect(down.defaultPrevented).toBe(false);
    expect(click).not.toHaveBeenCalled(); // jsdom: the browser's own Enter-click isn't simulated
  });
});

describe('useControllerInput: what a controller stops on', () => {
  it('skips the controls a card menu has while a controller is the input', () => {
    card();
    pads = [gamepad([])];
    setup();
    $('#w').focus();
    tap(BTN.RIGHT);
    expect(document.activeElement).toBe($('#after'));
  });

  it('lets the keyboard reach them when no controller is connected', () => {
    card();
    setup();
    $('#w').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe($('#pin'));
  });
});

describe('useControllerInput: a connected controller', () => {
  it('makes the arrows a Steam layout sends the controller, so its hints show', () => {
    const { result } = setup();
    native([nativePad([])]);
    expect(result.current.input.padConnected).toBe(true);
    $('#a').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe($('#b'));
    expect(result.current.input.active).toBe('pad');
    native([]);
    expect(result.current.input.padConnected).toBe(false);
    key('ArrowLeft');
    expect(result.current.input.active).toBe('keyboard');
  });

  it('counts a Deck in Game Mode as a connected controller', () => {
    const { result, rerender, onAction, onTyping } = setup();
    expect(result.current.input.padConnected).toBe(false);
    rerender({ onAction, onTyping, nativePads, deck: true });
    expect(result.current.input.padConnected).toBe(true);
    key('ArrowDown');
    expect(result.current.input.active).toBe('pad');
  });
});

/** A row: a button, a volume-style slider (arrows change it by 5), a button. */
function slider() {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<button id="left">Left</button><div id="vol" role="slider" tabindex="0" aria-valuenow="50"></div><button id="right">Right</button>',
  );
  place($('#left'), 0, 300);
  place($('#vol'), 120, 300);
  place($('#right'), 240, 300);
  let value = 50;
  $('#vol').addEventListener('keydown', (e) => {
    const step = ({ ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 } as Record<string, number>)[
      e.key
    ];
    if (step == null) return;
    value += step;
    e.preventDefault();
  });
  return { value: () => value };
}

describe('useControllerInput: a slider takes A first', () => {
  it('moves past a slider until A, then changes it; A or B ends it', () => {
    const { value } = slider();
    pads = [gamepad([])];
    const { result } = setup();
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.settings));
    $('#vol').focus();
    tap(BTN.RIGHT);
    expect(document.activeElement).toBe($('#right'));
    tap(BTN.LEFT);
    expect(document.activeElement).toBe($('#vol'));
    expect(value()).toBe(50);
    tap(BTN.A);
    expect(result.current.adjusting).toBe(true);
    expect($('#vol')).toHaveAttribute('data-pad-grab');
    tap(BTN.RIGHT);
    tap(BTN.RIGHT);
    expect(document.activeElement).toBe($('#vol'));
    expect(value()).toBe(60);
    // B ends it, and doesn't go back.
    tap(BTN.B);
    expect(result.current.adjusting).toBe(false);
    expect($('#vol')).not.toHaveAttribute('data-pad-grab');
    expect(close).not.toHaveBeenCalled();
    tap(BTN.LEFT);
    expect(document.activeElement).toBe($('#left'));
    expect(value()).toBe(60);
    // A ends it too.
    $('#vol').focus();
    tap(BTN.A);
    tap(BTN.LEFT);
    tap(BTN.A);
    expect(result.current.adjusting).toBe(false);
    expect(value()).toBe(55);
    layer.unmount();
  });

  it('ends adjusting when focus moves off the slider', () => {
    slider();
    pads = [gamepad([])];
    const { result } = setup();
    $('#vol').focus();
    tap(BTN.A);
    expect(result.current.adjusting).toBe(true);
    tap(BTN.UP);
    expect(document.activeElement).not.toBe($('#vol'));
    expect(result.current.adjusting).toBe(false);
    expect($('#vol')).not.toHaveAttribute('data-pad-grab');
  });

  it('takes the Enter, arrows and Esc a Steam layout sends the same way', () => {
    const { value } = slider();
    const { result } = setup();
    native([nativePad([])]); // connected, but only its keys reach the app
    const close = vi.fn();
    const layer = renderHook(() => useBackLayer(true, close, BACK.settings));
    $('#vol').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe($('#right'));
    key('ArrowLeft');
    expect(value()).toBe(50);
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(result.current.adjusting).toBe(true);
    key('ArrowRight');
    expect(value()).toBe(55);
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(result.current.adjusting).toBe(false);
    expect(close).not.toHaveBeenCalled();
    layer.unmount();
  });

  it('leaves a keyboard’s arrows changing a slider at once', () => {
    const { value } = slider();
    const { result } = setup();
    $('#vol').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe($('#vol'));
    expect(value()).toBe(55);
    expect(result.current.adjusting).toBe(false);
  });
});

describe('useControllerInput: checkboxes', () => {
  it('A and Enter tick a checkbox (browsers only toggle one on Space)', () => {
    document.body.insertAdjacentHTML('beforeend', '<input id="box" type="checkbox" />');
    place($('#box'), 0, 400, 18, 18);
    pads = [gamepad([])];
    setup();
    const box = $<HTMLInputElement>('#box');
    box.focus();
    tap(BTN.A);
    expect(box.checked).toBe(true);
    const ev = key('Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(box.checked).toBe(false);
  });

  it('ticks a card’s select box on the Enter a Steam layout sends (a tap, not a hold)', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div data-item-menu><label><input id="sel" type="checkbox" /> Select</label></div>',
    );
    place($('#sel'), 0, 400, 18, 18);
    setup();
    native([nativePad([])]);
    const box = $<HTMLInputElement>('#sel');
    box.focus();
    key('Enter');
    expect(box.checked).toBe(false);
    act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' })));
    expect(box.checked).toBe(true);
  });
});

/** The Live picks bar: buttons LT and RT press (`data-pad-trigger`). Clear takes the bar away. */
function picksBar() {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="bar" data-pad-skip><button id="add" data-pad-trigger="volumeDown">Add</button><button id="clear" data-pad-trigger="volumeUp">Clear</button></div>',
  );
  place($('#add'), 0, 500);
  place($('#clear'), 120, 500);
  const add = vi.fn();
  const clear = vi.fn();
  $('#add').addEventListener('click', add);
  $('#clear').addEventListener('click', () => {
    clear();
    $('#bar').remove();
  });
  return { add, clear };
}

describe('useControllerInput: controls a trigger presses', () => {
  it('LT and RT press them, once per press, instead of setting the volume', () => {
    const { add, clear } = picksBar();
    pads = [gamepad([])];
    const { onAction } = setup();
    tap(BTN.LT);
    expect(add).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
    // Held: Clear once. The bar goes away, and the held trigger still doesn't repeat as volume.
    pads = [gamepad([BTN.RT])];
    frame();
    expect(clear).toHaveBeenCalledTimes(1);
    frame(500);
    frame(200);
    frame(200);
    expect(onAction).not.toHaveBeenCalled();
    pads = [gamepad([])];
    frame();
    // Let go, and with no bar the next press is the volume again.
    tap(BTN.RT);
    expect(onAction).toHaveBeenCalledWith('volumeUp');
  });

  it('leaves the triggers on the volume while a dialog over the page has focus', () => {
    picksBar();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div role="dialog" aria-modal="true"><button id="in">In</button></div>',
    );
    place($('#in'), 0, 600);
    pads = [gamepad([])];
    const { onAction } = setup();
    $('#in').focus();
    tap(BTN.LT);
    expect(onAction).toHaveBeenCalledWith('volumeDown');
  });

  it('never stops the D-pad on them', () => {
    picksBar();
    pads = [gamepad([])];
    setup();
    $('#a').focus();
    tap(BTN.DOWN);
    tap(BTN.DOWN);
    expect(document.activeElement).toBe($('#q'));
  });
});
