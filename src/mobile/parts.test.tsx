import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Meter } from './parts';

/** The volume bar from x = 100 to 300, with the pointer capture jsdom does not have. */
function volume(value = 100) {
  const onChange = vi.fn();
  render(<Meter label="Volume" value={value} onChange={onChange} />);
  const bar = screen.getByRole('slider', { name: 'Volume' });
  bar.getBoundingClientRect = () => new DOMRect(100, 0, 200, 48);
  return { onChange, bar };
}
const finger = (x: number, y = 20) => ({ pointerId: 1, pointerType: 'touch', clientX: x, clientY: y });

describe('phone volume bar (ez-025)', () => {
  const captured = new Set<number>();
  beforeEach(() => {
    captured.clear();
    HTMLElement.prototype.setPointerCapture = (id) => void captured.add(id);
    HTMLElement.prototype.hasPointerCapture = (id) => captured.has(id);
  });
  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  });

  it('a scroll that starts on it leaves the volume alone', () => {
    const { onChange, bar } = volume();
    fireEvent.pointerDown(bar, finger(150));
    fireEvent.pointerMove(bar, finger(158, 60));
    // The page takes the touch.
    fireEvent.pointerCancel(bar, finger(158, 60));
    expect(onChange).not.toHaveBeenCalled();
    // Nothing is left over for the next touch.
    fireEvent.pointerUp(bar, finger(158, 60));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a tap sets the level when the finger lifts', () => {
    const { onChange, bar } = volume();
    fireEvent.pointerDown(bar, finger(150));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(bar, finger(151));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(26);
  });

  it('a drag sideways follows the finger, and the release adds nothing', () => {
    const { onChange, bar } = volume();
    fireEvent.pointerDown(bar, finger(150));
    fireEvent.pointerMove(bar, finger(154));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(bar, finger(160));
    fireEvent.pointerMove(bar, finger(200, 60));
    expect(onChange.mock.calls.map(([v]) => v)).toEqual([30, 50]);
    fireEvent.pointerUp(bar, finger(200, 60));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('a mouse still sets it on press', () => {
    const { onChange, bar } = volume();
    fireEvent.pointerDown(bar, { pointerId: 1, pointerType: 'mouse', clientX: 200, clientY: 20 });
    expect(onChange).toHaveBeenCalledWith(50);
  });
});
