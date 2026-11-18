import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Toasts } from './Toasts';
import { previewParams } from '../bridge/browser';

describe('Toasts', () => {
  it('never replays the history that was already there when the app opened', () => {
    const history = [
      { id: 'e-3', text: 'Switched to Ember Ridge at Lakeshire — Upset alert' },
      { id: 'e-2', text: 'Switched to Coldwater Tech at Ironwood State — Red zone' },
    ];
    const { rerender } = render(<Toasts items={[]} ready={false} />);
    // The live region exists before the first snapshot.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    rerender(<Toasts items={history} ready />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('shows one toast at a time, newest first', () => {
    const { rerender } = render(<Toasts items={[]} ready />);
    rerender(
      <Toasts
        items={[
          { id: 'b', text: 'Pinned tile 2' },
          { id: 'a', text: 'Switched to Lakeshire at Ember Ridge — Red zone' },
        ]}
        ready
      />,
    );
    const region = screen.getByRole('status');
    expect(region.children).toHaveLength(1);
    expect(region).toHaveTextContent('Pinned tile 2');
  });
});

describe('previewParams', () => {
  it('reads the capture frame and freeze flag', () => {
    expect(previewParams('?frame=36&freeze=1')).toEqual({ frame: 36, freeze: true, logos: false });
    expect(previewParams('?logos=demo')).toEqual({ frame: 0, freeze: false, logos: true });
    expect(previewParams('')).toEqual({ frame: 0, freeze: false, logos: false });
    expect(previewParams('?frame=-4&freeze=yes')).toEqual({ frame: 0, freeze: false, logos: false });
    expect(previewParams('?frame=abc')).toEqual({ frame: 0, freeze: false, logos: false });
  });
});
