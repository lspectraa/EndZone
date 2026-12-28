import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { steady } from './steady';

const drawn = vi.fn();
function Inner({
  label,
  onPick,
  format,
}: {
  label: string;
  onPick?: (n: number) => unknown;
  format?: () => string;
}) {
  drawn();
  return (
    <button type="button" onClick={() => onPick?.(1)} data-has={onPick != null}>
      {label} {format?.()}
    </button>
  );
}
const Outer = steady(Inner);

beforeEach(() => drawn.mockClear());

describe('steady', () => {
  it('does not draw again for a new handler, and still runs it', () => {
    const [first, second] = [vi.fn(), vi.fn()];
    const { rerender } = render(<Outer label="a" onPick={(n) => first(n)} />);
    rerender(<Outer label="a" onPick={(n) => second(n)} />);
    expect(drawn).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(1);
  });

  it('gives back what the handler returns', () => {
    let answer: unknown;
    const Asks = steady(({ onAsk }: { onAsk: () => string }) => {
      answer = onAsk();
      return null;
    });
    render(<Asks onAsk={() => 'yes'} />);
    expect(answer).toBe('yes');
  });

  it('draws again when anything else changes, and when a handler comes or goes', () => {
    const { rerender } = render(<Outer label="a" />);
    rerender(<Outer label="b" />);
    expect(drawn).toHaveBeenCalledTimes(2);
    rerender(<Outer label="b" onPick={vi.fn()} />);
    expect(drawn).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button')).toHaveAttribute('data-has', 'true');
    rerender(<Outer label="b" />);
    expect(screen.getByRole('button')).toHaveAttribute('data-has', 'false');
    // A function that is read while drawing is not a handler.
    rerender(<Outer label="b" format={() => 'one'} />);
    rerender(<Outer label="b" format={() => 'two'} />);
    expect(screen.getByRole('button')).toHaveTextContent('b two');
  });
});
