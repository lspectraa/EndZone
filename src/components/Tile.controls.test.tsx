import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TILE_CONTROLS_MS } from '../lib/tileControls';
import { game, tile } from '../test/fixtures';
import { Tile } from './Tile';

const noop = () => undefined;

describe('a tile’s own controls (ez-082)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const show = (over: Partial<ComponentProps<typeof Tile>> = {}) => {
    const calls = { select: vi.fn(), pin: vi.fn(), swap: vi.fn(), main: vi.fn() };
    const el = (more: Partial<ComponentProps<typeof Tile>> = {}) => (
      <>
        <Tile
          tile={tile(0, 'g1')}
          game={game('g1')}
          useMpvForTuners={false}
          onFeature={calls.select}
          onFocusTile={noop}
          onBack={noop}
          onNotBreak={noop}
          onOpenProvider={noop}
          onToggleMute={noop}
          onRemove={noop}
          onKeep={noop}
          onPin={calls.pin}
          onSwap={calls.swap}
          onMakeMain={calls.main}
          {...over}
          {...more}
        />
        <button type="button">Elsewhere</button>
      </>
    );
    const view = render(el());
    const host = view.container.querySelector<HTMLElement>('.tile');
    const area = view.container.querySelector<HTMLElement>('.tact');
    const picture = view.container.querySelector<HTMLElement>('.chrome') ?? host;
    if (!host || !area || !picture) throw new Error('no tile');
    return {
      ...calls,
      host,
      area,
      picture,
      pinButton: () => screen.getByRole('button', { name: /^(Pin|Unpin) tile 1$/ }),
      up: () => area.classList.contains('show'),
      again: (more: Partial<ComponentProps<typeof Tile>>) => view.rerender(el(more)),
    };
  };
  const tap = (on: Element) => {
    fireEvent.pointerDown(on, { pointerType: 'touch' });
    fireEvent.pointerUp(on, { pointerType: 'touch' });
    fireEvent.click(on, { detail: 1 });
  };
  const click = (on: Element) => {
    fireEvent.pointerDown(on, { pointerType: 'mouse' });
    fireEvent.pointerUp(on, { pointerType: 'mouse' });
    fireEvent.click(on, { detail: 1 });
  };
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('come up with a tap on the picture, which still picks the game, and go away by themselves', () => {
    const t = show();
    expect(t.up()).toBe(false);
    tap(t.picture);
    expect(t.select).toHaveBeenCalledOnce();
    expect(t.up()).toBe(true);
    wait(TILE_CONTROLS_MS - 1);
    expect(t.up()).toBe(true);
    wait(1);
    expect(t.up()).toBe(false);
  });

  it('stay up as long as they are being used', () => {
    const t = show();
    tap(t.picture);
    wait(TILE_CONTROLS_MS - 500);
    tap(t.pinButton());
    expect(t.pin).toHaveBeenCalledWith(0);
    wait(TILE_CONTROLS_MS - 500);
    expect(t.up()).toBe(true);
    wait(500);
    expect(t.up()).toBe(false);
  });

  it('go away with a tap somewhere else', () => {
    const t = show();
    tap(t.picture);
    tap(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(t.up()).toBe(false);
  });

  it('are only shown by a tap on their hidden corner: no button nobody saw is pressed', () => {
    const t = show();
    // Hidden buttons take no pointer: the finger lands on the box, and the click may find the button.
    fireEvent.pointerDown(t.area, { pointerType: 'touch' });
    fireEvent.click(t.pinButton(), { detail: 1 });
    expect(t.up()).toBe(true);
    expect(t.pin).not.toHaveBeenCalled();
    expect(t.select).not.toHaveBeenCalled();
    tap(t.pinButton());
    expect(t.pin).toHaveBeenCalledOnce();
    // The box around the buttons counts as well.
    wait(TILE_CONTROLS_MS);
    tap(t.area);
    expect(t.up()).toBe(true);
    expect(t.select).not.toHaveBeenCalled();
  });

  it('are pressed by a tap while the hover of an earlier tap still shows them (touch-screen laptop)', () => {
    const t = show();
    expect(t.up()).toBe(false);
    tap(t.pinButton());
    expect(t.pin).toHaveBeenCalledOnce();
    expect(t.up()).toBe(true);
  });

  it('are left to the pointer with a mouse: a click works at once and keeps nothing up', () => {
    const t = show();
    click(t.pinButton());
    expect(t.pin).toHaveBeenCalledOnce();
    click(t.picture);
    expect(t.select).toHaveBeenCalledOnce();
    expect(t.up()).toBe(false);
  });

  it('are reached and pressed with the keyboard', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const t = show();
    t.host.focus();
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      await user.tab();
      if (t.area.contains(document.activeElement)) {
        seen.push(document.activeElement?.getAttribute('aria-label') ?? null);
      }
    }
    expect(seen).toEqual([
      expect.stringMatching(/^Picture/),
      'Make tile 1 the main game',
      'Pin tile 1',
      'Swap the game on tile 1',
    ]);
    t.pinButton().focus();
    await user.keyboard('{Enter}');
    expect(t.pin).toHaveBeenCalledOnce();
  });

  it('take a screen reader’s press at once, also right after a touch', () => {
    const t = show();
    fireEvent.pointerDown(t.pinButton(), { pointerType: 'touch' });
    fireEvent.click(t.pinButton(), { detail: 0 });
    expect(t.pin).toHaveBeenCalledOnce();
  });

  it('stay up while the Picture menu is open', () => {
    const t = show();
    const picture = screen.getByRole('button', { name: /^Picture/ });
    expect(picture).toHaveAttribute('aria-expanded', 'false');
    click(picture);
    expect(picture).toHaveAttribute('aria-expanded', 'true');
    wait(TILE_CONTROLS_MS * 3);
    expect(t.up()).toBe(true);
  });

  it('leave a small mark on a pinned tile, which is no second button', () => {
    const t = show();
    expect(t.area.querySelector('.pinmk')).toBeNull();
    t.again({ tile: { ...tile(0, 'g1'), pinned: true } });
    expect(t.area.querySelector('.pinmk')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('button', { name: /pin tile/i })).toHaveLength(1);
    expect(t.pinButton()).toHaveAttribute('aria-pressed', 'true');
    expect(t.up()).toBe(false);
  });
});
