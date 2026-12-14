import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAB_HIDE_MS, TAB_NEAR_PX, pointerNearTab, tabDecision, useDockTab } from './dockTab';

describe('control tab decisions', () => {
  const far = { barUp: false, coarse: false, near: false, held: false };

  it('treats the bottom band as near the tab and ignores a pointer in the picture', () => {
    expect(pointerNearTab(null, 800)).toBe(false);
    expect(pointerNearTab(10, 0)).toBe(false);
    expect(pointerNearTab(400, 800)).toBe(false);
    expect(pointerNearTab(800 - TAB_NEAR_PX, 800)).toBe(true);
    expect(pointerNearTab(790, 800)).toBe(true);
    expect(pointerNearTab(808, 800)).toBe(true);
    expect(pointerNearTab(820, 800)).toBe(false);
  });

  it('shows at once for a nearby pointer, focus, or a coarse pointer, and hides on a delay', () => {
    expect(tabDecision(false, far)).toEqual({ action: 'stay' });
    expect(tabDecision(false, { ...far, near: true })).toEqual({ action: 'show' });
    expect(tabDecision(true, { ...far, held: true })).toEqual({ action: 'stay' });
    expect(tabDecision(false, { ...far, held: true })).toEqual({ action: 'show' });
    expect(tabDecision(false, { ...far, coarse: true })).toEqual({ action: 'show' });
    expect(tabDecision(true, far)).toEqual({ action: 'hide-after', delayMs: TAB_HIDE_MS });
    expect(tabDecision(true, { ...far, barUp: true, near: true, held: true })).toEqual({
      action: 'hide-now',
    });
    expect(tabDecision(false, { ...far, barUp: true })).toEqual({ action: 'stay' });
  });
});

describe('useDockTab', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function mount(barUp = false, enabled = true) {
    const hook = renderHook(
      ({ up, on }: { up: boolean; on: boolean }) => useDockTab({ barUp: up, enabled: on }),
      { initialProps: { up: barUp, on: enabled } },
    );
    const strip = document.createElement('div');
    const button = document.createElement('button');
    button.textContent = 'Controls';
    strip.appendChild(button);
    document.body.append(strip);
    hook.result.current.stripRef.current = strip;
    return { ...hook, strip, button };
  }

  it('reveals for a pointer in the edge band and waits before hiding so it does not flicker', () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const { result } = mount();
    expect(result.current.away).toBe(true);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 800 - 20 }));
    });
    expect(result.current.away).toBe(false);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 100 }));
    });
    expect(result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS - 1));
    expect(result.current.away).toBe(false);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 790 }));
    });
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(false);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 100 }));
    });
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(true);
  });

  it('shows when keyboard or controller focus lands and holds until focus leaves', async () => {
    vi.useFakeTimers();
    const { result, button } = mount();
    expect(result.current.away).toBe(true);

    await act(async () => {
      button.focus();
      await Promise.resolve();
    });
    expect(result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS * 3));
    expect(result.current.away).toBe(false);
    expect(document.activeElement).toBe(button);

    await act(async () => {
      button.blur();
      await Promise.resolve();
    });
    expect(result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(true);
  });

  it('a shortcut focuses the tab, and the expanded bar hides it at once', () => {
    vi.useFakeTimers();
    const { result, button, rerender } = mount(true);
    expect(result.current.away).toBe(false);
    act(() => result.current.reveal());
    expect(document.activeElement).not.toBe(button);

    rerender({ up: false, on: true });
    expect(document.activeElement).toBe(button);
    expect(result.current.away).toBe(false);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 10 }));
    });
    rerender({ up: true, on: true });
    expect(result.current.away).toBe(false);
  });

  it('keeps the tab out on a coarse pointer without a hover', () => {
    const mm = vi.fn(() => ({
      matches: true,
      media: '(pointer: coarse)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', mm);
    const { result } = mount();
    expect(result.current.away).toBe(false);
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 10 }));
    });
    expect(result.current.away).toBe(false);
    vi.unstubAllGlobals();
  });

  it('a press in the band shows the tab, and leaving the window starts the hide', () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const { result } = mount();
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerdown', { clientY: 790 }));
    });
    expect(result.current.away).toBe(false);

    const inside = document.createElement('div');
    document.body.append(inside);
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerout', { relatedTarget: inside }));
    });
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(false);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerout', { relatedTarget: null }));
    });
    expect(result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(true);
  });

  it('recomputes the band when the window resizes and the pointer stays put', () => {
    vi.useFakeTimers();
    let height = 800;
    vi.spyOn(window, 'innerHeight', 'get').mockImplementation(() => height);
    const { result } = mount();
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 790 }));
    });
    expect(result.current.away).toBe(false);

    height = 600;
    act(() => window.dispatchEvent(new Event('resize')));
    expect(result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(true);
  });

  it('focus during the hide delay keeps the tab up', async () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const { result, button } = mount();
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 790 }));
    });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 10 }));
    });
    await act(async () => {
      button.focus();
      await Promise.resolve();
    });
    act(() => vi.advanceTimersByTime(TAB_HIDE_MS));
    expect(result.current.away).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it('follows a coarse-pointer change without a hover', () => {
    let listener: (() => void) | null = null;
    const media = {
      matches: false,
      media: '(pointer: coarse)',
      addEventListener: (_type: string, fn: () => void) => {
        listener = fn;
      },
      removeEventListener: () => {
        listener = null;
      },
    };
    vi.stubGlobal('matchMedia', () => media);
    const { result } = mount();
    expect(result.current.away).toBe(true);
    media.matches = true;
    act(() => listener?.());
    expect(result.current.away).toBe(false);
    vi.unstubAllGlobals();
  });

  it('drops a focus hold when fullscreen starts', async () => {
    vi.useFakeTimers();
    const app = document.createElement('div');
    app.className = 'app';
    document.body.append(app);
    const { result, button } = mount();
    await act(async () => {
      button.focus();
      await Promise.resolve();
    });
    expect(result.current.away).toBe(false);

    await act(async () => {
      app.setAttribute('data-fullscreen', '1');
      await Promise.resolve();
    });
    expect(document.activeElement).not.toBe(button);
    expect(result.current.away).toBe(true);
  });

  it('does not listen while the multiview page is hidden', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const { result } = mount(false, false);
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 790 }));
    });
    expect(result.current.away).toBe(true);
  });

  it('ignores a focus event that lands after unmount', async () => {
    const { button, unmount } = mount();
    unmount();
    await act(async () => {
      button.focus();
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(button);
  });
});

describe('control tab motion', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/multiview.css'), 'utf8');

  it('slides the tucked tab and drops that slide under reduced motion', () => {
    expect(css).toContain('.strip.hide {');
    expect(css).toContain('transform: translate(-50%, 160%);');
    const away = css.slice(css.indexOf('.strip.away {'), css.indexOf('.strip.away {') + 180);
    expect(away).toContain('opacity: 0;');
    expect(away).toContain('pointer-events: none;');
    expect(away).not.toContain('160%');
    expect(css).toContain(".app[data-fullscreen='1'] .strip.strip");
    expect(css).toMatch(/\.app\[data-fullscreen='1'\] \.strip\.strip \{\s*display: flex;/);
    expect(css).toMatch(/\.rm \.strip[\s\S]*transition: none;/);
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.strip,');
    expect(reduced).toContain('transition: none;');
  });
});
