import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACK, useBackLayer } from '../backStack';
import { BTN, type PadAction } from './gamepad';
import { useControllerInput, type ControllerOptions } from './useControllerInput';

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

function gamepad(held: number[], id = 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)'): Gamepad {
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
    axes: [0, 0, 0, 0],
    timestamp: 0,
  } as unknown as Gamepad;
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

function setup(o: Partial<ControllerOptions> = {}) {
  const onAction = vi.fn<(a: PadAction) => void>();
  const onTyping = vi.fn();
  const hook = renderHook((p: ControllerOptions) => useControllerInput(p), {
    initialProps: { tv: false, onAction, onTyping, ...o },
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
  it('leaves the arrows alone on the desktop (they are the volume keys there)', () => {
    const { result } = setup();
    $('#a').focus();
    const ev = key('ArrowRight');
    expect(document.activeElement).toBe($('#a'));
    expect(ev.defaultPrevented).toBe(false);
    expect(result.current.navMode).toBe(false);
    expect(result.current.input.active).toBe('keyboard');
  });

  it('moves real focus with the arrows in TV mode, and shows controller glyphs for them', () => {
    const { result } = setup({ tv: true });
    $('#a').focus();
    const ev = key('ArrowRight');
    expect(document.activeElement).toBe($('#b'));
    expect(ev.defaultPrevented).toBe(true);
    key('ArrowDown');
    expect(document.activeElement).toBe($('#q'));
    expect(result.current.navMode).toBe(true);
    // The Deck sends these keys from its D-pad, so its glyphs stay up.
    expect(result.current.input.active).toBe('pad');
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

  it('starts on the controller in TV mode, and stays on the pointer off it', () => {
    expect(setup({ tv: true }).result.current.input.active).toBe('pad');
    expect(setup().result.current.input.active).toBe('pointer');
  });

  it('does not override an input already used when TV mode turns on late', () => {
    const { result, rerender, onAction, onTyping } = setup();
    act(() => void window.dispatchEvent(new Event('pointerdown')));
    rerender({ tv: true, onAction, onTyping });
    expect(result.current.input.active).toBe('pointer');
  });

  it('switches to the pointer on a click', () => {
    const { result } = setup({ tv: true });
    key('ArrowRight', $('#a'));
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
    // A controller was the last input: nav mode is on, glyphs are the pad's.
    expect(result.current.navMode).toBe(true);
    expect(result.current.input).toEqual({ active: 'pad', family: 'xbox' });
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
      'audio',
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
    expect(result.current.input).toEqual({ active: 'pad', family: 'playstation' });
  });

  it('acts once when a Deck sends a key and the webview also sees the D-pad', () => {
    pads = [gamepad([])];
    setup({ tv: true });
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
