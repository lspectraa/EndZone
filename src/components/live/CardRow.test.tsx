import { fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { game } from '../../test/fixtures';
import { DRAG_SLOP } from '../../lib/useRowScroll';
import { ItemMenuHost } from '../ItemMenu';
import { CardRow } from './CardRow';
import { GameCard } from './GameCard';

const mouse = { pointerId: 1, pointerType: 'mouse', button: 0 } as const;

function row() {
  const onPlay = vi.fn();
  const onOpen = vi.fn();
  const view = render(
    <ItemMenuHost>
      <CardRow>
        {[game('a'), game('b')].map((g, i) => (
          <GameCard
            key={g.id}
            game={g}
            col={i}
            tile={undefined}
            selected={false}
            pending={false}
            favorites={[]}
            onPlay={onPlay}
            onToggleSelect={vi.fn()}
            onGoWatch={vi.fn()}
            onOpen={onOpen}
          />
        ))}
      </CardRow>
    </ItemMenuHost>,
  );
  const el = view.container.querySelector<HTMLElement>('.home-row')!;
  const hit = el.querySelector<HTMLElement>('.mq-hit')!;
  return { ...view, el, hit, onPlay, onOpen };
}

/** jsdom lays nothing out: give the row a scroll range. */
function scrollRange(el: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CardRow drag', () => {
  it('a press without a drag still watches the game', () => {
    const { hit, onPlay } = row();
    fireEvent.pointerDown(hit, { ...mouse, clientX: 100 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 100 - (DRAG_SLOP - 1) });
    fireEvent.pointerUp(window, { ...mouse, clientX: 100 - (DRAG_SLOP - 1) });
    fireEvent.click(hit);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('only scrolls once the press has travelled past the slop', () => {
    const { el, hit } = row();
    fireEvent.pointerDown(hit, { ...mouse, clientX: 100 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 97 });
    expect(el.scrollLeft).toBe(0);
    fireEvent.pointerMove(window, { ...mouse, clientX: 60 });
    expect(el.scrollLeft).toBe(40);
    expect(el).toHaveClass('is-dragging');
    fireEvent.pointerUp(window, { ...mouse, clientX: 60 });
    expect(el).not.toHaveClass('is-dragging');
  });

  it('swallows the click that ends a drag, and the next click works again', async () => {
    const { hit, onPlay } = row();
    fireEvent.pointerDown(hit, { ...mouse, clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 120 });
    fireEvent.pointerUp(window, { ...mouse, clientX: 120 });
    fireEvent.click(hit);
    expect(onPlay).not.toHaveBeenCalled();
    await tick();
    fireEvent.click(hit);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('drops the click guard when the release sends no click', async () => {
    const { hit, onPlay } = row();
    fireEvent.pointerDown(hit, { ...mouse, clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 120 });
    fireEvent.pointerUp(window, { ...mouse, clientX: 120 });
    await tick();
    fireEvent.click(hit);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('stops following the pointer on pointercancel', () => {
    const { el, hit, onPlay } = row();
    fireEvent.pointerDown(hit, { ...mouse, clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 150 });
    expect(el.scrollLeft).toBe(50);
    fireEvent.pointerCancel(window, { ...mouse });
    fireEvent.pointerMove(window, { ...mouse, clientX: 20 });
    expect(el.scrollLeft).toBe(50);
    expect(el).not.toHaveClass('is-dragging');
    fireEvent.click(hit);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('removes its window listeners when the row unmounts mid-drag', () => {
    const { el, hit, unmount } = row();
    const removed = vi.spyOn(window, 'removeEventListener');
    fireEvent.pointerDown(hit, { ...mouse, clientX: 200 });
    unmount();
    const types = removed.mock.calls.map(([type]) => type);
    expect(types).toEqual(expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel']));
    fireEvent.pointerMove(window, { ...mouse, clientX: 20 });
    expect(el.scrollLeft).toBe(0);
  });

  it('leaves presses on the card controls, touch and other buttons alone', () => {
    const { el, container } = row();
    const open = container.querySelector<HTMLElement>('.mq-open')!;
    fireEvent.pointerDown(open, { ...mouse, clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 100 });
    expect(el.scrollLeft).toBe(0);
    fireEvent.pointerUp(window, { ...mouse, clientX: 100 });
    const hit = container.querySelector<HTMLElement>('.mq-hit')!;
    fireEvent.pointerDown(hit, { ...mouse, pointerType: 'touch', clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, pointerType: 'touch', clientX: 100 });
    expect(el.scrollLeft).toBe(0);
    fireEvent.pointerDown(hit, { ...mouse, button: 2, clientX: 200 });
    fireEvent.pointerMove(window, { ...mouse, clientX: 100 });
    expect(el.scrollLeft).toBe(0);
  });
});

describe('CardRow wheel', () => {
  it('turns a vertical wheel into a sideways scroll while the row can move', () => {
    const { el } = row();
    scrollRange(el, 1000, 500);
    expect(fireEvent.wheel(el, { deltaY: 100 })).toBe(false);
    expect(el.scrollLeft).toBe(100);
  });

  it('lets the wheel scroll the page at either end of the row', () => {
    const { el } = row();
    scrollRange(el, 1000, 500);
    expect(fireEvent.wheel(el, { deltaY: -100 })).toBe(true);
    expect(el.scrollLeft).toBe(0);
    el.scrollLeft = 500;
    expect(fireEvent.wheel(el, { deltaY: 100 })).toBe(true);
    expect(el.scrollLeft).toBe(500);
    expect(fireEvent.wheel(el, { deltaY: -100 })).toBe(false);
    expect(el.scrollLeft).toBe(400);
  });

  it('leaves the wheel alone when the row has nothing to scroll or the wheel is sideways', () => {
    const { el } = row();
    scrollRange(el, 500, 500);
    expect(fireEvent.wheel(el, { deltaY: 100 })).toBe(true);
    scrollRange(el, 1000, 500);
    expect(fireEvent.wheel(el, { deltaX: 80, deltaY: 10 })).toBe(true);
    expect(el.scrollLeft).toBe(0);
  });
});
