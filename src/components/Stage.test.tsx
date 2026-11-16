import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { nextSlotOrder } from '../lib/slots';
import { snapshot } from '../test/fixtures';
import { Stage } from './Stage';

const noop = () => undefined;
const actions = {
  onPin: noop,
  onFeature: noop,
  onBack: noop,
  onNotBreak: noop,
  onOpenProvider: noop,
  onFocusTile: noop,
  onToggleMute: noop,
  onRemove: noop,
  onKeep: noop,
};

describe('nextSlotOrder', () => {
  it('fills slots in tile order around the featured tile', () => {
    expect(nextSlotOrder([], null, [0, 1, 2, 3], 0)).toEqual([1, 2, 3]);
  });

  it('swaps the old featured tile into the vacated slot so nothing else moves', () => {
    const before = nextSlotOrder([], null, [0, 1, 2, 3, 4], 0); // [1,2,3,4]
    expect(nextSlotOrder(before, 0, [0, 1, 2, 3, 4], 3)).toEqual([1, 2, 0, 4]);
  });

  it('is idempotent across re-renders (StrictMode)', () => {
    const a = nextSlotOrder([1, 2, 3, 4], 0, [0, 1, 2, 3, 4], 3);
    expect(nextSlotOrder(a, 0, [0, 1, 2, 3, 4], 3)).toEqual(a);
  });

  it('drops removed tiles and appends new ones', () => {
    expect(nextSlotOrder([1, 2, 3], 0, [0, 1, 3, 5], 0)).toEqual([1, 3, 5]);
  });
});

describe('Stage', () => {
  it('places the featured tile in the big area and the rest in slots', () => {
    const s = snapshot();
    render(
      <Stage
        tiles={s.tiles}
        games={s.games}
        featured={0}
        caption={s.caption}
        dwell={s.dwell}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
      />,
    );
    const featured = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(featured).toHaveClass('featured');
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveClass('n4');
    expect(featured.style.gridArea).toBe('1 / 1 / 3 / 2');
    expect(screen.getByRole('button', { name: /^Tile 2:/ }).style.gridArea).toBe('1 / 2 / 2 / 3');
    expect(screen.queryByText('Empty slot · press S to add a source')).not.toBeInTheDocument();
  });

  it('fills the stage with a single tile and shows one empty prompt when there are none', () => {
    const s = snapshot();
    const { rerender } = render(
      <Stage
        tiles={[s.tiles[0]!]}
        games={s.games}
        featured={0}
        caption={null}
        dwell={null}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
      />,
    );
    const only = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveClass('n1');
    expect(only.style.gridArea).toBe('1 / 1 / 2 / 2');
    expect(screen.queryByText('Empty slot · press S to add a source')).not.toBeInTheDocument();
    rerender(
      <Stage
        tiles={[]}
        games={s.games}
        featured={null}
        caption={null}
        dwell={null}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
      />,
    );
    expect(screen.getAllByText('Empty slot · press S to add a source')).toHaveLength(1);
  });

  it('dims break tiles in place by default', () => {
    const s = snapshot();
    render(
      <Stage
        tiles={s.tiles}
        games={s.games}
        featured={0}
        caption={null}
        dwell={null}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
      />,
    );
    const t = screen.getByRole('button', { name: /^Tile 3:/ });
    expect(t).toHaveClass('is-break');
    expect(screen.queryByLabelText('Games in break')).not.toBeInTheDocument();
  });

  it('collapses break tiles to bars in collapse mode', () => {
    const s = snapshot();
    const onBack = vi.fn();
    render(
      <Stage
        tiles={s.tiles}
        games={s.games}
        featured={0}
        caption={null}
        dwell={null}
        presentation="collapse"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
        onBack={onBack}
      />,
    );
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveClass('n3');
    expect(screen.queryByText('Empty slot · press S to add a source')).not.toBeInTheDocument();
    const strip = screen.getByLabelText('Games in break');
    const bar = within(strip).getByRole('button', { name: /^Tile 3:/ });
    expect(bar).toHaveClass('bar');
    expect(within(bar).getByText('SAM–HPU · Commercial')).toBeInTheDocument();
    within(bar)
      .getByRole('button', { name: /It’s back/ })
      .click();
    expect(onBack).toHaveBeenCalledWith(2);
  });

  it('uses the 8-tile layout when there are 8 tiles', () => {
    const s = snapshot();
    const tiles = Array.from({ length: 8 }, (_, i) => ({
      ...s.tiles[0]!,
      index: i,
      featured: i === 0,
      gameId: 'g1',
    }));
    const { container } = render(
      <Stage
        tiles={tiles}
        games={s.games}
        featured={0}
        caption={null}
        dwell={null}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
      />,
    );
    expect(container.querySelector('.stage')).toHaveClass('n8');
    expect(screen.getByRole('button', { name: /^Tile 1:/ }).style.gridArea).toBe('1 / 1 / 4 / 4');
  });

  it('shows provider windows as a remote-control note, never as video', () => {
    const s = snapshot();
    const onOpenProvider = vi.fn();
    const tiles = [
      {
        ...s.tiles[0]!,
        detection: 'data_only' as const,
        source: {
          label: 'Provider window',
          typeLabel: 'Provider window',
          detail: 'remote-control mode',
          kind: { kind: 'provider_window' as const, external_url: 'https://watch.example.com/x' },
        },
      },
    ];
    const { container } = render(
      <Stage
        tiles={tiles}
        games={s.games}
        featured={0}
        caption={null}
        dwell={null}
        presentation="dim"
        reducedMotion
        useMpvForTuners={false}
        {...actions}
        onOpenProvider={onOpenProvider}
      />,
    );
    expect(container.querySelector('video')).toBeNull();
    screen.getByRole('button', { name: 'Open window' }).click();
    expect(onOpenProvider).toHaveBeenCalledWith(0, 'https://watch.example.com/x');
  });
});
