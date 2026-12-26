import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACK, androidBack, goBack, hasBackLayer, useBackLayer } from './backStack';

const mounted: { unmount: () => void }[] = [];

function layer(active: boolean, close: () => void, priority: number) {
  const r = renderHook((p: { active: boolean }) => useBackLayer(p.active, close, priority), {
    initialProps: { active },
  });
  mounted.push(r);
  return r;
}

afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount();
});

describe('back stack (Esc, B, Android back)', () => {
  it('does nothing on the root screen', () => {
    expect(hasBackLayer()).toBe(false);
    expect(goBack()).toBe(false);
  });

  it('closes only the top layer by priority, whatever order they opened in', () => {
    const settings = vi.fn();
    const overlay = vi.fn();
    const sheet = vi.fn();
    layer(true, sheet, BACK.gameSheet);
    layer(true, overlay, BACK.overlay);
    layer(true, settings, BACK.settings);
    expect(hasBackLayer()).toBe(true);
    expect(goBack()).toBe(true);
    expect(overlay).toHaveBeenCalledTimes(1);
    expect(settings).not.toHaveBeenCalled();
    expect(sheet).not.toHaveBeenCalled();
  });

  it('puts the newer of two layers with the same priority on top', () => {
    const older = vi.fn();
    const newer = vi.fn();
    layer(true, older, BACK.overlay);
    layer(true, newer, BACK.overlay);
    goBack();
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
  });

  it('closes the next layer once the top one has gone', () => {
    const menu = vi.fn();
    const fullscreen = vi.fn();
    const m = layer(true, menu, BACK.overlay);
    layer(true, fullscreen, BACK.fullscreen);
    m.rerender({ active: false });
    goBack();
    expect(fullscreen).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveBeenCalled();
  });

  it('ignores inactive layers and drops layers on unmount', () => {
    const closed = vi.fn();
    layer(false, closed, BACK.overlay);
    expect(hasBackLayer()).toBe(false);
    const open = layer(true, closed, BACK.tab);
    open.unmount();
    expect(hasBackLayer()).toBe(false);
    expect(goBack()).toBe(false);
    expect(closed).not.toHaveBeenCalled();
  });

  it('calls the latest close callback', () => {
    const first = vi.fn();
    const second = vi.fn();
    const r = renderHook((p: { close: () => void }) => useBackLayer(true, p.close, BACK.settings), {
      initialProps: { close: first },
    });
    mounted.push(r);
    r.rerender({ close: second });
    goBack();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('serves Android back the same way', () => {
    const close = vi.fn();
    layer(true, close, BACK.oneGame);
    expect(androidBack()).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('ranks the desktop fullscreen layer under sheets and menus and over the phone’s one-game view', () => {
    expect(BACK.fullscreen).toBeLessThan(BACK.settings);
    expect(BACK.fullscreen).toBeGreaterThan(BACK.oneGame);
  });
});
