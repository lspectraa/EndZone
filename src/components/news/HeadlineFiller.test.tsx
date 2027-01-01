import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { planSpareRects } from '../../lib/stageFill';
import { game, liveBrk, snapshot, tile } from '../../test/fixtures';
import type { NewsCard } from '../../types';
import type { Rect } from '../../lib/slots';
import { Stage } from '../Stage';
import { fillerWindow, HeadlineFiller } from './HeadlineFiller';

function card(n: number): NewsCard {
  return {
    id: `n${n}`,
    source: 'ESPN',
    builtin: true,
    headline: `Story ${n}`,
    at: 0,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  };
}

// Room for a header, three rows and the reduced-motion Next set button (30 + 3 x 88 + 12 + 50 + 18,
// rounded up). A row holds the 150 px B2 thumbnail (ez-012).
const rect: Rect = { x: 10, y: 20, w: 320, h: 380 };

describe('HeadlineFiller', () => {
  it('moves with the same timing as a video tile', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const news = readFileSync(join(here, '../../styles/news.css'), 'utf8');
    const multi = readFileSync(join(here, '../../styles/multiview.css'), 'utf8');
    const tile = multi.slice(multi.indexOf('.tile {'), multi.indexOf('.tile.offscreen'));
    const fill = news.slice(news.indexOf('.hl-fill {'), news.indexOf('.hl-fill header'));
    for (const line of [
      'left 0.55s var(--snap)',
      'top 0.55s var(--snap)',
      'width 0.55s var(--snap)',
      'height 0.55s var(--snap)',
    ]) {
      expect(tile).toContain(line);
      expect(fill).toContain(line);
    }
    expect(news).toContain('.rm .hl-fill');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fills only empty rects, never slot 0 or a live tile', () => {
    const cards = [0, 1, 2, 3, 4, 5].map(card);
    const live = [tile(0, 'g1', { featured: true }), tile(1, 'g2'), tile(2, 'g3')];
    const away = [3, 4, 5].map((index) =>
      tile(index, `g${index}`, { brk: { ...liveBrk, state: 'halftime' } }),
    );
    const s = snapshot();
    render(
      <Stage
        tiles={[...live, ...away]}
        games={[...s.games, game('g4'), game('g5')]}
        featured={0}
        caption={null}
        dwell={null}
        reducedMotion
        useMpvForTuners={false}
        news={cards}
        newsFill
        now={0}
        onOpenNews={() => undefined}
        onPin={() => undefined}
        onFeature={() => undefined}
        onBack={() => undefined}
        onNotBreak={() => undefined}
        onOpenProvider={() => undefined}
        onFocusTile={() => undefined}
        onToggleMute={() => undefined}
        onRemove={() => undefined}
        onKeep={() => undefined}
      />,
    );
    const filler = document.querySelector('[data-filler]');
    expect(filler).not.toBeNull();
    expect(filler?.getAttribute('data-tile')).toBeNull();
    expect(screen.getByRole('button', { name: /^Tile 1:/ })).toBeInTheDocument();
    expect(document.querySelector('[data-tile="0"]')).not.toBe(filler);
  });

  it('has no audio controls and is skipped by Volume all', () => {
    render(
      <HeadlineFiller
        rect={rect}
        cards={[card(0)]}
        offset={0}
        total={1}
        now={0}
        reducedMotion
        onOpen={() => undefined}
      />,
    );
    expect(document.querySelector('video, audio, [aria-keyshortcuts], input[type="range"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /mute|volume/i })).toBeNull();
    expect(screen.queryByText('No sound')).toBeNull();
    expect(screen.getByRole('region', { name: /no sound/i })).toBeInTheDocument();
  });

  it('keeps room for the Next set button when motion is reduced', () => {
    const cards = Array.from({ length: 12 }, (_, i) => card(i));
    const short = { ...rect, h: 340 };
    const { unmount } = render(
      <HeadlineFiller
        rect={short}
        cards={cards}
        offset={0}
        total={12}
        now={0}
        reducedMotion={false}
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByRole('region', { name: 'Headlines, 1 to 3 of 12, no sound' })).toBeInTheDocument();
    unmount();
    render(
      <HeadlineFiller
        rect={short}
        cards={cards}
        offset={0}
        total={12}
        now={0}
        reducedMotion
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByRole('region', { name: 'Headlines, 1 to 2 of 12, no sound' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next set ›' })).toBeInTheDocument();
  });

  it('pages are disjoint and rotate every 20 s, paused on hover/focus, off with reduced motion', () => {
    const cards = Array.from({ length: 12 }, (_, i) => card(i));
    const rects = [
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 0, y: 0, w: 100, h: 100 },
    ];
    const plan = planSpareRects(rects, 2, 2, cards, { newsFillTiles: true });
    const fillers = plan.filter((row) => row.kind === 'filler');
    const ids = fillers.flatMap((row) => (row.kind === 'filler' ? row.cards.map((item) => item.id) : []));
    expect(new Set(ids).size).toBe(ids.length);

    vi.useFakeTimers();
    const first = fillers[0];
    if (first?.kind !== 'filler') throw new Error('expected a filler');
    const { rerender } = render(
      <HeadlineFiller
        rect={rect}
        cards={first.cards}
        offset={first.offset}
        total={first.total}
        now={60_000}
        reducedMotion={false}
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByText('Story 0')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText('Story 3')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByRole('region', { name: /^Headlines, .*no sound$/ }));
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText('Story 3')).toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByRole('region', { name: /^Headlines, .*no sound$/ }));
    fireEvent.focus(screen.getByRole('button', { name: /Story 3/ }));
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText('Story 3')).toBeInTheDocument();

    rerender(
      <HeadlineFiller
        rect={rect}
        cards={first.cards}
        offset={first.offset}
        total={first.total}
        now={60_000}
        reducedMotion
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /Next set/ })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText('Story 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Next set/ }));
    expect(screen.getByText('Story 0')).toBeInTheDocument();
  });

  it('names its range, wraps when the list shrinks, and has no Next set for one page', () => {
    const many = Array.from({ length: 6 }, (_, i) => card(i));
    const props = { rect, offset: 6, total: 12, now: 0, reducedMotion: true, onOpen: () => undefined };
    const { rerender } = render(<HeadlineFiller {...props} cards={many} />);
    expect(screen.getByRole('region', { name: 'Headlines, 7 to 9 of 12, no sound' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'ESPN, just now: Story 0. Opens summary' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Next set/ }));
    expect(screen.getByRole('region', { name: 'Headlines, 10 to 12 of 12, no sound' })).toBeInTheDocument();
    // A new snapshot with fewer stories: the second page is gone, so the filler shows the first.
    rerender(<HeadlineFiller {...props} cards={many.slice(0, 2)} total={8} />);
    expect(screen.getByText('Story 0')).toBeInTheDocument();
    expect(screen.getByText('Story 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Next set/ })).toBeNull();
  });

  it('fills a tall panel with stories and has no rotation note', () => {
    const cards = Array.from({ length: 12 }, (_, i) => card(i));
    const tall = { ...rect, h: 1000 };
    render(
      <HeadlineFiller
        rect={tall}
        cards={cards}
        offset={0}
        total={12}
        now={0}
        reducedMotion={false}
        onOpen={() => undefined}
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByRole('region', { name: 'Headlines, 1 to 10 of 12, no sound' })).toBeInTheDocument();
    expect(screen.queryByText(/A new set every/)).toBeNull();
    expect(screen.queryByText(/paused while you point/)).toBeNull();
    const next = fillerWindow(cards, 10, 1, 0).map((item) => item.headline);
    expect(next[0]).toBe('Story 10');
    expect(next).toHaveLength(10);
    expect(new Set(next).size).toBe(10);
  });

  it('draws each row with the 150 px B2 thumbnail and keeps neighbours on different looks', () => {
    const cards = Array.from({ length: 12 }, (_, i) => card(i));
    render(
      <HeadlineFiller
        rect={rect}
        cards={cards}
        offset={0}
        total={12}
        now={0}
        reducedMotion={false}
        onOpen={() => undefined}
      />,
    );
    const thumbs = [...document.querySelectorAll<HTMLElement>('.hl-fill .nthumb')];
    expect(thumbs).toHaveLength(3);
    expect(thumbs.every((t) => t.dataset.w === '150')).toBe(true);
    expect(document.querySelector('.hl-fill img[src^="ezimg"]')).toBeNull();
    const looks = thumbs.map((t) => t.dataset.look);
    expect(looks[1]).not.toBe(looks[0]);
    expect(looks[2]).not.toBe(looks[1]);
  });
});
