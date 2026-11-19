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
    const base = (q: string) => {
      const { frame, freeze, logos } = previewParams(q);
      return { frame, freeze, logos };
    };
    expect(base('?frame=36&freeze=1')).toEqual({ frame: 36, freeze: true, logos: false });
    expect(base('?logos=demo')).toEqual({ frame: 0, freeze: false, logos: true });
    expect(base('')).toEqual({ frame: 0, freeze: false, logos: false });
    expect(base('?frame=-4&freeze=yes')).toEqual({ frame: 0, freeze: false, logos: false });
    expect(base('?frame=abc')).toEqual({ frame: 0, freeze: false, logos: false });
  });

  it('reads the multiview capture switches', () => {
    const p = previewParams('?tiles=8&t2=final&t3=break&t9=final&t4=bogus&kept=5&audio=3&main=2');
    expect(p.tiles8).toBe(true);
    expect([...p.states]).toEqual([
      [1, 'final'],
      [2, 'break'],
    ]);
    expect(p.kept).toEqual([5]);
    expect(p.audio).toBe(3);
    expect(p.follow).toBe(false);
    expect(p.main).toBe(2);
    const none = previewParams('');
    expect(none.states.size).toBe(0);
    expect(none.follow).toBe(true);
    expect(previewParams('?follow=0').follow).toBe(false);
  });
});
